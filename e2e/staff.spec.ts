import { test, expect, type Page } from "@playwright/test";

const ADMIN_EMAIL = process.env.ADMIN_EMAIL!;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD!;

async function panelLogin(page: Page, identifier: string, password: string) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(identifier);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
}

async function panelLogout(page: Page) {
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.goto("/");
}

test("admin + employee real UI permissions", async ({ page }) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "no admin credentials");

  const username = `pw${Date.now().toString().slice(-8)}`.toLowerCase();
  const employeePassword = `Pw-${Math.random().toString(36).slice(2)}-123456`;

  await panelLogin(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.waitForURL(/\/admin$/, { timeout: 30_000 });
  await expect(page.getByText("Dashboard").first()).toBeVisible();

  await page.goto("/admin/empleados");
  await expect(page.getByRole("heading", { name: "Gestión de empleados" })).toBeVisible();

  await page.getByRole("button", { name: "Nuevo empleado" }).click();
  await page.locator('input[placeholder="usuario"]').fill(username);
  await page.locator('input[placeholder="mínimo 8 caracteres"]').fill(employeePassword);
  // El formulario real no tiene placeholder para nombre; usar labels.
  await page.getByLabel("Nombre (opcional)", { exact: true }).fill("Playwright");
  await page.getByLabel("Apellido (opcional)", { exact: true }).fill("Temp");
  await page.getByRole("button", { name: "Crear empleado", exact: true }).click();

  const row = page.getByRole("row").filter({ hasText: username });
  await expect(row).toBeVisible({ timeout: 30_000 });

  await panelLogout(page);

  await panelLogin(page, username, employeePassword);
  await page.waitForURL(/\/admin\/pedidos/, { timeout: 30_000 });

  // Dashboard no aparece + rutas admin-only no accesibles.
  await expect(page.locator("nav").getByText("Dashboard", { exact: true })).toHaveCount(0);
  await expect(page.locator("nav").getByText("Empleados", { exact: true })).toHaveCount(0);
  await expect(page.locator("nav").getByText("Auditoría", { exact: true })).toHaveCount(0);
  await expect(page.locator("nav").getByText("Recursos", { exact: true })).toHaveCount(0);
  await expect(page.locator("nav").getByText("Configuración", { exact: true })).toHaveCount(0);

  await page.goto("/admin");
  await page.waitForURL(/\/admin\/pedidos/);
  await page.goto("/admin/empleados");
  await page.waitForURL(/\/admin\/pedidos\?reason=forbidden/);
  await page.goto("/admin/auditoria");
  await page.waitForURL(/\/admin\/pedidos\?reason=forbidden/);

  const costsRes = await page.request.get("/api/admin/product-costs");
  expect(costsRes.status()).toBe(403);
  const employeesRes = await page.request.get("/api/admin/employees");
  expect(employeesRes.status()).toBe(403);
  const auditRes = await page.request.get("/api/admin/audit");
  expect(auditRes.status()).toBe(403);
  const dashboardRes = await page.request.get("/api/admin/dashboard");
  expect(dashboardRes.status()).toBe(403);

  await panelLogout(page);
  await panelLogin(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.waitForURL(/\/admin$/, { timeout: 30_000 });

  await page.goto("/admin/empleados");
  const tempRow = page.getByRole("row").filter({ hasText: username });
  await expect(tempRow).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await tempRow.getByRole("button", { name: "Eliminar" }).click();
  await expect(tempRow).toHaveCount(0, { timeout: 30_000 });

  await panelLogout(page);
});
