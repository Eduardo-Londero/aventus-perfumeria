/**
 * Verificación del dashboard analítico (Fase F)
 * ==============================================
 * Estas pruebas ejecutan las funciones REALES de `dashboardService` contra un
 * cliente Supabase simulado con un escenario sembrado a mano. No tocan red ni
 * base de datos: el objetivo es comprobar la aritmética de KPIs, series,
 * ranking, medios de pago, día de la semana y rentabilidad.
 *
 * Escenario (zona horaria America/Argentina/Buenos_Aires, UTC-3):
 *
 *   Productos
 *     P1 Aventus  stock 10  costo $600
 *     P2 Sauvage  stock  3  sin costo
 *     P3 Bleu     stock  0  costo $400
 *     P4 Oud      stock 20  costo $500 (sin ventas)
 *     P5 Inactivo stock  0  sin costo (is_active = false)
 *
 *   Pedidos del período 2026-11-01 → 2026-11-30 (ART)
 *     O1 01/11 12:00 ART  paid   delivered   $2000  P1(costo) + P2(sin costo)  [mixto]
 *     O2 01/11 23:30 ART  paid   processing  $1000  P1(costo)                  [ART domingo]
 *     O3 03/11 15:00 ART  pending awaiting    $800  P3(costo)
 *     O4 04/11 09:00 ART  expired awaiting    $500  P2(sin costo)              [no es venta]
 *     O5 05/11 09:00 ART  refunded cancelled  $700  P1(costo)                  [no es venta]
 *     O6 06/11 09:00 ART  paid   shipped     $3050  P3(costo) + envío $50
 *
 *   Período anterior (2026-10-02 → 2026-10-31 ART)
 *     O7 20/10 09:00 ART  paid delivered  $1500  P1(costo)
 *     O8 25/10 09:00 ART  paid processing  $500  P2(sin costo)
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  type FakeDb = { orders: any[]; products: any[]; order_activity_log: any[]; brands: any[] };

  const state: { db: FakeDb } = {
    db: { orders: [], products: [], order_activity_log: [], brands: [] },
  };

  /** Columnas reales por tabla: un select inválido devuelve error 400 como PostgREST. */
  const TABLE_COLUMNS: Record<string, string[]> = {
    products: ["id", "name", "brand_id", "images", "is_active", "stock", "cost_cents"],
    brands: ["id", "slug", "name", "image_url", "is_active"],
  };

  class FakeQuery {
    private filters: Array<[string, string, any]> = [];
    private orderBy: { col: string; asc: boolean } | null = null;
    private limitN: number | null = null;
    private selectCols = "";

    constructor(private readonly table: string) {}

    select(cols?: string) {
      this.selectCols = cols ?? "";
      return this;
    }

    gte(col: string, value: any) {
      this.filters.push([col, "gte", value]);
      return this;
    }

    lte(col: string, value: any) {
      this.filters.push([col, "lte", value]);
      return this;
    }

    eq(col: string, value: any) {
      this.filters.push([col, "eq", value]);
      return this;
    }

    neq(col: string, value: any) {
      this.filters.push([col, "neq", value]);
      return this;
    }

    in(col: string, values: any[]) {
      this.filters.push([col, "in", values]);
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderBy = { col, asc: opts?.ascending ?? true };
      return this;
    }

    limit(n: number) {
      this.limitN = n;
      return this;
    }

    /** Proyecta las columnas pedidas, como PostgREST (si no, un select inválido pasaría). */
    private project(row: any): any {
      if (!this.selectCols) return row;
      if (this.table === "orders" && /order_items\s*\(/.test(this.selectCols)) {
        const inner = this.selectCols.match(/order_items\s*\(([^)]*)\)/)?.[1] ?? "";
        const cols = inner.split(",").map((c) => c.trim()).filter(Boolean);
        return {
          ...row,
          order_items: (row.order_items ?? []).map((item: any) => {
            const out: any = {};
            for (const col of cols) out[col] = item[col];
            return out;
          }),
        };
      }
      const cols = this.selectCols.split(",").map((c) => c.trim()).filter(Boolean);
      const out: any = {};
      for (const col of cols) out[col] = row[col];
      return out;
    }

    private matches(row: any): boolean {
      for (const [col, op, value] of this.filters) {
        const v = row[col];
        if (op === "eq" && v !== value) return false;
        if (op === "neq" && v === value) return false;
        if (op === "gte" && !(v >= value)) return false;
        if (op === "lte" && !(v <= value)) return false;
        if (op === "in" && !value.includes(v)) return false;
      }
      return true;
    }

    then(onFulfilled: any, onRejected: any) {
      // Reproduce el error de PostgREST ante columnas inexistentes (HTTP 400).
      const known = TABLE_COLUMNS[this.table];
      if (known && this.selectCols) {
        const requested = this.selectCols
          .replace(/order_items\s*\([^)]*\)/g, "")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        const bad = requested.find((c) => !known.includes(c.split("(")[0].trim()));
        if (bad) {
          return Promise.resolve({
            data: null,
            error: { code: "42703", message: `column ${this.table}.${bad} does not exist` },
          }).then(onFulfilled, onRejected);
        }
      }
      let rows = [...((state.db as any)[this.table] ?? [])].filter((r) =>
        this.matches(r)
      );
      if (this.orderBy) {
        const { col, asc } = this.orderBy;
        rows.sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0));
        if (!asc) rows.reverse();
      }
      if (this.limitN != null) rows = rows.slice(0, this.limitN);
      rows = rows.map((r) => this.project(r));
      return Promise.resolve({ data: rows, error: null }).then(
        onFulfilled,
        onRejected
      );
    }
  }

  return {
    state,
    client: { from: (table: string) => new FakeQuery(table) },
  };
});

vi.mock("@/lib/server/supabaseAdmin", () => ({
  getSupabaseAdmin: () => h.client,
}));

import {
  getAlerts,
  getKpis,
  getMonthly,
  getPaymentMethods,
  getProductRanking,
  getProfitability,
  getSalesSeries,
  getWeekday,
  getEvolution,
} from "@/lib/server/dashboardService";

const FROM = "2026-11-01T03:00:00.000Z"; // 01/11/2026 00:00 ART
const TO = "2026-12-01T02:59:59.999Z"; // 30/11/2026 23:59:59 ART

function item(o: {
  productId: string;
  name: string;
  brand: string;
  quantity: number;
  unitPriceCents: number;
  costCents: number | null;
  imageUrl?: string | null;
}) {
  return {
    product_id: o.productId,
    name: o.name,
    brand_name: o.brand,
    image_url: o.imageUrl ?? null,
    quantity: o.quantity,
    unit_price_cents: o.unitPriceCents,
    line_total_cents: o.unitPriceCents * o.quantity,
    cost_cents: o.costCents,
  };
}

function order(o: {
  id: string;
  createdAt: string;
  payment: string;
  fulfillment: string;
  shipping: string;
  method: string;
  subtotalCents: number;
  shippingCents?: number;
  items: any[];
}) {
  const shippingCents = o.shippingCents ?? 0;
  return {
    id: o.id,
    order_number: `AVT-${o.id.toUpperCase()}`,
    created_at: o.createdAt,
    payment_status: o.payment,
    fulfillment_status: o.fulfillment,
    shipping_status: o.shipping,
    payment_method: o.method,
    subtotal_cents: o.subtotalCents,
    shipping_cents: shippingCents,
    discount_cents: 0,
    total_cents: o.subtotalCents + shippingCents,
    customer_name: `Cliente ${o.id}`,
    customer_phone: "0000000000",
    customer_email: `${o.id}@example.com`,
    user_id: "user-1",
    stock_released: false,
    order_items: o.items,
  };
}

beforeEach(() => {
  h.state.db = {
    products: [
      { id: "p1", name: "Aventus", brand_id: "creed", images: ["https://cdn.example.com/p1.avif"], stock: 10, is_active: true, cost_cents: 60000 },
      { id: "p2", name: "Sauvage", brand_id: "dior", images: null, stock: 3, is_active: true, cost_cents: null },
      { id: "p3", name: "Bleu", brand_id: "chanel", images: ["https://cdn.example.com/p3.avif"], stock: 0, is_active: true, cost_cents: 40000 },
      { id: "p4", name: "Oud", brand_id: "creed", images: ["https://cdn.example.com/p4.avif"], stock: 20, is_active: true, cost_cents: 50000 },
      { id: "p5", name: "Inactivo", brand_id: null, images: null, stock: 0, is_active: false, cost_cents: null },
    ],
    brands: [
      { id: "creed", slug: "creed", name: "Creed", image_url: null, is_active: true },
      { id: "dior", slug: "dior", name: "Dior", image_url: null, is_active: true },
      { id: "chanel", slug: "chanel", name: "Chanel", image_url: null, is_active: true },
    ],
    order_activity_log: [
      {
        id: "log-1",
        order_id: "o6",
        actor: "admin",
        event_type: "payment_confirmed",
        field: null,
        old_value: null,
        new_value: null,
        metadata: {},
        created_at: "2026-11-06T13:00:00.000Z",
      },
    ],
    orders: [
      order({
        id: "o1",
        createdAt: "2026-11-01T15:00:00.000Z", // 12:00 ART
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 200000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 150000,
            costCents: 60000,
            imageUrl: "https://cdn.example.com/p1.avif",
          }),
          item({
            productId: "p2",
            name: "Sauvage",
            brand: "Dior",
            quantity: 1,
            unitPriceCents: 50000,
            costCents: null,
          }),
        ],
      }),
      order({
        id: "o2",
        createdAt: "2026-11-02T02:30:00.000Z", // 01/11 23:30 ART
        payment: "paid",
        fulfillment: "processing",
        shipping: "preparando",
        method: "mercado_pago",
        subtotalCents: 100000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 100000,
            costCents: 60000,
            imageUrl: "https://cdn.example.com/p1.avif",
          }),
        ],
      }),
      order({
        id: "o3",
        createdAt: "2026-11-03T18:00:00.000Z", // 15:00 ART
        payment: "pending",
        fulfillment: "awaiting_payment",
        shipping: "sin_preparar",
        method: "transferencia",
        subtotalCents: 80000,
        items: [
          item({
            productId: "p3",
            name: "Bleu",
            brand: "Chanel",
            quantity: 2,
            unitPriceCents: 40000,
            costCents: 40000,
          }),
        ],
      }),
      order({
        id: "o4",
        createdAt: "2026-11-04T12:00:00.000Z", // 09:00 ART
        payment: "expired",
        fulfillment: "awaiting_payment",
        shipping: "sin_preparar",
        method: "mercado_pago",
        subtotalCents: 50000,
        items: [
          item({
            productId: "p2",
            name: "Sauvage",
            brand: "Dior",
            quantity: 1,
            unitPriceCents: 50000,
            costCents: null,
          }),
        ],
      }),
      order({
        id: "o5",
        createdAt: "2026-11-05T12:00:00.000Z", // 09:00 ART
        payment: "refunded",
        fulfillment: "cancelled",
        shipping: "problema",
        method: "mercado_pago",
        subtotalCents: 70000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 70000,
            costCents: 60000,
          }),
        ],
      }),
      order({
        id: "o6",
        createdAt: "2026-11-06T12:00:00.000Z", // 09:00 ART
        payment: "paid",
        fulfillment: "shipped",
        shipping: "despachado",
        method: "transferencia",
        subtotalCents: 300000,
        shippingCents: 5000, // envío cobrado: no debe entrar en el margen de productos
        items: [
          item({
            productId: "p3",
            name: "Bleu",
            brand: "Chanel",
            quantity: 3,
            unitPriceCents: 100000,
            costCents: 40000,
          }),
        ],
      }),
      order({
        id: "o7",
        createdAt: "2026-10-20T12:00:00.000Z", // período anterior
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 150000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 150000,
            costCents: 60000,
          }),
        ],
      }),
      order({
        id: "o8",
        createdAt: "2026-10-25T12:00:00.000Z", // período anterior
        payment: "paid",
        fulfillment: "processing",
        shipping: "preparando",
        method: "mercado_pago",
        subtotalCents: 50000,
        items: [
          item({
            productId: "p2",
            name: "Sauvage",
            brand: "Dior",
            quantity: 1,
            unitPriceCents: 50000,
            costCents: null,
          }),
        ],
      }),
    ],
  };
});

describe("getKpis", () => {
  it("calcula facturación, cobrado, pendiente, ticket y comparación", async () => {
    const k = await getKpis(FROM, TO);

    expect(k.totalOrders).toBe(6);
    expect(k.cancelledOrders).toBe(2); // O4 expirado + O5 cancelado
    expect(k.totalRevenue).toBe(6850); // incluye envío de O6 ($3050)
    expect(k.collectedRevenue).toBe(6050);
    expect(k.pendingCollection).toBe(800);
    expect(k.paidOrders).toBe(3);
    expect(k.pendingPayment).toBe(1);
    expect(k.pendingDispatch).toBe(1); // O2 en preparación
    expect(k.averageTicket).toBeCloseTo(1712.5, 2);
    expect(k.lowStockProducts).toBe(1); // P2
    expect(k.outOfStockProducts).toBe(1); // P3 (P5 está inactivo)
    expect(k.comparison.revenueChange).toBeCloseTo(242.5, 1);
    expect(k.comparison.ordersChange).toBeCloseTo(200, 1);
    expect(k.comparison.ticketChange).toBeCloseTo(71.25, 1);
  });
});

describe("getSalesSeries", () => {
  it("rellena todos los días, agrupa en ART y excluye pedidos no válidos", async () => {
    const s = await getSalesSeries(FROM, TO, "day");

    expect(s).toHaveLength(30);
    expect(s[0].key).toBe("2026-11-01");
    expect(s[29].key).toBe("2026-11-30");

    const nov1 = s.find((p) => p.key === "2026-11-01")!;
    expect(nov1.orders).toBe(2); // O1 + O2 (O2 cae 23:30 ART del 1/11)
    expect(nov1.revenue).toBe(3000);

    expect(s.find((p) => p.key === "2026-11-02")!.revenue).toBe(0);
    expect(s.find((p) => p.key === "2026-11-03")!.revenue).toBe(800);
    expect(s.find((p) => p.key === "2026-11-04")!.revenue).toBe(0); // O4 expirado
    expect(s.find((p) => p.key === "2026-11-05")!.revenue).toBe(0); // O5 cancelado
    expect(s.find((p) => p.key === "2026-11-06")!.revenue).toBe(3050);

    // El período anterior se alinea por índice sobre 30 días (02/10 → 31/10).
    expect(s[18].prevRevenue).toBe(1500); // 20/10
    expect(s[23].prevRevenue).toBe(500); // 25/10
    expect(s[0].prevRevenue).toBe(0); // 02/10
  });

  it("agrupa por semana y por mes sin perder días vacíos", async () => {
    const weeks = await getSalesSeries(FROM, TO, "week");
    const months = await getSalesSeries(FROM, TO, "month");

    expect(weeks.length).toBeGreaterThanOrEqual(5);
    expect(months.map((m) => m.key)).toEqual(["2026-11"]);
    expect(months[0].revenue).toBe(6850);
  });
});

describe("getMonthly", () => {
  it("calcula el año, excluye no válidos y compara mes a mes", async () => {
    const m = await getMonthly(2026);

    expect(m.bestMonth).toBe("2026-11");
    expect(m.totalRevenue).toBe(8850); // Oct $2000 + Nov $6850

    const oct = m.rows.find((r) => r.month === "2026-10")!;
    expect(oct.orders).toBe(2);
    expect(oct.revenue).toBe(2000);
    expect(oct.collected).toBe(2000);
    expect(oct.pendingCollection).toBe(0);
    expect(oct.averageTicket).toBe(1000);

    const nov = m.rows.find((r) => r.month === "2026-11")!;
    expect(nov.orders).toBe(6); // total registrado (4 válidos + 2 no válidos)
    expect(nov.ordersValid).toBe(4);
    expect(nov.revenue).toBe(6850);
    expect(nov.collected).toBe(6050);
    expect(nov.pendingCollection).toBe(800);
    expect(nov.averageTicket).toBeCloseTo(1712.5, 2); // facturación / pedidos válidos
    // VAR % interanual vs noviembre 2025. Sin datos previos → null, no inventar.
    expect(nov.change).toBeNull();
    expect(nov.hasPrevious).toBe(false);

    const dec = m.rows.find((r) => r.month === "2026-12")!;
    expect(dec.revenue).toBe(0);
    // Sin año anterior → null, no 0% inventado.
    expect(m.growthVsPrevYear).toBeNull();
  });

  it("asigna las ventas de fin de año al año argentino correcto", async () => {
    // 31/12/2026 23:30 ART = 01/01/2027 02:30 UTC
    h.state.db.orders.push(
      order({
        id: "o10",
        createdAt: "2027-01-01T02:30:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 100000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 100000,
            costCents: 50000,
          }),
        ],
      })
    );
    // 01/01/2027 00:30 ART = 01/01/2027 03:30 UTC
    h.state.db.orders.push(
      order({
        id: "o11",
        createdAt: "2027-01-01T03:30:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 200000,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 200000,
            costCents: 50000,
          }),
        ],
      })
    );

    const y2026 = await getMonthly(2026);
    const dec2026 = y2026.rows.find((r) => r.month === "2026-12")!;
    expect(dec2026.orders).toBe(1);
    expect(dec2026.revenue).toBe(1000);

    const y2027 = await getMonthly(2027);
    const jan2027 = y2027.rows.find((r) => r.month === "2027-01")!;
    expect(jan2027.orders).toBe(1);
    expect(jan2027.revenue).toBe(2000);
    // La venta del 31/12 no debe aparecer también en 2027.
    expect(y2027.totalRevenue).toBe(2000);
  });
});

describe("getProductRanking", () => {
  it("agrega unidades e ingresos por producto y trae la imagen", async () => {
    const r = await getProductRanking(FROM, TO);

    const p1 = r.top.find((p) => p.productId === "p1")!;
    expect(p1.unitsSold).toBe(2);
    expect(p1.orderCount).toBe(2);
    expect(p1.revenue).toBe(2500);
    expect(p1.imageUrl).toBe("https://cdn.example.com/p1.avif");

    const p2 = r.top.find((p) => p.productId === "p2")!;
    expect(p2.unitsSold).toBe(1); // O4 expirado no cuenta
    expect(p2.revenue).toBe(500);

    const p3 = r.top.find((p) => p.productId === "p3")!;
    expect(p3.unitsSold).toBe(5);
    expect(p3.revenue).toBe(3800);

    expect(r.top.map((p) => p.productId)).toEqual(["p3", "p1", "p2"]);
    expect(r.topRevenue.map((p) => p.productId)).toEqual(["p3", "p1", "p2"]);
    expect(r.noSales).toEqual(["Oud"]); // P4 activo sin ventas; P5 inactivo no aparece
  });

  it("menos vendidos incluye los activos sin ventas primero y respeta el corte en 10", async () => {
    const r = await getProductRanking(FROM, TO);

    // Los que menos vendieron son los que no vendieron nada (0 unidades).
    expect(r.least[0]).toMatchObject({
      productId: "p4",
      name: "Oud",
      brandName: "Creed", // resuelta desde brands vía brand_id (columna real)
      imageUrl: "https://cdn.example.com/p4.avif", // primer elemento de images[]
      unitsSold: 0,
      orderCount: 0,
      revenue: 0,
      share: 0,
    });
    // De menor a mayor: 0 (Oud), 1 (Sauvage), 2 (Aventus), 5 (Bleu).
    expect(r.least.map((p) => p.productId)).toEqual(["p4", "p2", "p1", "p3"]);
    // El inactivo no entra ni en el ranking ni en "sin ventas".
    expect(r.least.some((p) => p.productId === "p5")).toBe(false);
    expect(r.least.length).toBeLessThanOrEqual(10);
    expect(r.top.length).toBeLessThanOrEqual(10);
    // La consulta usa columnas reales: si fallara, "sin ventas" se perdería.
    expect(r.noSales).toEqual(["Oud"]);
  });

  it("desempata empates por facturación y después alfabéticamente (orden estable)", async () => {
    // P2 y "empate" venden 1 u. cada uno; gana quien facturó más.
    h.state.db.products.push({ id: "p6", name: "Empate", stock: 5, is_active: true, cost_cents: null });
    h.state.db.orders.push(
      order({
        id: "o9",
        createdAt: "2026-11-10T12:00:00.000Z",
        payment: "paid",
        fulfillment: "processing",
        shipping: "sin_preparar",
        method: "mercadopago",
        subtotalCents: 100,
        items: [item({ productId: "p6", name: "Empate", brand: "Marca", quantity: 1, unitPriceCents: 100, costCents: null })],
      })
    );

    const r = await getProductRanking(FROM, TO);

    // 1 u.: Sauvage facturó $500 vs Empate $100 → Sauvage va primero.
    const oneUnit = r.top.filter((p) => p.unitsSold === 1).map((p) => p.productId);
    expect(oneUnit).toEqual(["p2", "p6"]);
    // El corte superior sigue en 10 y el orden global es descendente por unidades.
    expect(r.top.length).toBeLessThanOrEqual(10);
    const units = r.top.map((p) => p.unitsSold);
    expect([...units].sort((a, b) => b - a)).toEqual(units);
    // "Menos vendidos" también queda ordenado de menor a mayor con el empate.
    const leastUnits = r.least.map((p) => p.unitsSold);
    expect([...leastUnits].sort((a, b) => a - b)).toEqual(leastUnits);
  });

  it("corta ambos rankings en 10 como máximo con más de 10 productos", async () => {
    for (let i = 1; i <= 15; i++) {
      h.state.db.products.push({ id: `bulk${i}`, name: `Bulk ${String(i).padStart(2, "0")}`, stock: 5, is_active: true, cost_cents: null });
      h.state.db.orders.push(
        order({
          id: `obulk${i}`,
          createdAt: "2026-11-15T12:00:00.000Z",
          payment: "paid",
          fulfillment: "processing",
          shipping: "sin_preparar",
          method: "mercadopago",
          subtotalCents: 100 * i,
          items: [item({ productId: `bulk${i}`, name: `Bulk ${String(i).padStart(2, "0")}`, brand: "Marca", quantity: i, unitPriceCents: 100, costCents: null })],
        })
      );
    }

    const r = await getProductRanking(FROM, TO);

    expect(r.top).toHaveLength(10);
    expect(r.least).toHaveLength(10);
    expect(r.top[0].productId).toBe("bulk15"); // 15 u. es lo más vendido
    expect(r.least[0].productId).toBe("p4"); // 0 u. es lo menos vendido
    // "Menos vendidos" queda en orden ascendente por unidades y con el mínimo real (0 u.).
    const leastUnits = r.least.map((p) => p.unitsSold);
    expect([...leastUnits].sort((a, b) => a - b)).toEqual(leastUnits);
    expect(leastUnits[0]).toBe(0);
    expect(Math.max(...leastUnits)).toBeLessThan(r.top[0].unitsSold);
  });
});

describe("getPaymentMethods", () => {
  it("agrupa solo pedidos cobrados y calcula la participación", async () => {
    const rows = await getPaymentMethods(FROM, TO);

    const transferencia = rows.find((r) => r.method === "transferencia")!;
    expect(transferencia.count).toBe(2); // O1 + O6
    expect(transferencia.collected).toBe(5050); // 2000 + 3050
    expect(transferencia.share).toBeCloseTo(83.47, 1);

    const mp = rows.find((r) => r.method === "mercado_pago")!;
    expect(mp.count).toBe(1); // O2
    expect(mp.collected).toBe(1000);
    expect(mp.share).toBeCloseTo(16.53, 1);
  });
});

describe("getWeekday", () => {
  it("agrupa por día de la semana en hora argentina", async () => {
    const rows = await getWeekday(FROM, TO);

    const domingo = rows.find((r) => r.day === 0)!;
    expect(domingo.orders).toBe(2); // O1 + O2 (O2 es domingo 23:30 ART)
    expect(domingo.revenue).toBe(3000);

    const martes = rows.find((r) => r.day === 2)!;
    expect(martes.orders).toBe(1);
    expect(martes.revenue).toBe(800);

    const miercoles = rows.find((r) => r.day === 3)!;
    expect(miercoles.orders).toBe(0); // O4 expirado no cuenta

    const viernes = rows.find((r) => r.day === 5)!;
    expect(viernes.orders).toBe(1);
    expect(viernes.revenue).toBe(3050);
  });
});

describe("getProfitability", () => {
  it("excluye pedidos sin costo completo y no mezcla envío con mercadería", async () => {
    const p = await getProfitability(FROM, TO);

    // Ventas VÁLIDAS (no canceladas/expiradas/rechazadas/reembolsadas): O1,
    // O2, O3, O6. `Cobrado` es métrica aparte. De los válidos, O2, O3 y O6
    // tienen todos sus ítems con costo; O1 es mixto y se excluye de facturación
    // Y de costo (no se inventa el costo faltante).
    expect(p.hasCostData).toBe(true);
    expect(p.ordersTotal).toBe(4);
    expect(p.ordersWithCost).toBe(3);
    expect(p.ordersWithoutCost).toBe(1);
    expect(p.coveragePct).toBeCloseTo(75, 1);
    expect(p.unitsCostUnknown).toBe(1); // unidad sin costo histórico
    expect(p.incomplete).toBe(true); // rentabilidad incompleta

    expect(p.revenue).toBe(4800); // subtotal O2 + O3 + O6 (sin envío)
    expect(p.shippingRevenue).toBe(50); // envío cobrado en O6, informativo
    expect(p.cost).toBe(2600);
    expect(p.grossProfit).toBe(2200);
    expect(p.margin).toBeCloseTo(45.83, 1);
  });

  it("marca hasCostData=false si ningún ítem tiene costo", async () => {
    h.state.db.orders = h.state.db.orders.filter((o) => o.id !== "o2" && o.id !== "o3" && o.id !== "o6");
    h.state.db.orders.push(
      order({
        id: "o9",
        createdAt: "2026-11-10T12:00:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 100000,
        items: [
          item({
            productId: "p2",
            name: "Sauvage",
            brand: "Dior",
            quantity: 1,
            unitPriceCents: 100000,
            costCents: null,
          }),
        ],
      })
    );

    const p = await getProfitability(FROM, TO);
    expect(p.hasCostData).toBe(false);
    expect(p.revenue).toBe(0);
    expect(p.cost).toBe(0);
    expect(p.ordersTotal).toBe(2); // O1 (mixto) + O9 (sin costo)
    expect(p.ordersWithCost).toBe(0);
    expect(p.ordersWithoutCost).toBe(2);
  });

  it("usa el costo ACTUAL del producto cuando el ítem no tiene snapshot", async () => {
    // Caso real: pedidos anteriores a la migración 0014 tienen
    // `order_items.cost_cents` en NULL; al cargar los costos en el catálogo
    // el cuadro DEBE actualizarse con `products.cost_cents`.
    h.state.db.orders = [
      order({
        id: "o20",
        createdAt: "2026-11-12T12:00:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 100000,
        items: [
          item({
            productId: "p1", // products.cost_cents = 60000
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 100000,
            costCents: null, // snapshot vacío
          }),
        ],
      }),
    ];

    const p = await getProfitability(FROM, TO);

    expect(p.hasCostData).toBe(true);
    expect(p.ordersWithCost).toBe(1);
    expect(p.ordersWithoutCost).toBe(0);
    expect(p.unitsCostUnknown).toBe(0);
    expect(p.revenue).toBe(1000); // $1000 (pesos, no centavos)
    expect(p.cost).toBe(600); // costo del catálogo ($600), no 0
    expect(p.grossProfit).toBe(400);
    expect(p.margin).toBeCloseTo(40, 1);
  });

  it("sigue excluyendo el pedido si NI el ítem NI el producto tienen costo", async () => {
    h.state.db.orders = [
      order({
        id: "o21",
        createdAt: "2026-11-12T12:00:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 100000,
        items: [
          item({
            productId: "p2", // products.cost_cents = null
            name: "Sauvage",
            brand: "Dior",
            quantity: 1,
            unitPriceCents: 100000,
            costCents: null,
          }),
        ],
      }),
    ];

    const p = await getProfitability(FROM, TO);
    expect(p.hasCostData).toBe(false);
    expect(p.ordersWithCost).toBe(0);
    expect(p.revenue).toBe(0);
    expect(p.unitsCostUnknown).toBe(1);
  });
});

describe("getAlerts", () => {
  it("separa pendientes, pagos sin despachar y stock", async () => {
    const a = await getAlerts();

    expect(a.pendingPayment.map((o: any) => o.id)).toEqual(["o3"]);
    // Las alertas son globales (últimos 200 pedidos), no del período elegido:
    // O8 sigue pendiente de despacho aunque sea de octubre.
    expect(a.paidNotDispatched.map((o: any) => o.id)).toEqual(["o2", "o8"]);
    expect(a.noTracking.map((o: any) => o.id)).toEqual(["o6"]);
    expect(a.lowStock.map((p: any) => p.id)).toEqual(["p2"]);
    expect(a.outOfStock.map((p: any) => p.id)).toEqual(["p3"]);
  });
});

describe("getEvolution", () => {
  it("vista diaria: todos los días del mes, con ceros y comparación con el mes anterior", async () => {
    const r = await getEvolution({ mode: "day", year: 2026, month: 11 });

    expect(r.points).toHaveLength(30);
    expect(r.points[0].key).toBe("2026-11-01");
    expect(r.points[29].key).toBe("2026-11-30");
    expect(r.label).toBe("Noviembre 2026");

    // O1 (12:00) + O2 (23:30 ART del 1/11) = $3000; O3 $800; O6 $3050.
    expect(r.points.find((p) => p.key === "2026-11-01")!.revenue).toBe(3000);
    expect(r.points.find((p) => p.key === "2026-11-02")!.revenue).toBe(0);
    expect(r.points.find((p) => p.key === "2026-11-03")!.revenue).toBe(800);
    expect(r.points.find((p) => p.key === "2026-11-06")!.revenue).toBe(3050);

    // Mes anterior: 20/10 $1500 y 25/10 $500 (alineado por número de día).
    expect(r.points.find((p) => p.key === "2026-11-20")!.prevRevenue).toBe(1500);
    expect(r.points.find((p) => p.key === "2026-11-25")!.prevRevenue).toBe(500);

    expect(r.totals.revenue).toBe(6850);
    expect(r.totals.orders).toBe(4);
    expect(r.availableYears).toContain(2026);
  });

  it("vista semanal: bloques 1-7…29-fin sin solapamientos y última parcial", async () => {
    const r = await getEvolution({ mode: "week", year: 2026, month: 11 });

    expect(r.points).toHaveLength(5); // noviembre tiene 30 días → 5 semanas
    expect(r.points[0].label).toBe("Sem 1 (1-7)");
    expect(r.points[4].label).toBe("Sem 5 (29-30)");
    // Todas las ventas del escenario caen del 1 al 7.
    expect(r.points[0].revenue).toBe(6850);
    expect(r.points[1].revenue).toBe(0);
    // La suma de las semanas debe igualar el total del mes (no se pierden días).
    expect(r.totals.revenue).toBe(6850);
    const sum = r.points.reduce((a, p) => a + p.revenue, 0);
    expect(sum).toBe(r.totals.revenue);
  });

  it("vista mensual: 12 meses con ceros y comparación con el año anterior", async () => {
    const r = await getEvolution({ mode: "month", year: 2026 });

    expect(r.points).toHaveLength(12);
    expect(r.points[0].label).toBe("Ene");
    expect(r.points[11].label).toBe("Dic");
    expect(r.points.find((p) => p.key === "2026-10")!.revenue).toBe(2000);
    expect(r.points.find((p) => p.key === "2026-11")!.revenue).toBe(6850);
    expect(r.points.find((p) => p.key === "2026-12")!.revenue).toBe(0);
    expect(r.totals.revenue).toBe(8850);
    expect(r.points.find((p) => p.key === "2026-11")!.prevRevenue).toBe(0);
  });

  it("vista anual: sólo los años con datos, sin años ficticios", async () => {
    const r = await getEvolution({ mode: "year" });

    expect(r.points.map((p) => p.key)).toEqual(["2026"]);
    expect(r.points[0].revenue).toBe(8850);
    expect(r.totals.revenue).toBe(8850);
    expect(r.label).toBe("Año 2026");
  });

  it("vista anual: se adapta automáticamente al incorporar un nuevo año", async () => {
    h.state.db.orders.push(
      order({
        id: "o2025",
        createdAt: "2025-06-10T12:00:00.000Z",
        payment: "paid",
        fulfillment: "delivered",
        shipping: "entregado",
        method: "transferencia",
        subtotalCents: 123400,
        items: [
          item({
            productId: "p1",
            name: "Aventus",
            brand: "Creed",
            quantity: 1,
            unitPriceCents: 123400,
            costCents: 60000,
          }),
        ],
      })
    );

    const r = await getEvolution({ mode: "year" });
    expect(r.points.map((p) => p.key)).toEqual(["2025", "2026"]);
    expect(r.points.find((p) => p.key === "2025")!.revenue).toBe(1234);
    expect(r.points.find((p) => p.key === "2026")!.prevRevenue).toBe(1234);
    expect(r.availableYears).toEqual([2025, 2026]);
  });

  it("respeta febrero y los años bisiestos", async () => {
    const feb2027 = await getEvolution({ mode: "day", year: 2027, month: 2 });
    expect(feb2027.points).toHaveLength(28);

    const feb2028 = await getEvolution({ mode: "day", year: 2028, month: 2 });
    expect(feb2028.points).toHaveLength(29); // 2028 es bisiesto

    const jan31 = await getEvolution({ mode: "day", year: 2026, month: 1 });
    expect(jan31.points).toHaveLength(31);
  });
});
