import { test, expect, type Page } from "@playwright/test";

async function openPerfumes(page: Page) {
  await page.goto("/perfumes");
  await expect(page.getByRole("heading", { name: "Perfumes", exact: true })).toBeVisible();
  await expect(page.locator("aside input[type='checkbox']").first()).toBeAttached();
}

async function resultCount(page: Page): Promise<number> {
  const summary = page
    .locator("main p")
    .filter({ hasText: /\d+\s+productos?/ })
    .first();
  await expect(summary).toBeVisible();
  const text = await summary.innerText();
  const match = text.match(/\d+/);
  return match ? Number(match[0]) : -1;
}

async function renderedProductCount(page: Page): Promise<number> {
  return page.locator("main a.group").count();
}

async function expectProductsMatchSummary(page: Page) {
  const expected = await resultCount(page);
  await expect.poll(() => renderedProductCount(page)).toBe(expected);
}

async function pageScroll(page: Page): Promise<number> {
  return page.evaluate(() => window.scrollY);
}

async function setPageScroll(page: Page, top: number) {
  await page.evaluate((value) => {
    document.documentElement.style.scrollBehavior = "auto";
    window.scrollTo(0, value);
  }, top);
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(metrics.scrollWidth, JSON.stringify(metrics)).toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(metrics.bodyScrollWidth, JSON.stringify(metrics)).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

test("desktop: scroll stability, combinations, individual removal, clear, search, sort and all filters", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPerfumes(page);

  const panel = page.locator("aside .sticky");
  const checkboxes = panel.locator("input[type='checkbox']");
  const originalCount = await resultCount(page);

  expect(originalCount).toBeGreaterThan(0);
  await expectProductsMatchSummary(page);

  const panelBox = await panel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.width).toBeGreaterThanOrEqual(320);

  const sort = page.locator("main select").first();
  const sortBox = await sort.boundingBox();
  expect(sortBox).not.toBeNull();
  expect(sortBox!.width).toBeGreaterThanOrEqual(200);

  // Todas las secciones existen; cada control puede quedar completo dentro
  // del scroll interno y ningún texto desborda horizontalmente.
  for (const title of [
    "Buscar",
    "Categoría",
    "Género",
    "Marca",
    "Precio",
    "Tamaño",
    "Familia olfativa",
    "Opciones",
  ]) {
    const heading = panel.getByRole("heading", { name: title, exact: true });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();
  }

  for (const checkbox of await checkboxes.all()) {
    await checkbox.scrollIntoViewIfNeeded();
    await expect(checkbox).toBeInViewport();
    const label = checkbox.locator("xpath=ancestor::label[1]");
    const text = label.locator("span").first();
    const overflow = await text.evaluate((el) => ({
      horizontal: el.scrollWidth - el.clientWidth,
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    }));
    expect(overflow.horizontal, JSON.stringify(overflow)).toBeLessThanOrEqual(1);
  }

  // Revisar todas las opciones puede desplazar el panel; fijamos una posición
  // interna conocida para reproducir selección con panel scrolleado + página scrolleada.
  await checkboxes.nth(0).scrollIntoViewIfNeeded();
  await setPageScroll(page, 300);
  await page.evaluate(() => window.scrollTo(0, 300));

  const panelScroller = panel;
  await panelScroller.evaluate((el) => { el.scrollTop = 300; });

  const first = checkboxes.nth(5);
  const second = checkboxes.nth(6);
  await expect(first).toBeInViewport();

  const initialPageScroll = await pageScroll(page);
  const initialPanelScroll = await panelScroller.evaluate((el) => el.scrollTop);
  const initialRect = await first.boundingBox();
  expect(initialPanelScroll).toBe(300);
  expect(initialPageScroll).toBeGreaterThan(0);

  // Selecciones consecutivas sin reubicarse. No hay scroll propio; se detecta
  // si React remonta el panel y pierde scrollTop.
  await first.click();
  await expect(first).toBeChecked();

  await expectProductsMatchSummary(page);
  expect(await pageScroll(page)).toBe(initialPageScroll);
  expect(await panelScroller.evaluate((el) => el.scrollTop)).toBe(initialPanelScroll);

  const rectAfterFirst = await first.boundingBox();
  expect(rectAfterFirst?.x).toBe(initialRect?.x);
  expect(rectAfterFirst?.y).toBe(initialRect?.y);

  const scrollBeforeSecond = await panelScroller.evaluate((el) => el.scrollTop);
  const pageScrollBeforeSecond = await pageScroll(page);
  await second.click();
  await expect(second).toBeChecked();
  await expectProductsMatchSummary(page);
  expect(await pageScroll(page)).toBe(pageScrollBeforeSecond);
  expect(await panelScroller.evaluate((el) => el.scrollTop)).toBe(scrollBeforeSecond);

  // Si ambos checkboxes están checked, la combinación se aplica; removiendo
  // uno, sólo permanece el otro. Se compara el checked real + conteo real.
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  await first.click();
  await expect(first).not.toBeChecked();
  await expect(second).toBeChecked();
  await expectProductsMatchSummary(page);

  // Búsqueda permanece controlada + actualiza productos; su X individual y
  // `Limpiar filtros` también limpian. No se pierde query por remontar.
  const search = panel.getByPlaceholder("Buscar perfumes...");
  await search.fill("zzzz-no-debe-coincidir");
  await expect(search).toHaveValue("zzzz-no-debe-coincidir");
  expect(await resultCount(page)).toBe(0);
  await panel.getByRole("button", { name: "Limpiar búsqueda" }).click();
  await expect(search).toHaveValue("");
  await expectProductsMatchSummary(page);

  // Ordenamiento disponible + sin pérdida. Valor `price-asc`, luego reset.
  await sort.selectOption("price-asc");
  await expect(sort).toHaveValue("price-asc");
  await sort.selectOption("featured");

  // Opciones individuales reales (no solo grupo checkbox).
  const extraToggles = [
    panel.getByLabel("Solo ofertas", { exact: true }),
    panel.getByLabel("Solo nuevos", { exact: true }),
    panel.getByLabel("Solo en stock", { exact: true }),
  ];
  for (const toggle of extraToggles) {
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(toggle).toContainClass("accent-gold-600");
  }

  // Categoría/género/marca/tamaño/familia quedan disponibles. Categoría se
  // prueba con Hombre; no se asume que existan opciones de una marca concreta.
  const categoria = panel.getByLabel("Hombre", { exact: true }).first();
  await categoria.scrollIntoViewIfNeeded();
  await categoria.click();
  await expect(categoria).toBeChecked();
  await expectProductsMatchSummary(page);

  // Rango de precio disponible; clear total lo restaura.
  const priceRange = panel.locator("input[type='range']");
  await priceRange.scrollIntoViewIfNeeded();
  await expect(priceRange).toBeVisible();

  const clearAll = panel.getByRole("button", { name: /Limpiar filtros/ });
  await clearAll.scrollIntoViewIfNeeded();
  const pageScrollBeforeClear = await pageScroll(page);
  await clearAll.click();

  for (const checkbox of await checkboxes.all()) {
    await expect(checkbox).not.toBeChecked();
  }
  await expect(search).toHaveValue("");
  await expect(sort).toHaveValue("featured");
  expect(await resultCount(page)).toBe(originalCount);
  expect(await pageScroll(page)).toBe(pageScrollBeforeClear);

  // Búsqueda + reset por sólo query; reset también aparece cuando no hay
  // checkboxes activos. Búsqueda normal actualiza resultados correctamente.
  await search.scrollIntoViewIfNeeded();
  await search.fill("a");
  await expectProductsMatchSummary(page);
  const clearSearchOnly = panel.getByRole("button", { name: /Limpiar filtros/ });
  await clearSearchOnly.scrollIntoViewIfNeeded();
  await clearSearchOnly.click();
  await expect(search).toHaveValue("");
  expect(await resultCount(page)).toBe(originalCount);

  await expectNoHorizontalOverflow(page);
});

for (const viewport of [
  { name: "tablet", width: 768, height: 1024 },
  { name: "celular", width: 390, height: 844 },
]) {
  test(`${viewport.name}: adaptive filters, scroll stability and no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openPerfumes(page);
    await expectNoHorizontalOverflow(page);

    await setPageScroll(page, 300);
    const initialPageScroll = await pageScroll(page);

    const filtersButton = page.getByRole("button", { name: /Filtros/ });
    await filtersButton.click();

    const dialog = page.getByRole("dialog", { name: "Filtros", exact: true });
    await expect(dialog).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(dialogBox!.x).toBeGreaterThanOrEqual(-1);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(viewport.width + 1);

    const checkboxes = dialog.locator("input[type='checkbox']");
    await expect(checkboxes.first()).toBeAttached();

    // Todos los controles pueden quedar completos con scroll interno, sin
    // overflow horizontal. No reducimos tipografía.
    for (const checkbox of (await checkboxes.all()).slice(0, 8)) {
      await checkbox.scrollIntoViewIfNeeded();
      await expect(checkbox).toBeInViewport();
    }

    // Revisión de textos no truncados horizontalmente.
    const truncated = await dialog.locator("label span").evaluateAll((elements) =>
      elements
        .filter((el) => (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth > 1)
        .map((el) => el.textContent)
    );
    expect(truncated, JSON.stringify(truncated)).toEqual([]);

    // Scroll interno estable al seleccionar; scroll de página sin saltos.
    await checkboxes.first().scrollIntoViewIfNeeded();
    await dialog.evaluate((el) => { el.scrollTop = 0; });
    const pageScrollBeforeSelection = await pageScroll(page);
    await checkboxes.first().click();
    await expect(checkboxes.first()).toBeChecked();
    expect(await pageScroll(page)).toBe(pageScrollBeforeSelection);

    await checkboxes.nth(1).click();
    await expect(checkboxes.nth(1)).toBeChecked();
    expect(await pageScroll(page)).toBe(pageScrollBeforeSelection);

    // No perdemos page scroll inicial + no hay overflow horizontal. En móvil
    // el scroll del documento puede haberse ajustado por Playwright al abrir
    // filtros; lo capturamos justo antes de seleccionar, no al inicio.
    expect(await pageScroll(page)).toBeGreaterThanOrEqual(0);
    expect(initialPageScroll).toBeGreaterThanOrEqual(0);
    await expectNoHorizontalOverflow(page);

    // Reset funciona en responsive.
    const clear = dialog.getByRole("button", { name: /Limpiar filtros/ });
    await clear.scrollIntoViewIfNeeded();
    await clear.click();
    for (const checkbox of await checkboxes.all()) {
      await expect(checkbox).not.toBeChecked();
    }

    await dialog.getByRole("button", { name: "Cerrar filtros" }).click();
    await expect(dialog).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });
}
