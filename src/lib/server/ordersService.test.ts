/**
 * Stock de pedidos en `updateOrder`
 * =================================
 * El caso que rompió en producción (AV-1067): un pedido se cancela —se devuelve
 * el stock— y a los segundos se re-activa desde el panel. Antes el stock NO se
 * volvía a descontar y `stock_released` quedaba en `true`, con lo que la misma
 * unidad podía venderse dos veces y una futura cancelación no devolvía nada.
 *
 * Estas pruebas ejecutan `updateOrder` REAL contra un cliente Supabase falso
 * (sin red ni base productiva) y verifican que la reserva sea SIMÉTRICA:
 *   cancelar  → stock sube, sold_count baja, stock_released = true
 *   reactivar → stock baja, sold_count sube, stock_released = false
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  type Row = Record<string, any>;
  const state: { db: Record<string, Row[]> } = {
    db: {
      orders: [],
      order_items: [],
      products: [],
      brands: [],
      order_status_history: [],
      order_activity_log: [],
    },
  };

  class FakeQuery {
    private filters: Array<[string, "eq" | "in" | "neq", any]> = [];
    private kind: "select" | "update" | "insert" | "delete" = "select";
    private payload: any = null;
    private cols = "";
    private wantSingle = false;

    constructor(private readonly table: string) {}

    select(cols?: string) {
      this.cols = cols ?? "";
      return this;
    }
    update(patch: any) {
      this.kind = "update";
      this.payload = patch;
      return this;
    }
    insert(rows: any) {
      this.kind = "insert";
      this.payload = rows;
      return this;
    }
    delete() {
      this.kind = "delete";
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
    single() {
      this.wantSingle = true;
      return this;
    }
    maybeSingle() {
      this.wantSingle = true;
      return this;
    }

    private matched(): Row[] {
      return (state.db[this.table] ?? []).filter((r) =>
        this.filters.every(([c, op, v]) => {
          if (op === "eq") return r[c] === v;
          if (op === "neq") return r[c] !== v;
          return Array.isArray(v) && v.includes(r[c]);
        })
      );
    }

    private decorate(row: Row): Row {
      if (this.table !== "orders") return row;
      const out = { ...row };
      if (/order_items\s*\(/.test(this.cols)) {
        out.order_items = (state.db.order_items ?? []).filter((i) => i.order_id === row.id);
      }
      if (/order_status_history\s*\(/.test(this.cols)) {
        out.order_status_history = (state.db.order_status_history ?? []).filter(
          (i) => i.order_id === row.id
        );
      }
      return out;
    }

    then(onFulfilled: any, onRejected: any) {
      const run = () => {
        if (this.kind === "delete") {
          const doomed = new Set(this.matched());
          state.db[this.table] = (state.db[this.table] ?? []).filter((r) => !doomed.has(r));
          return { data: null, error: null };
        }
        if (this.kind === "insert") {
          const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map(
            (r: Row) => ({ ...r })
          );
          for (const r of rows) {
            if (r.id == null) r.id = `${this.table}-${(state.db[this.table]?.length ?? 0) + 1}`;
          }
          (state.db[this.table] ??= []).push(...rows);
          if (this.wantSingle) return { data: rows[0] ?? null, error: null };
          return { data: this.payload, error: null };
        }
        if (this.kind === "update") {
          const matched = this.matched();
          for (const r of matched) Object.assign(r, this.payload);
          if (this.wantSingle) return { data: matched[0] ?? null, error: null };
          return { data: matched, error: null };
        }
        const rows = this.matched().map((r) => this.decorate(r));
        if (this.wantSingle) {
          return rows.length
            ? { data: rows[0], error: null }
            : { data: null, error: { message: "PGRST116: no rows" } };
        }
        return { data: rows, error: null };
      };
      return Promise.resolve()
        .then(run)
        .then(onFulfilled, onRejected);
    }
  }

  const client = {
    from: (table: string) => new FakeQuery(table),
    rpc: (name: string) => ({
      then(onFulfilled: any, onRejected: any) {
        const data = name === "next_order_number" ? "AV-9001" : null;
        return Promise.resolve({ data, error: data == null ? { message: `rpc ${name}` } : null }).then(
          onFulfilled,
          onRejected
        );
      },
    }),
  };

  return { state, client };
});

vi.mock("@/lib/server/supabaseAdmin", () => ({
  getSupabaseAdmin: () => h.client,
}));
vi.mock("@/lib/server/emailService", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

import { createManualOrder, updateOrder } from "@/lib/server/ordersService";

const ORDER = {
  id: "uuid-1",
  order_number: "AV-1001",
  created_at: "2026-11-25T02:00:00.000Z",
  updated_at: "2026-11-25T02:00:00.000Z",
  user_id: null,
  delivery_method: "envio",
  payment_method: "transferencia",
  payment_status: "paid",
  fulfillment_status: "processing",
  shipping_status: "sin_preparar",
  shipping_notes: null,
  internal_notes: null,
  customer_notes: null,
  subtotal_cents: 100000,
  shipping_cents: 2500,
  discount_cents: 0,
  total_cents: 102500,
  customer_name: "Juan Perez",
  customer_phone: "111111111",
  customer_email: "juan@example.com",
  ship_street: "Av. Siempreviva 742",
  ship_city: "CABA",
  ship_postal_code: "C1425",
  ship_province: "Buenos Aires",
  ship_recipient_name: "Juan Perez",
  ship_recipient_phone: "111111111",
  payment_amount_paid_cents: 102500,
  payment_paid_at: null,
  payment_transaction_ref: null,
  payment_notes: null,
  payment_updated_by: null,
  payment_updated_at: null,
  shipping_carrier: null,
  shipping_tracking_code: null,
  shipping_dispatched_at: null,
  whatsapp_reference: null,
  stock_released: false,
};

const ITEM = {
  id: "item-1",
  order_id: "uuid-1",
  product_id: "p1",
  name: "Aventus",
  brand_name: "Creed",
  image_url: null,
  size: "100ml",
  quantity: 2,
  unit_price_cents: 50000,
  line_total_cents: 100000,
  cost_cents: 60000,
};

const PRODUCT = {
  id: "p1",
  name: "Aventus",
  brand_id: "creed",
  images: ["https://cdn.example.com/p1.avif"],
  size: "100ml",
  price_cents: 50000,
  stock: 5,
  sold_count: 10,
  is_active: true,
};

const PRODUCT2 = {
  id: "p2",
  name: "Sauvage",
  brand_id: "dior",
  images: ["https://cdn.example.com/p2.avif"],
  size: "100ml",
  price_cents: 40000,
  stock: 4,
  sold_count: 0,
  is_active: true,
};

const BRANDS = [
  { id: "creed", name: "Creed" },
  { id: "dior", name: "Dior" },
];

function seed(order: Partial<typeof ORDER> = {}, product: Partial<typeof PRODUCT> = {}) {
  h.state.db = {
    orders: [{ ...ORDER, ...order }],
    order_items: [{ ...ITEM }],
    products: [{ ...PRODUCT, ...product }, { ...PRODUCT2 }],
    brands: BRANDS.map((b) => ({ ...b })),
    order_status_history: [],
    order_activity_log: [],
  };
}

const product = () => h.state.db.products[0];
const order = () => h.state.db.orders[0];

beforeEach(() => seed());

describe("updateOrder · stock", () => {
  it("al cancelar devuelve el stock y marca stock_released", async () => {
    await updateOrder("AV-1001", { status: "cancelado" }, "admin");

    expect(product().stock).toBe(7); // 5 + 2
    expect(product().sold_count).toBe(8); // 10 - 2
    expect(order().stock_released).toBe(true);
    expect(order().fulfillment_status).toBe("cancelled");
    expect(order().payment_status).toBe("refunded"); // estaba pagado
  });

  it("cancelar dos veces no devuelve el stock dos veces", async () => {
    await updateOrder("AV-1001", { status: "cancelado" }, "admin");
    await updateOrder("AV-1001", { status: "cancelado" }, "admin");

    expect(product().stock).toBe(7); // no 9
    expect(product().sold_count).toBe(8); // no 6
    expect(order().stock_released).toBe(true);
  });

  it("al re-activar un pedido cancelado vuelve a reservar el stock", async () => {
    // Semilla: cancelado y stock ya devuelto (caso AV-1067).
    seed(
      { fulfillment_status: "cancelled", payment_status: "refunded", stock_released: true },
      { stock: 7, sold_count: 8 }
    );

    await updateOrder("AV-1001", { status: "confirmado" }, "admin");

    expect(product().stock).toBe(5); // 7 - 2
    expect(product().sold_count).toBe(10); // 8 + 2
    expect(order().stock_released).toBe(false);
    expect(order().fulfillment_status).toBe("processing");
    // `confirmado` no fuerza pago; `cancelado` había marcado refunded.
    expect(order().payment_status).toBe("refunded");
  });

  it("actualizar logística + pago en la misma petición respeta campos separados", async () => {
    await updateOrder(
      "AV-1001",
      { status: "enviado", payment: { status: "paid" }, shipping: { trackingCode: "T123" } },
      "admin"
    );

    expect(order().fulfillment_status).toBe("shipped");
    expect(order().payment_status).toBe("paid");
    expect(order().shipping_status).toBe("sin_preparar"); // shipping separado
    expect(order().shipping_tracking_code).toBe("T123");
  });

  it("el ciclo cancelar → reactivar deja el stock como al principio", async () => {
    const before = { ...product() };

    await updateOrder("AV-1001", { status: "cancelado" }, "admin");
    await updateOrder("AV-1001", { status: "confirmado" }, "admin");

    expect(product().stock).toBe(before.stock);
    expect(product().sold_count).toBe(before.sold_count);
    expect(order().stock_released).toBe(false);
  });

  it("re-activar no deja el stock en negativo (CHECK stock >= 0)", async () => {
    seed(
      { fulfillment_status: "cancelled", payment_status: "refunded", stock_released: true },
      { stock: 1, sold_count: 0 } // 1 < 2 unidades del pedido
    );

    await updateOrder("AV-1001", { status: "confirmado" }, "admin");

    expect(product().stock).toBe(0); // no -1
    expect(product().sold_count).toBe(2);
    expect(order().stock_released).toBe(false);
  });

  it("un pedido cancelado re-activado SÍ puede liberar stock en una cancelación posterior", async () => {
    // Antes del fix quedaba stock_released = true para siempre: la segunda
    // cancelación no devolvía nada.
    seed(
      { fulfillment_status: "cancelled", payment_status: "refunded", stock_released: true },
      { stock: 7, sold_count: 8 }
    );
    await updateOrder("AV-1001", { status: "confirmado" }, "admin");
    await updateOrder("AV-1001", { status: "cancelado" }, "admin");

    expect(product().stock).toBe(7);
    expect(product().sold_count).toBe(8);
    expect(order().stock_released).toBe(true);
  });

  it("reemplazar los items devuelve el stock del artículo retirado", async () => {
    // p1 stock 5 / sold 10 (ITEM con qty 2) · p2 stock 4 / sold 0
    await updateOrder("AV-1001", { items: [{ productId: "p2", quantity: 1 }] }, "admin");

    const p1 = h.state.db.products.find((p) => p.id === "p1")!;
    const p2 = h.state.db.products.find((p) => p.id === "p2")!;
    expect(p1.stock).toBe(7); // 5 + 2 devueltos
    expect(p1.sold_count).toBe(8);
    expect(p2.stock).toBe(3); // 4 - 1 reservado
    expect(p2.sold_count).toBe(1);

    expect(h.state.db.order_items).toHaveLength(1);
    expect(h.state.db.order_items[0].product_id).toBe("p2");
    expect(h.state.db.order_items[0].brand_name).toBe("Dior"); // resuelta desde brands
    expect(h.state.db.order_items[0].image_url).toBe("https://cdn.example.com/p2.avif");
  });
});

describe("updateOrder · payment history", () => {
  it("Pagado → Discrepancia → Pagado actualiza fecha sin borrar historial y sin eventos duplicados", async () => {
    seed({ payment_status: "pending", payment_paid_at: null, payment_amount_paid_cents: 0 });

    await updateOrder("AV-1001", { payment: { status: "paid", amountPaid: 1025 } }, "admin");
    const firstPaidAt = order().payment_paid_at;
    expect(order().payment_status).toBe("paid");
    expect(order().payment_amount_paid_cents).toBe(102500);
    expect(firstPaidAt).toBeTruthy();

    await updateOrder("AV-1001", { payment: { status: "discrepancy" } }, "admin");
    expect(order().payment_status).toBe("discrepancy");
    expect(order().payment_paid_at).toBe(firstPaidAt); // confirmación anterior no se borra
    expect(h.state.db.order_activity_log.filter((e) => e.event_type === "payment_status_changed")).not.toHaveLength(0);

    await new Promise((resolve) => setTimeout(resolve, 5));
    await updateOrder("AV-1001", { payment: { status: "paid", amountPaid: 1025 } }, "admin");
    expect(order().payment_status).toBe("paid");
    expect(order().payment_paid_at).not.toBe(firstPaidAt); // nueva confirmación efectiva
    expect(h.state.db.order_activity_log.filter((e) => e.event_type === "payment_confirmed")).toHaveLength(2);

    const paidTransitions = h.state.db.order_activity_log.filter(
      (e) => e.event_type === "payment_confirmed" && e.new_value === "paid"
    );
    expect(paidTransitions).toHaveLength(2); // pendiente→paid + discrepancia→paid
    expect(h.state.db.order_activity_log.some((e) => e.old_value === "paid" && e.new_value === "discrepancy")).toBe(true);
    expect(h.state.db.order_activity_log.some((e) => e.old_value === "discrepancy" && e.new_value === "paid")).toBe(true);
  });

  it("Confirmar pago rechaza monto inválido", async () => {
    seed({ payment_status: "pending", payment_paid_at: null });
    await expect(updateOrder("AV-1001", { payment: { status: "paid", amountPaid: -1 } }, "admin")).rejects.toThrow(/monto/i);
    expect(order().payment_status).toBe("pending");
  });

  it("Confirmar pago es no-op si ya está paid y no duplica historial", async () => {
    seed({ payment_status: "paid", payment_paid_at: "2026-12-01T00:00:00.000Z", payment_amount_paid_cents: 102500 });
    await updateOrder("AV-1001", { payment: { status: "paid", amountPaid: 1025 } }, "admin");
    expect(order().payment_paid_at).toBe("2026-12-01T00:00:00.000Z");
    expect(h.state.db.order_activity_log.filter((e) => e.event_type === "payment_confirmed")).toHaveLength(0);
  });

  it("Confirmar pago concurrente sólo inserta una confirmación", async () => {
    seed({ payment_status: "pending", payment_paid_at: null, payment_amount_paid_cents: 0 });
    await Promise.all([
      updateOrder("AV-1001", { payment: { status: "paid", amountPaid: 1025 } }, "admin-a"),
      updateOrder("AV-1001", { payment: { status: "paid", amountPaid: 1025 } }, "admin-b"),
    ]);
    expect(order().payment_status).toBe("paid");
    expect(h.state.db.order_activity_log.filter((e) => e.event_type === "payment_confirmed")).toHaveLength(1);
  });
});

describe("updateOrder · unified shipping + fulfillment", () => {
  it("seis estados sincronizan logística + pedido; transportista + tracking + fecha de despacho persisten", async () => {
    await updateOrder("AV-1001", { shipping: { status: "sin_preparar" } }, "admin");
    expect(order().shipping_status).toBe("sin_preparar");
    expect(["awaiting_payment", "processing"]).toContain(order().fulfillment_status);

    await updateOrder("AV-1001", { shipping: { status: "preparando" } }, "admin");
    expect(order().fulfillment_status).toBe("processing");

    await updateOrder("AV-1001", { shipping: { status: "despachado", carrier: "Vía Cargo", trackingCode: "VC-123" } }, "admin");
    expect(order().fulfillment_status).toBe("shipped");
    expect(order().shipping_carrier).toBe("Vía Cargo");
    expect(order().shipping_tracking_code).toBe("VC-123");
    expect(order().shipping_dispatched_at).toBeTruthy();

    await updateOrder("AV-1001", { shipping: { status: "en_transito" } }, "admin");
    expect(order().fulfillment_status).toBe("shipped");

    await updateOrder("AV-1001", { shipping: { status: "entregado" } }, "admin");
    expect(order().fulfillment_status).toBe("delivered");
    expect(order().shipping_status).toBe("entregado");

    await updateOrder("AV-1001", { shipping: { status: "problema" } }, "admin");
    expect(order().shipping_status).toBe("problema");
    expect(order().fulfillment_status).toBe("delivered"); // incidencia no inventa cancelación/entrega; se conserva historial
    expect(h.state.db.order_activity_log.filter((e) => e.event_type === "shipping_status_changed").length).toBeGreaterThanOrEqual(5);
  });

  it("rechaza estado inválido antes de escribir", async () => {
    await expect(updateOrder("AV-1001", { shipping: { status: "no_existe" as never } }, "admin")).rejects.toThrow(/inválido/i);
    expect(order().shipping_status).toBe("sin_preparar");
  });

  it("cancelado + reactivación por sólo shipping no pierde ni duplica stock", async () => {
    await updateOrder("AV-1001", { status: "cancelado" }, "admin");
    const releasedStock = product().stock;
    const releasedSold = product().sold_count;
    expect(order().stock_released).toBe(true);

    await updateOrder("AV-1001", { shipping: { status: "preparando" } }, "admin");
    expect(order().stock_released).toBe(false);
    expect(product().stock).toBe(releasedStock - 2);
    expect(product().sold_count).toBe(releasedSold + 2);
  });
});

describe("createManualOrder · stock", () => {
  // Este describe crea pedidos desde cero: no parte del pedido ya sembrado.
  beforeEach(() => {
    h.state.db.orders = [];
    h.state.db.order_items = [];
    h.state.db.order_status_history = [];
    h.state.db.order_activity_log = [];
  });

  const baseInput = {
    customer: { name: "Ana", lastName: "Gomez", phone: "111111111", email: "ana@example.com" },
    deliveryMethod: "envio",
    paymentMethod: "transferencia",
    shippingCost: 2500,
  } as any;

  it("descuenta stock y guarda marca e imagen reales en el snapshot", async () => {
    const o = await createManualOrder(
      { ...baseInput, items: [{ productId: "p1", quantity: 2 }] },
      "admin"
    );

    expect(product().stock).toBe(3); // 5 - 2
    expect(product().sold_count).toBe(12); // 10 + 2
    expect(h.state.db.orders).toHaveLength(1);
    expect(o.id).toBe("AV-9001"); // `mapOrderRow` expone el código en `id`
    expect(o.stockReserved).toBe(true);

    const snap = h.state.db.order_items[0];
    expect(snap.brand_name).toBe("Creed"); // NO el id "creed"
    expect(snap.image_url).toBe("https://cdn.example.com/p1.avif");
    expect(snap.quantity).toBe(2);
  });

  it("sin stock suficiente no crea el pedido ni descuenta nada", async () => {
    await expect(
      createManualOrder({ ...baseInput, items: [{ productId: "p1", quantity: 99 }] }, "admin")
    ).rejects.toThrow(/Stock insuficiente/);

    expect(product().stock).toBe(5);
    expect(product().sold_count).toBe(10);
    expect(h.state.db.orders).toHaveLength(0);
    expect(h.state.db.order_items).toHaveLength(0);
  });

  it("acumula el mismo producto repetido en varios ítems (6 > 5)", async () => {
    await expect(
      createManualOrder(
        {
          ...baseInput,
          items: [
            { productId: "p1", quantity: 3 },
            { productId: "p1", quantity: 3 },
          ],
        },
        "admin"
      )
    ).rejects.toThrow(/Stock insuficiente/);

    expect(product().stock).toBe(5); // intacto
  });

  it("si la suma total entra en el stock, reserva una sola vez la cantidad total", async () => {
    await createManualOrder(
      {
        ...baseInput,
        items: [
          { productId: "p1", quantity: 3 },
          { productId: "p1", quantity: 2 },
        ],
      },
      "admin"
    );

    expect(product().stock).toBe(0); // 5 - 5
    expect(product().sold_count).toBe(15); // 10 + 5
    expect(h.state.db.order_items).toHaveLength(2);
  });
});
