/**
 * Presentación legible del registro de auditoría.
 *
 * Toda la transformación ocurre AQUÍ (capa de presentación): los valores
 * originales de `audit_log` nunca se modifican. Las funciones son puras para
 * poder probarlas con Vitest y reutilizarlas desde cualquier vista.
 */

import { formatPrice } from "@/config/site";

// ---------------------------------------------------------------------------
// Etiquetas de acciones
// ---------------------------------------------------------------------------

/**
 * Acciones exactas. Incluye las que hoy registra `recordAudit`, las que inserta
 * SQL/RPC y los tipos históricos de `order_activity_log` que pueden aparecer en
 * registros antiguos de "Actividad reciente" (la tabla es append-only).
 */
const ACTION_LABELS: Record<string, string> = {
  create: "Creación",
  update: "Actualización",
  delete: "Eliminación",
  replace: "Reemplazo",
  refund: "Reembolso",
  login: "Inicio de sesión",
  logout: "Cierre de sesión",
  status_change: "Cambio de estado",
  price_update: "Actualización de precio",
  order_status_change: "Cambio de estado del pedido",
  admin_promote_user: "Promoción de usuario a administrador",
  audit: "Auditoría",

  // Etiquetas en inglés que pueden haber quedado en registros históricos.
  product_created: "Producto creado",
  product_updated: "Producto actualizado",
  product_deleted: "Producto eliminado",
  order_created: "Pedido creado",
  order_updated: "Pedido actualizado",
  order_completed: "Pedido completado",
  payment_received: "Pago recibido",
  payment_pending: "Pago pendiente",
  customer_registered: "Cliente registrado",
  customer_updated: "Cliente actualizado",
  employee_created: "Empleado creado",
  employee_deleted: "Empleado eliminado",
  stock_updated: "Stock actualizado",
  price_updated: "Precio actualizado",
  content_updated: "Contenido actualizado",

  // Eventos históricos del historial de pedidos (order_activity_log).
  created: "Creado",
  payment_confirmed: "Pago confirmado",
  payment_webhook_processed: "Pago procesado automáticamente",
  shipping_created: "Envío creado",
  payment_status_changed: "Estado de pago actualizado",
  payment_amount_changed: "Monto de pago actualizado",
  payment_reference_changed: "Referencia de pago actualizada",
  payment_notes_changed: "Observaciones de pago actualizadas",
  shipping_carrier_changed: "Transportista actualizado",
  shipping_tracking_changed: "Seguimiento actualizado",
  shipping_status_changed: "Estado de envío actualizado",
  status_changed: "Estado actualizado",
  shipping_notes_changed: "Observaciones de envío actualizadas",
  internal_notes_changed: "Notas internas actualizadas",
  customer_notes_changed: "Notas del cliente actualizadas",
  whatsapp_reference_changed: "Referencia de WhatsApp actualizada",
  discount_changed: "Descuento actualizado",
  shipping_cost_changed: "Costo de envío actualizado",
  stock_released: "Stock liberado",
  stock_reheld: "Stock retenido",
  items_replaced: "Productos del pedido reemplazados",
};

/** Verbo que termina la acción (ej. `products_create`, `order_refund`). */
const OPERATION_LABELS: Record<string, string> = {
  create: "Creación",
  update: "Actualización",
  delete: "Eliminación",
  remove: "Eliminación",
  replace: "Reemplazo",
  refund: "Reembolso",
  promote: "Promoción",
  change: "Cambio",
  confirm: "Confirmación",
  release: "Liberación",
  login: "Inicio de sesión",
  logout: "Cierre de sesión",
};

/** Sujetos compuestos frecuentes, antes de descomponer por palabras. */
const SUBJECT_LABELS: Record<string, string> = {
  products: "producto",
  product: "producto",
  categories: "categoría",
  category: "categoría",
  brands: "marca",
  brand: "marca",
  genders: "género",
  gender: "género",
  home_sections: "sección de inicio",
  banners: "banner",
  banner: "banner",
  orders: "pedido",
  order: "pedido",
  profiles: "empleado",
  profile: "empleado",
  employee: "empleado",
  employees: "empleado",
  customer: "cliente",
  user: "usuario",
  users: "usuario",
  content: "contenido",
  settings: "configuración",
  store_settings: "configuración de la tienda",
  shipping_settings: "configuración de envíos",
  shipping_provider: "proveedor de envío",
  shipping_providers: "proveedor de envío",
  shipping_costs: "costos de envío",
  low_stock_threshold: "umbral de stock bajo",
  page_content: "contenido de la página",
  nosotros: "contenido de Nosotros",
  contacto: "contenido de Contacto",
  configuracion: "configuración",
  administrative: "administrador",
  admin: "administrador",
  inventory: "inventario",
  status: "estado",
  price: "precio",
};

/** Palabras sueltas usadas como alternativa para acciones desconocidas. */
const WORD_LABELS: Record<string, string> = {
  create: "Creación",
  created: "Creado",
  update: "Actualización",
  updated: "Actualizado",
  delete: "Eliminación",
  deleted: "Eliminado",
  remove: "Eliminación",
  replace: "Reemplazo",
  replaced: "Reemplazado",
  refund: "Reembolso",
  promote: "Promoción",
  change: "Cambio",
  changed: "Cambiado",
  confirm: "Confirmación",
  release: "Liberación",
  login: "Inicio de sesión",
  logout: "Cierre de sesión",
  product: "Producto",
  products: "Producto",
  order: "Pedido",
  orders: "Pedido",
  customer: "Cliente",
  employee: "Empleado",
  employees: "Empleado",
  user: "Usuario",
  users: "Usuario",
  content: "Contenido",
  settings: "Configuración",
  inventory: "Inventario",
  status: "Estado",
  price: "Precio",
  shipping: "Envío",
  provider: "Proveedor",
  costs: "Costos",
  low: "Bajo",
  stock: "Stock",
  threshold: "Umbral",
  page: "Página",
  admin: "Administrador",
  nosotros: "Nosotros",
  contacto: "Contacto",
  configuracion: "Configuración",
  payment: "Pago",
  confirmed: "Confirmado",
  received: "Recibido",
  pending: "Pendiente",
  completed: "Completado",
  registered: "Registrado",
  webhook: "Webhook",
  processed: "Procesado",
  carrier: "Transportista",
  tracking: "Seguimiento",
  notes: "Observaciones",
  discount: "Descuento",
  released: "Liberado",
  reheld: "Retenido",
  items: "Productos",
  whatsapp: "WhatsApp",
  reference: "Referencia",
  action: "Acción",
  unknown: "Desconocido",
  added: "Agregado",
  removed: "Eliminado",
  sent: "Enviado",
  enabled: "Habilitado",
  disabled: "Deshabilitado",
};

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function lowerFirst(value: string): string {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

/** Pasa `camelCase`, `kebab-case` o `snake_case` a `snake_case` en minúsculas. */
export function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();
}

function humanizeIdentifier(value: string): string {
  const words = normalizeKey(value)
    .split("_")
    .filter(Boolean)
    .map((word, index) => {
      const known = WORD_LABELS[word];
      if (known) return known;
      const plain = word.toLowerCase();
      return index === 0 ? capitalize(plain) : plain;
    });
  return words.join(" ") || "Acción no especificada";
}

/** Traduce una acción técnica a una etiqueta legible en español. */
export function formatAction(action: string | null | undefined): string {
  if (!action || !action.trim()) return "Acción no especificada";

  const key = normalizeKey(action.trim());
  const exact = ACTION_LABELS[key];
  if (exact) return exact;

  const parts = key.split("_").filter(Boolean);
  let operationIndex = -1;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (OPERATION_LABELS[parts[i]]) {
      operationIndex = i;
      break;
    }
  }

  if (operationIndex >= 0) {
    const operation = OPERATION_LABELS[parts[operationIndex]];
    const subjectParts = [...parts.slice(0, operationIndex), ...parts.slice(operationIndex + 1)];
    const subjectKey = subjectParts.join("_");
    const subject = SUBJECT_LABELS[subjectKey] ?? subjectParts.map((p) => WORD_LABELS[p] ?? p).join(" ");
    return subject ? `${operation} de ${lowerFirst(subject)}` : operation;
  }

  return humanizeIdentifier(action);
}

// ---------------------------------------------------------------------------
// Entidades / referencias
// ---------------------------------------------------------------------------

const ENTITY_LABELS: Record<string, string> = {
  products: "Productos",
  product: "Producto",
  categories: "Categorías",
  category: "Categoría",
  brands: "Marcas",
  brand: "Marca",
  genders: "Géneros",
  gender: "Género",
  home_sections: "Secciones de inicio",
  banners: "Banners",
  orders: "Pedidos",
  order: "Pedido",
  profiles: "Empleados",
  employee: "Empleado",
  employees: "Empleados",
  customer: "Cliente",
  customers: "Clientes",
  user: "Usuario",
  users: "Usuarios",
  content: "Contenido",
  page_content: "Contenido de la página",
  settings: "Configuración",
  store_settings: "Configuración de la tienda",
  shipping_settings: "Configuración de envíos",
  shipping_provider: "Proveedor de envío",
  shipping_costs: "Costos de envío",
  inventory: "Inventario",
  pedidos: "Pedidos",
  productos: "Productos",
  empleados: "Empleados",
  configuracion: "Configuración",
  configuración: "Configuración",
  nosotros: "Nosotros",
  contacto: "Contacto",
};

/** Traduce el tipo/concepto de una referencia (nunca su identificador). */
export function formatEntity(entity: string | null | undefined): string {
  if (!entity || !entity.trim()) return "Sin tipo";
  const key = normalizeKey(entity.trim());
  return ENTITY_LABELS[key] ?? humanizeIdentifier(key);
}

/**
 * Compone la columna "Referencia": concepto traducido + identificador intacto.
 * Números de pedido, SKU, IDs y UUIDs se conservan exactamente igual.
 */
export function formatReference(
  entity: string | null | undefined,
  module: string | null | undefined,
  orderNumber: string | null | undefined,
  entityId: string | null | undefined,
): string {
  const rawConcept = (entity || module || "").trim();
  const conceptKey = normalizeKey(rawConcept);
  const identifier = orderNumber || entityId;
  if (!conceptKey) return identifier || "—";
  const singular = SUBJECT_LABELS[conceptKey];
  const concept = singular ? capitalize(singular) : formatEntity(rawConcept);
  if (!identifier) return concept;
  return `${concept}: ${identifier}`;
}

// ---------------------------------------------------------------------------
// Actividad reciente del Dashboard
// ---------------------------------------------------------------------------

export interface RecentActivityEntry {
  event_type?: string | null;
  action?: string | null;
  orderNumber?: string | null;
  customerName?: string | null;
  actor_name?: string | null;
}

export interface RecentActivityLabels {
  action: string;
  reference: string | null;
  actor: string | null;
}

/**
 * Etiquetas legibles para "Actividad reciente". Los identificadores y nombres
 * propios se conservan tal cual; `customerName` del servicio es el actor.
 */
export function formatRecentActivity(entry: RecentActivityEntry): RecentActivityLabels {
  return {
    action: formatAction(entry.event_type || entry.action),
    reference: entry.orderNumber ? `Pedido: ${entry.orderNumber}` : null,
    actor: entry.customerName || entry.actor_name || null,
  };
}

// ---------------------------------------------------------------------------
// Descripciones
// ---------------------------------------------------------------------------

const DESCRIPTION_TOKENS: Record<string, string> = {
  products: "productos",
  product: "producto",
  categories: "categorías",
  brands: "marcas",
  genders: "géneros",
  home_sections: "secciones de inicio",
  banners: "banners",
  orders: "pedidos",
  profiles: "empleados",
  shipping_settings: "configuración de envíos",
  shipping_provider: "proveedor de envío",
  store_settings: "configuración de la tienda",
  configuracion: "configuración",
};

/** Conserva la descripción original, corrigiendo sólo términos técnicos. */
export function formatDescription(description: string | null | undefined): string {
  if (!description || !description.trim()) return "—";
  return description
    .replace(/[A-Za-z_]+/g, (word) => DESCRIPTION_TOKENS[word.toLowerCase()] ?? word)
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Valores "antes" / "después"
// ---------------------------------------------------------------------------

export interface ChangeLine {
  label: string;
  value: string;
}

export interface ChangeView {
  before: ChangeLine[];
  after: ChangeLine[];
  beforeNote: string | null;
  afterNote: string | null;
}

/** Claves internas o sensibles que no deben mostrarse al administrador. */
const HIDDEN_KEYS = new Set([
  "user_agent",
  "ip",
  "actor_id",
  "metadata",
  "activity_history",
  "status_history",
  "user_id",
  "payment_updated_by",
  "updated_by",
  "created_by",
  "password",
  "contraseña",
  "token",
  "access_token",
  "refresh_token",
  "service_role",
  "service_role_key",
  "secret",
  "api_key",
  "apikey",
  "smtp_password",
  "webhook_secret",
]);

const FIELD_LABELS: Record<string, string> = {
  id: "ID",
  name: "Nombre",
  username: "Usuario",
  title: "Título",
  description: "Descripción",
  long_description: "Descripción larga",
  price: "Precio",
  price_cents: "Precio",
  previous_price: "Precio anterior",
  previous_price_cents: "Precio anterior",
  cost: "Costo",
  cost_cents: "Costo",
  total: "Total",
  total_cents: "Total",
  subtotal: "Subtotal",
  subtotal_cents: "Subtotal",
  discount: "Descuento",
  shipping_cost: "Costo de envío",
  shipping_cost_cents: "Costo de envío",
  amount_paid: "Monto pagado",
  amount: "Monto",
  sku: "SKU",
  stock: "Stock",
  quantity: "Cantidad",
  size: "Tamaño",
  brand: "Marca",
  category: "Categoría",
  gender: "Género",
  email: "Correo",
  phone: "Teléfono",
  address: "Dirección",
  city: "Ciudad",
  province: "Provincia",
  postal_code: "Código postal",
  role: "Rol",
  is_active: "Activo",
  active: "Activo",
  enabled: "Habilitado",
  status: "Estado",
  payment_status: "Estado de pago",
  shipping_status: "Estado de envío",
  order_number: "Número de pedido",
  delivery_method: "Método de entrega",
  payment_method: "Método de pago",
  observations: "Observaciones",
  internal_notes: "Notas internas",
  customer_notes: "Notas del cliente",
  notes: "Observaciones",
  content: "Contenido",
  slug: "Identificador web",
  image: "Imagen",
  images: "Imágenes",
  provider: "Proveedor",
  shipping_carrier: "Transportista",
  shipping_tracking_code: "Código de seguimiento",
  payment_transaction_ref: "Referencia de transacción",
  low_stock_threshold: "Umbral de stock bajo",
  free_shipping_threshold: "Umbral de envío gratis",
  free_threshold: "Umbral de envío gratis",
  default_cost: "Costo predeterminado",
  created_at: "Fecha de creación",
  updated_at: "Última actualización",
  date: "Fecha",
  paid_at: "Fecha de pago",
  dispatched_at: "Fecha de despacho",
  first_name: "Nombre",
  last_name: "Apellido",
  customer: "Cliente",
  items: "Productos del pedido",
};

const PRICE_KEYS = new Set([
  "price",
  "previous_price",
  "cost",
  "total",
  "subtotal",
  "discount",
  "shipping_cost",
  "amount_paid",
  "amount",
  "default_cost",
]);

const STATUS_LABELS: Record<string, string> = {
  pending: "Pendiente",
  paid: "Pagado",
  approved: "Aprobado",
  approving: "En aprobación",
  confirmed: "Confirmado",
  preparing: "Preparando",
  preparando: "Preparando",
  shipped: "Enviado",
  enviado: "Enviado",
  delivered: "Entregado",
  entregado: "Entregado",
  cancelled: "Cancelado",
  cancelado: "Cancelado",
  refunded: "Reembolsado",
  reembolsado: "Reembolsado",
  no_concretado: "No concretado",
  active: "Activo",
  inactive: "Inactivo",
  approved_payment: "Pago aprobado",
  rejected: "Rechazado",
  succeeded: "Exitoso",
  retiro: "Retiro en tienda",
  envio: "Envío a domicilio",
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  employee: "Empleado",
  customer: "Cliente",
};

function isHiddenKey(key: string): boolean {
  return HIDDEN_KEYS.has(normalizeKey(key));
}

function formatFieldLabel(key: string): string {
  return key
    .split(".")
    .map((part) => {
      const normalized = normalizeKey(part);
      if (FIELD_LABELS[normalized]) return FIELD_LABELS[normalized];
      return humanizeIdentifier(normalized);
    })
    .join(" · ");
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}|$)/.test(value) && !Number.isNaN(Date.parse(value));
}

function formatAuditDateTime(value: string): string {
  try {
    return new Date(value).toLocaleString("es-AR");
  } catch {
    return value;
  }
}

/** Formatea un valor simple sin exponer código, JSON ni claves internas. */
function formatAuditValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "Sin valor";
  if (typeof value === "boolean") return value ? "Sí" : "No";

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "Sin valor";
    const normalized = normalizeKey(key);
    if (/(cents|centavos)$/.test(normalized)) return formatPrice(value / 100);
    if (PRICE_KEYS.has(normalized)) return formatPrice(value);
    return String(value);
  }

  if (typeof value === "string") {
    const text = value.trim();
    if (text === "[REDACTED]") return "No disponible";

    // Algunos registros históricos guardan JSON como texto: se convierte a
    // lenguaje natural en lugar de mostrar llaves y comillas.
    if (
      (text.startsWith("{") && text.endsWith("}")) ||
      (text.startsWith("[") && text.endsWith("]"))
    ) {
      try {
        return formatAuditValue(key, JSON.parse(text) as unknown);
      } catch {
        // No era JSON: se trata como texto normal.
      }
    }

    const normalized = normalizeKey(key);
    const lower = text.toLowerCase();
    if (STATUS_LABELS[lower] && /status|estado/.test(normalized)) return STATUS_LABELS[lower];
    if (ROLE_LABELS[lower] && /role|rol/.test(normalized)) return ROLE_LABELS[lower];
    if (/role|rol/.test(normalized) && lower === "admin") return "Administrador";
    if (isIsoDate(text) && /(date|fecha|at|paid|dispatched|updated)/.test(normalized)) {
      return formatAuditDateTime(text);
    }
    // IDs, SKUs, números de pedido y textos libres se dejan intactos.
    return text;
  }

  if (Array.isArray(value)) {
    return value.map((item) => formatAuditValue(key, item)).join(", ") || "Sin elementos";
  }

  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([childKey]) => !isHiddenKey(childKey))
      .map(([childKey, childValue]) => `${formatFieldLabel(normalizeKey(childKey))}: ${formatAuditValue(normalizeKey(childKey), childValue)}`)
      .join(", ");
  }

  return String(value);
}

function formatCollectionItem(item: unknown): string {
  if (item === null || item === undefined) return "Sin valor";
  if (typeof item !== "object") return formatAuditValue("", item);
  const details = Object.entries(item as Record<string, unknown>)
    .filter(([key]) => !isHiddenKey(key))
    .slice(0, 4)
    .map(([key, value]) => `${formatFieldLabel(normalizeKey(key))}: ${formatAuditValue(normalizeKey(key), value)}`);
  return details.join(", ") || "Sin detalles";
}

/** Aplana un objeto/array a pares «etiqueta legible → valor legible». */
function flattenAuditData(
  value: unknown,
  prefix = "",
  depth = 0,
  out: Map<string, string> = new Map<string, string>(),
): Map<string, string> {
  if (value === null || value === undefined || depth > 6) return out;

  if (Array.isArray(value)) {
    if (value.length === 0) {
      if (prefix) out.set(prefix, "Sin elementos");
      return out;
    }
    const items = value.map(formatCollectionItem);
    const visible = items.slice(0, 5).join(" · ");
    const extra = items.length > 5 ? ` · y ${items.length - 5} más` : "";
    out.set(prefix || "Datos", `${visible}${extra}`);
    return out;
  }

  if (typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (isHiddenKey(key)) continue;
      const normalized = normalizeKey(key);
      const label = prefix ? `${prefix}.${normalized}` : normalized;
      if (child !== null && typeof child === "object") {
        flattenAuditData(child, label, depth + 1, out);
      } else {
        out.set(label, formatAuditValue(normalized, child));
      }
    }
    return out;
  }

  if (prefix) out.set(prefix, formatAuditValue(prefix, value));
  return out;
}

function toChangeLines(map: Map<string, string>): ChangeLine[] {
  return [...map.entries()].map(([key, value]) => ({ label: formatFieldLabel(key), value }));
}

function operationOf(action: string | null | undefined): string | null {
  if (!action) return null;
  const parts = normalizeKey(action).split("_").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (OPERATION_LABELS[parts[i]]) return parts[i];
  }
  return null;
}

/**
 * Construye la vista uniforme de cambios para cualquier tipo de movimiento.
 * Sólo incluye campos que cambiaron y usa etiquetas humanas para ausencias.
 */
export function buildChangeView(
  beforeData: unknown,
  afterData: unknown,
  action?: string | null,
): ChangeView {
  const beforeMap = flattenAuditData(beforeData);
  const afterMap = flattenAuditData(afterData);
  const operation = operationOf(action);

  if (operation === "delete" || operation === "remove") {
    return {
      before: toChangeLines(beforeMap),
      after: [],
      beforeNote: null,
      afterNote: "Registro eliminado.",
    };
  }

  if (operation === "create") {
    return {
      before: [],
      after: toChangeLines(afterMap),
      beforeNote: "No existía.",
      afterNote: "Registro creado.",
    };
  }

  const before: ChangeLine[] = [];
  const after: ChangeLine[] = [];
  const keys = new Set([...beforeMap.keys(), ...afterMap.keys()]);

  for (const key of keys) {
    const label = formatFieldLabel(key);
    const oldValue = beforeMap.get(key);
    const newValue = afterMap.get(key);

    if (oldValue === undefined && newValue === undefined) continue;
    if (oldValue === undefined) {
      before.push({ label, value: "No existía" });
      after.push({ label, value: newValue as string });
    } else if (newValue === undefined) {
      before.push({ label, value: oldValue });
      after.push({ label, value: "Eliminado" });
    } else if (oldValue !== newValue) {
      before.push({ label, value: oldValue });
      after.push({ label, value: newValue });
    }
  }

  if (before.length === 0 && after.length === 0) {
    return {
      before: [],
      after: [],
      beforeNote: "Sin cambios registrados.",
      afterNote: null,
    };
  }

  return { before, after, beforeNote: null, afterNote: null };
}
