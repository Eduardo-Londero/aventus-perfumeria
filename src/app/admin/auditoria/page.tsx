"use client";

import { useCallback, useEffect, useState } from "react";

interface AuditEntry {
  id: number;
  created_at: string;
  actor: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  module: string | null;
  description: string | null;
  order_number: string | null;
  before_data: unknown;
  after_data: unknown;
  metadata: unknown;
  ip: string | null;
  user_agent: string | null;
}

interface AuditResponse {
  ok: boolean;
  entries: AuditEntry[];
  total: number;
  page: number;
  pages: number;
  message?: string;
}

function JsonView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-gray-400">—</span>;
  return (
    <details className="max-w-md">
      <summary className="cursor-pointer text-gold-600">Ver datos</summary>
      <pre className="mt-2 p-3 bg-gray-950 text-gray-100 rounded-lg overflow-auto text-[11px] max-h-72">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

export default function AdminAuditoriaPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [employee, setEmployee] = useState("");
  const [moduleName, setModuleName] = useState("");
  const [action, setAction] = useState("");
  const [order, setOrder] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", "30");
      if (employee) params.set("employee", employee);
      if (moduleName) params.set("module", moduleName);
      if (action) params.set("action", action);
      if (order) params.set("order", order);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);

      const res = await fetch(`/api/admin/audit?${params.toString()}`, { cache: "no-store" });
      const data = (await res.json()) as AuditResponse;
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo cargar la auditoría.");
      setEntries(data.entries ?? []);
      setTotal(data.total ?? 0);
      setPages(data.pages ?? 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar auditoría.");
    } finally {
      setLoading(false);
    }
  }, [page, employee, moduleName, action, order, dateFrom, dateTo]);

  useEffect(() => { void load(); }, [load]);

  const clearFilters = () => {
    setEmployee(""); setModuleName(""); setAction(""); setOrder(""); setDateFrom(""); setDateTo(""); setPage(1);
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Auditoría</h1>
        <p className="text-sm text-gray-500 mt-1">
          Registro inmutable de acciones de admin y empleados · {total} evento(s) · antes/después · append-only
        </p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input value={employee} onChange={(e) => { setEmployee(e.target.value); setPage(1); }} placeholder="Filtrar por empleado/actor" className="px-3 py-2 border rounded-lg text-sm" />
          <input value={moduleName} onChange={(e) => { setModuleName(e.target.value); setPage(1); }} placeholder="Módulo" className="px-3 py-2 border rounded-lg text-sm" />
          <input value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} placeholder="Tipo de acción" className="px-3 py-2 border rounded-lg text-sm" />
          <input value={order} onChange={(e) => { setOrder(e.target.value); setPage(1); }} placeholder="Pedido" className="px-3 py-2 border rounded-lg text-sm" />
          <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="px-3 py-2 border rounded-lg text-sm" />
          <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="px-3 py-2 border rounded-lg text-sm" />
        </div>
        <div className="flex justify-end gap-2 mt-3">
          <button onClick={clearFilters} className="px-3 py-2 border rounded-lg text-sm">Limpiar</button>
          <button onClick={() => void load()} className="px-3 py-2 border rounded-lg text-sm">Actualizar</button>
        </div>
      </div>

      {loading ? (
        <p className="p-6 text-center text-sm text-gray-500">Cargando auditoría...</p>
      ) : error ? (
        <p className="p-6 text-center text-sm text-red-600">{error}</p>
      ) : entries.length === 0 ? (
        <p className="p-8 text-center text-sm text-gray-500 bg-white rounded-xl border">No hay registros de auditoría.</p>
      ) : (
        <div className="overflow-x-auto bg-white rounded-xl border border-gray-200">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Rol</th>
                <th className="px-4 py-3">Módulo</th>
                <th className="px-4 py-3">Acción</th>
                <th className="px-4 py-3">Referencia</th>
                <th className="px-4 py-3">Descripción</th>
                <th className="px-4 py-3">Antes</th>
                <th className="px-4 py-3">Después</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-gray-50 align-top">
                  <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{new Date(entry.created_at).toLocaleString("es-AR")}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{entry.actor_name || entry.actor || "—"}</td>
                  <td className="px-4 py-3 text-gray-600">{entry.actor_role || "—"}</td>
                  <td className="px-4 py-3 text-gray-600">{entry.module || entry.entity || "—"}</td>
                  <td className="px-4 py-3 text-gray-600">{entry.action}</td>
                  <td className="px-4 py-3 text-gray-600">{entry.order_number || entry.entity_id || "—"}</td>
                  <td className="px-4 py-3 text-gray-600">{entry.description || "—"}</td>
                  <td className="px-4 py-3"><JsonView value={entry.before_data} /></td>
                  <td className="px-4 py-3"><JsonView value={entry.after_data} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between mt-4 text-sm">
        <span className="text-gray-500">Página {page} de {Math.max(1, pages)}</span>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border rounded-lg disabled:opacity-50">Anterior</button>
          <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border rounded-lg disabled:opacity-50">Siguiente</button>
        </div>
      </div>
    </div>
  );
}
