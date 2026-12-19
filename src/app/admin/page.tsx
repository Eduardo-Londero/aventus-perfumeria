"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useToast } from "@/context/ToastContext";
import { dbProducts } from "@/lib/db";
import { useCatalogSync } from "@/hooks/useCatalogSync";
import { formatPrice, siteConfig } from "@/config/site";
import { formatRecentActivity } from "@/lib/auditPresentation";
import { useAuth } from "@/context/AuthContext";
import {
  buildDashboardPrintHtml,
  formatDateKeyEs,
  type DashboardReport,
  type ReportCell,
  type ReportChart,
  type ReportSummaryItem,
  type ReportTable,
} from "@/lib/dashboardReport";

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

/** Cantidad real de días del mes (respeta años bisiestos). */
function daysInMonthClient(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Rango exacto para el filtro de Métodos de Pago. Reutiliza la misma lógica
 * temporal que "Evolución de ventas": día puntual, semana del mes (bloques
 * 1-7, 8-14, …, última parcial), mes o año.
 */
function rangeForPayment(
  mode: "day" | "week" | "month" | "year",
  year: number,
  month: number,
  day: number,
  week: number
): { from: string; to: string; label: string } {
  const mm = String(month).padStart(2, "0");
  if (mode === "day") {
    const last = daysInMonthClient(year, month);
    const dd = String(Math.min(Math.max(day, 1), last)).padStart(2, "0");
    return {
      from: startOfDayArt(`${year}-${mm}-${dd}`),
      to: endOfDayArt(`${year}-${mm}-${dd}`),
      label: `${dd}/${mm}/${year}`,
    };
  }
  if (mode === "week") {
    const last = daysInMonthClient(year, month);
    const maxWeek = Math.ceil(last / 7);
    const w = Math.min(Math.max(week, 1), maxWeek);
    const startDay = (w - 1) * 7 + 1;
    const endDay = Math.min(w * 7, last);
    return {
      from: startOfDayArt(`${year}-${mm}-${String(startDay).padStart(2, "0")}`),
      to: endOfDayArt(`${year}-${mm}-${String(endDay).padStart(2, "0")}`),
      label: `Semana ${w} (${startDay}-${endDay}) · ${MONTH_LABELS[month - 1]} ${year}`,
    };
  }
  if (mode === "month") {
    return rangeForYearMonth(year, month);
  }
  return {
    from: startOfDayArt(`${year}-01-01`),
    to: endOfDayArt(`${year}-12-31`),
    label: `Año ${year}`,
  };
}

/** GET sin caché del navegador: el panel siempre muestra datos frescos. */
function fetchJson(url: string): Promise<any> {
  return fetch(url, { cache: "no-store" }).then((r) => r.json());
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

interface EvolutionPoint {
  key: string;
  label: string;
  from: string;
  to: string;
  revenue: number;
  orders: number;
  prevRevenue: number;
  prevOrders: number;
}

interface EvolutionResult {
  mode: "day" | "week" | "month" | "year";
  from: string;
  to: string;
  label: string;
  points: EvolutionPoint[];
  totals: { revenue: number; orders: number; prevRevenue: number; prevOrders: number };
  comparisonLabel: string;
  availableYears: number[];
}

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

interface ProductMarginRow {
  productId: string;
  name: string;
  unitsSold: number;
  salePrice: number;
  unitCost: number | null;
  grossProfitPerUnit: number | null;
  marginPct: number | null;
  revenue: number;
  cost: number | null;
  grossProfit: number | null;
  incomplete: boolean;
}

export default function AdminDashboard() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [products, setProducts] = useState<any[]>([]);
  useCatalogSync(() => setProducts(dbProducts.getAll()));

  const [preset, setPreset] = useState<PeriodPreset>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [chartType, setChartType] = useState<"bar" | "line">("bar");
  // Evolución de ventas: filtros propios e independientes del período global.
  const [evolutionMode, setEvolutionMode] = useState<"day" | "week" | "month" | "year">("day");
  const [evolutionYear, setEvolutionYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [evolutionMonth, setEvolutionMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [evolution, setEvolution] = useState<EvolutionResult | null>(null);
  const [evolutionLoading, setEvolutionLoading] = useState(true);
  const [availableYears, setAvailableYears] = useState<number[]>(() => [Number(argDateKey().slice(0, 4)) || new Date().getFullYear()]);
  const [year, setYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());

  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [monthly, setMonthly] = useState<{ rows: MonthlyRow[]; bestMonth: string | null; totalRevenue: number; growthVsPrevYear: number | null } | null>(null);
  const [monthlyLoading, setMonthlyLoading] = useState(true);
  const [productsRank, setProductsRank] = useState<{ top: ProductRank[]; least: ProductRank[]; noSales: string[]; topRevenue: ProductRank[]; all: ProductRank[] } | null>(null);
  const [productsLoading, setProductsLoading] = useState(true);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [paymentLoading, setPaymentLoading] = useState(true);
  const [salesByDay, setSalesByDay] = useState<SalesByDayRow[]>([]);
  const [salesByDayLoading, setSalesByDayLoading] = useState(true);
  const [commercialSummary, setCommercialSummary] = useState<CommercialSummary | null>(null);
  // Filtros por sección (independientes del período global del dashboard).
  const [rankingYear, setRankingYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [rankingMonth, setRankingMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  // Métodos de pago: filtros temporales propios (día/semana/mes/año), con
  // selectores precisos de día, semana, mes y año.
  const [paymentMode, setPaymentMode] = useState<"day" | "week" | "month" | "year">("month");
  const [paymentYear, setPaymentYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [paymentMonth, setPaymentMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [paymentDay, setPaymentDay] = useState(() => Number(argDateKey().slice(8, 10)) || 1);
  const [paymentWeek, setPaymentWeek] = useState(1);
  const [weekdayYear, setWeekdayYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [weekdayMonth, setWeekdayMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [profitabilityPeriod, setProfitabilityPeriod] = useState<"month" | "year">("month");
  const [profitabilityYear, setProfitabilityYear] = useState(() => Number(argDateKey().slice(0, 4)) || new Date().getFullYear());
  const [profitabilityMonth, setProfitabilityMonth] = useState(() => Number(argDateKey().slice(5, 7)) || 1);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [profitability, setProfitability] = useState<Profitability | null>(null);
  const [profitabilityLoading, setProfitabilityLoading] = useState(true);
  const [productMargin, setProductMargin] = useState<ProductMarginRow[]>([]);
  const [loading, setLoading] = useState(true);

  const range = useMemo(() => computeRange(preset, customFrom, customTo), [preset, customFrom, customTo]);
  const rankingRange = useMemo(() => rangeForYearMonth(rankingYear, rankingMonth), [rankingYear, rankingMonth]);
  const paymentDaysInMonth = daysInMonthClient(paymentYear, paymentMonth);
  const paymentWeeksInMonth = Math.ceil(paymentDaysInMonth / 7);
  const paymentYearOptions = useMemo(
    () => Array.from(new Set([...availableYears, paymentYear])).sort((a, b) => a - b),
    [availableYears, paymentYear]
  );
  const paymentRange = useMemo(
    () => rangeForPayment(paymentMode, paymentYear, paymentMonth, paymentDay, paymentWeek),
    [paymentMode, paymentYear, paymentMonth, paymentDay, paymentWeek]
  );

  // Al cambiar de mes/año, ajustar día y semana a valores válidos para ese mes
  // (por ejemplo, 31 → 30 en abril; semana 5 → 4 en febrero).
  useEffect(() => {
    if (paymentDay > paymentDaysInMonth) setPaymentDay(paymentDaysInMonth);
    if (paymentWeek > paymentWeeksInMonth) setPaymentWeek(paymentWeeksInMonth);
  }, [paymentDay, paymentDaysInMonth, paymentWeek, paymentWeeksInMonth]);

  const paymentTotalCount = payments.reduce((a, p) => a + p.count, 0);
  const paymentTotalCollected = payments.reduce((a, p) => a + p.collected, 0);
  const busy =
    loading ||
    productsLoading ||
    salesByDayLoading ||
    profitabilityLoading ||
    evolutionLoading ||
    paymentLoading ||
    monthlyLoading;
  const weekdayRange = useMemo(() => rangeForYearMonth(weekdayYear, weekdayMonth), [weekdayYear, weekdayMonth]);
  const profitabilityRange = useMemo(() => {
    if (profitabilityPeriod === "year") {
      const y = profitabilityYear;
      return { from: startOfDayArt(`${y}-01-01`), to: endOfDayArt(`${y}-12-31`), label: `Año ${y}` };
    }
    return rangeForYearMonth(profitabilityYear, profitabilityMonth);
  }, [profitabilityPeriod, profitabilityYear, profitabilityMonth]);

  // KPIs y resumen comercial: dependen del período global.
  const loadKpis = useCallback(async () => {
    setLoading(true);
    try {
      const qs = (extra = "") => `/api/admin/dashboard?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}${extra}`;
      const [k, cs] = await Promise.all([
        fetchJson(qs()),
        fetchJson(qs("&section=commercialSummary")),
      ]);
      if (k.ok) setKpis(k);
      if (cs.ok) setCommercialSummary(cs);
    } catch {
      showToast("No se pudieron cargar las métricas", "error");
    } finally {
      setLoading(false);
    }
  }, [range, showToast]);

  useEffect(() => {
    loadKpis();
  }, [loadKpis]);

  // Productos: dependen del mes/año del ranking.
  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    try {
      const data = await fetchJson(
        `/api/admin/dashboard?section=products&from=${encodeURIComponent(rankingRange.from)}&to=${encodeURIComponent(rankingRange.to)}`
      );
      if (data.ok) setProductsRank(data);
    } catch {
      showToast("No se pudo cargar el ranking de productos", "error");
    } finally {
      setProductsLoading(false);
    }
  }, [rankingRange, showToast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // Ventas por día: dependen del mes/año seleccionado.
  const loadSalesByDay = useCallback(async () => {
    setSalesByDayLoading(true);
    try {
      const data = await fetchJson(
        `/api/admin/dashboard?section=salesByDay&from=${encodeURIComponent(weekdayRange.from)}&to=${encodeURIComponent(weekdayRange.to)}`
      );
      if (data.ok) setSalesByDay(data.data);
    } catch {
      showToast("No se pudieron cargar las ventas por día", "error");
    } finally {
      setSalesByDayLoading(false);
    }
  }, [weekdayRange, showToast]);

  useEffect(() => {
    loadSalesByDay();
  }, [loadSalesByDay]);

  // Actividad y alertas: no dependen de filtros.
  const loadActivity = useCallback(async () => {
    try {
      const [act, al] = await Promise.all([
        fetchJson("/api/admin/dashboard?section=activity"),
        fetchJson("/api/admin/dashboard?section=alerts"),
      ]);
      if (act.ok) setActivity(act.data);
      if (al.ok) setAlerts(al);
    } catch {
      showToast("No se pudieron cargar la actividad y las alertas", "error");
    }
  }, [showToast]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  // Margen de ganancia: depende de su propio período.
  const loadProfitability = useCallback(async () => {
    setProfitabilityLoading(true);
    try {
      const [data, marginData] = await Promise.all([
        fetchJson(
          `/api/admin/dashboard?section=profitability&from=${encodeURIComponent(profitabilityRange.from)}&to=${encodeURIComponent(profitabilityRange.to)}`
        ),
        fetchJson(
          `/api/admin/dashboard?section=margin&from=${encodeURIComponent(profitabilityRange.from)}&to=${encodeURIComponent(profitabilityRange.to)}`
        ),
      ]);
      if (data.ok) setProfitability(data);
      if (marginData.ok) setProductMargin(Array.isArray(marginData.data) ? marginData.data : []);
    } catch {
      showToast("No se pudo cargar la margen de ganancia", "error");
    } finally {
      setProfitabilityLoading(false);
    }
  }, [profitabilityRange, showToast]);

  useEffect(() => {
    loadProfitability();
  }, [loadProfitability]);

  // Rendimiento mensual: se carga aparte para que cambiar el año no recargue
  // el resto de las métricas.
  const loadMonthly = useCallback(async () => {
    setMonthlyLoading(true);
    // Evita mostrar (o imprimir) los meses del año anterior con la etiqueta nueva.
    setMonthly(null);
    try {
      const res = await fetch(`/api/admin/dashboard?section=monthly&year=${year}`, { cache: "no-store" });
      const data = await res.json();
      if (data.ok) setMonthly(data);
      else showToast("No se pudo cargar el rendimiento mensual", "error");
    } catch {
      showToast("No se pudo cargar el rendimiento mensual", "error");
    } finally {
      setMonthlyLoading(false);
    }
  }, [year, showToast]);

  useEffect(() => {
    loadMonthly();
  }, [loadMonthly]);

  // Métodos de pago: se cargan aparte para que cambiar día/semana/mes/año no
  // recargue el resto del dashboard.
  const loadPayments = useCallback(async () => {
    setPaymentLoading(true);
    // Evita mezclar datos del período anterior con la etiqueta nueva mientras
    // se resuelve la consulta (también protege al reporte PDF).
    setPayments([]);
    try {
      const res = await fetch(
        `/api/admin/dashboard?section=payments&from=${encodeURIComponent(paymentRange.from)}&to=${encodeURIComponent(paymentRange.to)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data.ok) {
        // Los métodos que más facturaron primero, para leer rápido el predominio.
        setPayments(
          [...data.data].sort((a, b) => b.collected - a.collected || b.count - a.count)
        );
      } else showToast("No se pudieron cargar los métodos de pago", "error");
    } catch {
      showToast("No se pudieron cargar los métodos de pago", "error");
    } finally {
      setPaymentLoading(false);
    }
  }, [paymentRange, showToast]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  // Evolución de ventas: se carga aparte del resto del dashboard para que
  // cambiar la agrupación/mes/año no recargue todas las métricas.
  const loadEvolution = useCallback(async () => {
    setEvolutionLoading(true);
    try {
      const q = new URLSearchParams({ section: "evolution", mode: evolutionMode });
      if (evolutionMode !== "year") q.set("year", String(evolutionYear));
      if (evolutionMode === "day" || evolutionMode === "week") q.set("month", String(evolutionMonth));
      const res = await fetch(`/api/admin/dashboard?${q.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!data.ok) {
        showToast("No se pudo cargar la evolución de ventas", "error");
        return;
      }
      setEvolution(data as EvolutionResult);
      const years: number[] = Array.isArray(data.availableYears) ? data.availableYears : [];
      if (years.length > 0) {
        setAvailableYears(years);
        // Si el año elegido no tiene datos, saltar al más reciente disponible.
        if (evolutionMode !== "year" && !years.includes(evolutionYear)) {
          setEvolutionYear(years[years.length - 1]);
        }
      }
    } catch {
      showToast("No se pudo cargar la evolución de ventas", "error");
    } finally {
      setEvolutionLoading(false);
    }
  }, [evolutionMode, evolutionYear, evolutionMonth, showToast]);

  useEffect(() => {
    loadEvolution();
  }, [loadEvolution]);

  // Refresco manual completo: el botón "Actualizar" actualiza TODAS las
  // secciones (incluida la evolución, que se carga aparte).
  const refreshAll = useCallback(() => {
    void loadKpis();
    void loadProducts();
    void loadSalesByDay();
    void loadActivity();
    void loadProfitability();
    void loadMonthly();
    void loadPayments();
    void loadEvolution();
  }, [
    loadKpis,
    loadProducts,
    loadSalesByDay,
    loadActivity,
    loadProfitability,
    loadMonthly,
    loadPayments,
    loadEvolution,
  ]);

  // Refresco automático al volver a la pestaña (máx. una vez por minuto), para
  // que el panel no quede con datos viejos sin obligar a pulsar nada.
  const lastAutoRefreshRef = useRef(0);
  useEffect(() => {
    lastAutoRefreshRef.current = Date.now();
  }, []);
  useEffect(() => {
    const maybeRefresh = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastAutoRefreshRef.current < 60_000) return;
      lastAutoRefreshRef.current = now;
      void loadKpis();
      void loadProducts();
      void loadSalesByDay();
      void loadActivity();
      void loadProfitability();
      void loadMonthly();
      void loadPayments();
      void loadEvolution();
    };
    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", maybeRefresh);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", maybeRefresh);
    };
  }, [
    loadKpis,
    loadProducts,
    loadSalesByDay,
    loadActivity,
    loadProfitability,
    loadMonthly,
    loadPayments,
    loadEvolution,
  ]);

  const maxEvolution = Math.max(
    1,
    ...(evolution?.points ?? []).map((p) => Math.max(p.revenue, p.prevRevenue))
  );
  const evolutionLabelStep =
    evolution && evolution.points.length > 0
      ? Math.max(1, Math.ceil(evolution.points.length / 12))
      : 1;

  // Modelo de reporte a partir del estado actual del dashboard (PDF/impresión).
  const buildReport = useCallback((): DashboardReport | null => {
    if (!kpis) return null;

    const now = new Date();
    const generatedAtLabel = `${now.toLocaleDateString("es-AR")} ${now.toLocaleTimeString("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
    })}`;

    const T = (value: string | number | null): ReportCell => ({ value, type: "text" });
    const M = (value: number): ReportCell => ({ value, type: "money" });
    const I = (value: number): ReportCell => ({ value, type: "int" });
    const P = (value: number): ReportCell => ({ value, type: "pct" });

    const summary: ReportSummaryItem[] = [
      {
        label: "Facturación del período",
        value: formatPrice(kpis.totalRevenue),
        hint: `${fmtPct(kpis.comparison.revenueChange)} vs período anterior`,
      },
      {
        label: "Cobrado",
        value: formatPrice(kpis.collectedRevenue),
        hint: `${kpis.paidOrders} pedidos pagados`,
      },
      {
        label: "Pendiente de cobro",
        value: formatPrice(kpis.pendingCollection),
        hint: `${kpis.pendingPayment} pedidos`,
      },
      {
        label: "Pedidos",
        value: String(kpis.totalOrders),
        hint: `${kpis.cancelledOrders} cancelados`,
      },
      {
        label: "Ticket promedio",
        value: formatPrice(kpis.averageTicket),
        hint: `${fmtPct(kpis.comparison.ticketChange)} vs período anterior`,
      },
      { label: "Pendientes de despacho", value: String(kpis.pendingDispatch) },
    ];
    if (commercialSummary) {
      summary.push({
        label: "Unidades vendidas",
        value: String(commercialSummary.unitsSold),
        hint: `${fmtPct(commercialSummary.unitsChange)} vs período anterior`,
      });
      if (commercialSummary.bestDay) {
        summary.push({
          label: "Mejor día",
          value: formatDateKeyEs(commercialSummary.bestDay),
          hint: `${formatPrice(commercialSummary.bestDayRevenue)} · ${commercialSummary.bestDayOrders} pedidos`,
        });
      }
    }

    const tables: ReportTable[] = [];
    let chart: ReportChart | undefined;

    if (evolution && evolution.points.length > 0) {
      const modeLabel: Record<EvolutionResult["mode"], string> = {
        day: "Diaria",
        week: "Semanal",
        month: "Mensual",
        year: "Anual",
      };
      chart = {
        title: "Evolución de ventas",
        note: `${modeLabel[evolution.mode]} · ${evolution.label}`,
        points: evolution.points.map((p) => ({ label: p.label, value: p.revenue })),
      };
      tables.push({
        title: "Evolución de ventas",
        note: `Agrupación ${modeLabel[evolution.mode]} · ${evolution.label} · comparación ${evolution.comparisonLabel}`,
        headers: [
          "Período",
          "Facturación (ARS)",
          "Pedidos",
          "Facturación período anterior (ARS)",
          "Pedidos período anterior",
        ],
        rows: evolution.points.map((p) => [
          T(p.label),
          M(p.revenue),
          I(p.orders),
          M(p.prevRevenue),
          I(p.prevOrders),
        ]),
      });
    }

    if (monthly) {
      tables.push({
        title: "Rendimiento mensual",
        note: `Año ${year}`,
        headers: [
          "Mes",
          "Pedidos",
          "Pedidos válidos",
          "Facturación (ARS)",
          "Cobrado (ARS)",
          "Pendiente de cobro (ARS)",
          "Ticket promedio (ARS)",
          "Variación interanual (%)",
        ],
        rows: monthly.rows.map((r) => [
          T(`${MONTH_LABELS[Number(r.month.slice(5, 7)) - 1]} ${r.month.slice(0, 4)}`),
          I(r.orders),
          I(r.ordersValid),
          M(r.revenue),
          M(r.collected),
          M(r.pendingCollection),
          M(r.averageTicket),
          r.change == null ? T("s/d") : P(r.change),
        ]),
      });
    }

    if (payments.length > 0) {
      tables.push({
        title: "Métodos de pago (cobrados)",
        note: `Período: ${paymentRange.label}`,
        headers: ["Método", "Operaciones", "Cobrado (ARS)", "Participación (%)"],
        rows: payments.map((p) => [
          T(p.method.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())),
          I(p.count),
          M(p.collected),
          P(p.share),
        ]),
      });
    }

    if (productsRank && productsRank.top.length > 0) {
      tables.push({
        title: "Productos más vendidos",
        note: `Mes: ${MONTH_LABELS[rankingMonth - 1]} ${rankingYear}`,
        headers: [
          "#",
          "Producto",
          "Marca",
          "Unidades",
          "Pedidos",
          "Facturación (ARS)",
          "Participación (%)",
        ],
        rows: productsRank.top.map((p, i) => [
          I(i + 1),
          T(p.name),
          T(p.brandName || "—"),
          I(p.unitsSold),
          I(p.orderCount),
          M(p.revenue),
          P(p.share),
        ]),
      });
    }

    if (profitability && profitability.hasCostData) {
      tables.push({
        title: "Margen de ganancia (productos, sin envío)",
        note: `${profitabilityRange.label} · ${profitability.coveragePct.toFixed(0)}% de pedidos válidos con costo completo`,
        headers: ["Concepto", "Importe (ARS)"],
        rows: [
          [T("Ventas de productos"), M(profitability.revenue)],
          [T("Costo de mercadería"), M(profitability.cost)],
          [T("Ganancia bruta"), M(profitability.grossProfit)],
          [T("Margen bruto (%)"), P(profitability.margin)],
          [T("Envío cobrado (informativo)"), M(profitability.shippingRevenue)],
        ],
      });
    }

    return {
      storeName: siteConfig.name,
      title: "Reporte comercial — Dashboard",
      periodLabel: range.label,
      generatedAtLabel,
      summary,
      chart,
      tables,
    };
  }, [
    kpis,
    commercialSummary,
    evolution,
    monthly,
    year,
    payments,
    paymentRange.label,
    productsRank,
    rankingMonth,
    rankingYear,
    profitability,
    profitabilityRange.label,
    range.label,
  ]);

  const printReport = () => {
    const report = buildReport();
    if (!report) {
      showToast("Todavía no hay datos para exportar", "error");
      return;
    }
    const html = buildDashboardPrintHtml(report);
    const blob = new Blob([html], { type: "text/html;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank");
    if (!win) {
      showToast("Habilitá las ventanas emergentes para imprimir el reporte", "error");
      URL.revokeObjectURL(url);
      return;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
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
          <button
            onClick={refreshAll}
            disabled={busy}
            className="px-3 py-2 text-sm bg-gold-600 text-white rounded-lg hover:bg-gold-700 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {busy ? "Actualizando..." : "Actualizar"}
          </button>
          <button
            onClick={printReport}
            disabled={busy}
            className="px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            Imprimir / PDF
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
          {user.role === "admin" && (
            <>
              <KpiCard title="Cobrado" value={formatPrice(kpis.collectedRevenue)} sub={`${kpis.paidOrders} pagados`} />
              <KpiCard title="Pend. cobro" value={formatPrice(kpis.pendingCollection)} sub={`${kpis.pendingPayment} pedidos`} />
            </>
          )}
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
        <div className="flex flex-col gap-3 mb-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <h3 className="text-lg font-semibold text-gray-900">Evolución de ventas</h3>
            <div className="flex items-center gap-2">
              <button onClick={() => setChartType("bar")} className={`px-2 py-1 text-xs rounded ${chartType === "bar" ? "bg-gold-600 text-white" : "border border-gray-300"}`}>Barras</button>
              <button onClick={() => setChartType("line")} className={`px-2 py-1 text-xs rounded ${chartType === "line" ? "bg-gold-600 text-white" : "border border-gray-300"}`}>Línea</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1">
              Vista
              <select
                className="px-2 py-1 border border-gray-300 rounded"
                value={evolutionMode}
                onChange={(e) => setEvolutionMode(e.target.value as "day" | "week" | "month" | "year")}
                aria-label="Agrupación de la evolución"
              >
                <option value="day">Diaria</option>
                <option value="week">Semanal</option>
                <option value="month">Mensual</option>
                <option value="year">Anual</option>
              </select>
            </label>
            {(evolutionMode === "day" || evolutionMode === "week") && (
              <label className="flex items-center gap-1">
                Mes
                <select
                  className="px-2 py-1 border border-gray-300 rounded"
                  value={evolutionMonth}
                  onChange={(e) => setEvolutionMonth(Number(e.target.value))}
                  aria-label="Mes de la evolución"
                >
                  {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
                </select>
              </label>
            )}
            {evolutionMode !== "year" && (
              <label className="flex items-center gap-1">
                Año
                <select
                  className="px-2 py-1 border border-gray-300 rounded"
                  value={evolutionYear}
                  onChange={(e) => setEvolutionYear(Number(e.target.value))}
                  aria-label="Año de la evolución"
                >
                  {(availableYears.length ? availableYears : [evolutionYear]).map((y) => (<option key={y} value={y}>{y}</option>))}
                </select>
              </label>
            )}
            {evolution && <span className="text-gray-400">· {evolution.label}</span>}
          </div>
        </div>
        {evolutionLoading && !evolution ? (
          <p className="text-sm text-gray-500 text-center py-8">Cargando evolución...</p>
        ) : !evolution ||
          evolution.points.length === 0 ||
          evolution.points.every((p) => p.revenue === 0 && p.prevRevenue === 0) ? (
          <p className="text-sm text-gray-500 text-center py-8">Sin datos en el período seleccionado.</p>
        ) : chartType === "bar" ? (
          <div className="overflow-x-auto">
            <div className="flex items-end gap-1 h-48 min-w-[300px]">
              {evolution.points.map((p, i) => (
                <div key={p.key} className="flex-1 flex flex-col items-center justify-end h-full min-w-[8px]">
                  <div
                    className={`w-full rounded-t ${p.revenue > 0 ? "bg-gold-500" : "bg-gray-100"}`}
                    style={{ height: `${Math.max(2, (p.revenue / maxEvolution) * 100)}%` }}
                    title={`${p.label}: ${formatPrice(p.revenue)} · ${p.orders} pedido(s)`}
                  />
                  <span className="text-[9px] text-gray-400 mt-1 truncate w-full text-center">
                    {i % evolutionLabelStep === 0 ? p.label : ""}
                  </span>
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
                points={evolution.points
                  .map((p, i) => {
                    const x = evolution.points.length > 1 ? (i / (evolution.points.length - 1)) * 100 : 50;
                    const y = 40 - (p.prevRevenue / maxEvolution) * 40;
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
                points={evolution.points
                  .map((p, i) => {
                    const x = evolution.points.length > 1 ? (i / (evolution.points.length - 1)) * 100 : 50;
                    const y = 40 - (p.revenue / maxEvolution) * 40;
                    return `${x},${Math.max(0, Math.min(40, y))}`;
                  })
                  .join(" ")}
              />
              {evolution.points.map((p, i) => {
                const x = evolution.points.length > 1 ? (i / (evolution.points.length - 1)) * 100 : 50;
                const y = 40 - (p.revenue / maxEvolution) * 40;
                return (
                  <circle key={p.key} cx={x} cy={Math.max(0, Math.min(40, y))} r="1" fill="#b8956a">
                    <title>{`${p.label}: ${formatPrice(p.revenue)} · ${p.orders} pedido(s)`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="flex justify-between text-[9px] text-gray-400 mt-1">
              {evolution.points.length > 0 && (
                <>
                  <span>{evolution.points[0].label}</span>
                  {evolution.points.length > 2 && <span>{evolution.points[Math.floor(evolution.points.length / 2)].label}</span>}
                  <span>{evolution.points[evolution.points.length - 1].label}</span>
                </>
              )}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-500 mt-3">
          {evolution && (
            <>
              <span>Total del período: <strong className="text-gray-900">{formatPrice(evolution.totals.revenue)}</strong></span>
              <span>Pedidos: <strong className="text-gray-900">{evolution.totals.orders}</strong></span>
              <span>{evolution.comparisonLabel}: <strong className="text-gray-900">{formatPrice(evolution.totals.prevRevenue)}</strong></span>
              <span>
                Variación:{" "}
                <strong className={evolution.totals.prevRevenue > 0 ? (evolution.totals.revenue >= evolution.totals.prevRevenue ? "text-green-600" : "text-red-600") : "text-gray-500"}>
                  {evolution.totals.prevRevenue > 0
                    ? `${(((evolution.totals.revenue - evolution.totals.prevRevenue) / evolution.totals.prevRevenue) * 100).toFixed(1)}%`
                    : "s/d"}
                </strong>
              </span>
            </>
          )}
        </div>
        <p className="text-xs text-gray-400 mt-2">
          {evolutionMode === "day" && "Días del mes seleccionado (1 al último), incluidos los días sin ventas. "}
          {evolutionMode === "week" && "Semanas del mes (1-7, 8-14, 15-21, 22-28 y última parcial), sin solapamientos. "}
          {evolutionMode === "month" && "Los 12 meses del año seleccionado, incluidos los meses sin ventas. "}
          {evolutionMode === "year" && "Todos los años con datos; se adapta automáticamente cuando hay ventas de nuevos años. "}
          Línea gris punteada = período anterior ({evolution?.comparisonLabel ?? "comparación"}). Importes en pesos.
        </p>
      </div>

      {/* Rendimiento mensual */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Rendimiento mensual</h3>
          <label className="flex items-center gap-1 text-sm">
            Año
            <select className="px-2 py-1 border border-gray-300 rounded text-sm" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Año">
              {YEAR_OPTIONS.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
          </label>
        </div>
        {monthlyLoading ? (
          <p className="text-sm text-gray-500">Cargando rendimiento mensual...</p>
        ) : monthly ? (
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
        ) : null}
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
          rows={productsLoading ? [] : productsRank?.top ?? []}
          emptyText={productsLoading ? "Cargando..." : "Sin ventas en el período."}
          variant="top"
        />
        <ProductsRankCard
          title="Productos menos vendidos"
          rows={productsLoading ? [] : productsRank?.least ?? []}
          emptyText={productsLoading ? "Cargando..." : "Sin productos en el período."}
          variant="least"
        />
      </div>

      {/* Métodos de pago */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-3">
          <h3 className="text-lg font-semibold text-gray-900">Métodos de pago (cobrados)</h3>
          <span className="text-xs text-gray-400">{paymentRange.label}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs mb-3">
          <label className="flex items-center gap-1">
            Vista
            <select
              className="px-2 py-1 border border-gray-300 rounded"
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as "day" | "week" | "month" | "year")}
              aria-label="Agrupación de métodos de pago"
            >
              <option value="day">Diaria</option>
              <option value="week">Semanal</option>
              <option value="month">Mensual</option>
              <option value="year">Anual</option>
            </select>
          </label>
          {paymentMode === "day" && (
            <label className="flex items-center gap-1">
              Día
              <select
                className="px-2 py-1 border border-gray-300 rounded"
                value={Math.min(paymentDay, paymentDaysInMonth)}
                onChange={(e) => setPaymentDay(Number(e.target.value))}
                aria-label="Día"
              >
                {Array.from({ length: paymentDaysInMonth }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
          )}
          {paymentMode === "week" && (
            <label className="flex items-center gap-1">
              Semana
              <select
                className="px-2 py-1 border border-gray-300 rounded"
                value={Math.min(paymentWeek, paymentWeeksInMonth)}
                onChange={(e) => setPaymentWeek(Number(e.target.value))}
                aria-label="Semana del mes"
              >
                {Array.from({ length: paymentWeeksInMonth }, (_, i) => {
                  const w = i + 1;
                  const start = (w - 1) * 7 + 1;
                  const end = Math.min(w * 7, paymentDaysInMonth);
                  return <option key={w} value={w}>Sem {w} ({start}-{end})</option>;
                })}
              </select>
            </label>
          )}
          {paymentMode !== "year" && (
            <label className="flex items-center gap-1">
              Mes
              <select
                className="px-2 py-1 border border-gray-300 rounded"
                value={paymentMonth}
                onChange={(e) => setPaymentMonth(Number(e.target.value))}
                aria-label="Mes"
              >
                {MONTH_OPTIONS.map((m) => (<option key={m.value} value={m.value}>{m.label}</option>))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-1">
            Año
            <select
              className="px-2 py-1 border border-gray-300 rounded"
              value={paymentYear}
              onChange={(e) => setPaymentYear(Number(e.target.value))}
              aria-label="Año"
            >
              {paymentYearOptions.map((y) => (<option key={y} value={y}>{y}</option>))}
            </select>
          </label>
        </div>
        {paymentLoading ? (
          <p className="text-sm text-gray-500">Cargando métodos de pago...</p>
        ) : payments.length === 0 ? (
          <p className="text-sm text-gray-500">Sin pagos confirmados en el período seleccionado.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-500">
              <span>Operaciones: <strong className="text-gray-900">{paymentTotalCount}</strong></span>
              <span>Total cobrado: <strong className="text-gray-900">{formatPrice(paymentTotalCollected)}</strong></span>
            </div>
            {payments.map((p) => (
              <div key={p.method}>
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <p className="font-medium text-gray-900 capitalize">{p.method.replace(/_/g, " ")}</p>
                    <p className="text-xs text-gray-500">{p.count} operaciones · {p.share.toFixed(1)}% del cobrado</p>
                  </div>
                  <p className="font-medium">{formatPrice(p.collected)}</p>
                </div>
                <div className="h-2 bg-gray-100 rounded mt-1 overflow-hidden">
                  <div className="h-full bg-gold-500 rounded" style={{ width: `${Math.max(2, p.share)}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-[10px] text-gray-400 mt-3">
          Sólo pagos confirmados y pedidos válidos. El período se calcula en hora argentina;
          la semana se agrupa en bloques de 7 días (1-7, 8-14, …, última parcial), igual que Evolución de ventas.
          Métodos sin operaciones no se muestran.
        </p>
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
        {salesByDayLoading ? (
          <p className="text-sm text-gray-500">Cargando ventas por día...</p>
        ) : salesByDay.length === 0 ? (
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
            {activity.map((a) => {
              const labels = formatRecentActivity(a);
              return (
                <div key={a.id} className="flex items-center justify-between text-sm border-b border-gray-100 pb-2">
                  <div>
                    <span className="font-medium text-gray-900">{labels.action}</span>
                    {labels.reference && <span className="text-gray-500"> · {labels.reference}</span>}
                    {labels.actor && <span className="text-gray-400"> · por {labels.actor}</span>}
                  </div>
                  <span className="text-xs text-gray-400">{new Date(a.created_at).toLocaleString("es-AR")}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Margen de ganancia */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Margen de ganancia</h3>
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
        {profitabilityLoading ? (
          <p className="text-sm text-gray-500">Cargando...</p>
        ) : !profitability ? (
          <p className="text-sm text-gray-500">No se pudo cargar la margen de ganancia.</p>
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
                ⚠ Margen de ganancia incompleto: {profitability.ordersWithoutCost} pedido(s) válido(s)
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

        {!profitabilityLoading && (
          <div className="mt-8">
            <h4 className="font-semibold text-gray-900 mb-3">Margen por producto vendido</h4>
            {productMargin.length === 0 ? (
              <p className="text-sm text-gray-500">No hay productos vendidos en el período.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-left text-gray-500 bg-gray-50">
                    <tr>
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-3 py-2">Unidades</th>
                      <th className="px-3 py-2">Precio venta</th>
                      <th className="px-3 py-2">Costo</th>
                      <th className="px-3 py-2">Ganancia / unidad</th>
                      <th className="px-3 py-2">Margen %</th>
                      <th className="px-3 py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {productMargin.map((row) => (
                      <tr key={row.productId}>
                        <td className="px-3 py-2 font-medium text-gray-900">{row.name}</td>
                        <td className="px-3 py-2">{row.unitsSold}</td>
                        <td className="px-3 py-2">{formatPrice(row.salePrice)}</td>
                        <td className="px-3 py-2">{row.unitCost == null ? "—" : formatPrice(row.unitCost)}</td>
                        <td className="px-3 py-2">{row.grossProfitPerUnit == null ? "—" : formatPrice(row.grossProfitPerUnit)}</td>
                        <td className="px-3 py-2">{row.marginPct == null ? "—" : `${row.marginPct.toFixed(1)}%`}</td>
                        <td className="px-3 py-2">
                          {row.incomplete ? <span className="text-amber-700">Incompleto</span> : <span className="text-green-600">Completo</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[10px] text-gray-400 mt-2">
              Ganancia bruta = precio − costo; margen % = ganancia / precio × 100. Sin snapshot histórico se marca incompleto; no se usa el costo actual.
            </p>
          </div>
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
