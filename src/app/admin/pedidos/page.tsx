"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import { useToast } from "@/context/ToastContext";
import { useConfirm } from "@/hooks/useConfirm";
import { dbProducts } from "@/lib/db";
import { formatPrice } from "@/config/site";
import { useCatalogSync } from "@/hooks/useCatalogSync";
import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import type { Product } from "@/types";
import type { Order } from "@/types";
import { isValidPhone, PHONE_FORMAT_MESSAGE, normalizePhoneForStorage } from "@/lib/validation";
import { useAuth } from "@/context/AuthContext";

const PAYMENT_LABELS: Record<string, string> = {
  pending: "Pendiente",
  partial: "Pago parcial",
  paid: "Pagado",
  refunded: "Reembolsado",
  expired: "Cancelado",
  discrepancy: "Discrepancia",
  rejected: "Rechazo",
};

const SHIPPING_LABELS: Record<string, string> = {
  sin_preparar: "Pedido no concretado",
  preparando: "Pedido preparando",
  despachado: "Despachado",
  en_transito: "En tránsito",
  entregado: "Entregado",
  problema: "Problema",
};

type OrderFlowState =
  | "sin_preparar"
  | "preparando"
  | "despachado"
  | "en_transito"
  | "entregado"
  | "problema"
  | "cancelado";

const ORDER_FLOW_OPTIONS: { value: OrderFlowState; label: string }[] = [
  { value: "sin_preparar", label: "Pedido no concretado" },
  { value: "preparando", label: "Pedido preparando" },
  { value: "despachado", label: "Despachado" },
  { value: "en_transito", label: "En tránsito" },
  { value: "entregado", label: "Entregado" },
  { value: "problema", label: "Problema" },
  // Compatibilidad con pedidos existentes; no forma parte de los seis estados logísticos nuevos.
  { value: "cancelado", label: "Pedido cancelado" },
];

const ORDER_FLOW_COLORS: Record<OrderFlowState, string> = {
  sin_preparar: "bg-gray-100 text-gray-600",
  preparando: "bg-blue-100 text-blue-700",
  despachado: "bg-indigo-100 text-indigo-700",
  en_transito: "bg-amber-100 text-amber-700",
  entregado: "bg-green-100 text-green-700",
  problema: "bg-red-100 text-red-700",
  cancelado: "bg-gray-200 text-gray-500",
};

function orderFlowState(order: Order): OrderFlowState {
  if (order.status === "cancelado") return "cancelado";
  const shipping = order.shippingStatus;
  return ORDER_FLOW_OPTIONS.some((opt) => opt.value === shipping && opt.value !== "cancelado")
    ? (shipping as OrderFlowState)
    : "sin_preparar";
}

function formatDateTime(value?: string | null): string {
  return value ? new Date(value).toLocaleString("es-AR") : "-";
}

function shippingDeliveredAt(order: Order): string | null {
  const events = (order.activityHistory ?? [])
    .filter((event) => event.eventType === "shipping_status_changed" && event.newValue === "entregado")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return events.at(-1)?.createdAt ?? null;
}

function paymentEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    payment_status_changed: "Cambio de estado",
    payment_confirmed: "Pago confirmado",
    payment_amount_changed: "Monto actualizado",
    payment_reference_changed: "Transacción actualizada",
    payment_notes_changed: "Observaciones de pago",
  };
  return labels[eventType] ?? eventType;
}

function historyValue(eventType: string, field: string | undefined, value: string | undefined): string {
  if (value === undefined || value === null || value === "") return "-";
  if (field === "payment_status") return PAYMENT_LABELS[value] ?? value;
  if (eventType === "payment_amount_changed" || field === "amount_paid") {
    const cents = Number(value);
    return Number.isFinite(cents) ? formatPrice(cents / 100) : value;
  }
  if (field === "payment_paid_at") return formatDateTime(value);
  return value;
}

function orderStatusForFlow(value: OrderFlowState): Order["status"] {
  switch (value) {
    case "preparando": return "confirmado";
    case "despachado":
    case "en_transito": return "enviado";
    case "entregado": return "entregado";
    case "cancelado": return "cancelado";
    case "sin_preparar":
    case "problema":
    default: return "no-concretado";
  }
}

const PAYMENT_COLORS: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  partial: "bg-blue-100 text-blue-700",
  paid: "bg-green-100 text-green-700",
  refunded: "bg-purple-100 text-purple-700",
  expired: "bg-gray-100 text-gray-600",
  discrepancy: "bg-red-100 text-red-700",
  rejected: "bg-red-100 text-red-700",
};

interface Summary {
  totalOrders: number;
  pendingPayment: number;
  paid: number;
  pendingDispatch: number;
  totalSales: number;
}

interface OrderItemDraft {
  productId: string;
  quantity: number;
}

export default function AdminPedidosPage() {
  const { showToast } = useToast();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { confirm, dialog } = useConfirm();
  const [products, setProducts] = useState<Product[]>([]);
  useCatalogSync(() => setProducts(dbProducts.getAll()));

  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(true);

  const searchParams = useSearchParams();
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState(searchParams.get("paymentStatus") || "");
  const [shippingFilter, setShippingFilter] = useState(searchParams.get("shippingStatus") || "");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [noTrackingFilter, setNoTrackingFilter] = useState(searchParams.get("noTracking") === "1");
  // Atajo de alertas del dashboard (`pendingPayment`, `paidNotDispatched`, `noTracking`, `shippingProblems`).
  const [alertFilter, setAlertFilter] = useState(searchParams.get("alert") || "");

  const [summary, setSummary] = useState<Summary | null>(null);

  const [selected, setSelected] = useState<Order | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [paymentConfirmOpen, setPaymentConfirmOpen] = useState(false);
  const [paymentConfirming, setPaymentConfirming] = useState(false);
  const paymentConfirmInFlightRef = useRef(false);
  const patchQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [promptModal, setPromptModal] = useState<{ field: "transactionRef" | "carrier" | "trackingCode"; title: string; value: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [custName, setCustName] = useState("");
  const [custLast, setCustLast] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custEmail, setCustEmail] = useState("");
  const [custAddress, setCustAddress] = useState("");
  const [custCity, setCustCity] = useState("");
  const [custProvince, setCustProvince] = useState("");
  const [custPostal, setCustPostal] = useState("");
  const [deliveryMethod, setDeliveryMethod] = useState<"retiro" | "envio">("retiro");
  const [paymentMethod, setPaymentMethod] = useState("efectivo");
  const [discount, setDiscount] = useState(0);
  const [shippingCost, setShippingCost] = useState(2500);
  const [internalNotes, setInternalNotes] = useState("");
  const [items, setItems] = useState<OrderItemDraft[]>([]);
  const [productQuery, setProductQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (paymentFilter) params.set("paymentStatus", paymentFilter);
      if (shippingFilter) params.set("shippingStatus", shippingFilter);
      if (noTrackingFilter) params.set("noTracking", "1");
      if (alertFilter) params.set("alert", alertFilter);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      params.set("sort", "created_at");
      params.set("order", "desc");

      const res = await fetch(`/api/admin/orders?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setOrders(data.orders);
        setTotal(data.total);
      }

      const sParams = new URLSearchParams();
      if (dateFrom) sParams.set("dateFrom", dateFrom);
      if (dateTo) sParams.set("dateTo", dateTo);
      sParams.set("summary", "1");
      const sRes = await fetch(`/api/admin/orders?${sParams.toString()}`);
      const sData = await sRes.json();
      if (sData.ok) {
        setSummary({
          totalOrders: sData.totalOrders,
          pendingPayment: sData.pendingPayment,
          paid: sData.paid,
          pendingDispatch: sData.pendingDispatch,
          totalSales: sData.totalSales,
        });
      }
    } catch {
      showToast("No se pudieron cargar los pedidos", "error");
    } finally {
      setLoading(false);
    }
  }, [search, paymentFilter, shippingFilter, noTrackingFilter, alertFilter, dateFrom, dateTo, page, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const openDetail = async (order: Order) => {
    // Re-fetch full detail (with all fields) from the API
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}`);
      const data = await res.json();
      if (data.ok) setSelected(data.order);
      else setSelected(order);
    } catch {
      setSelected(order);
    }
    setPaymentConfirmOpen(false);
    setDetailOpen(true);
  };

  const submitPromptModal = async () => {
    if (!promptModal || !selected) return;
    const value = promptModal.value;
    if (promptModal.field === "transactionRef") {
      await patchOrder(selected.id, { payment: { transactionRef: value } }, "Transacción guardada");
    } else if (promptModal.field === "carrier") {
      await patchOrder(selected.id, { shipping: { carrier: value } }, "Transporte guardado");
    } else if (promptModal.field === "trackingCode") {
      await patchOrder(selected.id, { shipping: { trackingCode: value } }, "Tracking guardado");
    }
    setPromptModal(null);
  };

  const patchOrderNow = async (id: string, body: any, msg?: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data?.message || "No se pudo actualizar el pedido", "error");
        return false;
      }
      if (msg) showToast(msg, "success");
      await load();
      // Actualizar el detalle sin recargar toda la página ni perder scroll.
      if (selected?.id === id) {
        const r = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`);
        const d = await r.json();
        if (d.ok) setSelected(d.order);
      }
      return true;
    } catch {
      showToast("Error de red", "error");
      return false;
    }
  };

  /** Serializa cambios del pedido; evita respuestas/eventos simultáneos inconsistentes. */
  const patchOrder = async (id: string, body: any, msg?: string): Promise<boolean> => {
    const run = () => patchOrderNow(id, body, msg);
    const result = patchQueueRef.current.then(run, run);
    patchQueueRef.current = result.then(() => undefined, () => undefined);
    return result;
  };

  const handleOrderFlowChange = async (value: OrderFlowState) => {
    if (!selected) return;
    const orderId = selected.id;

    if (value === "cancelado") {
      if (!(await confirm("¿Cancelar el pedido? Se liberará el stock."))) return;
      await patchOrder(orderId, { status: "cancelado" }, "Estado: Pedido cancelado");
      return;
    }

    const body: { status: Order["status"]; shipping?: { status: Exclude<OrderFlowState, "cancelado"> } } = {
      status: orderStatusForFlow(value),
      shipping: { status: value },
    };
    // `OrderFlowState` excluye `cancelado` en esta rama; el backend valida.
    await patchOrder(orderId, body, `Estado: ${ORDER_FLOW_OPTIONS.find((opt) => opt.value === value)?.label ?? value}`);
  };

  const confirmPayment = async () => {
    if (!selected || paymentConfirmInFlightRef.current) return; // Bloqueo síncrono + estado UI contra múltiples clics.
    const orderId = selected.id;
    const amountPaid = selected.total;
    paymentConfirmInFlightRef.current = true;
    setPaymentConfirming(true);
    try {
      await patchOrder(
        orderId,
        { payment: { status: "paid", amountPaid } },
        "Pago confirmado"
      );
      setPaymentConfirmOpen(false);
    } finally {
      paymentConfirmInFlightRef.current = false;
      setPaymentConfirming(false);
    }
  };

  const handleCreate = async () => {
    if (!custName.trim() || !custLast.trim() || !custPhone.trim()) {
      showToast("Completá nombre, apellido y teléfono", "error");
      return;
    }
    if (!isValidPhone(custPhone)) {
      showToast(PHONE_FORMAT_MESSAGE, "error");
      return;
    }
    if (items.length === 0) {
      showToast("Agregá al menos un producto", "error");
      return;
    }
    setCreating(true);
    try {
      const body = {
        customer: {
          name: custName,
          lastName: custLast,
          phone: normalizePhoneForStorage(custPhone),
          email: custEmail,
          address: custAddress,
          city: custCity,
          province: custProvince,
          postalCode: custPostal,
        },
        deliveryMethod,
        paymentMethod,
        items,
        discount,
        shippingCost: deliveryMethod === "envio" ? shippingCost : 0,
        internalNotes,
        customerNotes: "",
      };
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data?.message || "No se pudo crear el pedido", "error");
        return;
      }
      showToast(`Pedido ${data.order.id} creado`, "success");
      setCreateOpen(false);
      resetCreateForm();
      await load();
    } catch {
      showToast("Error de red", "error");
    } finally {
      setCreating(false);
    }
  };

  const resetCreateForm = () => {
    setCustName("");
    setCustLast("");
    setCustPhone("");
    setCustEmail("");
    setCustAddress("");
    setCustCity("");
    setCustProvince("");
    setCustPostal("");
    setDeliveryMethod("retiro");
    setPaymentMethod("efectivo");
    setDiscount(0);
    setShippingCost(2500);
    setInternalNotes("");
    setItems([]);
    setProductQuery("");
  };

  const addItem = (productId: string) => {
    setItems((prev) => {
      const existing = prev.find((i) => i.productId === productId);
      if (existing) {
        return prev.map((i) =>
          i.productId === productId ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { productId, quantity: 1 }];
    });
  };

  const updateItemQty = (productId: string, qty: number) => {
    setItems((prev) =>
      prev
        .map((i) => (i.productId === productId ? { ...i, quantity: Math.max(1, qty) } : i))
        .filter((i) => i.quantity > 0)
    );
  };

  const removeItem = (productId: string) => {
    setItems((prev) => prev.filter((i) => i.productId !== productId));
  };

  const createSubtotal = items.reduce((acc, it) => {
    const p = products.find((x) => x.id === it.productId);
    return acc + (p?.price ?? 0) * it.quantity;
  }, 0);

  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productQuery.toLowerCase()) ||
    p.brand.toLowerCase().includes(productQuery.toLowerCase())
  );

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copiado`, "success");
    } catch {
      showToast("No se pudo copiar", "error");
    }
  };

  return (
    <div>
      {/* Indicadores */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
            <p className="text-xs text-gray-500">Total pedidos</p>
            <p className="text-2xl font-bold text-gray-900">{summary.totalOrders}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
            <p className="text-xs text-gray-500">Pendientes de pago</p>
            <p className="text-2xl font-bold text-amber-600">{summary.pendingPayment}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
            <p className="text-xs text-gray-500">Pagados</p>
            <p className="text-2xl font-bold text-green-600">{summary.paid}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
            <p className="text-xs text-gray-500">Pend. despacho</p>
            <p className="text-2xl font-bold text-indigo-600">{summary.pendingDispatch}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
            <p className="text-xs text-gray-500">Ventas (pagadas)</p>
            <p className="text-2xl font-bold text-gray-900">{formatPrice(summary.totalSales)}</p>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gestión de pedidos</h1>
          <p className="text-sm text-gray-500 mt-1">Registrá ventas manualmente y administrá pagos y envíos</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>Nuevo pedido</Button>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <Input
            placeholder="Buscar código, nombre o teléfono"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
          <select
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            value={paymentFilter}
            onChange={(e) => { setPaymentFilter(e.target.value); setPage(1); }}
          >
            <option value="">Todos los pagos</option>
            {Object.entries(PAYMENT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            value={shippingFilter}
            onChange={(e) => { setShippingFilter(e.target.value); setPage(1); }}
          >
            <option value="">Todos los envíos</option>
            {Object.entries(SHIPPING_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <input
            type="date"
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
          />
          <input
            type="date"
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
          />
        </div>
      </div>

      {noTrackingFilter && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 flex items-center justify-between">
          <p className="text-sm text-amber-800">Mostrando pedidos despachados sin código de seguimiento.</p>
          <button onClick={() => setNoTrackingFilter(false)} className="text-sm text-amber-700 hover:text-amber-900 font-medium">
            Limpiar filtro
          </button>
        </div>
      )}

      {/* Tabla */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Pedido</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Cliente</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Fecha</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Total</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Pago</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Envío</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {loading && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-500">Cargando...</td></tr>
            )}
            {!loading && orders.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-500">No hay pedidos.</td></tr>
            )}
            {!loading && orders.map((o) => (
              <tr key={o.id} className="hover:bg-gray-50">
                <td className="px-4 py-3 text-sm font-medium text-gray-900">{o.id}</td>
                <td className="px-4 py-3">
                  <p className="text-sm text-gray-900">{o.customer.name} {o.customer.lastName}</p>
                  <p className="text-xs text-gray-500">{o.customer.phone}</p>
                </td>
                <td className="px-4 py-3 text-sm text-gray-600">
                  {new Date(o.date).toLocaleDateString("es-AR")}
                </td>
                <td className="px-4 py-3 text-sm font-medium text-gray-900">{formatPrice(o.total)}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full ${PAYMENT_COLORS[o.paymentStatus || "pending"]}`}>
                    {PAYMENT_LABELS[o.paymentStatus || "pending"]}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full ${ORDER_FLOW_COLORS[orderFlowState(o)]}`}>
                    {ORDER_FLOW_OPTIONS.find((opt) => opt.value === orderFlowState(o))?.label ?? SHIPPING_LABELS[o.shippingStatus || "sin_preparar"]}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => openDetail(o)}
                    className="text-sm text-gold-600 hover:text-gold-700"
                  >
                    Ver
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Paginación */}
      <div className="flex items-center justify-between mt-4">
        <p className="text-sm text-gray-500">
          {total} pedidos · página {page} de {Math.max(1, Math.ceil(total / pageSize))}
        </p>
        <div className="flex gap-2">
          <button
            className="px-3 py-1 text-sm border rounded-lg disabled:opacity-50"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Anterior
          </button>
          <button
            className="px-3 py-1 text-sm border rounded-lg disabled:opacity-50"
            disabled={page >= Math.ceil(total / pageSize)}
            onClick={() => setPage((p) => p + 1)}
          >
            Siguiente
          </button>
        </div>
      </div>

      {/* Modal detalle */}
      <Modal
        isOpen={detailOpen}
        onClose={() => { setDetailOpen(false); setPaymentConfirmOpen(false); }}
        title={selected ? `Pedido ${selected.id}` : "Pedido"}
        size="lg"
      >
        {selected && (
          <div className="space-y-5">
            {/* Información general */}
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Información general</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Número de pedido</span><span className="font-medium break-words">{selected.id}</span></div>
                <div><span className="text-gray-500 block mb-1">Fecha de creación</span><span>{formatDateTime(selected.date)}</span></div>
                <div className="min-w-0">
                  <label htmlFor={`order-flow-${selected.id}`} className="text-gray-500 block mb-1">Estado actual del pedido</label>
                  <select
                    id={`order-flow-${selected.id}`}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white text-gray-900"
                    value={orderFlowState(selected)}
                    onChange={(e) => { void handleOrderFlowChange(e.target.value as OrderFlowState); }}
                  >
                    {ORDER_FLOW_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </div>
                <div><span className="text-gray-500 block mb-1">Estado actual del pago</span><span className="font-medium">{PAYMENT_LABELS[selected.paymentStatus || "pending"]}</span></div>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button size="sm" variant="secondary" onClick={() => copy(selected.id, "Código")}>Copiar código</Button>
                  <span className="text-xs text-gray-500 self-center">Actualizado: {formatDateTime(selected.updatedAt)}</span>
                </div>
              </div>
            </section>

            {/* Cliente */}
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Información del cliente</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Nombre</span><span className="break-words">{selected.customer.name} {selected.customer.lastName}</span></div>
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Correo electrónico</span><span className="break-all">{selected.customer.email || "-"}</span></div>
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Teléfono</span>{selected.customer.phone}</div>
                <div className="flex flex-wrap gap-2 sm:col-span-2"><Button size="sm" variant="secondary" onClick={() => copy(selected.customer.phone, "Teléfono")}>Copiar teléfono</Button></div>
              </div>
            </section>

            {/* Productos */}
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Productos</h3>
              <div className="space-y-3">
                {selected.items.map((it, i) => (
                  <div key={`${it.productId}-${i}`} className="flex items-start gap-3 text-sm border-b border-gray-100 pb-3 last:border-0 last:pb-0">
                    <div className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
                      {it.image ? (
                        <Image src={it.image} alt={it.name} fill className="object-cover" sizes="48px" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-[10px] text-gray-400">Sin imagen</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{it.name}</p>
                      <p className="text-xs text-gray-500">Cantidad: {it.quantity} · Precio unitario: {formatPrice(it.unitPrice)}</p>
                      {it.size && <p className="text-xs text-gray-400">{it.size}</p>}
                    </div>
                    <p className="font-medium whitespace-nowrap">{formatPrice(it.subtotal)}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-gray-600">Subtotal</span><span>{formatPrice(selected.subtotal)}</span></div>
                <div className="flex justify-between"><span className="text-gray-600">Descuento</span><span>-{formatPrice(selected.discount ?? 0)}</span></div>
                <div className="flex justify-between"><span className="text-gray-600">Envío</span><span>{selected.shippingCost === 0 ? "Gratis" : formatPrice(selected.shippingCost)}</span></div>
                <div className="flex justify-between font-bold border-t border-gray-200 pt-2"><span>Total</span><span>{formatPrice(selected.total)}</span></div>
              </div>
            </section>

            {/* Pago */}
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Pago</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm mb-4">
                <div><span className="text-gray-500 block mb-1">Método de pago</span><span className="font-medium">{selected.paymentMethod}</span></div>
                <div><span className="text-gray-500 block mb-1">Importe</span><span className="font-medium">{formatPrice(selected.total)}</span></div>
                <div><span className="text-gray-500 block mb-1">Estado actual</span><span className="font-medium">{PAYMENT_LABELS[selected.paymentStatus || "pending"]}</span></div>
                <div><span className="text-gray-500 block mb-1">Monto registrado</span><span>{formatPrice(selected.paymentAmountPaid ?? 0)}</span></div>
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Transacción</span><span className="break-all">{selected.paymentTransactionRef || "-"}</span></div>
                <div className="min-w-0">
                  <span className="text-gray-500 block mb-1">Fecha de confirmación efectiva</span>
                  <span>{formatDateTime(selected.paymentPaidAt)}</span>
                </div>
                {selected.paymentPaidAt && selected.paymentStatus !== "paid" && (
                  <p className="sm:col-span-2 rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
                    La fecha registra una confirmación anterior; el estado actual es <strong>{PAYMENT_LABELS[selected.paymentStatus || "pending"]}</strong>, no Pagado.
                  </p>
                )}
              </div>

              <div className="mb-4">
                <label htmlFor="payment-status" className="block text-xs text-gray-500 mb-1">Modificar estado de pago</label>
                <select
                  id="payment-status"
                  className="w-full sm:w-72 px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                  value={selected.paymentStatus || "pending"}
                  onChange={(e) => { void patchOrder(selected.id, { payment: { status: e.target.value } }, "Estado de pago actualizado"); }}
                >
                  {Object.entries(PAYMENT_LABELS)
                    .filter(([key]) => key !== "refunded" || isAdmin || selected.paymentStatus === "refunded")
                    .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>

              <div className="flex flex-wrap gap-2">
                {selected.paymentStatus !== "paid" && (
                  <Button
                    size="sm"
                    onClick={() => setPaymentConfirmOpen(true)}
                    disabled={paymentConfirming}
                    aria-busy={paymentConfirming}
                  >
                    {paymentConfirming ? "Confirmando pago..." : "Confirmar pago"}
                  </Button>
                )}
                {isAdmin && selected.paymentTransactionRef && selected.paymentStatus === "paid" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      if (!(await confirm("¿Reembolsar el pago en Mercado Pago? Se cancelará el pedido y se liberará el stock."))) return;
                      try {
                        const res = await fetch(`/api/admin/orders/${encodeURIComponent(selected.id)}/refund`, { method: "POST" });
                        const data = await res.json();
                        if (!res.ok || !data.ok) {
                          showToast(data?.message || "No se pudo reembolsar", "error");
                          return;
                        }
                        showToast(data.message || "Reembolso procesado", "success");
                        await load();
                        const r = await fetch(`/api/admin/orders/${encodeURIComponent(selected.id)}`);
                        const d = await r.json();
                        if (d.ok) setSelected(d.order);
                      } catch {
                        showToast("Error de red", "error");
                      }
                    }}
                  >
                    Reembolsar MP
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => setPromptModal({ field: "transactionRef", title: "Número de transacción/operación", value: selected.paymentTransactionRef || "" })}>
                  {selected.paymentTransactionRef ? "Editar transacción" : "Agregar transacción"}
                </Button>
              </div>

              <details className="mt-4 border-t border-gray-100 pt-4">
                <summary className="cursor-pointer text-sm font-medium text-gray-800">Historial de cambios de pago</summary>
                {(() => {
                  const history = (selected.activityHistory ?? []).filter((event) => event.eventType.startsWith("payment_"));
                  if (history.length === 0) return <p className="mt-3 text-sm text-gray-500">Aún no hay cambios registrados.</p>;
                  return (
                    <ol className="mt-3 space-y-3">
                      {history.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((event) => (
                        <li key={event.id} className="rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
                          <div className="flex flex-wrap justify-between gap-2"><strong className="text-gray-900">{paymentEventLabel(event.eventType)}</strong><time>{formatDateTime(event.createdAt)}</time></div>
                          <p className="mt-1 break-words">
                            {historyValue(event.eventType, event.field, event.oldValue)} → {historyValue(event.eventType, event.field, event.newValue)}
                          </p>
                          {event.actor && <p className="mt-1 text-gray-400">Actor: {event.actor}</p>}
                        </li>
                      ))}
                    </ol>
                  );
                })()}
              </details>

              <textarea
                className="w-full mt-3 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                placeholder="Observaciones de pago"
                defaultValue={selected.paymentNotes || ""}
                onBlur={(e) => { void patchOrder(selected.id, { payment: { notes: e.target.value } }); }}
                rows={2}
              />
            </section>

            {/* Envío */}
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Envío</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm mb-4">
                <div><span className="text-gray-500 block mb-1">Transportista</span><span className="font-medium break-words">{selected.shippingCarrier || "-"}</span></div>
                <div className="min-w-0"><span className="text-gray-500 block mb-1">Número de tracking</span><span className="break-all">{selected.shippingTrackingCode || "-"}</span></div>
                <div className="sm:col-span-2 min-w-0"><span className="text-gray-500 block mb-1">Dirección de envío</span><span className="break-words">{selected.customer.address || "-"}</span></div>
                <div><span className="text-gray-500 block mb-1">Código postal</span><span>{selected.customer.postalCode || "-"}</span></div>
                <div><span className="text-gray-500 block mb-1">Localidad</span><span>{selected.customer.city || "-"}</span></div>
                <div><span className="text-gray-500 block mb-1">Provincia</span><span>{selected.customer.province || "-"}</span></div>
                <div><span className="text-gray-500 block mb-1">Fecha de despacho</span><span>{formatDateTime(selected.shippingDispatchedAt)}</span></div>
                <div><span className="text-gray-500 block mb-1">Fecha de entrega</span><span>{formatDateTime(shippingDeliveredAt(selected))}</span></div>
                {selected.shippingTrackingCode && (
                  <div className="sm:col-span-2">
                    <Button size="sm" variant="secondary" onClick={() => copy(selected.shippingTrackingCode || "", "Tracking")}>Copiar tracking</Button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2 mb-4">
                <Button size="sm" variant="secondary" onClick={() => setPromptModal({ field: "carrier", title: "Empresa de transporte", value: selected.shippingCarrier || "" })}>Transportista</Button>
                <Button size="sm" variant="secondary" onClick={() => setPromptModal({ field: "trackingCode", title: "Código de seguimiento", value: selected.shippingTrackingCode || "" })}>Tracking</Button>
                {selected.shippingTrackingCode && selected.shippingCarrier === "Andreani" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const endpoint = "/api/shipping/andreani/label";
                      try {
                        const res = await fetch(endpoint, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ trackingNumber: selected.shippingTrackingCode }),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.ok) {
                          showToast(data?.message || "No se pudo generar el rótulo", "error");
                          return;
                        }
                        // Descargar PDF
                        const byteChars = atob(data.fileBase64);
                        const byteNumbers = new Array(byteChars.length);
                        for (let i = 0; i < byteChars.length; i++) {
                          byteNumbers[i] = byteChars.charCodeAt(i);
                        }
                        const byteArray = new Uint8Array(byteNumbers);
                        const blob = new Blob([byteArray], { type: "application/pdf" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = data.fileName || "rotulo.pdf";
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                        showToast("Rótulo descargado", "success");
                      } catch {
                        showToast("Error de red", "error");
                      }
                    }}
                  >
                    Descargar rótulo
                  </Button>
                )}
                {!selected.shippingTrackingCode && (!selected.shippingCarrier || selected.shippingCarrier === "Andreani") && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const res = await fetch("/api/shipping/andreani/create", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ orderNumber: selected.id }),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.ok) {
                          showToast(data?.message || "No se pudo generar el envío", "error");
                          return;
                        }
                        showToast(
                          data.trackingCode
                            ? `Envío creado. Tracking: ${data.trackingCode}`
                            : data.message || "Envío creado en Andreani",
                          "success"
                        );
                        await load();
                        const r = await fetch(`/api/admin/orders/${encodeURIComponent(selected.id)}`);
                        const d = await r.json();
                        if (d.ok) setSelected(d.order);
                      } catch {
                        showToast("Error de red", "error");
                      }
                    }}
                  >
                    Generar envío Andreani
                  </Button>
                )}
              </div>
              <textarea
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                placeholder="Observaciones de envío"
                defaultValue={selected.shippingNotes || ""}
                onBlur={(e) => patchOrder(selected.id, { shipping: { notes: e.target.value } })}
                rows={2}
              />
            </section>

            {/* Notas */}
            <section>
              <h3 className="font-semibold text-gray-900 mb-2">Observaciones</h3>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Internas (solo admin)</label>
                  <textarea
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    placeholder="Notas internas..."
                    defaultValue={selected.internalNotes || ""}
                    onBlur={(e) => patchOrder(selected.id, { internalNotes: e.target.value }, "Notas internas guardadas")}
                    rows={2}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Para el cliente</label>
                  <textarea
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    placeholder="Observaciones para el cliente..."
                    defaultValue={selected.customerNotes || ""}
                    onBlur={(e) => patchOrder(selected.id, { customerNotes: e.target.value }, "Notas para cliente guardadas")}
                    rows={2}
                  />
                </div>
              </div>
            </section>

            <div className="flex justify-end pt-4 border-t border-gray-200">
              <Button variant="secondary" onClick={() => { setDetailOpen(false); setPaymentConfirmOpen(false); }}>Cerrar</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirmación independiente: Cancelar no emite PATCH ni modifica datos. */}
      <Modal
        isOpen={paymentConfirmOpen && !!selected}
        onClose={() => { if (!paymentConfirming) setPaymentConfirmOpen(false); }}
        title="Confirmar pago"
        size="sm"
        showCloseButton={false}
      >
        <p className="text-sm text-charcoal-800 whitespace-pre-line">
          ¿Está seguro de que desea confirmar el pago de este pedido?
        </p>
        <div className="flex justify-end gap-3 mt-6">
          <Button variant="secondary" disabled={paymentConfirming} onClick={() => setPaymentConfirmOpen(false)}>Cancelar</Button>
          <Button disabled={paymentConfirming} aria-busy={paymentConfirming} onClick={() => { void confirmPayment(); }}>
            {paymentConfirming ? "Confirmando..." : "Confirmar pago"}
          </Button>
        </div>
      </Modal>

      {/* Modal de edición rápida (transacción, transporte, tracking) */}
      <Modal isOpen={!!promptModal} onClose={() => setPromptModal(null)} title={promptModal?.title || ""}>
        {promptModal && (
          <div className="space-y-4">
            <input
              type="text"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              value={promptModal.value}
              onChange={(e) => setPromptModal({ ...promptModal, value: e.target.value })}
              autoFocus
            />
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setPromptModal(null)}>Cancelar</Button>
              <Button onClick={submitPromptModal}>Guardar</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal crear pedido */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Nuevo pedido manual">
        <div className="space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Nombre" value={custName} onChange={(e) => setCustName(e.target.value)} />
            <Input label="Apellido" value={custLast} onChange={(e) => setCustLast(e.target.value)} />
            <Input label="Teléfono" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />
            <Input label="Email (opcional)" value={custEmail} onChange={(e) => setCustEmail(e.target.value)} />
            <Input label="Dirección" value={custAddress} onChange={(e) => setCustAddress(e.target.value)} />
            <Input label="Ciudad" value={custCity} onChange={(e) => setCustCity(e.target.value)} />
            <Input label="Provincia" value={custProvince} onChange={(e) => setCustProvince(e.target.value)} />
            <Input label="Código postal" value={custPostal} onChange={(e) => setCustPostal(e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Entrega</label>
              <select className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" value={deliveryMethod} onChange={(e) => setDeliveryMethod(e.target.value as any)}>
                <option value="retiro">Retiro en local</option>
                <option value="envio">Envío</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Método de pago</label>
              <select className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="mercado_pago">Mercado Pago</option>
              </select>
            </div>
            {deliveryMethod === "envio" && (
              <Input label="Costo de envío" type="number" value={shippingCost} onChange={(e) => setShippingCost(Number(e.target.value))} />
            )}
            <Input label="Descuento" type="number" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} />
          </div>

          {/* Productos */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Productos</label>
            <Input
              placeholder="Buscar producto..."
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
            />
            <div className="max-h-40 overflow-y-auto border border-gray-200 rounded-lg mt-2 divide-y divide-gray-100">
              {filteredProducts.slice(0, 15).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addItem(p.id)}
                  className="w-full text-left px-3 py-2 hover:bg-gray-50 flex justify-between text-sm"
                >
                  <span>{p.name} <span className="text-gray-400">({p.brand})</span></span>
                  <span className="text-gold-600">{formatPrice(p.price)}</span>
                </button>
              ))}
            </div>
            {items.length > 0 && (
              <div className="mt-3 space-y-2">
                {items.map((it) => {
                  const p = products.find((x) => x.id === it.productId);
                  if (!p) return null;
                  return (
                    <div key={it.productId} className="flex items-center gap-2 text-sm">
                      <span className="flex-1 truncate">{p.name}</span>
                      <input
                        type="number"
                        min={1}
                        value={it.quantity}
                        onChange={(e) => updateItemQty(it.productId, Number(e.target.value))}
                        className="w-16 px-2 py-1 border border-gray-300 rounded"
                      />
                      <span className="w-24 text-right">{formatPrice(p.price * it.quantity)}</span>
                      <button onClick={() => removeItem(it.productId)} className="text-red-500 px-2">×</button>
                    </div>
                  );
                })}
                <div className="flex justify-between font-bold pt-2 border-t border-gray-200">
                  <span>Subtotal</span>
                  <span>{formatPrice(createSubtotal)}</span>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Observaciones internas</label>
            <textarea
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
              rows={2}
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating ? "Creando..." : "Crear pedido"}
            </Button>
          </div>
        </div>
      </Modal>
      {dialog}
    </div>
  );
}
