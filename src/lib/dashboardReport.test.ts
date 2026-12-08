/**
 * Pruebas de la librería de reportes del dashboard (formato y HTML imprimible).
 * Funciones puras: se ejecutan en Node sin navegador.
 */

import { describe, expect, it } from "vitest";

import {
  buildChartSvg,
  buildDashboardPrintHtml,
  formatDateKeyEs,
  formatIntEs,
  formatMoneyEs,
  formatPctEs,
  type DashboardReport,
} from "@/lib/dashboardReport";

function makeReport(): DashboardReport {
  return {
    storeName: "Aventus Perfumería",
    title: "Reporte comercial — Dashboard",
    periodLabel: "Noviembre 2026",
    generatedAtLabel: "08/12/2026 10:30",
    summary: [
      {
        label: "Facturación del período",
        value: "$ 6.850",
        hint: "+10,0% vs período anterior",
      },
      { label: "Pedidos", value: "4", hint: "2 cancelados" },
    ],
    chart: {
      title: "Evolución de ventas",
      note: "Diaria · Noviembre 2026",
      points: [
        { label: "01/11", value: 3000 },
        { label: "02/11", value: 0 },
        { label: "03/11", value: 800 },
      ],
    },
    tables: [
      {
        title: "Evolución de ventas",
        note: "Agrupación Diaria · Noviembre 2026",
        headers: ["Período", "Facturación (ARS)", "Pedidos"],
        rows: [
          [
            { value: "01/11", type: "text" },
            { value: 3000, type: "money" },
            { value: 2, type: "int" },
          ],
          [
            { value: "02/11", type: "text" },
            { value: 0, type: "money" },
            { value: 0, type: "int" },
          ],
        ],
      },
    ],
  };
}

describe("formato es-AR", () => {
  it("formatea importes, enteros y porcentajes", () => {
    expect(formatMoneyEs(3000)).toBe("3.000,00");
    expect(formatMoneyEs(1234.5)).toBe("1.234,50");
    expect(formatIntEs(12345)).toBe("12.345");
    expect(formatPctEs(45.83)).toBe("45,8");
    expect(formatPctEs(-3.2)).toBe("-3,2");
    expect(formatMoneyEs(Number.NaN)).toBe("");
  });

  it("formatea claves de fecha sin corrimiento de zona horaria", () => {
    expect(formatDateKeyEs("2026-11-01")).toBe("01/11/2026");
    expect(formatDateKeyEs("2026-11")).toBe("11/2026");
    expect(formatDateKeyEs("2026")).toBe("2026");
  });
});

describe("buildDashboardPrintHtml", () => {
  it("genera un documento autónomo, con resumen, tabla, gráfico y auto-impresión", () => {
    const html = buildDashboardPrintHtml(makeReport());

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Aventus Perfumería");
    expect(html).toContain("Reporte comercial — Dashboard");
    expect(html).toContain("Período: <strong>Noviembre 2026</strong>");
    expect(html).toContain("Resumen ejecutivo");
    expect(html).toContain("<table>");
    expect(html).toContain("<svg");
    expect(html).toContain("window.print()");
    expect(html).toContain("@page");
  });

  it("escapa HTML de los valores para evitar inyección", () => {
    const report = makeReport();
    report.tables = [
      { title: "Inseguro <script>", headers: ["Nombre"], rows: [[{ value: "<b>hola</b>", type: "text" }]] },
    ];
    const html = buildDashboardPrintHtml(report);
    expect(html).not.toContain("<b>hola</b>");
    expect(html).toContain("&lt;b&gt;hola&lt;/b&gt;");
    expect(html).not.toContain("Inseguro <script>");
    expect(html).toContain("Inseguro &lt;script&gt;");
  });

  it("formatea importes y porcentajes en el HTML", () => {
    const report = makeReport();
    report.tables = [
      {
        title: "Montos",
        headers: ["Concepto", "Importe"],
        rows: [[{ value: "Facturación", type: "text" }, { value: 3000, type: "money" }]],
      },
    ];
    const html = buildDashboardPrintHtml(report);
    expect(html).toContain("$ 3.000,00");
  });
});

describe("buildChartSvg", () => {
  it("incluye una barra por punto y etiquetas", () => {
    const svg = buildChartSvg({
      title: "Evolución",
      points: [
        { label: "01/11", value: 3000 },
        { label: "02/11", value: 0 },
        { label: "03/11", value: 800 },
      ],
    });
    expect(svg.startsWith("<svg")).toBe(true);
    expect((svg.match(/<rect /g) ?? []).length).toBe(3);
    expect(svg).toContain("01/11");
    expect(svg).toContain("03/11");
  });

  it("muestra un mensaje cuando no hay datos", () => {
    const svg = buildChartSvg({ title: "Evolución", points: [] });
    expect(svg).toContain("Sin datos para graficar");
  });
});
