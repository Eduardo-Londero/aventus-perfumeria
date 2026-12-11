"use client";

import { useState, useEffect } from "react";
import { siteConfig } from "@/config/site";
import { useToast } from "@/context/ToastContext";
import { dbProducts, dbCategories, dbBrands, dbGenders, dbOrders, dbHomeSections, getDataBackend } from "@/lib/db";
import { buildDump, collectCollections, downloadDump, describeDump } from "@/lib/exportData";
import type { CartItem } from "@/types";

export default function AdminConfiguracionPage() {
  const { showToast } = useToast();
  const [shippingProviders, setShippingProviders] = useState<Array<{ id: string; name: string; configured: boolean; enabled: boolean }>>([]);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [integrations, setIntegrations] = useState<Array<{ id: string; name: string; configured: boolean; details: string }>>([]);
  const [loadingIntegrations, setLoadingIntegrations] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/shipping/settings");
        const data = await res.json();
        if (data.ok) setShippingProviders(data.providers);
      } catch {
        // ignore
      } finally {
        setLoadingProviders(false);
      }
    })();
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/integrations/status");
        const data = await res.json();
        if (data.ok) setIntegrations(data.integrations);
      } catch {
        // ignore
      } finally {
        setLoadingIntegrations(false);
      }
    })();
  }, []);

  const toggleProvider = async (provider: string, enabled: boolean) => {
    try {
      const res = await fetch("/api/shipping/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, enabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data?.message || "No se pudo actualizar", "error");
        return;
      }
      setShippingProviders((prev) =>
        prev.map((p) => (p.id === provider ? { ...p, enabled } : p))
      );
      showToast(enabled ? "Transportista habilitado" : "Transportista deshabilitado", "success");
    } catch {
      showToast("Error de red", "error");
    }
  };

  const [config, setConfig] = useState<{
    storeName: string;
    tagline: string;
    description: string;
    whatsapp: string;
    instagram: string;
    contactEmail: string;
    senderName: string;
    emailSubject: string;
    phone: string;
    address: string;
    city: string;
    freeShipping: string;
    shippingCost: string;
  }>({
    storeName: siteConfig.name as string,
    tagline: siteConfig.tagline as string,
    description: siteConfig.description as string,
    whatsapp: siteConfig.whatsapp.number as string,
    instagram: siteConfig.instagram.username as string,
    contactEmail: "consultas@aventus.com",
    senderName: "Aventus Perfumería",
    emailSubject: "Nueva consulta desde la web",
    phone: siteConfig.store.phone as string,
    address: siteConfig.store.address as string,
    city: siteConfig.store.city as string,
    freeShipping: siteConfig.shipping.freeThreshold.toString(),
    shippingCost: siteConfig.shipping.defaultCost.toString(),
  });

  // Cargar valores persistidos en el servidor. La copia local solo acelera el
  // render; `create_order_atomic` lee `store_settings`, no confía en el navegador.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/shipping/costs", { cache: "no-store" });
        const data = await res.json();
        if (cancelled || !data?.ok) return;
        setConfig((prev) => ({
          ...prev,
          freeShipping: String(data.freeThreshold ?? prev.freeShipping),
          shippingCost: String(data.defaultCost ?? prev.shippingCost),
        }));
      } catch {
        // Fallback local si no se puede leer servidor.
        try {
          const raw = localStorage.getItem("aventus-shipping-config");
          if (!raw) return;
          const saved = JSON.parse(raw) as { freeThreshold?: number; defaultCost?: number };
          if (cancelled) return;
          setConfig((prev) => ({
            ...prev,
            ...(typeof saved.freeThreshold === "number" ? { freeShipping: saved.freeThreshold.toString() } : {}),
            ...(typeof saved.defaultCost === "number" ? { shippingCost: saved.defaultCost.toString() } : {}),
          }));
        } catch {
          // ignore
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSave = async () => {
    const free = Number(config.freeShipping);
    const cost = Number(config.shippingCost);
    if (!Number.isFinite(free) || free < 0 || !Number.isFinite(cost) || cost < 0) {
      showToast("Los valores de envío deben ser números válidos y no negativos", "error");
      return;
    }
    try {
      const res = await fetch("/api/shipping/costs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freeThreshold: free, defaultCost: cost }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo guardar.");
      localStorage.setItem("aventus-shipping-config", JSON.stringify({ freeThreshold: free, defaultCost: cost }));
      showToast("Configuración de envíos guardada correctamente", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No se pudo guardar la configuración", "error");
    }
  };

  /**
   * Fase D — exportación de respaldo (un clic). El catálogo sale de la capa
   * db.ts (refleja el backend activo) y el carrito del navegador. El JSON
   * resultante lo importa scripts/import-to-supabase.mjs (dry-run primero).
   */
  const handleExportBackup = async () => {
    try {
      let products = dbProducts.getAll();
      // El costo no viaja en el catálogo público. Para que el respaldo no lo
      // pierda, se pide al endpoint autenticado y se combina solo en el dump.
      try {
        const res = await fetch("/api/admin/product-costs");
        const data = await res.json();
        if (data?.ok && data.costs) {
          const costs = data.costs as Record<string, number | null>;
          products = products.map((p) => ({
            ...p,
            cost: p.id in costs ? costs[p.id] ?? undefined : p.cost,
          }));
        }
      } catch {
        // Backend local o sin sesión: el dump usa el costo que ya tenga en memoria.
      }

      const dump = buildDump(
        {
          products,
          categories: dbCategories.getAll(),
          brands: dbBrands.getAll(),
          genders: dbGenders.getAll(),
          orders: dbOrders.getAll(),
          homeSections: dbHomeSections.getAll(),
          cart: collectCollections().cart as CartItem[],
        },
        { backend: getDataBackend() }
      );
      const filename = downloadDump(dump);
      showToast(`Respaldo ${filename}: ${describeDump(dump)}`, "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "No se pudo generar el respaldo",
        "error"
      );
    }
  };

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Configuración</h1>
        <p className="text-sm text-gray-500 mt-1">
          Configuración general del sitio
        </p>
      </div>

      <div className="space-y-6">
        {/* Información general */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Información general</h2>
          <p className="text-xs text-amber-700 mb-3">
            Campos informativos por ahora no persistidos. El botón de esta pantalla guarda solo envíos. No se marca como guardado.
          </p>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Nombre del local</label>
              <input
                type="text"
                value={config.storeName}
                onChange={(e) => setConfig({ ...config, storeName: e.target.value })}
                disabled
                title="No persistido aquí. No se guarda con este botón."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Tagline</label>
              <input
                type="text"
                value={config.tagline}
                onChange={(e) => setConfig({ ...config, tagline: e.target.value })}
                disabled
                title="No persistido aquí. No se guarda con este botón."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Descripción</label>
              <textarea
                value={config.description}
                onChange={(e) => setConfig({ ...config, description: e.target.value })}
                rows={3}
                disabled
                title="No persistido aquí. No se guarda con este botón."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
          </div>
        </div>

        {/* Contacto */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Contacto</h2>
          <p className="text-xs text-amber-700 mb-3">
            Estos campos no se guardan aquí. Usá <strong>Contacto</strong> para los datos públicos reales; otros canales requieren conexión explícita.
          </p>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Email receptor de consultas
              </label>
              <input
                type="email"
                value={config.contactEmail}
                onChange={(e) => setConfig({ ...config, contactEmail: e.target.value })}
                disabled
                title="No persistido aquí. Usá /admin/contacto para editar el contenido público de Contacto."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
                placeholder="consultas@aventus.com"
              />
              <p className="text-xs text-gray-500 mt-1">
                No conectado por aquí. El destino real de consultas se administra en Contacto / `page_content_contacto`.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Nombre del remitente
              </label>
              <input
                type="text"
                value={config.senderName}
                onChange={(e) => setConfig({ ...config, senderName: e.target.value })}
                disabled
                title="No persistido aquí."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Asunto predeterminado
              </label>
              <input
                type="text"
                value={config.emailSubject}
                onChange={(e) => setConfig({ ...config, emailSubject: e.target.value })}
                disabled
                title="No persistido aquí."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">WhatsApp</label>
              <input
                type="text"
                value={config.whatsapp}
                onChange={(e) => setConfig({ ...config, whatsapp: e.target.value })}
                disabled
                title="No persistido aquí. Usá Contacto."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Instagram</label>
              <input
                type="text"
                value={config.instagram}
                onChange={(e) => setConfig({ ...config, instagram: e.target.value })}
                disabled
                title="No persistido aquí. Usá Contacto."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Teléfono</label>
              <input
                type="tel"
                value={config.phone}
                onChange={(e) => setConfig({ ...config, phone: e.target.value })}
                disabled
                title="No persistido aquí. Usá Contacto."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
          </div>
        </div>

        {/* Local */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Local físico</h2>
          <p className="text-xs text-amber-700 mb-3">
            Campos informativos por ahora no persistidos; el contenido público editable está en Contacto.
          </p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Dirección</label>
              <input
                type="text"
                value={config.address}
                onChange={(e) => setConfig({ ...config, address: e.target.value })}
                disabled
                title="No persistido aquí. Usá Contacto."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Ciudad</label>
              <input
                type="text"
                value={config.city}
                onChange={(e) => setConfig({ ...config, city: e.target.value })}
                disabled
                title="No persistido aquí."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500"
              />
            </div>
          </div>
        </div>

        {/* Envíos */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Envíos</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Envío gratis desde ($)</label>
              <input
                type="number"
                value={config.freeShipping}
                onChange={(e) => setConfig({ ...config, freeShipping: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-gold-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Costo de envío ($)</label>
              <input
                type="number"
                value={config.shippingCost}
                onChange={(e) => setConfig({ ...config, shippingCost: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-gold-500"
              />
            </div>
          </div>
        </div>

        {/* Estado de integraciones */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Estado de integraciones</h2>
          <p className="text-sm text-gray-500 mb-4">
            Muestra qué servicios externos están configurados en el servidor.
          </p>
          {loadingIntegrations ? (
            <p className="text-sm text-gray-500">Cargando...</p>
          ) : (
            <div className="space-y-3">
              {integrations.map((i) => (
                <div key={i.id} className="flex items-start justify-between p-3 border border-gray-200 rounded-lg">
                  <div>
                    <p className="font-medium text-gray-900">{i.name}</p>
                    <p className="text-xs text-gray-500 mt-1">{i.details}</p>
                  </div>
                  <span
                    className={`px-3 py-1 text-xs font-medium rounded-full ${
                      i.configured ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {i.configured ? "Configurado" : "Pendiente"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Transportistas */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Transportistas de envío</h2>
          <p className="text-sm text-gray-500 mb-4">
            Habilitá o deshabilitá cada transportista. Los deshabilitados no aparecen en el checkout.
            La configuración de credenciales se hace por variables de entorno.
          </p>
          {loadingProviders ? (
            <p className="text-sm text-gray-500">Cargando...</p>
          ) : shippingProviders.length === 0 ? (
            <p className="text-sm text-gray-500">No hay transportistas configurados.</p>
          ) : (
            <div className="space-y-3">
              {shippingProviders.map((p) => (
                <div key={p.id} className="flex items-center justify-between p-3 border border-gray-200 rounded-lg">
                  <div>
                    <p className="font-medium text-gray-900">{p.name}</p>
                    <p className="text-xs text-gray-500">
                      {p.configured ? "Credenciales configuradas" : "Sin credenciales (configurar env vars)"}
                    </p>
                  </div>
                  <button
                    onClick={() => toggleProvider(p.id, !p.enabled)}
                    className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors ${
                      p.enabled
                        ? "bg-green-100 text-green-700 hover:bg-green-200"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                    }`}
                  >
                    {p.enabled ? "Habilitado" : "Deshabilitado"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Respaldo de datos (Fase D) */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-1">Respaldo de datos</h2>
          <p className="text-sm text-gray-500 mb-4">
            Exporta catálogo, pedidos, home y carrito a un archivo JSON, listo para
            importarlo a Supabase con el script{" "}
            <code className="text-xs bg-gray-100 px-1 rounded">scripts/import-to-supabase.mjs</code>.
            El import primero corre en modo dry-run (sin escribir nada).
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleExportBackup}
              className="px-6 py-3 bg-gold-600 text-white font-medium rounded-lg hover:bg-gold-700 transition-colors"
            >
              Exportar respaldo (JSON)
            </button>
            <span className="text-xs text-gray-400">
              Backend activo: {getDataBackend()}
            </span>
          </div>
        </div>

        <p className="text-xs text-gray-500">
          Este botón guarda <strong>solo envíos</strong>. Contenido de Nosotros y Contacto se administra en sus pantallas; no hay ajustes fantasma.
        </p>
        <button
          onClick={handleSave}
          className="px-6 py-3 bg-gold-600 text-white font-medium rounded-lg hover:bg-gold-700 transition-colors"
        >
          Guardar envíos
        </button>
      </div>
    </div>
  );
}
