"use client";

import { useCallback, useEffect, useState } from "react";

interface Resources {
  ok: boolean;
  plan: string;
  planName: string;
  photoUsed: number;
  photoLimit: number;
  photoAvailable: number;
  customerUsed: number;
  customerLimit: number;
  customerAvailable: number;
  plans: { plan_code: string; name: string; photo_limit: number; customer_limit: number }[];
  message?: string;
}

function ProgressBar({ used, max, label }: { used: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (used / max) * 100) : 0;
  const near = pct >= 90;
  const full = pct >= 100;
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4">
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold text-gray-900">{label}</h3>
        <span className={`text-sm font-medium ${full ? "text-red-600" : near ? "text-amber-600" : "text-gray-500"}`}>
          {used} / {max}
        </span>
      </div>
      <div className="h-3 rounded-full bg-gray-100 overflow-hidden">
        <div
          className={`h-full transition-all ${full ? "bg-red-500" : near ? "bg-amber-500" : "bg-gold-600"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between text-xs text-gray-500 mt-2">
        <span>{Math.round(pct)}% usado</span>
        <span>{Math.max(0, max - used)} disponibles</span>
      </div>
    </div>
  );
}

export default function AdminRecursosPage() {
  const [data, setData] = useState<Resources | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/resources", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "No se pudieron cargar los recursos.");
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar recursos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Recursos</h1>
          <p className="text-sm text-gray-500 mt-1">
            Uso real vs límites del plan. Plan actual: <strong>{data?.planName ?? data?.plan ?? "—"}</strong>
          </p>
        </div>
        <button onClick={() => void load()} className="px-3 py-2 border rounded-lg text-sm hover:bg-gray-50">Actualizar</button>
      </div>

      {loading ? (
        <p className="p-6 text-center text-sm text-gray-500">Cargando recursos...</p>
      ) : error ? (
        <p className="p-6 text-center text-sm text-red-600">{error}</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <ProgressBar used={data.photoUsed} max={data.photoLimit} label="Fotografías" />
            <ProgressBar used={data.customerUsed} max={data.customerLimit} label="Clientes" />
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <h2 className="font-semibold text-gray-900 mb-3">Planes disponibles (sin pagos)</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-gray-500">
                  <tr>
                    <th className="py-2 pr-4">Plan</th>
                    <th className="py-2 pr-4">Fotos</th>
                    <th className="py-2 pr-4">Clientes</th>
                    <th className="py-2">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(data.plans?.length ? data.plans : [
                    { plan_code: "inicial", name: "Inicial", photo_limit: 5000, customer_limit: 5000 },
                    { plan_code: "10k", name: "10k", photo_limit: 10000, customer_limit: 10000 },
                    { plan_code: "15k", name: "15k", photo_limit: 15000, customer_limit: 15000 },
                  ]).map((plan) => (
                    <tr key={plan.plan_code}>
                      <td className="py-2 pr-4">{plan.name}</td>
                      <td className="py-2 pr-4">{plan.photo_limit}</td>
                      <td className="py-2 pr-4">{plan.customer_limit}</td>
                      <td className="py-2">{plan.plan_code === data.plan ? "Activo" : "No activado"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-gray-500 mt-3">No se implementan pagos ni cambios automáticos de plan.</p>
          </div>
        </>
      ) : null}
    </div>
  );
}
