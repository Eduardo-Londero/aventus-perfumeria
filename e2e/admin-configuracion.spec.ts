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

test.describe("admin · Configuración", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "no admin credentials");

  test("bloques reales persistentes; sin disabled/campos duplicados; Save independiente + changed + saved + errors", async ({ page }) => {
    let shippingPatches: unknown[] = [];
    let generalPatches: unknown[] = [];

    await page.route("**/api/page-content/configuracion", async (route) => {
      const req = route.request();
      if (req.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, value: { extraPreserved: "sí", storeName: "Aventus original", tagline: "Original", description: "Descripción original" } }) });
      } else if (req.method() === "PUT") {
        const body = req.postDataJSON();
        generalPatches.push(body);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      } else {
        await route.continue();
      }
    });

    await page.route("**/api/shipping/costs", async (route) => {
      const req = route.request();
      if (req.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, freeThreshold: 200000, defaultCost: 2500 }) });
      } else if (req.method() === "PATCH") {
        shippingPatches.push(req.postDataJSON());
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      } else {
        await route.continue();
      }
    });

    await panelLogin(page);
    await page.goto("/admin/configuracion");

    await expect(page.getByRole("heading", { name: "Configuración", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Información general" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Envíos" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Estado de integraciones" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Transportistas de envío" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Respaldo de datos" })).toBeVisible();

    // No hay mensajes técnicos, campos disabled ni duplicados Contacto/Nosotros/Envíos.
    await expect(page.getByText(/Campos informativos|Por ahora no persistidos|No se marca como guardado|guarda solo envíos|El botón de esta pantalla/i)).toHaveCount(0);
    await expect(page.locator("input:disabled, textarea:disabled")).toHaveCount(0);
    for (const id of ["contactEmail", "senderName", "emailSubject", "whatsapp", "instagram", "phone", "address", "city"]) {
      await expect(page.locator(`#${id}`)).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: "Guardar configuración", exact: true })).toHaveCount(0);

    // Información general independiente.
    await page.locator("#storeName").fill("Aventus Test");
    await page.locator("#tagline").fill("Fragancia test");
    await page.locator("#description").fill("Descripción test");
    await expect(page.getByText(/Campos modificados: Nombre del local, Tagline, Descripción/)).toBeVisible();
    expect(shippingPatches).toHaveLength(0);
    expect(generalPatches).toHaveLength(0);

    await page.getByRole("button", { name: "Guardar información general" }).click();
    await expect(page.getByText("Información general guardada correctamente", { exact: true })).toBeVisible();
    await expect(page.getByText("Guardado correctamente.").first()).toBeVisible();
    expect(generalPatches).toHaveLength(1);
    expect(shippingPatches).toHaveLength(0);

    const generalPayload = generalPatches[0] as { value?: Record<string, unknown> };
    expect(generalPayload.value?.extraPreserved).toBe("sí"); // no sobrescribe otras claves
    expect(generalPayload.value?.storeName).toBe("Aventus Test");
    expect(generalPayload.value?.tagline).toBe("Fragancia test");
    expect(generalPayload.value?.description).toBe("Descripción test");
    expect(generalPayload.value?.contactEmail).toBeUndefined();
    expect(generalPayload.value?.senderName).toBeUndefined();
    expect(generalPayload.value?.emailSubject).toBeUndefined();

    // Envío independiente + sólo envía sus dos cambios.
    await page.locator("#freeShipping").fill("250000");
    await page.locator("#shippingCost").fill("3000");
    await expect(page.getByText(/Campos modificados: Envío gratis desde, Costo de envío/)).toBeVisible();
    await page.getByRole("button", { name: "Guardar envíos", exact: true }).click();
    await expect(page.getByText("Configuración de envíos guardada correctamente", { exact: true })).toBeVisible();
    expect(shippingPatches).toEqual([{ freeThreshold: 250000, defaultCost: 3000 }]);
    expect(generalPatches).toHaveLength(1); // no reescribe información general
  });

  test("errores se muestran + no saved falso + validación server-side", async ({ page }) => {
    await panelLogin(page);

    // E2E sólo intenta valores rechazados server; ninguna mutación válida.
    const invalidGeneral = await page.request.put("/api/page-content/configuracion", { data: { value: { storeName: "", tagline: "", description: "" } } });
    expect(invalidGeneral.status()).toBe(400);
    const invalidShipping = await page.request.patch("/api/shipping/costs", { data: { freeThreshold: -1, defaultCost: -1 } });
    expect(invalidShipping.status()).toBe(400);

    // Campo obligatorio + error visible en UI con API rechazando.
    await page.route("**/api/page-content/configuracion", async (route) => {
      if (route.request().method() === "GET") await route.fulfill({ status: 200, body: JSON.stringify({ ok: true, value: null }), contentType: "application/json" });
      else if (route.request().method() === "PUT") await route.fulfill({ status: 500, body: JSON.stringify({ ok: false, message: "No se pudo guardar test" }), contentType: "application/json" });
      else await route.continue();
    });
    await page.goto("/admin/configuracion");
    await page.locator("#storeName").fill("Aventus Test Error");
    await page.getByRole("button", { name: "Guardar información general" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No se pudo guardar test" })).toBeVisible();
    await expect(page.getByText("Información general guardada correctamente", { exact: true })).toHaveCount(0);
  });

  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "celular", width: 390, height: 844 },
  ]) {
    test(`responsive + no overflow + editable ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await panelLogin(page);
      await page.goto("/admin/configuracion");
      await expect(page.locator("#storeName")).toBeVisible();
      await page.locator("#storeName").fill("Aventus Responsive");
      await expect(page.locator("#storeName")).toHaveValue("Aventus Responsive");
      const overflow = await page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth }));
      expect(overflow.scrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.innerWidth + 1);
      expect(overflow.bodyScrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.innerWidth + 1);
    });
  }
});
