"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/context/ToastContext";
import { formatPrice } from "@/config/site";

interface Customer {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  orders_count: number;
  created_at: string;
  last_order_at?: string | null;
  total_spent_cents?: number;
  role?: string;
}

interface CustomerOrder {
  id: string;
  order_number: string;
  created_at: string;
  total_cents: number;
  payment_status: string;
  fulfillment_status: string;
  shipping_status?: string | null;
  shipping_carrier?: string | null;
  shipping_tracking_code?: string | null;
  payment_method?: string | null;
  order_items?: { name: string; quantity: number }[];
}

interface CustomerDetailResponse {
  ok: boolean;
  customer: Customer;
  orders: CustomerOrder[];
  totalOrders: number;
  page: number;
  pageSize: number;
  pages: number;
  message?: string;
}

function initials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const PAYMENT_LABELS: Record<string, string> = {
  pending: "Pendiente",
  paid: "Pagado",
  partial: "Pago parcial",
  refunded: "Reembolsado",
  rejected: "Rechazado",
  expired: "Cancelado",
  discrepancy: "Discrepancia",
};

const FULFILLMENT_LABELS: Record<string, string> = {
  awaiting_payment: "Esperando pago",
  processing: "Preparando",
  ready_for_pickup: "Listo",
  shipped: "Enviado",
  delivered: "Entregado",
  cancelled: "Cancelado",
};

export default function AdminClientesPage() {
  const { showToast } = useToast();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      if (search) params.set("search", search);

      const res = await fetch(`/api/admin/customers?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudieron cargar los clientes.");
      setCustomers(Array.isArray(data.customers) ? data.customers : []);
      setTotal(data.total ?? 0);
      setPages(data.pages ?? 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al cargar clientes.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, showToast]);

  useEffect(() => { void load(); }, [load]);

  const openDetail = async (customer: Customer) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo cargar el cliente.");
      setDetail(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al cargar el cliente.", "error");
    } finally {
      setDetailLoading(false);
    }
  };

  const applySearch = (ev: React.FormEvent) => {
    ev.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Clientes</h1>
        <p className="text-sm text-gray-500 mt-1">
          Clientes registrados reales {!loading && !error ? `· ${total}` : ""} · buscador, paginación e historial de compras
        </p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-4">
        <form onSubmit={applySearch} className="flex flex-col sm:flex-row gap-2">
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar por nombre, apellido, teléfono o email..."
            className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm"
          />
          <button type="submit" className="px-4 py-2 rounded-lg bg-gold-600 text-white text-sm hover:bg-gold-700">Buscar</button>
          {search && (
            <button
              type="button"
              onClick={() => { setSearchInput(""); setSearch(""); setPage(1); }}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              Limpiar
            </button>
          )}
        </form>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead className="bg-gray-50">
              <tr className="text-xs font-medium text-gray-500 uppercase tracking-wider">
                <th className="px-6 py-3 text-left">Cliente</th>
                <th className="px-6 py-3 text-left">Email</th>
                <th className="px-6 py-3 text-left">Teléfono</th>
                <th className="px-6 py-3 text-left">Pedidos</th>
                <th className="px-6 py-3 text-left">Registro</th>
                <th className="px-6 py-3 text-left">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loading ? (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-500">Cargando clientes...</td></tr>
              ) : error ? (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-sm text-red-600">{error}</td></tr>
              ) : customers.length === 0 ? (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-500">No hay clientes registrados.</td></tr>
              ) : customers.map((customer) => (
                <tr key={customer.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-gold-100 rounded-full flex items-center justify-center shrink-0">
                        <span className="text-sm font-medium text-gold-700">{initials(customer.full_name)}</span>
                      </div>
                      <p className="text-sm font-medium text-gray-900">{customer.full_name?.trim() || "Sin nombre"}</p>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">{customer.email || "—"}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{customer.phone?.trim() || "—"}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{customer.orders_count ?? 0}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{new Date(customer.created_at).toLocaleDateString("es-AR")}</td>
                  <td className="px-6 py-4">
                    <button onClick={() => void openDetail(customer)} className="text-sm text-gold-600 hover:text-gold-700 font-medium">Ver</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex items-center justify-between mt-4 text-sm">
        <p className="text-gray-500">{total} clientes · página {page} de {Math.max(1, pages)}</p>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border rounded-lg disabled:opacity-50">Anterior</button>
          <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border rounded-lg disabled:opacity-50">Siguiente</button>
        </div>
      </div>

      {detailOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-4xl w-full max-h-[85vh] overflow-y-auto p-6 shadow-xl">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold text-gray-900">{detail?.customer?.full_name?.trim() || "Cliente"}</h2>
                <p className="text-sm text-gray-500 mt-1">{detail?.customer?.email || "Sin email"}</p>
              </div>
              <button onClick={() => setDetailOpen(false)} className="px-3 py-1 border rounded-lg text-sm">Cerrar</button>
            </div>

            {detailLoading ? (
              <p className="text-sm text-gray-500">Cargando...</p>
            ) : detail ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm mb-6">
                  <div><span className="text-gray-500">Teléfono:</span> {detail.customer.phone || "—"}</div>
                  <div><span className="text-gray-500">Registro:</span> {new Date(detail.customer.created_at).toLocaleDateString("es-AR")}</div>
                  <div><span className="text-gray-500">Pedidos:</span> {detail.totalOrders}</div>
                  <div><span className="text-gray-500">Gasto total pagado:</span> {formatPrice((detail.customer.total_spent_cents ?? 0) / 100)}</div>
                </div>

                <h3 className="font-semibold text-gray-900 mb-3">Historial de compras</h3>
                {detail.orders.length === 0 ? (
                  <p className="text-sm text-gray-500">Este cliente no tiene pedidos.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[700px] text-sm">
                      <thead className="text-left text-gray-500 bg-gray-50">
                        <tr>
                          <th className="px-3 py-2">Pedido</th>
                          <th className="px-3 py-2">Fecha</th>
                          <th className="px-3 py-2">Total</th>
                          <th className="px-3 py-2">Pago</th>
                          <th className="px-3 py-2">Estado</th>
                          <th className="px-3 py-2">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {detail.orders.map((order) => (
                          <tr key={order.id}>
                            <td className="px-3 py-2 font-medium">{order.order_number}</td>
                            <td className="px-3 py-2">{new Date(order.created_at).toLocaleDateString("es-AR")}</td>
                            <td className="px-3 py-2">{formatPrice(order.total_cents / 100)}</td>
                            <td className="px-3 py-2">{PAYMENT_LABELS[order.payment_status] || order.payment_status}</td>
                            <td className="px-3 py-2">{FULFILLMENT_LABELS[order.fulfillment_status] || order.fulfillment_status}</td>
                            <td className="px-3 py-2">
                              <a href={`/admin/pedidos?search=${encodeURIComponent(order.order_number)}`} className="text-gold-600 hover:text-gold-800">Abrir pedido</a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
