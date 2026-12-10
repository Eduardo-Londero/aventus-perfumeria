/**
 * Agregaciones del dashboard administrativo (Fase F)
 * =================================================
 * Todas las métricas se calculan en el SERVIDOR (service_role) a partir de
 * los pedidos reales de Supabase. El navegador nunca descarga la lista
 * completa para calcular estadísticas.
 *
 * Convenciones (actualizadas):
 *   - "Venta válida" = pedido NI cancelado NI expirado/rechazado/reembolsado.
 *     Un pedido con pago pendiente sigue siendo una venta válida (todavía no
 *     cobrada): es lo que permite mostrar "Pendiente de cobro".
 *   - "Dinero cobrado" = ventas válidas con payment_status = 'paid'.
 *   - "Pendiente de cobro" = facturación de ventas válidas - cobrado.
 *   - "Pendiente de despacho" = ventas válidas pagadas con shipping_status
 *     en (sin_preparar, preparando).
 *   - Zona horaria: TODOS los agrupamientos (día, semana, mes, año y día de
 *     la semana) se hacen en America/Argentina/Buenos_Aires (UTC-3 fijo).
 *     Antes se agrupaba en UTC y las ventas de la noche caían al día
 *     siguiente.
 *   - Series: se rellenan TODOS los buckets del período con ceros, para que
 *     el gráfico no comprima los días sin ventas y la comparación contra el
 *     período anterior quede alineada por índice.
 *   - Rentabilidad: solo se suman pedidos con el costo COMPLETO de todos sus
 *     ítems. Si falta el costo de un ítem, el pedido se excluye de facturación
 *     Y de costo (no se inventa el faltante). La facturación de rentabilidad
 *     usa el subtotal de productos (sin envío); el envío cobrado se informa
 *     aparte porque no se conoce su costo real.
 */

import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { centsToPesos } from "@/lib/orderMapping";

/** Argentina no aplica horario de verano desde 2009: UTC-3 fijo. */
const ART_OFFSET_MS = 3 * 60 * 60 * 1000;

type Granularity = "day" | "week" | "month" | "year";

/** Fecha UTC del instante, desplazada a la hora argentina. */
function artDate(iso: string): Date {
  return new Date(new Date(iso).getTime() - ART_OFFSET_MS);
}

/** Clave YYYY-MM-DD del instante en hora argentina. */
function artDayKey(iso: string): string {
  return artDate(iso).toISOString().slice(0, 10);
}

function addDayKey(key: string, n: number): string {
  const d = new Date(`${key}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Bucket (día / lunes de la semana / mes / año) de una fecha ART. */
function bucketOfDay(dayKey: string, granularity: Granularity): string {
  if (granularity === "day") return dayKey;
  if (granularity === "week") {
    const d = new Date(`${dayKey}T12:00:00.000Z`);
    const day = d.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setUTCDate(d.getUTCDate() + diff);
    return d.toISOString().slice(0, 10);
  }
  if (granularity === "month") return dayKey.slice(0, 7);
  return dayKey.slice(0, 4);
}

/**
 * Enumera todos los buckets entre dos instantes, en hora argentina, sin
 * repetir. El tope defensivo evita un bucle infinito con rangos inválidos.
 */
function enumerateBuckets(
  fromIso: string,
  toIso: string,
  granularity: Granularity
): string[] {
  const start = artDayKey(fromIso);
  const end = artDayKey(toIso);
  const keys = new Set<string>();
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 366 * 20) {
    keys.add(bucketOfDay(cursor, granularity));
    cursor = addDayKey(cursor, 1);
    guard += 1;
  }
  return Array.from(keys).sort();
}

/** Estados que NO representan una venta válida. */
function isCancelledOrder(o: any): boolean {
  return (
    o.fulfillment_status === "cancelled" ||
    o.payment_status === "expired" ||
    o.payment_status === "rejected" ||
    o.payment_status === "refunded"
  );
}

function isValidSale(o: any): boolean {
  return !isCancelledOrder(o);
}

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

/** Umbral de stock bajo configurado en `store_settings.key='low_stock_threshold'`. */
async function getLowStockThreshold(admin: any): Promise<number> {
  try {
    const { data } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "low_stock_threshold")
      .maybeSingle();
    const raw = data?.value;
    let n = NaN;
    if (typeof raw === "number") n = raw;
    else if (typeof raw === "string") n = Number(raw);
    else if (raw && typeof raw === "object") {
      const v = (raw as any).value ?? (raw as any).threshold;
      n = typeof v === "number" ? v : Number(v);
    }
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_LOW_STOCK_THRESHOLD;
  } catch {
    return DEFAULT_LOW_STOCK_THRESHOLD;
  }
}

async function fetchOrdersInRange(from: string, to: string): Promise<any[]> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("orders")
    .select(
      "id, order_number, created_at, payment_status, fulfillment_status, shipping_status, payment_method, total_cents, subtotal_cents, shipping_cents, discount_cents, payment_amount_paid_cents, payment_paid_at, customer_name, customer_phone, customer_email, user_id, stock_released, order_items(product_id, name, brand_name, image_url, quantity, unit_price_cents, line_total_cents, cost_cents)"
    )
    .gte("created_at", from)
    .lte("created_at", to);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export interface Kpis {
  totalOrders: number;
  pendingPayment: number;
  paidOrders: number;
  cancelledOrders: number;
  totalRevenue: number; // pesos, ventas válidas
  collectedRevenue: number; // pesos, pagado
  pendingCollection: number; // pesos
  averageTicket: number; // pesos
  pendingDispatch: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  comparison: {
    revenueChange: number; // % vs período anterior
    ordersChange: number;
    ticketChange: number;
  };
}

export async function getKpis(from: string, to: string): Promise<Kpis> {
  const admin = getSupabaseAdmin();
  const current = await fetchOrdersInRange(from, to);

  // Período anterior (misma duración, sin solaparse con el actual).
  const duration = new Date(to).getTime() - new Date(from).getTime();
  const prevFrom = new Date(new Date(from).getTime() - duration).toISOString();
  const prevTo = new Date(new Date(from).getTime() - 1).toISOString();
  const previous = await fetchOrdersInRange(prevFrom, prevTo);

  function calc(orders: any[]) {
    const valid = orders.filter(isValidSale);
    const cancelled = orders.filter(isCancelledOrder).length;
    const paid = valid.filter((o) => o.payment_status === "paid");
    const revenue = valid.reduce((a, o) => a + (o.total_cents ?? 0), 0);
    const collected = paid.reduce(
      (a, o) => a + (o.payment_amount_paid_cents ?? o.total_cents ?? 0),
      0
    );
    const pendingPayment = valid.filter(
      (o) => o.payment_status === "pending" || o.payment_status === "partial"
    ).length;
    const pendingDispatch = paid.filter(
      (o) => o.shipping_status === "sin_preparar" || o.shipping_status === "preparando"
    ).length;
    return {
      totalOrders: orders.length,
      cancelled,
      paidOrders: paid.length,
      pendingPayment,
      pendingDispatch,
      revenue,
      collected,
      averageTicket: valid.length > 0 ? revenue / valid.length : 0,
    };
  }

  const c = calc(current);
  const p = calc(previous);

  // Stock: solo productos activos (los inactivos no son alertas de reposición).
  const lowStockThreshold = await getLowStockThreshold(admin);
  const { data: products } = await admin
    .from("products")
    .select("stock")
    .eq("is_active", true);
  const lowStock = (products ?? []).filter(
    (pr: any) => pr.stock > 0 && pr.stock <= lowStockThreshold
  ).length;
  const outOfStock = (products ?? []).filter((pr: any) => pr.stock === 0).length;

  const pct = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : 0);

  return {
    totalOrders: c.totalOrders,
    pendingPayment: c.pendingPayment,
    paidOrders: c.paidOrders,
    cancelledOrders: c.cancelled,
    totalRevenue: centsToPesos(c.revenue),
    collectedRevenue: centsToPesos(c.collected),
    pendingCollection: centsToPesos(c.revenue - c.collected),
    averageTicket: centsToPesos(c.averageTicket),
    pendingDispatch: c.pendingDispatch,
    lowStockProducts: lowStock,
    outOfStockProducts: outOfStock,
    comparison: {
      revenueChange: pct(c.revenue, p.revenue),
      ordersChange: pct(c.totalOrders, p.totalOrders),
      ticketChange: pct(c.averageTicket, p.averageTicket),
    },
  };
}

export interface SeriesPoint {
  key: string; // label
  revenue: number; // pesos
  orders: number;
  prevRevenue: number;
  prevOrders: number;
}

export async function getSalesSeries(
  from: string,
  to: string,
  granularity: Granularity
): Promise<SeriesPoint[]> {
  const duration = new Date(to).getTime() - new Date(from).getTime();
  const prevFrom = new Date(new Date(from).getTime() - duration).toISOString();
  const prevTo = new Date(new Date(from).getTime() - 1).toISOString();

  const [cur, prev] = await Promise.all([
    fetchOrdersInRange(from, to),
    fetchOrdersInRange(prevFrom, prevTo),
  ]);

  function aggregate(orders: any[]): Map<string, { revenue: number; orders: number }> {
    const m = new Map<string, { revenue: number; orders: number }>();
    for (const o of orders) {
      if (!isValidSale(o)) continue;
      const k = bucketOfDay(artDayKey(o.created_at), granularity);
      const e = m.get(k) ?? { revenue: 0, orders: 0 };
      e.revenue += o.total_cents ?? 0;
      e.orders += 1;
      m.set(k, e);
    }
    return m;
  }

  const curMap = aggregate(cur);
  const prevMap = aggregate(prev);

  // Series completas: incluyen los buckets sin ventas (en 0).
  const currentKeys = enumerateBuckets(from, to, granularity);
  const prevKeys = enumerateBuckets(prevFrom, prevTo, granularity);

  return currentKeys.map((k, i) => {
    const c = curMap.get(k) ?? { revenue: 0, orders: 0 };
    const pk = prevKeys[i];
    const p = (pk ? prevMap.get(pk) : undefined) ?? { revenue: 0, orders: 0 };
    return {
      key: k,
      revenue: centsToPesos(c.revenue),
      orders: c.orders,
      prevRevenue: centsToPesos(p.revenue),
      prevOrders: p.orders,
    };
  });
}

export interface CommercialSummary {
  /** Facturación actual. */
  revenue: number;
  /** Facturación período anterior equivalente. */
  prevRevenue: number;
  revenueChange: number | null;
  /** Pedidos válidos actual / anterior. */
  orders: number;
  prevOrders: number;
  ordersChange: number | null;
  /** Ticket promedio actual / anterior. */
  averageTicket: number;
  prevAverageTicket: number;
  ticketChange: number | null;
  /** Unidades vendidas actual / anterior. */
  unitsSold: number;
  prevUnitsSold: number;
  unitsChange: number | null;
  /** Mejor día del período por facturación. */
  bestDay: string | null;
  bestDayRevenue: number;
  bestDayOrders: number;
}

function pctOrNull(cur: number, prev: number): number | null {
  if (prev > 0) return ((cur - prev) / prev) * 100;
  return null; // sin datos previos: no inventar
}

/** Resumen de rendimiento comercial (reemplaza "Evolución de ventas" si no aporta). */
export async function getCommercialSummary(from: string, to: string): Promise<CommercialSummary> {
  const duration = new Date(to).getTime() - new Date(from).getTime();
  const prevFrom = new Date(new Date(from).getTime() - duration).toISOString();
  const prevTo = new Date(new Date(from).getTime() - 1).toISOString();
  const [cur, prev] = await Promise.all([
    fetchOrdersInRange(from, to),
    fetchOrdersInRange(prevFrom, prevTo),
  ]);

  function calc(orders: any[]) {
    const valid = orders.filter(isValidSale);
    const revenue = valid.reduce((a, o) => a + (o.total_cents ?? 0), 0);
    const units = valid.reduce(
      (a, o) =>
        a +
        (o.order_items ?? []).reduce((b: number, it: any) => b + (it.quantity ?? 0), 0),
      0
    );
    return {
      revenue,
      orders: valid.length,
      averageTicket: valid.length > 0 ? revenue / valid.length : 0,
      unitsSold: units,
    };
  }

  const c = calc(cur);
  const p = calc(prev);

  // Mejor día por facturación (ART), días sin ventas no ganan.
  const byDay = new Map<string, { revenue: number; orders: number }>();
  for (const o of cur.filter(isValidSale)) {
    const k = artDayKey(o.created_at);
    const e = byDay.get(k) ?? { revenue: 0, orders: 0 };
    e.revenue += o.total_cents ?? 0;
    e.orders += 1;
    byDay.set(k, e);
  }
  let bestDay: string | null = null;
  let bestDayRevenue = 0;
  let bestDayOrders = 0;
  for (const [k, e] of byDay) {
    if (e.revenue > bestDayRevenue) {
      bestDay = k;
      bestDayRevenue = e.revenue;
      bestDayOrders = e.orders;
    }
  }

  return {
    revenue: centsToPesos(c.revenue),
    prevRevenue: centsToPesos(p.revenue),
    revenueChange: pctOrNull(c.revenue, p.revenue),
    orders: c.orders,
    prevOrders: p.orders,
    ordersChange: pctOrNull(c.orders, p.orders),
    averageTicket: centsToPesos(c.averageTicket),
    prevAverageTicket: centsToPesos(p.averageTicket),
    ticketChange: pctOrNull(c.averageTicket, p.averageTicket),
    unitsSold: c.unitsSold,
    prevUnitsSold: p.unitsSold,
    unitsChange: pctOrNull(c.unitsSold, p.unitsSold),
    bestDay,
    bestDayRevenue: centsToPesos(bestDayRevenue),
    bestDayOrders,
  };
}

export interface MonthlyRow {
  month: string; // YYYY-MM
  /** Pedidos TOTALES registrados en el mes, independientemente de estado. */
  orders: number;
  /** Pedidos válidos (no cancelados/expirados/rechazados/reembolsados). */
  ordersValid: number;
  revenue: number; // pesos, facturación válida
  collected: number; // pesos, pagos confirmados
  pendingCollection: number; // pesos
  averageTicket: number; // facturación / pedidos válidos
  /** Var % facturación vs mismo mes del año anterior. null si no hay datos previos. */
  change: number | null;
  hasPrevious: boolean;
}

export async function getMonthly(year: number): Promise<{
  rows: MonthlyRow[];
  bestMonth: string | null;
  totalRevenue: number;
  growthVsPrevYear: number | null;
}> {
  // Límites del año en hora argentina (UTC-3): 01/01 00:00 → 31/12 23:59:59.
  // Si se usaran los límites UTC, las ventas del 31/12 a la tarde/noche
  // quedarían afuera del año.
  const from = `${year}-01-01T03:00:00.000Z`;
  const to = `${year + 1}-01-01T02:59:59.999Z`;
  const rows = await fetchOrdersInRange(from, to);

  // Año anterior para el crecimiento interanual.
  const prevFrom = `${year - 1}-01-01T03:00:00.000Z`;
  const prevTo = `${year}-01-01T02:59:59.999Z`;
  const prevRows = await fetchOrdersInRange(prevFrom, prevTo);

  const byMonth = new Map<
    string,
    { orders: number; ordersValid: number; revenue: number; collected: number; pending: number }
  >();
  for (let m = 1; m <= 12; m++) {
    const k = `${year}-${String(m).padStart(2, "0")}`;
    byMonth.set(k, { orders: 0, ordersValid: 0, revenue: 0, collected: 0, pending: 0 });
  }
  for (const o of rows) {
    const k = artDayKey(o.created_at).slice(0, 7);
    const e = byMonth.get(k);
    if (!e) continue;
    // `Pedidos` = total registrado, independientemente de estado.
    e.orders += 1;
    if (!isValidSale(o)) continue;
    e.ordersValid += 1;
    e.revenue += o.total_cents ?? 0;
    if (o.payment_status === "paid") {
      e.collected += o.payment_amount_paid_cents ?? o.total_cents ?? 0;
    } else {
      e.pending += o.total_cents ?? 0;
    }
  }

  // Facturación del mismo mes del año anterior (VAR % interanual, no mes anterior).
  const prevYearByMonth = new Map<string, number>();
  for (const o of prevRows) {
    if (!isValidSale(o)) continue;
    const k = artDayKey(o.created_at).slice(0, 7);
    prevYearByMonth.set(k, (prevYearByMonth.get(k) ?? 0) + (o.total_cents ?? 0));
  }

  const result: MonthlyRow[] = [];
  for (let m = 1; m <= 12; m++) {
    const k = `${year}-${String(m).padStart(2, "0")}`;
    const e = byMonth.get(k)!;
    const prevKey = `${year - 1}-${String(m).padStart(2, "0")}`;
    const prevRevenue = prevYearByMonth.get(prevKey) ?? 0;
    const hasPrevious = prevYearByMonth.has(prevKey) && prevRevenue > 0;
    // Sin datos en el período anterior: null, no inventar 0%.
    const change = hasPrevious ? ((e.revenue - prevRevenue) / prevRevenue) * 100 : null;
    result.push({
      month: k,
      orders: e.orders,
      ordersValid: e.ordersValid,
      revenue: centsToPesos(e.revenue),
      collected: centsToPesos(e.collected),
      pendingCollection: centsToPesos(e.pending),
      averageTicket: e.ordersValid > 0 ? centsToPesos(e.revenue / e.ordersValid) : 0,
      change,
      hasPrevious,
    });
  }

  const best = result.reduce((a, b) => (b.revenue > a.revenue ? b : a), result[0]);
  const bestMonth = best && best.revenue > 0 ? best.month : null;
  const totalCents = Array.from(byMonth.values()).reduce((a, e) => a + e.revenue, 0);
  const prevYearRevenue = prevRows
    .filter(isValidSale)
    .reduce((a: number, o: any) => a + (o.total_cents ?? 0), 0);
  // Sin datos el año anterior: null, no inventar 0%.
  const growth =
    prevYearRevenue > 0 ? ((totalCents - prevYearRevenue) / prevYearRevenue) * 100 : null;

  return {
    rows: result,
    bestMonth,
    totalRevenue: centsToPesos(totalCents),
    growthVsPrevYear: growth,
  };
}

export interface ProductRanking {
  productId: string;
  name: string;
  brandName: string;
  imageUrl: string | null;
  unitsSold: number;
  orderCount: number;
  revenue: number; // pesos
  share: number; // % del ingreso por productos
}

export interface ProductMargin {
  productId: string;
  name: string;
  unitsSold: number;
  salePrice: number; // precio promedio por unidad, pesos
  unitCost: number | null; // costo snapshot promedio por unidad, pesos
  grossProfitPerUnit: number | null;
  marginPct: number | null;
  revenue: number;
  cost: number | null;
  grossProfit: number | null;
  incomplete: boolean;
}

/**
 * Margen de ganancia por producto vendido. Fórmulas:
 *   ganancia bruta = precio - costo
 *   margen %       = ganancia / precio * 100
 * Si alguna unidad no tiene `order_items.cost_cents`, el producto queda marcado
 * incompleto; NO se usa `products.cost_cents` actual.
 */
export async function getProductMargin(from: string, to: string): Promise<ProductMargin[]> {
  const orders = await fetchOrdersInRange(from, to);
  const valid = orders.filter(isValidSale);

  const agg = new Map<
    string,
    { name: string; units: number; revenue: number; cost: number; unknownUnits: number }
  >();

  for (const o of valid) {
    for (const it of o.order_items ?? []) {
      const e = agg.get(it.product_id) ?? {
        name: it.name,
        units: 0,
        revenue: 0,
        cost: 0,
        unknownUnits: 0,
      };
      const qty = it.quantity ?? 0;
      e.units += qty;
      e.revenue += it.line_total_cents ?? 0;
      if (it.cost_cents == null) e.unknownUnits += qty;
      else e.cost += it.cost_cents * qty;
      if (!e.name) e.name = it.name;
      agg.set(it.product_id, e);
    }
  }

  return Array.from(agg.entries())
    .map(([productId, e]) => {
      const complete = e.units > 0 && e.unknownUnits === 0;
      const revenueCents = e.revenue;
      const costCents = complete ? e.cost : null;
      const profitCents = costCents == null ? null : revenueCents - costCents;
      return {
        productId,
        name: e.name,
        unitsSold: e.units,
        salePrice: e.units > 0 ? centsToPesos(revenueCents / e.units) : 0,
        unitCost: costCents == null || e.units === 0 ? null : centsToPesos(costCents / e.units),
        grossProfitPerUnit: profitCents == null || e.units === 0 ? null : centsToPesos(profitCents / e.units),
        marginPct:
          profitCents == null || revenueCents <= 0
            ? null
            : (profitCents / revenueCents) * 100,
        revenue: centsToPesos(revenueCents),
        cost: costCents == null ? null : centsToPesos(costCents),
        grossProfit: profitCents == null ? null : centsToPesos(profitCents),
        incomplete: !complete,
      };
    })
    .sort((a, b) => b.unitsSold - a.unitsSold || a.name.localeCompare(b.name));
}

export async function getProductRanking(
  from: string,
  to: string
): Promise<{
  top: ProductRanking[];
  least: ProductRanking[];
  noSales: string[];
  topRevenue: ProductRanking[];
  all: ProductRanking[];
}> {
  const orders = await fetchOrdersInRange(from, to);
  const valid = orders.filter(isValidSale);

  const agg = new Map<
    string,
    {
      name: string;
      brandName: string;
      imageUrl: string | null;
      units: number;
      orders: Set<string>;
      revenue: number;
    }
  >();
  for (const o of valid) {
    for (const it of o.order_items ?? []) {
      const e =
        agg.get(it.product_id) ?? {
          name: it.name,
          brandName: it.brand_name,
          imageUrl: it.image_url ?? null,
          units: 0,
          orders: new Set<string>(),
          revenue: 0,
        };
      e.units += it.quantity;
      e.orders.add(o.id);
      e.revenue += it.line_total_cents ?? 0;
      if (!e.name) e.name = it.name;
      if (!e.imageUrl) e.imageUrl = it.image_url ?? null;
      agg.set(it.product_id, e);
    }
  }

  const totalRevenue = Array.from(agg.values()).reduce((a, e) => a + e.revenue, 0);
  const ranking: ProductRanking[] = Array.from(agg.entries()).map(([id, e]) => ({
    productId: id,
    name: e.name,
    brandName: e.brandName,
    imageUrl: e.imageUrl,
    unitsSold: e.units,
    orderCount: e.orders.size,
    revenue: centsToPesos(e.revenue),
    share: totalRevenue > 0 ? (e.revenue / totalRevenue) * 100 : 0,
  }));

  // Orden determinista y estable: unidades, luego facturación, luego nombre.
  // Sin el desempate, dos productos con las mismas unidades quedaban en un
  // orden arbitrario (dependía del orden de llegada de los pedidos).
  const byUnitsDesc = (a: ProductRanking, b: ProductRanking) =>
    b.unitsSold - a.unitsSold ||
    b.revenue - a.revenue ||
    a.name.localeCompare(b.name);

  const top = [...ranking].sort(byUnitsDesc).slice(0, 10);
  const topRevenue = [...ranking]
    .sort(
      (a, b) =>
        b.revenue - a.revenue ||
        b.unitsSold - a.unitsSold ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 10);
  // Ranking completo (todos los productos con ventas), ordenado por unidades.
  const all = [...ranking].sort(byUnitsDesc);

  // Productos activos: los que vendieron + los que no vendieron nada.
  // Columnas REALES de products: brand_id (FK a brands) e images (array).
  // Antes se pedía brand_name/image, PostgREST respondía 400 y, al no
  // chequear el error, los sin ventas se perdían del ranking en silencio.
  const admin = getSupabaseAdmin();
  let allProducts: any[] | null;
  let productsError: any;
  {
    const res = await admin
      .from("products")
      .select("id, name, brand_id, images, is_active")
      .eq("is_active", true);
    allProducts = res.data;
    productsError = res.error;
  }
  if (productsError) {
    // Fallback mínimo: al menos los nombres para no perder el ranking.
    const fallback = await admin
      .from("products")
      .select("id, name, is_active")
      .eq("is_active", true);
    allProducts = fallback.data;
    productsError = fallback.error;
    if (productsError) throw new Error(productsError.message);
  }
  const { data: brandRows } = await admin.from("brands").select("id, name");
  const brandNameById = new Map<string, string>(
    (brandRows ?? []).map((b: any) => [b.id, b.name])
  );
  const soldIds = new Set(agg.keys());
  const zeroSales: ProductRanking[] = (allProducts ?? [])
    .filter((p: any) => !soldIds.has(p.id))
    .map((p: any) => ({
      productId: p.id,
      name: p.name ?? "",
      brandName: p.brand_id ? (brandNameById.get(p.brand_id) ?? p.brand_id) : "",
      imageUrl: Array.isArray(p.images) ? (p.images[0] ?? null) : null,
      unitsSold: 0,
      orderCount: 0,
      revenue: 0,
      share: 0,
    }));
  const noSales = zeroSales.map((r) => r.name);

  // "Menos vendidos": TODOS los activos de menor a mayor. Los que no vendieron
  // nada (0 unidades) son los que menos vendieron y van primero; si no se
  // incluyeran, el ranking mostraría productos que sí vendieron por debajo de
  // los que no vendieron ningún unidad.
  const least = [...ranking, ...zeroSales]
    .sort(
      (a, b) =>
        a.unitsSold - b.unitsSold ||
        a.revenue - b.revenue ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 10);

  return { top, least, noSales, topRevenue, all };
}

export interface PaymentMethodRow {
  method: string;
  count: number;
  collected: number; // pesos
  share: number;
}

export async function getPaymentMethods(
  from: string,
  to: string
): Promise<PaymentMethodRow[]> {
  const orders = await fetchOrdersInRange(from, to);
  const paid = orders.filter(
    (o) => isValidSale(o) && o.payment_status === "paid"
  );
  // Cobrado efectivo: `payment_amount_paid_cents`; si no, total del pedido pagado.
  const amountOf = (o: any) => o.payment_amount_paid_cents ?? o.total_cents ?? 0;
  const total = paid.reduce((a, o) => a + amountOf(o), 0);
  const agg = new Map<string, { count: number; collected: number }>();
  for (const o of paid) {
    const m = o.payment_method ?? "otro";
    const e = agg.get(m) ?? { count: 0, collected: 0 };
    e.count += 1;
    e.collected += amountOf(o);
    agg.set(m, e);
  }
  return Array.from(agg.entries()).map(([method, e]) => ({
    method,
    count: e.count,
    collected: centsToPesos(e.collected),
    share: total > 0 ? (e.collected / total) * 100 : 0,
  }));
}

export async function getWeekday(
  from: string,
  to: string
): Promise<{ day: number; label: string; orders: number; revenue: number }[]> {
  const orders = await fetchOrdersInRange(from, to);
  const valid = orders.filter(isValidSale);
  const labels = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  const agg = Array.from({ length: 7 }, (_, i) => ({
    day: i,
    label: labels[i],
    orders: 0,
    revenue: 0,
  }));
  for (const o of valid) {
    const day = artDate(o.created_at).getUTCDay();
    agg[day].orders += 1;
    agg[day].revenue += o.total_cents ?? 0;
  }
  return agg.map((a) => ({ ...a, revenue: centsToPesos(a.revenue) }));
}

export interface SalesByDayRow {
  /** Número de día del mes (1-31). */
  day: number;
  /** Fecha completa ART YYYY-MM-DD. */
  date: string;
  /** Día de la semana en español. */
  weekday: string;
  orders: number;
  revenue: number;
}

const WEEKDAY_LABELS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

/**
 * Ventas por día real (no resumen semanal). `from`/`to` acotan un mes.
 * Días sin ventas se devuelven con `orders=0, revenue=0`, no valores ficticios.
 * Respeta días reales del mes y años bisiestos. Agrupa en hora argentina.
 * Usa `created_at` de pedidos válidos (mismo criterio que `getWeekday`).
 */
export async function getSalesByDay(from: string, to: string): Promise<SalesByDayRow[]> {
  const orders = await fetchOrdersInRange(from, to);
  const valid = orders.filter(isValidSale);
  const keys = enumerateBuckets(from, to, "day"); // todos los días reales, cronológicos
  const agg = new Map<string, { orders: number; revenue: number }>();
  for (const k of keys) agg.set(k, { orders: 0, revenue: 0 });
  for (const o of valid) {
    const k = artDayKey(o.created_at);
    const e = agg.get(k);
    if (!e) continue; // día fuera del rango acotado
    e.orders += 1;
    e.revenue += o.total_cents ?? 0;
  }
  return keys.map((k) => {
    const e = agg.get(k)!;
    const weekdayIndex = new Date(`${k}T12:00:00.000Z`).getUTCDay();
    return {
      day: Number(k.slice(8, 10)),
      date: k,
      weekday: WEEKDAY_LABELS[weekdayIndex],
      orders: e.orders,
      revenue: centsToPesos(e.revenue),
    };
  });
}

export async function getRecentActivity(limit = 20): Promise<any[]> {
  const admin = getSupabaseAdmin();
  // Auditoría GLOBAL (no solo pedidos). `order_activity_log` sigue existiendo
  // para el historial visible dentro de cada pedido.
  const { data, error } = await admin
    .from("audit_log")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);

  return (data ?? []).map((r: any) => ({
    ...r,
    order_id: r.entity === "orders" ? r.entity_id : null,
    event_type: r.action ?? r.event_type ?? "audit",
    field: r.module ?? r.entity ?? null,
    old_value: r.before_data == null ? null : JSON.stringify(r.before_data).slice(0, 300),
    new_value: r.after_data == null ? null : JSON.stringify(r.after_data).slice(0, 300),
    actor_name: r.actor_name ?? r.actor ?? null,
    orderNumber: r.order_number ?? (r.entity === "orders" ? r.entity_id : null),
    customerName: r.actor_name ?? null,
  }));
}

export async function getAlerts(): Promise<{
  pendingPayment: any[];
  paidNotDispatched: any[];
  noTracking: any[];
  shippingProblems: any[];
  lowStock: any[];
  outOfStock: any[];
  lowStockThreshold: number;
}> {
  const admin = getSupabaseAdmin();
  const { data: orders } = await admin
    .from("orders")
    .select(
      "id, order_number, customer_name, customer_phone, payment_status, shipping_status, shipping_tracking_code, created_at, total_cents, fulfillment_status"
    )
    .neq("fulfillment_status", "cancelled")
    .order("created_at", { ascending: false });

  // Solo ventas válidas: un pedido expirado/reembolsado no es una alerta de cobro.
  const active = (orders ?? []).filter(isValidSale);

  const pendingPayment = active.filter(
    (o: any) => o.payment_status === "pending" || o.payment_status === "partial"
  );
  const paidNotDispatched = active.filter(
    (o: any) =>
      o.payment_status === "paid" &&
      (o.shipping_status === "sin_preparar" || o.shipping_status === "preparando")
  );
  const noTracking = active.filter(
    (o: any) =>
      (o.shipping_status === "despachado" || o.shipping_status === "en_transito") &&
      !o.shipping_tracking_code
  );
  const shippingProblems = active.filter((o: any) => o.shipping_status === "problema");

  const { data: products } = await admin
    .from("products")
    .select("id, name, stock, is_active")
    .eq("is_active", true);
  const lowStockThreshold = await getLowStockThreshold(admin);
  const lowStock = (products ?? []).filter(
    (p: any) => p.stock > 0 && p.stock <= lowStockThreshold
  );
  const outOfStock = (products ?? []).filter((p: any) => p.stock === 0);

  return { pendingPayment, paidNotDispatched, noTracking, shippingProblems, lowStock, outOfStock, lowStockThreshold };
}

export interface Profitability {
  /** Facturación de productos (subtotal, sin envío) de pedidos válidos con costo completo. */
  revenue: number;
  /** Envío cobrado en esos pedidos (informativo; no se descuenta su costo). */
  shippingRevenue: number;
  /** Costo de adquisición: snapshot `order_items.cost_cents`; si es NULL el pedido queda incompleto. */
  cost: number;
  /** Ganancia BRUTA = facturación - costo de adquisición. NO es ganancia neta. */
  grossProfit: number;
  /** Margen bruto % = ganancia bruta / facturación. */
  margin: number;
  hasCostData: boolean;
  /** Rentabilidad incompleta si hay pedidos con costo desconocido. */
  incomplete: boolean;
  /** Pedidos válidos en el período. */
  ordersTotal: number;
  ordersWithCost: number;
  ordersWithoutCost: number;
  /** % de pedidos válidos con costo completo. */
  coveragePct: number;
  /** Unidades sin costo (ni snapshot ni `products.cost_cents`) no se asumen 0. */
  unitsCostUnknown: number;
}

export async function getProfitability(
  from: string,
  to: string
): Promise<Profitability> {
  const orders = await fetchOrdersInRange(from, to);
  // Rentabilidad sobre VENTAS VÁLIDAS (no canceladas/expiradas/rechazadas/
  // reembolsadas). `Cobrado` es métrica aparte; no se mezcla con facturación.
  const valid = orders.filter(isValidSale);

  // Costo de adquisición: sólo snapshot histórico del ítem
  // (`order_items.cost_cents`, el vigente al momento de la venta). Los pedidos
  // sin snapshot NO se rellenan con el costo actual del producto: se marcan
  // como incompletos. No se inventan costos históricos.
  const unitCostOf = (it: any): number | null =>
    it.cost_cents != null ? it.cost_cents : null;

  let revenue = 0;
  let shippingRevenue = 0;
  let cost = 0;
  let ordersWithCost = 0;
  let ordersWithoutCost = 0;
  let unitsCostUnknown = 0;

  for (const o of valid) {
    const items = o.order_items ?? [];
    const fullyCosted =
      items.length > 0 && items.every((it: any) => unitCostOf(it) != null);

    if (!fullyCosted) {
      // Si falta el costo de un solo ítem, el pedido NO entra ni en facturación
      // ni en costo: sumar solo una parte sobrestimaría la ganancia. Costo
      // desconocido NO se asume 0.
      ordersWithoutCost += 1;
      unitsCostUnknown += items.reduce(
        (a: number, it: any) => a + (unitCostOf(it) == null ? (it.quantity ?? 0) : 0),
        0
      );
      continue;
    }

    ordersWithCost += 1;
    // productRevenue = total - envío (equivale al subtotal, ya con descuentos).
    revenue += Math.max(
      0,
      (o.total_cents ?? 0) - (o.shipping_cents ?? 0)
    );
    shippingRevenue += o.shipping_cents ?? 0;
    for (const it of items) {
      cost += (unitCostOf(it) ?? 0) * (it.quantity ?? 0);
    }
  }

  const grossProfit = revenue - cost;
  const margin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;

  return {
    revenue: centsToPesos(revenue),
    shippingRevenue: centsToPesos(shippingRevenue),
    cost: centsToPesos(cost),
    grossProfit: centsToPesos(grossProfit),
    margin,
    hasCostData: ordersWithCost > 0,
    incomplete: ordersWithoutCost > 0,
    ordersTotal: valid.length,
    ordersWithCost,
    ordersWithoutCost,
    coveragePct: valid.length > 0 ? (ordersWithCost / valid.length) * 100 : 0,
    unitsCostUnknown,
  };
}

// ===========================================================================
// Evolución de ventas (filtros por día / semana / mes / año)
// ===========================================================================
// Serie independiente del período global del dashboard. Cada modo enumera TODOS
// los buckets del período elegido (incluidos los que no tuvieron ventas, en 0)
// y compara contra el período anterior equivalente en ART (UTC-3).

export type EvolutionMode = "day" | "week" | "month" | "year";

export interface EvolutionPoint {
  /** Clave estable del bucket: YYYY-MM-DD (día), YYYY-MM-Wn (semana), YYYY-MM (mes), YYYY (año). */
  key: string;
  /** Etiqueta legible para el eje. */
  label: string;
  /** Inicio del bucket (ISO, hora argentina). */
  from: string;
  /** Fin del bucket (ISO, hora argentina). */
  to: string;
  /** Facturación válida del bucket (pesos). */
  revenue: number;
  /** Pedidos válidos del bucket. */
  orders: number;
  /** Facturación del bucket equivalente del período anterior. */
  prevRevenue: number;
  /** Pedidos del bucket equivalente del período anterior. */
  prevOrders: number;
}

export interface EvolutionTotals {
  revenue: number;
  orders: number;
  prevRevenue: number;
  prevOrders: number;
}

export interface EvolutionResult {
  mode: EvolutionMode;
  /** Rango total consultado (ISO ART). */
  from: string;
  to: string;
  /** Período mostrado, p. ej. "Noviembre 2026", "Año 2026" o "2025 – 2026". */
  label: string;
  points: EvolutionPoint[];
  totals: EvolutionTotals;
  /** Texto de comparación, p. ej. "vs. mes anterior". */
  comparisonLabel: string;
  /** Años con datos disponibles (para los selectores de año). */
  availableYears: number[];
}

export interface EvolutionParams {
  mode: EvolutionMode;
  year?: number;
  month?: number;
}

const MONTH_NAMES_ES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];
const MONTH_ABBR_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 00:00 ART del día `key` (YYYY-MM-DD) en ISO UTC. */
function artStartOfDay(key: string): string {
  return `${key}T03:00:00.000Z`;
}

/** 23:59:59.999 ART del día `key` en ISO UTC. */
function artEndOfDay(key: string): string {
  return `${addDayKey(key, 1)}T02:59:59.999Z`;
}

/** Cantidad real de días del mes (respeta años bisiestos). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Primera/última clave de día de un mes. */
function monthBounds(year: number, month: number): { first: string; last: string; days: number } {
  const mm = pad2(month);
  const days = daysInMonth(year, month);
  return { first: `${year}-${mm}-01`, last: `${year}-${mm}-${pad2(days)}`, days };
}

function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** Pedidos con sólo las columnas necesarias para las series (consulta liviana). */
async function fetchOrdersLightInRange(from: string, to: string): Promise<any[]> {
  if (!from || !to) return [];
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("orders")
    .select("created_at, payment_status, fulfillment_status, total_cents")
    .gte("created_at", from)
    .lte("created_at", to);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Agrupa ventas válidas por una clave derivada de la fecha ART. */
function aggregateLight(
  orders: any[],
  keyOf: (dayKey: string) => string
): Map<string, { revenue: number; orders: number }> {
  const map = new Map<string, { revenue: number; orders: number }>();
  for (const o of orders) {
    if (!isValidSale(o)) continue;
    const k = keyOf(artDayKey(o.created_at));
    const e = map.get(k) ?? { revenue: 0, orders: 0 };
    e.revenue += o.total_cents ?? 0;
    e.orders += 1;
    map.set(k, e);
  }
  return map;
}

/** Años con datos en la base (para selectores y modo anual). */
async function getOrderYearBounds(): Promise<{ min: number; max: number } | null> {
  const admin = getSupabaseAdmin();
  const ascRes: any = await admin
    .from("orders")
    .select("created_at")
    .order("created_at", { ascending: true })
    .limit(1);
  const descRes: any = await admin
    .from("orders")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1);
  const first = ascRes?.data?.[0]?.created_at;
  const last = descRes?.data?.[0]?.created_at;
  if (!first || !last) return null;
  const min = Number(artDayKey(first).slice(0, 4));
  const max = Number(artDayKey(last).slice(0, 4));
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
  return { min, max };
}

function pesos(cents: number): number {
  return centsToPesos(cents);
}

function finalizeEvolution(
  mode: EvolutionMode,
  from: string,
  to: string,
  label: string,
  points: EvolutionPoint[],
  comparisonLabel: string,
  availableYears: number[]
): EvolutionResult {
  const totals = points.reduce<EvolutionTotals>(
    (acc, p) => ({
      revenue: acc.revenue + p.revenue,
      orders: acc.orders + p.orders,
      prevRevenue: acc.prevRevenue + p.prevRevenue,
      prevOrders: acc.prevOrders + p.prevOrders,
    }),
    { revenue: 0, orders: 0, prevRevenue: 0, prevOrders: 0 }
  );
  return { mode, from, to, label, points, totals, comparisonLabel, availableYears };
}

async function evolutionByDay(
  year: number,
  month: number,
  availableYears: number[]
): Promise<EvolutionResult> {
  const { first, last, days } = monthBounds(year, month);
  const prev = prevMonth(year, month);
  const prevBounds = monthBounds(prev.year, prev.month);
  const from = artStartOfDay(first);
  const to = artEndOfDay(last);

  const [cur, prevRows] = await Promise.all([
    fetchOrdersLightInRange(from, to),
    fetchOrdersLightInRange(artStartOfDay(prevBounds.first), artEndOfDay(prevBounds.last)),
  ]);
  const curMap = aggregateLight(cur, (d) => d);
  const prevMap = aggregateLight(prevRows, (d) => d);

  const points: EvolutionPoint[] = [];
  for (let d = 1; d <= days; d++) {
    const key = `${year}-${pad2(month)}-${pad2(d)}`;
    const c = curMap.get(key) ?? { revenue: 0, orders: 0 };
    const prevDay = d <= prevBounds.days ? `${prev.year}-${pad2(prev.month)}-${pad2(d)}` : "";
    const p = prevDay
      ? prevMap.get(prevDay) ?? { revenue: 0, orders: 0 }
      : { revenue: 0, orders: 0 };
    points.push({
      key,
      label: `${pad2(d)}/${pad2(month)}`,
      from: artStartOfDay(key),
      to: artEndOfDay(key),
      revenue: pesos(c.revenue),
      orders: c.orders,
      prevRevenue: pesos(p.revenue),
      prevOrders: p.orders,
    });
  }
  return finalizeEvolution(
    "day",
    from,
    to,
    `${MONTH_NAMES_ES[month - 1]} ${year}`,
    points,
    "vs. mes anterior",
    availableYears
  );
}

async function evolutionByWeek(
  year: number,
  month: number,
  availableYears: number[]
): Promise<EvolutionResult> {
  const { first, last, days } = monthBounds(year, month);
  const prev = prevMonth(year, month);
  const prevBounds = monthBounds(prev.year, prev.month);
  const from = artStartOfDay(first);
  const to = artEndOfDay(last);

  const [cur, prevRows] = await Promise.all([
    fetchOrdersLightInRange(from, to),
    fetchOrdersLightInRange(artStartOfDay(prevBounds.first), artEndOfDay(prevBounds.last)),
  ]);
  const curMap = aggregateLight(cur, (d) => d);
  const prevMap = aggregateLight(prevRows, (d) => d);

  // Semanas del mes como bloques de 7 días: 1-7, 8-14, 15-21, 22-28 y 29-fin.
  // Sin solapamientos, cubren todos los días y la última puede ser parcial.
  const points: EvolutionPoint[] = [];
  for (let w = 0; w < 5; w++) {
    const startDay = w * 7 + 1;
    if (startDay > days) break;
    const endDay = Math.min((w + 1) * 7, days);

    let revenue = 0;
    let orders = 0;
    for (let d = startDay; d <= endDay; d++) {
      const e = curMap.get(`${year}-${pad2(month)}-${pad2(d)}`);
      if (e) {
        revenue += e.revenue;
        orders += e.orders;
      }
    }

    // Semana equivalente del mes anterior (mismo bloque). Si no existe, 0.
    let prevRevenue = 0;
    let prevOrders = 0;
    if (startDay <= prevBounds.days) {
      const prevEnd = Math.min((w + 1) * 7, prevBounds.days);
      for (let d = startDay; d <= prevEnd; d++) {
        const e = prevMap.get(`${prev.year}-${pad2(prev.month)}-${pad2(d)}`);
        if (e) {
          prevRevenue += e.revenue;
          prevOrders += e.orders;
        }
      }
    }

    points.push({
      key: `${year}-${pad2(month)}-W${w + 1}`,
      label: `Sem ${w + 1} (${startDay}-${endDay})`,
      from: artStartOfDay(`${year}-${pad2(month)}-${pad2(startDay)}`),
      to: artEndOfDay(`${year}-${pad2(month)}-${pad2(endDay)}`),
      revenue: pesos(revenue),
      orders,
      prevRevenue: pesos(prevRevenue),
      prevOrders,
    });
  }
  return finalizeEvolution(
    "week",
    from,
    to,
    `${MONTH_NAMES_ES[month - 1]} ${year}`,
    points,
    "vs. mes anterior",
    availableYears
  );
}

async function evolutionByMonth(year: number, availableYears: number[]): Promise<EvolutionResult> {
  const from = `${year}-01-01T03:00:00.000Z`;
  const to = `${year + 1}-01-01T02:59:59.999Z`;
  const prevFrom = `${year - 1}-01-01T03:00:00.000Z`;
  const prevTo = `${year}-01-01T02:59:59.999Z`;

  const [cur, prevRows] = await Promise.all([
    fetchOrdersLightInRange(from, to),
    fetchOrdersLightInRange(prevFrom, prevTo),
  ]);
  const curMap = aggregateLight(cur, (d) => d.slice(0, 7));
  const prevMap = aggregateLight(prevRows, (d) => d.slice(0, 7));

  const points: EvolutionPoint[] = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${pad2(m)}`;
    const { first, last } = monthBounds(year, m);
    const c = curMap.get(key) ?? { revenue: 0, orders: 0 };
    const p = prevMap.get(`${year - 1}-${pad2(m)}`) ?? { revenue: 0, orders: 0 };
    points.push({
      key,
      label: MONTH_ABBR_ES[m - 1],
      from: artStartOfDay(first),
      to: artEndOfDay(last),
      revenue: pesos(c.revenue),
      orders: c.orders,
      prevRevenue: pesos(p.revenue),
      prevOrders: p.orders,
    });
  }
  return finalizeEvolution("month", from, to, `Año ${year}`, points, "vs. año anterior", availableYears);
}

async function evolutionByYear(
  bounds: { min: number; max: number } | null,
  availableYears: number[]
): Promise<EvolutionResult> {
  if (!bounds) {
    return finalizeEvolution("year", "", "", "Sin datos", [], "vs. año anterior", availableYears);
  }
  const { min, max } = bounds;
  // Se incluye el año anterior al mínimo para poder comparar el primer año.
  const from = `${min - 1}-01-01T03:00:00.000Z`;
  const to = `${max + 1}-01-01T02:59:59.999Z`;
  const rows = await fetchOrdersLightInRange(from, to);
  const map = aggregateLight(rows, (d) => d.slice(0, 4));

  const points: EvolutionPoint[] = [];
  for (let y = min; y <= max; y++) {
    const c = map.get(String(y)) ?? { revenue: 0, orders: 0 };
    const p = map.get(String(y - 1)) ?? { revenue: 0, orders: 0 };
    points.push({
      key: String(y),
      label: String(y),
      from: artStartOfDay(`${y}-01-01`),
      to: artEndOfDay(`${y}-12-31`),
      revenue: pesos(c.revenue),
      orders: c.orders,
      prevRevenue: pesos(p.revenue),
      prevOrders: p.orders,
    });
  }
  const label = min === max ? `Año ${min}` : `${min} – ${max}`;
  return finalizeEvolution("year", from, to, label, points, "vs. año anterior", availableYears);
}

/**
 * Serie de evolución de ventas según el modo elegido.
 *
 * - `day`:   todos los días del mes (1..último), con ceros, vs. mes anterior.
 * - `week`:  semanas del mes (1-7, 8-14, …, última parcial), vs. mes anterior.
 * - `month`: los 12 meses del año, con ceros, vs. año anterior.
 * - `year`:  todos los años con datos (mín..máx), sin inventar años, vs. año anterior.
 *
 * Todos los totales usan `total_cents` de pedidos VÁLIDOS (mismas reglas que el
 * resto del dashboard) y se agrupan en hora argentina.
 */
export async function getEvolution(params: EvolutionParams): Promise<EvolutionResult> {
  const nowKey = artDayKey(new Date().toISOString());
  const fallbackYear = Number(nowKey.slice(0, 4));
  const fallbackMonth = Number(nowKey.slice(5, 7));
  const year =
    Number.isFinite(params.year) && (params.year as number) > 0
      ? (params.year as number)
      : fallbackYear;
  const month =
    Number.isFinite(params.month) && (params.month as number) >= 1 && (params.month as number) <= 12
      ? (params.month as number)
      : fallbackMonth;

  const bounds = await getOrderYearBounds();
  const availableYears = bounds
    ? Array.from({ length: bounds.max - bounds.min + 1 }, (_, i) => bounds.min + i)
    : [];

  let result: EvolutionResult;
  switch (params.mode) {
    case "week":
      result = await evolutionByWeek(year, month, availableYears);
      break;
    case "month":
      result = await evolutionByMonth(year, availableYears);
      break;
    case "year":
      result = await evolutionByYear(bounds, availableYears);
      break;
    case "day":
    default:
      result = await evolutionByDay(year, month, availableYears);
      break;
  }

  // Sin datos: igual ofrecemos el año consultado para que el selector no quede
  // vacío. El gráfico mostrará ceros, nunca datos ficticios.
  if (result.availableYears.length === 0) {
    result.availableYears = [year];
  }
  return result;
}
