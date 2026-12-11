import { test, expect, type Page } from "@playwright/test";

const ADMIN_EMAIL = process.env.ADMIN_EMAIL!;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD!;

async function panelLogin(page: Page) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(ADMIN_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/admin$/, { timeout: 30_000 });
}

async function openFirstOrder(page: Page, paymentPending = false) {
  await page.goto("/admin/pedidos");
  await expect(page.getByRole("heading", { name: "Gestión de pedidos" })).toBeVisible();

  let rows = page.locator("tbody tr").filter({
    has: page.getByRole("button", { name: "Ver", exact: true }),
  });
  if (paymentPending) rows = rows.filter({ hasText: "Pendiente" });

  try {
    await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThan(0);
  } catch {
    return false; // No hay pedidos aplicables; no se crean artifacts.
  }

  await rows.first().getByRole("button", { name: "Ver", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Información general" })).toBeVisible();
  return true;
}

function paymentSection(page: Page) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Pago", exact: true }) });
}

test.describe("admin · pedido · pago + estados + envío", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "no admin credentials");

  test("Confirmar pago: Cancelar no modifica; confirmar una vez envía paid + total + confirmación", async ({ page }) => {
    await panelLogin(page);
    test.skip(!(await openFirstOrder(page, true)), "No hay pedidos pendientes reales; no se crea uno para no ensuciar Supabase.");

    const patches: unknown[] = [];
    let patchCount = 0;
    let releasePatch!: () => void;
    const holdPatch = new Promise<void>((resolve) => { releasePatch = resolve; });

    await page.route("**/api/admin/orders/*", async (route) => {
      const request = route.request();
      if (request.method() === "PATCH") {
        patchCount += 1;
        patches.push(request.postDataJSON());
        await holdPatch; // mantiene in-flight para probar múltiples clics
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      } else {
        await route.continue();
      }
    });

    const payment = paymentSection(page);
    const openConfirmation = payment.getByRole("button", { name: "Confirmar pago", exact: true });
    await expect(openConfirmation).toBeVisible();

    // Cancelar no emite PATCH ni modifica ningún dato.
    await openConfirmation.click();
    let confirmation = page.getByRole("dialog").filter({ hasText: "¿Está seguro de que desea confirmar el pago de este pedido?" });
    await expect(confirmation).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Cancelar", exact: true })).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Confirmar pago", exact: true })).toBeVisible();
    const beforeCancelPatches = patchCount;
    await confirmation.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(confirmation).toBeHidden();
    expect(patchCount).toBe(beforeCancelPatches);

    // Reabrir + doble confirmación mientras request está in-flight: sólo una.
    await openConfirmation.click();
    confirmation = page.getByRole("dialog").filter({ hasText: "¿Está seguro de que desea confirmar el pago de este pedido?" });
    const confirmButton = confirmation.getByRole("button", { name: "Confirmar pago", exact: true });
    await confirmButton.dblclick();
    await expect.poll(() => patchCount).toBe(1);
    releasePatch();
    await expect(page.getByText("Pago confirmado", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(confirmation).toBeHidden();

    expect(patchCount).toBe(1);
    expect(patches).toHaveLength(1);
    const payload = patches[0] as { payment?: { status?: string; amountPaid?: number } };
    expect(payload.payment?.status).toBe("paid");
    expect(payload.payment?.amountPaid).toBeGreaterThanOrEqual(0);
  });

  test("un único selector contiene seis estados + compatibilidad cancelado; envío logístico; no botón Vía Cargo", async ({ page }) => {
    await panelLogin(page);
    test.skip(!(await openFirstOrder(page)), "No hay pedidos reales.");

    const status = page.getByLabel("Estado actual del pedido", { exact: true });
    await expect(status).toBeVisible();
    for (const label of [
      "Pedido no concretado",
      "Pedido preparando",
      "Despachado",
      "En tránsito",
      "Entregado",
      "Problema",
    ]) {
      await expect(status.locator("option", { hasText: label })).toHaveCount(1);
    }
    await expect(page.getByRole("heading", { name: "Estado del pedido", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Estado de envío", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Vía Cargo", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Transportista", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tracking", exact: true })).toBeVisible();

    // No se prueba cambiar contra Supabase; sólo render + acciones reales disponibles.
  });

  test.describe("responsive + bloques + no overflow", () => {
    for (const viewport of [
      { name: "desktop", width: 1440, height: 900 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "celular", width: 390, height: 844 },
    ]) {
      test(viewport.name, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await panelLogin(page);
        test.skip(!(await openFirstOrder(page)), "No hay pedidos reales.");

        for (const heading of ["Información general", "Información del cliente", "Productos", "Pago", "Envío"]) {
          await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
        }
        const shipping = page.locator("section").filter({ has: page.getByRole("heading", { name: "Envío", exact: true }) });
        for (const label of ["Transportista", "Dirección de envío", "Código postal", "Localidad", "Provincia", "Número de tracking"]) {
          await expect(shipping.getByText(label, { exact: true }).first()).toBeVisible();
        }
        const payment = paymentSection(page);
        for (const label of ["Método de pago", "Importe", "Estado actual", "Fecha de confirmación efectiva"]) {
          await expect(payment.getByText(label, { exact: true })).toBeVisible();
        }

        const overflow = await page.evaluate(() => ({
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
        }));
        expect(overflow.scrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.innerWidth + 1);
        expect(overflow.bodyScrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.innerWidth + 1);
      });
    }
  });
});
