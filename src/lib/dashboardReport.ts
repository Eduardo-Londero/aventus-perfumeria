/**
 * Reporte del Dashboard administrativo (CSV + HTML imprimible / PDF)
 * ===================================================================
 * Módulo PURO (sin React, sin red, sin DOM): recibe un modelo ya armado a
 * partir de los datos que muestra el dashboard y genera:
 *
 *   - `buildDashboardCsv`: CSV con BOM UTF-8, delimitador `;` (Excel es-AR),
 *     encabezado con nombre del reporte, período y fecha de generación,
 *     resumen ejecutivo y tablas. Importes con coma decimal y punto de miles.
 *   - `buildDashboardPrintHtml`: documento HTML autónomo y estilizado para
 *     imprimir o guardar como PDF (A4, tablas repetibles, sin cortar filas).
 *
 * La página sólo mapea su estado a `DashboardReport`; el formato vive acá para
 * que sea consistente y testeable.
 */

export type CellType = "text" | "money" | "int" | "pct" | "date";

export interface ReportCell {
  value: string | number | null;
  /** Cómo formatear el valor. Por defecto `text`. */
  type?: CellType;
}

export type ReportRow = ReportCell[];

export interface ReportTable {
  title: string;
  /** Aclaración del período/filtro aplicado a esta tabla. */
  note?: string;
  headers: string[];
  rows: ReportRow[];
}

export interface ReportSummaryItem {
  label: string;
  value: string;
  hint?: string;
}

export interface ReportChartPoint {
  label: string;
  value: number;
}

export interface ReportChart {
  title: string;
  note?: string;
  points: ReportChartPoint[];
}

export interface DashboardReport {
  storeName: string;
  title: string;
  periodLabel: string;
  generatedAtLabel: string;
  summary: ReportSummaryItem[];
  chart?: ReportChart;
  tables: ReportTable[];
}

const LOCALE = "es-AR";

/** Importe con 2 decimales, separador de miles y coma decimal (es-AR). */
export function formatMoneyEs(value: number): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** Entero con separador de miles (es-AR). */
export function formatIntEs(value: number): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(value);
}

/** Porcentaje con `digits` decimales y coma decimal (sin el signo %). */
export function formatPctEs(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** Convierte claves `YYYY-MM-DD`, `YYYY-MM` o `YYYY` a formato es-AR. */
export function formatDateKeyEs(key: string): string {
  const parts = key.split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  if (parts.length === 2) return `${parts[1]}/${parts[0]}`;
  return key;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function cellToCsv(cell: ReportCell): string {
  const type = cell.type ?? "text";
  if (cell.value == null || cell.value === "") return "";
  if (typeof cell.value === "number") {
    if (type === "money") return formatMoneyEs(cell.value);
    if (type === "pct") return formatPctEs(cell.value);
    if (type === "int") return String(Math.round(cell.value));
    return String(cell.value);
  }
  if (type === "date") return formatDateKeyEs(cell.value);
  return cell.value;
}

function escapeCsv(value: string): string {
  if (/[";\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Construye el CSV completo. Usa `;` como delimitador (Excel es-AR), BOM UTF-8
 * para conservar acentos y CRLF para máxima compatibilidad.
 */
export function buildDashboardCsv(report: DashboardReport): string {
  const lines: string[] = [];
  const push = (...cells: string[]) => lines.push(cells.map(escapeCsv).join(";"));

  push(report.storeName);
  push(report.title);
  push("Período", report.periodLabel);
  push("Generado", report.generatedAtLabel);
  lines.push("");

  push("RESUMEN EJECUTIVO");
  for (const item of report.summary) {
    push(item.label, item.value, item.hint ?? "");
  }

  for (const table of report.tables) {
    lines.push("");
    push(table.title);
    if (table.note) push(table.note);
    push(...table.headers);
    for (const row of table.rows) {
      push(...row.map(cellToCsv));
    }
  }

  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// HTML imprimible / PDF
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cellToHtml(cell: ReportCell): string {
  const type = cell.type ?? "text";
  if (cell.value == null || cell.value === "") return "";
  if (typeof cell.value === "number") {
    if (type === "money") return `$ ${formatMoneyEs(cell.value)}`;
    if (type === "pct") return `${formatPctEs(cell.value)}%`;
    if (type === "int") return formatIntEs(cell.value);
    return escapeHtml(String(cell.value));
  }
  if (type === "date") return escapeHtml(formatDateKeyEs(cell.value));
  return escapeHtml(cell.value);
}

/** Gráfico de barras SVG (facturación por período) para el reporte impreso. */
export function buildChartSvg(chart: ReportChart): string {
  const points = chart.points.filter((p) => Number.isFinite(p.value));
  if (points.length === 0) return '<p class="empty">Sin datos para graficar.</p>';

  const W = 760;
  const H = 260;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 46;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = Math.max(1, ...points.map((p) => p.value));
  const slot = innerW / points.length;
  const barW = Math.max(2, slot * 0.66);

  const bars = points
    .map((p, i) => {
      const h = (p.value / max) * innerH;
      const x = padL + i * slot + (slot - barW) / 2;
      const y = padT + innerH - h;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="#b8956a"><title>${escapeHtml(
        p.label
      )}: $ ${escapeHtml(formatMoneyEs(p.value))}</title></rect>`;
    })
    .join("");

  // Ejes y grilla simples (0%, 50%, 100% del máximo).
  const grid = [0, 0.5, 1]
    .map((f) => {
      const y = padT + innerH - f * innerH;
      const label = Math.round(max * f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e5e7eb" stroke-width="1" />` +
        `<text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#9ca3af">$ ${escapeHtml(
          formatIntEs(label)
        )}</text>`;
    })
    .join("");

  const step = Math.max(1, Math.ceil(points.length / 14));
  const labels = points
    .map((p, i) => {
      if (i % step !== 0 && i !== points.length - 1) return "";
      const x = padL + i * slot + slot / 2;
      return `<text x="${x.toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="9" fill="#6b7280">${escapeHtml(
        p.label
      )}</text>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${escapeHtml(
    chart.title
  )}">${grid}${bars}${labels}</svg>`;
}

/**
 * Documento HTML autónomo, listo para imprimir o "Guardar como PDF".
 * Incluye botón de impresión y auto-impresión al cargar.
 */
export function buildDashboardPrintHtml(report: DashboardReport): string {
  const summaryHtml = report.summary
    .map(
      (s) =>
        `<div class="card"><div class="k">${escapeHtml(s.label)}</div><div class="v">${escapeHtml(
          s.value
        )}</div>${s.hint ? `<div class="h">${escapeHtml(s.hint)}</div>` : ""}</div>`
    )
    .join("");

  const chartHtml = report.chart
    ? `<section class="block"><h2>${escapeHtml(report.chart.title)}</h2>${
        report.chart.note ? `<p class="note">${escapeHtml(report.chart.note)}</p>` : ""
      }${buildChartSvg(report.chart)}</section>`
    : "";

  const tablesHtml = report.tables
    .map(
      (t) => `<section class="block">
        <h2>${escapeHtml(t.title)}</h2>
        ${t.note ? `<p class="note">${escapeHtml(t.note)}</p>` : ""}
        <table>
          <thead><tr>${t.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
          <tbody>${t.rows
            .map((row) => `<tr>${row.map((c) => `<td>${cellToHtml(c)}</td>`).join("")}</tr>`)
            .join("")}</tbody>
        </table>
      </section>`
    )
    .join("");

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(report.title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #1f2937; margin: 0; padding: 24px; background: #fff; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #b8956a; padding-bottom: 12px; margin-bottom: 16px; }
  .store { margin: 0; font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: #8a6d45; }
  h1 { margin: 4px 0 0; font-size: 22px; }
  .meta { text-align: right; font-size: 12px; color: #4b5563; line-height: 1.5; }
  h2 { font-size: 15px; margin: 0 0 4px; }
  .note { font-size: 11px; color: #6b7280; margin: 0 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 12px; }
  .card .k { font-size: 10px; color: #6b7280; text-transform: uppercase; letter-spacing: .04em; }
  .card .v { font-size: 18px; font-weight: 700; margin-top: 3px; }
  .card .h { font-size: 11px; color: #9ca3af; margin-top: 3px; }
  .block { margin-top: 18px; page-break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 5px 6px; text-align: right; }
  th:first-child, td:first-child { text-align: left; }
  thead th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; letter-spacing: .03em; color: #4b5563; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .empty { font-size: 12px; color: #9ca3af; }
  .print-btn { margin: 4px 0 8px; padding: 10px 16px; border: 0; border-radius: 8px; background: #b8956a; color: #fff; font-size: 13px; cursor: pointer; }
  .foot { margin-top: 28px; font-size: 10px; color: #9ca3af; border-top: 1px solid #e5e7eb; padding-top: 8px; }
  @page { size: A4; margin: 14mm; }
  @media print {
    body { padding: 0; }
    .print-btn { display: none; }
    .block { page-break-inside: avoid; }
    .grid { grid-template-columns: repeat(3, 1fr); }
  }
</style>
</head>
<body>
  <header class="head">
    <div>
      <p class="store">${escapeHtml(report.storeName)}</p>
      <h1>${escapeHtml(report.title)}</h1>
    </div>
    <div class="meta">
      <div>Período: <strong>${escapeHtml(report.periodLabel)}</strong></div>
      <div>Generado: ${escapeHtml(report.generatedAtLabel)}</div>
    </div>
  </header>
  <button class="print-btn" onclick="window.print()">Imprimir / Guardar como PDF</button>
  <section class="block">
    <h2>Resumen ejecutivo</h2>
    <div class="grid">${summaryHtml}</div>
  </section>
  ${chartHtml}
  ${tablesHtml}
  <footer class="foot">${escapeHtml(
    report.storeName
  )} · Reporte generado automáticamente desde el panel de administración.</footer>
  <script>
    window.addEventListener("load", function () {
      setTimeout(function () { try { window.print(); } catch (e) {} }, 350);
    });
  </script>
</body>
</html>`;
}
