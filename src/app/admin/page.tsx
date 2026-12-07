"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useToast } from "@/context/ToastContext";
import { dbProducts } from "@/lib/db";
import { useCatalogSync } from "@/hooks/useCatalogSync";
import { formatPrice } from "@/config/site";
import { useAuth } from "@/context/AuthContext";
import type { PaymentMethod } from "@/types/domain";

// ---------------------------------------------------------------------------
// Zona horaria Argentina (UTC-3, sin DST desde 2009)
// ---------------------------------------------------------------------------
const TZ = "America/Argentina/Buenos_Aires";

function argDateKey(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
}

function addDays(key: string, n: number): string {
  const d = new Date(key + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function addMonths(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7) + "-01";
}

function startOfDayArt(key: string): string {
  return `${key}T03:00:00.000Z`; // 00:00 ART = 03:00 UTC
}

function endOfDayArt(key: string): string {
  return `${addDays(key, 1)}T02:59:59.999Z`;
}

function mondayOf(key: string): string {
  const d = new Date(key + "T12:00:00Z");
  const day = d.getUTCDay(); // 0=dom
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

/** Rango del período para filtros por día/mes/año de las secciones individuales. */
function rangeForPeriod(period: "day" | "month" | "year"): { from: string; to: string; label: string } {
  if (period === "day") return computeRange("today", "", "");
  if (period === "month") return computeRange("thisMonth", "", "");
  return computeRange("thisYear", "", "");
}

const MONTH_LABELS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

const YEAR_MIN = 2026;
const YEAR_MAX = 2036;
const YEAR_OPTIONS = Array.from({ length: YEAR_MAX - YEAR_MIN + 1 }, (_, i) => YEAR_MIN + i);
const MONTH_OPTIONS = MONTH_LABELS.map((label, i) => ({ value: i + 1, label }));

/** Rango exacto de un mes real (`lastOfMonth` respeta años bisiestos). */
function rangeForYearMonth(year: number, month: number): { from: string; to: string; label: string } {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const last = lastOfMonth(first);
  return {
    from: startOfDayArt(first),
    to: endOfDayArt(last),
    label: `${MONTH_LABELS[month - 1]} ${year}`,
  };
}

/** Etiqueta corta y legible según el bucket: día/semana → DD/MM, mes → MM/AAAA, año → AAAA. */
function bucketLabel(key: string): string {
  const parts = key.split("-");
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[1]}/${parts[0]}`;
  return `${parts[2]}/${parts[1]}`;
}

function firstOfMonth(key: string): string {
  return key.slice(0, 7) + "-01";
}

function lastOfMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

type PeriodPreset =
  | "today" | "yesterday" | "7d" | "30d" | "thisWeek" | "lastWeek"
  | "thisMonth" | "lastMonth" | "3m" | "6m" | "thisYear" | "lastYear" | "custom";

const PRESET_LABELS: Record<PeriodPreset, string> = {
  today: "Hoy",
  yesterday: "Ayer",
  "7d": "Últimos 7 días",
  "30d": "Últimos 30 días",
  thisWeek: "Esta semana",
  lastWeek: "Semana anterior",
  thisMonth: "Este mes",
  lastMonth: "Mes anterior",
  "3m": "Últimos 3 meses",
  "6m": "Últimos 6 meses",
  thisYear: "Este año",
  lastYear: "Año anterior",
  custom: "Personalizado",
};

function computeRange(preset: PeriodPreset, customFrom: string, customTo: string): { from: string; to: string; label: string } {
  const today = argDateKey();
  switch (preset) {
    case "today":
      return { from: startOfDayArt(today), to: endOfDayArt(today), label: "Hoy" };
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: startOfDayArt(y), to: endOfDayArt(y), label: "Ayer" };
    }
    case "7d": {
      const from = addDays(today, -6);
      return { from: startOfDayArt(from), to: endOfDayArt(today), label: "Últimos 7 días" };
    }
    case "30d": {
      const from = addDays(today, -29);
      return { from: startOfDayArt(from), to: endOfDayArt(today), label: "Últimos 30 días" };
    }
    case "thisWeek": {
      const mon = mondayOf(today);
      return { from: startOfDayArt(mon), to: endOfDayArt(today), label: "Esta semana" };
    }
    case "lastWeek": {
      const thisMon = mondayOf(today);
      const lastMon = addDays(thisMon, -7);
      const lastSun = addDays(thisMon, -1);
      return { from: startOfDayArt(lastMon), to: endOfDayArt(lastSun), label: "Semana anterior" };
    }
    case "thisMonth": {
      const first = firstOfMonth(today);
      return { from: startOfDayArt(first), to: endOfDayArt(today), label: "Este mes" };
    }
    case "lastMonth": {
      const firstThis = firstOfMonth(today);
      const firstLast = addMonths(firstThis, -1).slice(0, 10);
      const lastLast = lastOfMonth(firstLast);
      return { from: startOfDayArt(firstLast), to: endOfDayArt(lastLast), label: "Mes anterior" };
    }
    case "3m": {
      const from = addMonths(today, -3).slice(0, 10);
      return { from: startOfDayArt(from), to: endOfDayArt(today), label: "Últimos 3 meses" };
    }
    case "6m": {
      const from = addMonths(today, -6).slice(0, 10);
      return { from: startOfDayArt(from), to: endOfDayArt(today), label: "Últimos 6 meses" };
    }
    case "thisYear": {
      const first = `${today.slice(0, 4)}-01-01`;
      return { from: startOfDayArt(first), to: endOfDayArt(today), label: "Este año" };
    }
    case "lastYear": {
      const y = Number(today.slice(0, 4)) - 1;
      return { from: startOfDayArt(`${y}-01-01`), to: endOfDayArt(`${y}-12-31`), label: "Año anterior" };
    }
    case "custom": {
      if (!customFrom || !customTo) return { from: startOfDayArt(today), to: endOfDayArt(today), label: "Personalizado" };
      return { from: startOfDayArt(customFrom), to: endOfDayArt(customTo), label: `${customFrom} → ${customTo}` };
    }
  }
}

interface Kpis {
  totalOrders: number;
  pendingPayment: number;
  paidOrders: number;
  cancelledOrders: number;
  totalRevenue: number;
  collectedRevenue: number;
  pendingCollection: number;
  averageTicket: number;
  pendingDispatch: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  comparison: { revenueChange: number; ordersChange: number; ticketChange: number };
}

interface SeriesPoint { key: string; revenue: number; orders: number; prevRevenue: number; prevOrders: number; }

interface MonthlyRow {
  month: string;
  orders: number;
  ordersValid: number;
  revenue: number;
  collected: number;
  pendingCollection: number;
  averageTicket: number;
  change: number | null;
  hasPrevious: boolean;
}

interface ProductRank { productId: string; name: string; brandName: string; imageUrl: string | null; unitsSold: number; orderCount: number; revenue: number; share: number; }

interface PaymentRow { method: string; count: number; collected: number; share: number; }

interface SalesByDayRow { day: number; date: string; weekday: string; orders: number; revenue: number; }

interface CommercialSummary {
  revenue: number;
  prevRevenue: number;
  revenueChange: number | null;
  orders: number;
  prevOrders: number;
  ordersChange: number | null;
  averageTicket: number;
  prevAverageTicket: number;
  ticketChange: number | null;
  unitsSold: number;
  prevUnitsSold: number;
  unitsChange: number | null;
  bestDay: string | null;
  bestDayRevenue: number;
  bestDayOrders: number;
}

interface ActivityItem { id: string; order_id: string; actor: string; event_type: string; field: string | null; old_value: string | null; new_value: string | null; metadata: any; created_at: string; orderNumber: string | null; customerName: string | null; }

interface Alerts {
  pendingPayment: any[];
  paidNotDispatched: any[];
  noTracking: any[];
  shippingProblems: any[];
  lowStock: any[];
  outOfStock: any[];
  lowStockThreshold: number;
}

interface Profitability {
  revenue: number;
  shippingRevenue: number;
  cost: number;
  grossProfit: number;
  margin: number;
  hasCostData: boolean;
  incomplete: boolean;
  ordersTotal: number;
  ordersWithCost: number;
  ordersWithoutCost: number;
  coveragePct: number;
  unitsCostUnknown: number;
}

export default function AdminDashboard() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [products, setProducts] = useState<any[]>([]);
  useCatalogSync(() => setProducts(dbProducts.getAll()));

  const [preset, setPreset] = useState<PeriodPreset>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [granularity, setGranularity] = useState<"day" | "week" | "month" | "year">("day");
  const [chartType, setChartType] = useState<"bar" | "line">("bar");
  const [year, setYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  // Año+mes actual (ART). Se actualiza al cambiar de mes/año automáticamente.
  const [monthlyMonth, setMonthlyMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);

  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [series, setSeries] = useState<SeriesPoint[]>([]);
  const [monthly, setMonthly] = useState<{ rows: MonthlyRow[]; bestMonth: string | null; totalRevenue: number; growthVsPrevYear: number | null } | null>(null);
  const [productsRank, setProductsRank] = useState<{ top: ProductRank[]; least: ProductRank[]; noSales: string[]; topRevenue: ProductRank[]; all: ProductRank[] } | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [salesByDay, setSalesByDay] = useState<SalesByDayRow[]>([]);
  const [commercialSummary, setCommercialSummary] = useState<CommercialSummary | null>(null);
  // Filtros por sección (independientes del período global del dashboard).
  const [rankingYear, setRankingYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [rankingMonth, setRankingMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [paymentPeriod, setPaymentPeriod] = useState<"day" | "month" | "year">("month");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [paymentDateFrom, setPaymentDateFrom] = useState<Date | null>(null);
  const [paymentDateTo, setPaymentDateTo] = useState<Date | null>(null);
  const [weekdayYear, setWeekdayYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [weekdayMonth, setWeekdayMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [profitabilityPeriod, setProfitabilityPeriod] = useState<"month" | "year">("month");
  const [profitabilityYear, setProfitabilityYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [profitabilityMonth, setProfitabilityMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [profitability, setProfitability] = useState<Profitability | null>(null);
  const [loading, setLoading] = useState(true);

  const range = useMemo(() => computeRange(preset, customFrom, customTo), [preset, customFrom, customTo]);
  const rankingRange = useMemo(() => rangeForYearMonth(rankingYear, rankingMonth), [rankingYear, rankingMonth]);
  const paymentRange = useMemo(() => rangeForPeriod(paymentPeriod), [paymentPeriod]);
  const weekdayRange = useMemo(() => rangeForYearMonth(weekdayYear, weekdayMonth), [weekdayYear, weekdayMonth]);
  const profitabilityRange = useMemo(() => {
    if (profitabilityPeriod === "year") {
      const y = profitabilityYear;
      return { from: startOfDayArt(`${y}-01-01`), to: endOfDayArt(`${y}-12-31`), label: `Año ${y}` };
    }
    return rangeForYearMonth(profitabilityYear, profitabilityMonth);
  }, [profitabilityPeriod, profitabilityYear, profitabilityMonth]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = (extra = "") => `/api/admin/dashboard?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}${extra}`;
      // Agregar filtros de método de pago
      const paymentExtra = [
        `&paymentMethod=${paymentMethod ?? ""}`,
        `&paymentGranularity=${paymentPeriod ?? "month"}`,
        paymentDateFrom && `&paymentDateFrom=${argDateKey(paymentDateFrom)}`,
        paymentDateTo && `&paymentDateTo=${argDateKey(paymentDateTo)}`,
      ].filter(Boolean).join("");
      const [k, s, p, pay, wd, act, al, prof, cs] = await Promise.all([
        fetch(qs()).then((r) => r.json()),
        fetch(qs(`&granularity=${granularity}`) + "&section=series").then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=products&from=${encodeURIComponent(rankingRange.from)}&to=${encodeURIComponent(rankingRange.to)}`).then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=payments&from=${encodeURIComponent(paymentRange.from)}&to=${encodeURIComponent(paymentRange.to)}${paymentExtra}`).then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=salesByDay&from=${encodeURIComponent(weekdayRange.from)}&to=${encodeURIComponent(weekdayRange.to)}`).then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=activity`).then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=alerts`).then((r) => r.json()),
        fetch(`/api/admin/dashboard?section=profitability&from=${encodeURIComponent(profitabilityRange.from)}&to=${encodeURIComponent(profitabilityRange.to)}`).then((r) => r.json()),
        fetch(qs("&section=commercialSummary")).then((r) => r.json()),
      ]);
      if (k.ok) setKpis(k);
      if (s.ok) setSeries(s.data);
      if (p.ok) setProductsRank(p);
      if (pay.ok) setPayments(pay.data);
      if (wd.ok) setSalesByDay(wd.data);
      if (act.ok) setActivity(act.data);
      if (al.ok) setAlerts(al);
      if (prof.ok) setProfitability(prof);
      if (cs.ok) setCommercialSummary(cs);

      // monthly
      const mRes = await fetch(`/api/admin/dashboard?section=monthly&year=${year}`);
      const m = await mRes.json();
      if (m.ok) setMonthly(m);
    } catch {
      showToast("No se pudieron cargar las métricas", "error");
    } finally {
      setLoading(false);
    }
  }, [range, granularity, year, rankingRange, paymentRange, weekdayRange, profitabilityRange, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  // auto granularity suggestion
  useEffect(() => {
    const days = (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400000;
    if (days <= 31) setGranularity("day");
    else if (days <= 90) setGranularity("week");
    else if (days <= 365) setGranularity("month");
    else setGranularity("year");
  }, [range]);

  const maxSeries = Math.max(1, ...series.map((s) => Math.max(s.revenue, s.prevRevenue)));

  const exportCsv = () => {
    const rows = [
      ["Fecha", "Ingresos", "Pedidos", "Ingresos período anterior", "Pedidos período anterior"],
      ...series.map((s) => [s.key, s.revenue, s.orders, s.prevRevenue, s.prevOrders]),
    ];
    const csv = rows.map((r) => r.join(";")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dashboard-${range.label.replace(/\s/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-sm text-gray-500 mt-1">Resumen comercial de Aventus Perfumería · {range.label}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            value={preset}
            onChange={(e) => setPreset(e.target.value as PeriodPreset)}
          >
            {Object.entries(PRESET_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {preset === "custom" && (
            <>
              <input type="date" className="px-3 py-2 border border-gray-300 rounded-lg text-sm" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              <input type="date" className="px-3 py-2 border border-gray-300 rounded-lg text-sm" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </>
          )}
          <button onClick={load} className="px-3 py-2 text-sm bg-gold-600 text-white rounded-lg hover:bg-gold-700">
            Actualizar
          </button>
          <button onClick={exportCsv} className="px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50">
            Exportar CSV
          </button>
        </div>
      </div>

      {loading && !kpis && (
        <p className="text-sm text-gray-500 mb-6">Cargando métricas...</p>
      )}

      {/* KPIs */}
      {kpis && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
          <KpiCard title="Facturación" value={formatPrice(kpis.totalRevenue)} change={kpis.comparison.revenueChange} />
          <KpiCard title="Cobrado" value={formatPrice(kpis.collectedRevenue)} sub={`${kpis.paidOrders} pagados`} />
          <KpiCard title="Pend. cobro" value={formatPrice(kpis.pendingCollection)} sub={`${kpis.pendingPayment} pedidos`} />
          <KpiCard title="Pedidos" value={kpis.totalOrders} sub={`${kpis.cancelledOrders} cancelados`} change={kpis.comparison.ordersChange} />
          <KpiCard title="Ticket prom." value={formatPrice(kpis.averageTicket)} change={kpis.comparison.ticketChange} />
          <KpiCard title="Pend. despacho" value={kpis.pendingDispatch} sub={`${kpis.lowStockProducts} productos con stock bajo`} />
        </div>
      )}

      {/* Alertas */}
      {alerts && (alerts.pendingPayment.length || alerts.paidNotDispatched.length || alerts.noTracking.length || alerts.shippingProblems.length || alerts.outOfStock.length || alerts.lowStock.length) ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6">
          <h3 className="font-semibold text-amber-900 mb-2">Alertas y tareas pendientes</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
            {alerts.pendingPayment.length > 0 && <AlertLink href="/admin/pedidos?alert=pendingPayment" label={`${alerts.pendingPayment.length} pedidos pendientes de pago`} />}
            {alerts.paidNotDispatched.length > 0 && <AlertLink href="/admin/pedidos?alert=paidNotDispatched" label={`${alerts.paidNotDispatched.length} pagados sin despachar`} />}
            {alerts.noTracking.length > 0 && <AlertLink href="/admin/pedidos?alert=noTracking" label={`${alerts.noTracking.length} despachados sin tracking`} />}
            {alerts.shippingProblems.length > 0 && <AlertLink href="/admin/pedidos?alert=shippingProblems" label={`${alerts.shippingProblems.length} problemas de envío`} />}
            {alerts.outOfStock.length > 0 && <AlertLink href="/admin/productos?stock=out" label={`${alerts.outOfStock.length} productos sin stock`} />}
            {alerts.lowStock.length > 0 && <AlertLink href="/admin/productos?stock=low" label={`${alerts.lowStock.length} productos con stock bajo`} />}
          </div>
        </div>
      ) : null}

      {/* Evolución de ventas */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Evolución de ventas</h3>
          <div className="flex items-center gap-2">
            <select className="px-2 py-1 border border-gray-300 rounded text-sm" value={granularity} onChange={(e) => setGranularity(e.target.value as any)}>
              <option value="day">Diaria</option>
              <option value="week">Semanal</option>
              <option value="month">Mensual</option>
              <option value="year">Anual</option>
            </select>
            <button onClick={() => setChartType("bar")} className={`px-2 py-1 text-xs rounded ${chartType === "bar" ? "bg-gold-600 text-white" : "border border-gray-300"}`}>Barras</button>
            <button onClick={() => setChartType("line")} className={`px-2 py-1 text-xs rounded ${chartType === "line" ? "bg-gold-600 text-white" : "border border-gray-300"}`}>Línea</button>
          </div>
        </div>
        {series.length === 0 ||
        series.every((s) => s.revenue === 0 && s.prevRevenue === 0) ? (
          <p className="text-sm text-gray-500 text-center py-8">Sin datos en el período.</p>
        ) : chartType === "bar" ? (
          <div className="overflow-x-auto">
            <div className="flex items-end gap-1 h-48 min-w-[300px]">
              {series.map((s, i) => (
                <div key={i} className="flex-1 flex flex-col items-center justify-end h-full min-w-[8px]">
                  <div
                    className={`w-full rounded-t ${s.revenue > 0 ? "bg-gold-500" : "bg-gray-100"}`}
                    style={{ height: `${Math.max(2, (s.revenue / maxSeries) * 100)}%` }}
                    title={`${s.key}: ${formatPrice(s.revenue)} · ${s.orders} pedido(s)`}
                  />
                  <span className="text-[9px] text-gray-400 mt-1 truncate w-full text-center">{bucketLabel(s.key)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg
              viewBox="0 0 100 40"
              preserveAspectRatio="none"
              className="w-full h-48 min-w-[300px]"
              role="img"
              aria-label="Evolución de ventas"
            >
              {/* Línea período anterior (gris, discontinua) */}
              <polyline
                fill="none"
                stroke="#d1d5db"
                strokeWidth="0.8"
                strokeDasharray="2,2"
                points={series
                  .map((s, i) => {
                    const x = series.length > 1 ? (i / (series.length - 1)) * 100 : 50;
                    const y = 40 - (s.prevRevenue / maxSeries) * 40;
                    return `${x},${Math.max(0, Math.min(40, y))}`;
                  })
                  .join(" ")}
              />
              {/* Línea período actual (dorada) */}
              <polyline
                fill="none"
                stroke="#b8956a"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={series
                  .map((s, i) => {
                    const x = series.length > 1 ? (i / (series.length - 1)) * 100 : 50;
                    const y = 40 - (s.revenue / maxSeries) * 40;
                    return `${x},${Math.max(0, Math.min(40, y))}`;
                  })
                  .join(" ")}
              />
              {series.map((s, i) => {
                const x = series.length > 1 ? (i / (series.length - 1)) * 100 : 50;
                const y = 40 - (s.revenue / maxSeries) * 40;
                return (
                  <circle
                    key={i}
                    cx={x}
                    cy={Math.max(0, Math.min(40, y))}
                    r="1"
                    fill="#b8956a"
                  >
                    <title>{`${s.key}: ${formatPrice(s.revenue)} · ${s.orders} pedido(s)`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="flex justify-between text-[9px] text-gray-400 mt-1">
              {series.length > 0 && (
                <>
                  <span>{bucketLabel(series[0].key)}</span>
                  {series.length > 2 && <span>{bucketLabel(series[Math.floor(series.length / 2)].key)}</span>}
                  <span>{bucketLabel(series[series.length - 1].key)}</span>
                </>
              )}
            </div>
          </div>
        )}
        <p className="text-xs text-gray-400 mt-3">
          Comparado con el período anterior equivalente.
        </p>
      </div>

      {/* Rendimiento mensual */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Rendimiento mensual</h3>
          <div className="flex items-center gap-2 text-sm">
            <select className="px-2 py-1 border border-gray-300 rounded text-sm" value={monthlyMonth} onChange={(e) => setMonthlyMonth(Number(e.target.value))} aria-label="Mes">
              {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
            </select>
            <select className="px-2 py-1 border border-gray-300 rounded text-sm" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Año">
              {YEAR_OPTIONS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
          </div>
        </div>
        {monthly && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 text-sm">
              <div><p className="text-xs text-gray-500">Mejor mes</p><p className="font-semibold">{monthly.bestMonth ? bucketLabel(monthly.bestMonth) : "-"}</p></div>
              <div><p className="text-xs text-gray-500">Total año</p><p className="font-semibold">{formatPrice(monthly.totalRevenue)}</p></div>
              <div>
                <p className="text-xs text-gray-500">Crecimiento vs año anterior</p>
                <p className={`font-semibold ${monthly.growthVsPrevYear == null ? "text-gray-500" : monthly.growthVsPrevYear >= 0 ? "text-green-600" : "text-red-600"}`}>
                  {monthly.growthVsPrevYear == null ? "s/d" : `${monthly.growthVsPrevYear.toFixed(1)}%`}
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs text-gray-500">Mes</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Pedidos</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Facturación</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Cobrado</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Pend. cobro</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Ticket prom.</th>
                    <th className="px-3 py-2 text-right text-xs text-gray-500">Var %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {monthly.rows.map((r) => (
                    <tr key={r.month} className={r.revenue > 0 || r.orders > 0 ? "" : "text-gray-400"}>
                      <td className="px-3 py-2">{bucketLabel(r.month)}</td>
                      <td className="px-3 py-2 text-right" title={`${r.ordersValid} válidos`}>{r.orders}</td>
                      <td className="px-3 py-2 text-right">{formatPrice(r.revenue)}</td>
                      <td className="px-3 py-2 text-right">{formatPrice(r.collected)}</td>
                      <td className="px-3 py-2 text-right text-amber-600">{formatPrice(r.pendingCollection)}</td>
                      <td className="px-3 py-2 text-right">{formatPrice(r.averageTicket)}</td>
                      <td className={`px-3 py-2 text-right ${r.change == null ? "text-gray-400" : r.change >= 0 ? "text-green-600" : "text-red-600"}`}>
                        {r.change == null ? "s/d" : `${r.change.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Leyenda: qué significa cada indicador y cómo se calcula. */}
            <div className="mt-4 space-y-1 text-xs text-gray-500 leading-relaxed">
              <p><span className="font-medium">Pedidos</span>: cantidad total de pedidos registrados durante el período, independientemente de su estado. No se cuenta dos veces el mismo pedido. (`ordersValid` = no cancelados, no expirados, no rechazados, no reembolsados.)</p>
              <p><span className="font-medium">Facturación</span>: importe total de ventas válidas; se excluyen pedidos cancelados (y expirados/rechazados/reembolsados). No se mezcla con dinero cobrado.</p>
              <p><span className="font-medium">Cobrado</span>: importe efectivamente recibido por pagos confirmados (`payment_status=&apos;paid&apos;`, `payment_amount_paid_cents` si existe). No se incluyen pagos pendientes ni rechazados.</p>
              <p><span className="font-medium">Pendiente de cobro</span>: importe correspondiente a pedidos válidos con pago pendiente de confirmación.</p>
              <p><span className="font-medium">Ticket promedio</span>: valor promedio de pedidos válidos = facturación ÷ cantidad de pedidos válidos; evita división por cero.</p>
              <p><span className="font-medium">VAR (%)</span>: variación porcentual de la facturación respecto al período anterior equivalente. Ej: septiembre 2026 vs septiembre 2025. Si no hay datos en el período anterior, muestra <span className="font-medium">s/d</span>, no inventa un porcentaje.</p>
            </div>
          </>
        )}
      </div>

      {/* Productos más / menos vendidos */}
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-gray-500">Ranking por mes</span>
        <select className="px-2 py-1 border border-gray-300 rounded" value={rankingMonth} onChange={(e) => setRankingMonth(Number(e.target.value))} aria-label="Mes ranking">
          {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
        </select>
        <select className="px-2 py-1 border border-gray-300 rounded" value={rankingYear} onChange={(e) => setRankingYear(Number(e.target.value))} aria-label="Año ranking">
          {YEAR_OPTIONS.map((y) => (<option key={y} value={y}>{y}</option>))}
        </select>
        {productsRank && productsRank.noSales.length > 0 && (
          <span className="text-gray-400">{productsRank.noSales.length} sin ventas</span>
        )}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <ProductsRankCard
          title="Productos más vendidos"
          rows={productsRank?.top ?? []}
          emptyText="Sin ventas en el período."
          variant="top"
        />
        <ProductsRankCard
          title="Productos menos vendidos"
          rows={productsRank?.least ?? []}
          emptyText="Sin productos en el período."
          variant="least"
        />
      </div>

      {/* Métodos de pago */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">Métodos de pago (cobrados)</h3>
        <label className="flex items-center gap-1 text-xs mb-3">
          Período
          <select className="px-2 py-1 border border-gray-300 rounded" value={paymentPeriod} onChange={(e) => setPaymentPeriod(e.target.value as "day" | "month" | "year")}>
            <option value="day">Día</option>
            <option value="month">Mes</option>
            <option value="year">Año</option>
          </select>
        </label>
        {payments.length === 0 ? (
          <p className="text-sm text-gray-500">Sin pagos confirmados.</p>
        ) : (
          <div className="space-y-3">
            {payments.map((p) => (
              <div key={p.method} className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-900 capitalize">{p.method.replace("_", " ")}</p>
                  <p className="text-xs text-gray-500">{p.count} operaciones</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium">{formatPrice(p.collected)}</p>
                  <p className="text-xs text-gray-400">{p.share.toFixed(1)}%</p>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-[10px] text-gray-400 mt-3">Método · operaciones · importe total cobrado · % sobre total cobrado. Sólo pagos confirmados. Métodos sin operaciones no se muestran; nuevos métodos se incluyen sin cambiar el dashboard.</p>
      </div>

      {/* Ventas por día (no resumen semanal) */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">Ventas por día</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs mb-3">
          <select className="px-2 py-1 border border-gray-300 rounded" value={weekdayMonth} onChange={(e) => setWeekdayMonth(Number(e.target.value))} aria-label="Mes">
            {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
          </select>
          <select className="px-2 py-1 border border-gray-300 rounded" value={weekdayYear} onChange={(e) => setWeekdayYear(Number(e.target.value))} aria-label="Año">
            {YEAR_OPTIONS.map((y) => (<option key={y} value={y}>{y}</option>))}
          </select>
        </div>
        {salesByDay.length === 0 ? (
          <p className="text-sm text-gray-500">Sin días en el período.</p>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-right text-xs text-gray-500">Día</th>
                  <th className="px-3 py-2 text-left text-xs text-gray-500">Fecha</th>
                  <th className="px-3 py-2 text-left text-xs text-gray-500">Semana</th>
                  <th className="px-3 py-2 text-right text-xs text-gray-500">Pedidos</th>
                  <th className="px-3 py-2 text-right text-xs text-gray-500">Facturación</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {salesByDay.map((d) => (
                  <tr key={d.date} className={d.orders > 0 ? "" : "text-gray-400"}>
                    <td className="px-3 py-2 text-right">{d.day}</td>
                    <td className="px-3 py-2">{d.date}</td>
                    <td className="px-3 py-2">{d.weekday}</td>
                    <td className="px-3 py-2 text-right">{d.orders}</td>
                    <td className="px-3 py-2 text-right">{formatPrice(d.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[10px] text-gray-400 mt-3">Días reales del mes, cronológicos. Años bisiestos incluidos. Sin ventas = 0, no valores ficticios. Pedidos válidos. Fecha = creación de la venta en hora argentina.</p>
      </div>

      {/* Resumen de rendimiento comercial */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">Resumen de rendimiento comercial</h3>
        {!commercialSummary ? (
          <p className="text-sm text-gray-500">Cargando...</p>
        ) : (
          <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 text-sm">
            <div>
              <p className="text-xs text-gray-500">Facturación</p>
              <p className="font-semibold">{formatPrice(commercialSummary.revenue)}</p>
              <p className="text-[10px] text-gray-400">{fmtPct(commercialSummary.revenueChange)} vs ant.</p>
              <p className="text-[10px] text-gray-400 mt-1">Suma de los totales de los pedidos válidos del período (sin cancelados, expirados, rechazados ni reembolsados). El % compara contra el período anterior de igual duración.</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Pedidos</p>
              <p className="font-semibold">{commercialSummary.orders}</p>
              <p className="text-[10px] text-gray-400">{fmtPct(commercialSummary.ordersChange)} vs ant.</p>
              <p className="text-[10px] text-gray-400 mt-1">Cantidad de pedidos válidos creados en el período. El % compara contra el período anterior de igual duración.</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Ticket promedio</p>
              <p className="font-semibold">{formatPrice(commercialSummary.averageTicket)}</p>
              <p className="text-[10px] text-gray-400">{fmtPct(commercialSummary.ticketChange)} vs ant.</p>
              <p className="text-[10px] text-gray-400 mt-1">Facturación dividida entre pedidos válidos: lo que gana en promedio cada pedido. El % compara contra el período anterior de igual duración.</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Unidades vendidas</p>
              <p className="font-semibold">{commercialSummary.unitsSold}</p>
              <p className="text-[10px] text-gray-400">{fmtPct(commercialSummary.unitsChange)} vs ant.</p>
              <p className="text-[10px] text-gray-400 mt-1">Suma de las cantidades de todos los productos de los pedidos válidos del período. El % compara contra el período anterior de igual duración.</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Mejor día</p>
              <p className="font-semibold">{commercialSummary.bestDay ?? "-"}</p>
              <p className="text-[10px] text-gray-400">{formatPrice(commercialSummary.bestDayRevenue)} · {commercialSummary.bestDayOrders} ped.</p>
              <p className="text-[10px] text-gray-400 mt-1">Día con mayor facturación del período, con su importe y los pedidos de ese día. Sin comparación: es un día concreto, no un promedio.</p>
            </div>
          </div>
          <p className="text-[10px] text-gray-400 mt-3">Las fechas se agrupan en hora argentina (UTC-3). &ldquo;vs ant.&rdquo; = variación respecto del período inmediatamente anterior de la misma duración; si no hay datos previos muestra &ldquo;s/d&rdquo;.</p>
          </>
        )}
      </div>

      {/* Actividad reciente */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Actividad reciente</h3>
        {activity.length === 0 ? (
          <p className="text-sm text-gray-500">Sin actividad reciente.</p>
        ) : (
          <div className="space-y-2">
            {activity.map((a) => (
              <div key={a.id} className="flex items-center justify-between text-sm border-b border-gray-100 pb-2">
                <div>
                  <span className="font-medium text-gray-900">{a.event_type}</span>
                  {a.orderNumber && <span className="text-gray-500"> · {a.orderNumber}</span>}
                  {a.customerName && <span className="text-gray-400"> · {a.customerName}</span>}
                </div>
                <span className="text-xs text-gray-400">{new Date(a.created_at).toLocaleString("es-AR")}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rentabilidad */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Rentabilidad</h3>
          <div className="flex items-center gap-2 text-xs">
            <select className="px-2 py-1 border border-gray-300 rounded" value={profitabilityPeriod} onChange={(e) => setProfitabilityPeriod(e.target.value as "month" | "year")}>
              <option value="month">Mes</option>
              <option value="year">Año</option>
            </select>
            {profitabilityPeriod === "month" && (
              <select className="px-2 py-1 border border-gray-300 rounded" value={profitabilityMonth} onChange={(e) => setProfitabilityMonth(Number(e.target.value))}>
                {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
              </select>
            )}
            <select className="px-2 py-1 border border-gray-300 rounded" value={profitabilityYear} onChange={(e) => setProfitabilityYear(Number(e.target.value))}>
              {YEAR_OPTIONS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
          </div>
        </div>
        {!profitability ? (
          <p className="text-sm text-gray-500">Cargando...</p>
        ) : !profitability.hasCostData ? (
          <p className="text-sm text-gray-500">
            No hay pedidos válidos del período con costo de adquisición completo.
            Cargá el costo en cada producto (Administración → Productos → Costo) y
            asegurate de que los pedidos nuevos lo guarden; los pedidos sin
            snapshot histórico de costo quedan fuera del cálculo. No se inventan valores.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              <div>
                <p className="text-xs text-gray-500">Ventas de productos</p>
                <p className="text-xl font-bold text-gray-900">{formatPrice(profitability.revenue)}</p>
                <p className="text-[10px] text-gray-400">sin envío · pedidos válidos</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Costo mercadería</p>
                <p className="text-xl font-bold text-gray-900">{formatPrice(profitability.cost)}</p>
                <p className="text-[10px] text-gray-400">costo histórico por venta</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Ganancia bruta</p>
                <p className={`text-xl font-bold ${profitability.grossProfit >= 0 ? "text-green-600" : "text-red-600"}`}>
                  {formatPrice(profitability.grossProfit)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Margen bruto</p>
                <p className={`text-xl font-bold ${profitability.margin >= 0 ? "text-green-600" : "text-red-600"}`}>
                  {profitability.margin.toFixed(1)}%
                </p>
              </div>
            </div>
            {profitability.incomplete && (
              <p className="text-xs text-amber-700 mb-2">
                ⚠ Rentabilidad incompleta: {profitability.ordersWithoutCost} pedido(s) válido(s)
                sin costo histórico completo ({profitability.unitsCostUnknown} unidad(es) con costo
                desconocido). No se asume costo 0; se excluyen de ventas y costo.
              </p>
            )}
            <p className="text-xs text-gray-400">
              Basado en {profitability.ordersWithCost} de {profitability.ordersTotal} pedido(s)
              válido(s) con costo completo ({profitability.coveragePct.toFixed(0)}%).
              {profitability.shippingRevenue > 0
                ? ` Envío cobrado: ${formatPrice(profitability.shippingRevenue)} (no incluido en el margen).`
                : ""}
            </p>
            <p className="text-[10px] text-gray-400 mt-1">
              <span className="font-medium">Ganancia bruta</span> = facturación − costo de adquisición histórico. No es ganancia neta: no se descuentan gastos operativos, impuestos ni comisiones (no hay datos registrados).
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function fmtPct(v: number | null): string {
  if (v == null) return "s/d";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function ProductsRankCard({
  title,
  rows,
  emptyText,
  variant,
}: {
  title: string;
  rows: ProductRank[];
  emptyText: string;
  variant: "top" | "least";
}) {
  const isLeast = variant === "least";
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
      <h3 className="text-lg font-semibold text-gray-900 mb-1">{title}</h3>
      <p className="text-[10px] text-gray-400 mb-3">
        {isLeast
          ? "Hasta 10 productos · de menor a mayor unidades vendidas · incluye los que no vendieron nada (0 u.)."
          : "Hasta 10 productos · de mayor a menor unidades vendidas · sólo productos con ventas."}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">{emptyText}</p>
      ) : (
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {rows.map((p, i) => (
            <div key={p.productId} className="flex items-center gap-3">
              <span className="text-xs text-gray-400 w-5">{i + 1}</span>
              <div className="relative w-10 h-12 bg-gray-100 flex-shrink-0 overflow-hidden">
                {p.imageUrl && <Image src={p.imageUrl} alt={p.name} fill className="object-cover" sizes="40px" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{p.name}</p>
                <p className="text-xs text-gray-500">
                  {p.brandName ? `${p.brandName} · ` : ""}
                  {p.unitsSold} u. · {p.orderCount} pedidos{p.unitsSold === 0 ? " · sin ventas" : ""}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-medium">{formatPrice(p.revenue)}</p>
                <p className="text-xs text-gray-400">{p.share.toFixed(1)}%</p>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4 pt-3 border-t border-gray-100 text-[10px] text-gray-400 space-y-1">
        <p>
          <span className="font-medium text-gray-500">Qué hace:</span>{" "}
          {isLeast
            ? "ordena todos los productos activos por unidades vendidas de menor a mayor y muestra los 10 primeros, es decir los que menos vendieron en el período elegido."
            : "ordena los productos con ventas por unidades vendidas de mayor a menor y muestra los 10 primeros, es decir los que más vendieron en el período elegido."}
        </p>
        <p>
          <span className="font-medium text-gray-500">Cada fila muestra:</span> el puesto en el ranking, la
          foto del producto, el nombre y la marca; luego{" "}
          <span className="font-medium text-gray-500">unidades vendidas</span> (total de botellas vendidas
          del producto en el período),{" "}
          <span className="font-medium text-gray-500">pedidos</span> (en cuántos pedidos distintos
          apareció) y, a la derecha,{" "}
          <span className="font-medium text-gray-500">importe total</span> = plata que facturó ese producto
          (precio × unidades, sin envío).
        </p>
        <p>
          <span className="font-medium text-gray-500">El % de abajo del importe</span> es la{" "}
          <span className="font-medium text-gray-500">participación</span>: qué porcentaje de la facturación
          total del período representó ese producto. Ej: si el período facturó $1.000.000 y este producto
          $250.000, muestra 25.0%. No es margen de ganancia ni crecimiento.
        </p>
        <p>
          <span className="font-medium text-gray-500">Qué cuenta:</span> sólo pedidos válidos (no entran
          cancelados, expirados, rechazados ni reembolsados). Empates en unidades: primero quien facturó
          más, después orden alfabético. Fecha de creación del pedido en hora argentina.
        </p>
      </div>
    </div>
  );
}

function KpiCard({ title, value, sub, change }: { title: string; value: any; sub?: string; change?: number }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
      <p className="text-xs text-gray-500 mb-1">{title}</p>
      <p className="text-xl font-bold text-gray-900">{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
      {typeof change === "number" && (
        <p className={`text-xs mt-1 ${change >= 0 ? "text-green-600" : "text-red-600"}`}>
          {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(1)}% vs período anterior
        </p>
      )}
    </div>
  );
}

function AlertLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-amber-800 hover:underline">
      • {label}
    </Link>
  );
}
