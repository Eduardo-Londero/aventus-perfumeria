import { describe, it, expect } from "vitest";
import { buildPreferenceItemsFromOrder } from "@/lib/mercadopago";

describe("buildPreferenceItemsFromOrder", () => {
  it("productos + envío, suma == total_cents", () => {
    const items = buildPreferenceItemsFromOrder({
      order_number: "AV-1000",
      total_cents: 1_234_000,
      subtotal_cents: 1_209_000,
      shipping_cents: 25_000,
      discount_cents: 0,
      order_items: [
        { product_id: "1", name: "Sauvage", quantity: 1, unit_price_cents: 1_209_000 },
      ],
    });
    // 12090.00 + 250.00 = 12340.00 → total 1234.000 centavos
    const sum = items.reduce((a, it) => a + it.unit_price * it.quantity, 0);
    expect(Math.round(sum * 100)).toBe(1_234_000);
    expect(items.some((it) => it.title === "Envío" && it.unit_price === 250)).toBe(true);
    expect(items[0].title).toBe("Sauvage");
  });

  it("con descuento cae a un ítem por el total", () => {
    const items = buildPreferenceItemsFromOrder({
      order_number: "AV-1001",
      total_cents: 1_000_000,
      subtotal_cents: 1_200_000,
      shipping_cents: 0,
      discount_cents: 200_000,
      order_items: [
        { product_id: "1", name: "X", quantity: 1, unit_price_cents: 1_200_000 },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].unit_price).toBe(10_000);
    expect(items[0].title).toBe("Pedido AV-1001");
  });

  it("si la suma no cuadra cae a un ítem por el total", () => {
    const items = buildPreferenceItemsFromOrder({
      order_number: "AV-1002",
      total_cents: 999_900,
      order_items: [
        { product_id: "1", name: "X", quantity: 1, unit_price_cents: 1_000_000 },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].unit_price).toBe(9999);
  });

  it("sin items → un ítem por el total", () => {
    const items = buildPreferenceItemsFromOrder({
      order_number: "AV-1003",
      total_cents: 500_000,
      order_items: [],
    });
    expect(items).toHaveLength(1);
    expect(items[0].unit_price).toBe(5_000);
  });
});
