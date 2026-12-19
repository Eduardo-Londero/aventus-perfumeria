import { describe, expect, it } from "vitest";
import { formatPrice } from "@/config/site";
import {
  buildChangeView,
  formatAction,
  formatDescription,
  formatEntity,
  formatRecentActivity,
  formatReference,
} from "@/lib/auditPresentation";

describe("formatAction", () => {
  it("traduce las acciones exactas, incluso en mayúsculas", () => {
    const cases: Array<[string, string]> = [
      ["CREATE", "Creación"],
      ["UPDATE", "Actualización"],
      ["DELETE", "Eliminación"],
      ["LOGIN", "Inicio de sesión"],
      ["LOGOUT", "Cierre de sesión"],
      ["STATUS_CHANGE", "Cambio de estado"],
      ["PRICE_UPDATE", "Actualización de precio"],
    ];
    for (const [action, expected] of cases) {
      expect(formatAction(action)).toBe(expected);
    }
  });

  it("traduce todas las acciones que registra realmente el sistema", () => {
    const cases: Array<[string, string]> = [
      ["products_create", "Creación de producto"],
      ["products_update", "Actualización de producto"],
      ["products_delete", "Eliminación de producto"],
      ["categories_create", "Creación de categoría"],
      ["brands_update", "Actualización de marca"],
      ["genders_delete", "Eliminación de género"],
      ["home_sections_replace", "Reemplazo de sección de inicio"],
      ["banners_create", "Creación de banner"],
      ["order_create", "Creación de pedido"],
      ["order_update", "Actualización de pedido"],
      ["order_refund", "Reembolso de pedido"],
      ["employee_create", "Creación de empleado"],
      ["employee_update", "Actualización de empleado"],
      ["employee_delete", "Eliminación de empleado"],
      ["shipping_provider_update", "Actualización de proveedor de envío"],
      ["shipping_costs_update", "Actualización de costos de envío"],
      ["low_stock_threshold_update", "Actualización de umbral de stock bajo"],
      ["nosotros_update", "Actualización de contenido de Nosotros"],
      ["contacto_update", "Actualización de contenido de Contacto"],
      ["configuracion_update", "Actualización de configuración"],
      ["admin_promote_user", "Promoción de usuario a administrador"],
    ];
    for (const [action, expected] of cases) {
      expect(formatAction(action)).toBe(expected);
    }
  });

  it("traduce los eventos históricos del historial de pedidos", () => {
    const cases: Array<[string, string]> = [
      ["created", "Creado"],
      ["payment_confirmed", "Pago confirmado"],
      ["payment_webhook_processed", "Pago procesado automáticamente"],
      ["shipping_created", "Envío creado"],
      ["customer_updated", "Cliente actualizado"],
      ["payment_status_changed", "Estado de pago actualizado"],
      ["payment_amount_changed", "Monto de pago actualizado"],
      ["payment_reference_changed", "Referencia de pago actualizada"],
      ["payment_notes_changed", "Observaciones de pago actualizadas"],
      ["shipping_carrier_changed", "Transportista actualizado"],
      ["shipping_tracking_changed", "Seguimiento actualizado"],
      ["shipping_status_changed", "Estado de envío actualizado"],
      ["status_changed", "Estado actualizado"],
      ["shipping_notes_changed", "Observaciones de envío actualizadas"],
      ["internal_notes_changed", "Notas internas actualizadas"],
      ["customer_notes_changed", "Notas del cliente actualizadas"],
      ["whatsapp_reference_changed", "Referencia de WhatsApp actualizada"],
      ["discount_changed", "Descuento actualizado"],
      ["shipping_cost_changed", "Costo de envío actualizado"],
      ["stock_released", "Stock liberado"],
      ["stock_reheld", "Stock retenido"],
      ["items_replaced", "Productos del pedido reemplazados"],
    ];
    for (const [event, expected] of cases) {
      expect(formatAction(event)).toBe(expected);
    }
  });

  it("traduce etiquetas en inglés de registros antiguos", () => {
    const cases: Array<[string, string]> = [
      ["Product created", "Producto creado"],
      ["Product updated", "Producto actualizado"],
      ["Product deleted", "Producto eliminado"],
      ["Order created", "Pedido creado"],
      ["Order updated", "Pedido actualizado"],
      ["Order completed", "Pedido completado"],
      ["Payment received", "Pago recibido"],
      ["Payment pending", "Pago pendiente"],
      ["Customer registered", "Cliente registrado"],
      ["Customer updated", "Cliente actualizado"],
      ["Employee created", "Empleado creado"],
      ["Employee deleted", "Empleado eliminado"],
      ["Stock updated", "Stock actualizado"],
      ["Price updated", "Precio actualizado"],
      ["Content updated", "Contenido actualizado"],
    ];
    for (const [event, expected] of cases) {
      expect(formatAction(event)).toBe(expected);
    }
  });

  it("muestra una etiqueta legible para acciones desconocidas", () => {
    expect(formatAction("foo_bar")).toBe("Foo bar");
    expect(formatAction("foo_bar")).not.toContain("_");
    expect(formatAction("payment_unknown")).toBe("Pago Desconocido");
    expect(formatAction(null)).toBe("Acción no especificada");
  });
});

describe("formatEntity y formatReference", () => {
  it("traduce los tipos de referencia", () => {
    const cases: Array<[string, string]> = [
      ["product", "Producto"],
      ["order", "Pedido"],
      ["customer", "Cliente"],
      ["employee", "Empleado"],
      ["user", "Usuario"],
      ["content", "Contenido"],
      ["settings", "Configuración"],
      ["inventory", "Inventario"],
      ["profiles", "Empleados"],
      ["store_settings", "Configuración de la tienda"],
      ["shipping_settings", "Configuración de envíos"],
    ];
    for (const [entity, expected] of cases) {
      expect(formatEntity(entity)).toBe(expected);
    }
  });

  it("traduce el concepto pero conserva identificadores intactos", () => {
    expect(formatReference("orders", "pedidos", "PED-1042", "abc-123")).toBe("Pedido: PED-1042");
    expect(formatReference("products", "products", null, "SKU-7788")).toBe("Producto: SKU-7788");
    const uuid = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    const reference = formatReference("profiles", "empleados", null, uuid);
    expect(reference).toContain(uuid);
    expect(reference).not.toContain("profiles");
    expect(formatReference("rare_entity", null, null, null)).not.toContain("_");
  });
});

describe("formatDescription", () => {
  it("conserva descripciones en español y corrige términos técnicos", () => {
    expect(formatDescription("Editó registro 42 en products")).toBe("Editó registro 42 en productos");
    expect(formatDescription("Eliminó registro 10 en home_sections")).toBe(
      "Eliminó registro 10 en secciones de inicio",
    );
    expect(formatDescription("Actualizó contenido de configuracion")).toBe(
      "Actualizó contenido de configuración",
    );
    expect(formatDescription("Reembolsó pedido PED-10")).toBe("Reembolsó pedido PED-10");
    expect(formatDescription(null)).toBe("—");
  });
});

describe("buildChangeView", () => {
  it("muestra sólo el campo que cambió en una actualización de precio", () => {
    const view = buildChangeView(
      { name: "Perfume", price: 15000 },
      { name: "Perfume", price: 18000 },
      "products_update",
    );
    expect(view.before).toEqual([{ label: "Precio", value: formatPrice(15000) }]);
    expect(view.after).toEqual([{ label: "Precio", value: formatPrice(18000) }]);
    expect(view.afterNote).toBeNull();
  });

  it("formatea importes almacenados en centavos", () => {
    const view = buildChangeView(
      { price_cents: 1500000 },
      { price_cents: 1800000 },
      "products_update",
    );
    expect(view.before[0].value).toBe(formatPrice(15000));
    expect(view.after[0].value).toBe(formatPrice(18000));
  });

  it("muestra el cambio de título de contenido", () => {
    const view = buildChangeView(
      { title: "Perfumes importados" },
      { title: "Perfumes originales importados" },
      "nosotros_update",
    );
    expect(view.before).toEqual([{ label: "Título", value: "Perfumes importados" }]);
    expect(view.after).toEqual([{ label: "Título", value: "Perfumes originales importados" }]);
  });

  it("muestra los datos del empleado eliminado sin JSON ni código", () => {
    const view = buildChangeView(
      { username: "juan", email: "juan@email.com", role: "employee" },
      null,
      "employee_delete",
    );
    expect(view.before).toEqual([
      { label: "Usuario", value: "juan" },
      { label: "Correo", value: "juan@email.com" },
      { label: "Rol", value: "Empleado" },
    ]);
    expect(view.after).toEqual([]);
    expect(view.afterNote).toBe("Registro eliminado.");
    const rendered = [...view.before, ...view.after].map((line) => line.value).join(" ");
    expect(rendered).not.toContain("{");
    expect(rendered).not.toContain("}");
  });

  it("aclarar que un registro fue creado", () => {
    const view = buildChangeView(
      null,
      { username: "maria", email: "maria@email.com" },
      "employee_create",
    );
    expect(view.before).toEqual([]);
    expect(view.beforeNote).toBe("No existía.");
    expect(view.afterNote).toBe("Registro creado.");
    expect(view.after.map((line) => line.label)).toEqual(["Usuario", "Correo"]);
  });

  it("indica No existía y Eliminado en campos faltantes", () => {
    const view = buildChangeView({ name: "Viejo" }, { title: "Nuevo" }, "configuration_update");
    expect(view.before).toEqual([
      { label: "Nombre", value: "Viejo" },
      { label: "Título", value: "No existía" },
    ]);
    expect(view.after).toEqual([
      { label: "Nombre", value: "Eliminado" },
      { label: "Título", value: "Nuevo" },
    ]);
  });

  it("muestra Sin valor para nulos y traduce estados", () => {
    const view = buildChangeView(
      { name: null, status: "pending" },
      { name: "Perfume", status: "paid" },
      "order_update",
    );
    expect(view.before).toEqual([
      { label: "Nombre", value: "Sin valor" },
      { label: "Estado", value: "Pendiente" },
    ]);
    expect(view.after).toEqual([
      { label: "Nombre", value: "Perfume" },
      { label: "Estado", value: "Pagado" },
    ]);
  });

  it("convierte estructuras anidadas y arrays en texto legible sin claves técnicas", () => {
    const view = buildChangeView(
      {
        customer: { name: "Juan Pérez", email: "juan@email.com" },
        items: [{ name: "Perfume", quantity: 2 }],
        activityHistory: [{ eventType: "status_changed" }],
        userAgent: "Mozilla/5.0",
      },
      {
        customer: { name: "Juan Pérez", email: "juan@email.com" },
        items: [{ name: "Perfume", quantity: 3 }],
        activityHistory: [{ eventType: "status_changed" }],
        userAgent: "Mozilla/5.0",
      },
      "order_update",
    );
    expect(view.before).toEqual([{ label: "Productos del pedido", value: "Nombre: Perfume, Cantidad: 2" }]);
    expect(view.after).toEqual([{ label: "Productos del pedido", value: "Nombre: Perfume, Cantidad: 3" }]);
    const rendered = [...view.before, ...view.after]
      .map((line) => `${line.label} ${line.value}`)
      .join(" ");
    expect(rendered).not.toContain("activityHistory");
    expect(rendered).not.toContain("userAgent");
    expect(rendered).not.toContain("eventType");
    expect(rendered).not.toContain("[object Object]");
    expect(rendered).not.toContain("{");
  });

  it("convierte a legible un JSON guardado como texto", () => {
    const view = buildChangeView(
      { content: '{"title":"Viejo","visible":true}' },
      { content: '{"title":"Nuevo","visible":true}' },
      "contenido_update",
    );
    expect(view.before[0].value).toBe("Título: Viejo, Visible: Sí");
    expect(view.after[0].value).toBe("Título: Nuevo, Visible: Sí");
    expect(view.before[0].value).not.toContain("{");
  });

  it("conserva identificadores, SKU y números de pedido sin formatearlos", () => {
    const view = buildChangeView(
      { sku: "SKU-7788", orderNumber: "PED-0001", id: 4321 },
      { sku: "SKU-7788", orderNumber: "PED-0002", id: 4321 },
      "order_update",
    );
    expect(view.before).toEqual([{ label: "Número de pedido", value: "PED-0001" }]);
    expect(view.after).toEqual([{ label: "Número de pedido", value: "PED-0002" }]);
  });

  it("avisa cuando no hay datos que mostrar", () => {
    const view = buildChangeView(null, null, "order_update");
    expect(view.beforeNote).toBe("Sin cambios registrados.");
    expect(view.before).toEqual([]);
    expect(view.after).toEqual([]);
  });
});

describe("formatRecentActivity", () => {
  it("traduce la actividad reciente sin alterar pedidos ni nombres propios", () => {
    const labels = formatRecentActivity({
      event_type: "order_refund",
      orderNumber: "AVT-0042",
      customerName: "María López",
    });
    expect(labels).toEqual({
      action: "Reembolso de pedido",
      reference: "Pedido: AVT-0042",
      actor: "María López",
    });
  });

  it("traduce actividades de administradores y empleados de todos los módulos", () => {
    const cases: Array<[string, string]> = [
      ["products_create", "Creación de producto"],
      ["products_delete", "Eliminación de producto"],
      ["employee_delete", "Eliminación de empleado"],
      ["shipping_costs_update", "Actualización de costos de envío"],
      ["nosotros_update", "Actualización de contenido de Nosotros"],
      ["admin_promote_user", "Promoción de usuario a administrador"],
      ["payment_confirmed", "Pago confirmado"],
    ];
    for (const [event, expected] of cases) {
      expect(formatRecentActivity({ event_type: event }).action).toBe(expected);
    }
  });

  it("usa action si no hay event_type y deja referencias vacías", () => {
    expect(formatRecentActivity({ action: "order_create" })).toEqual({
      action: "Creación de pedido",
      reference: null,
      actor: null,
    });
  });

  it("nunca devuelve un evento técnico en inglés", () => {
    const events = [
      "order_update",
      "employee_update",
      "home_sections_replace",
      "status_changed",
      "Product created",
      "payment_unknown",
    ];
    for (const event of events) {
      const label = formatRecentActivity({ event_type: event }).action;
      expect(label).not.toContain("_");
      expect(label).not.toMatch(/\b(create|update|delete|order|product|employee|payment|status)\b/i);
    }
  });
});
