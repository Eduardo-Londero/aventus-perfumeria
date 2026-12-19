"use client";

import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "@/config/site";
import { useToast } from "@/context/ToastContext";
import { dbProducts, dbCategories, dbBrands, dbGenders, dbOrders, dbHomeSections, getDataBackend } from "@/lib/db";
import { buildDump, collectCollections, downloadDump, describeDump } from "@/lib/exportData";
import type { CartItem } from "@/types";

type SaveState = "idle" | "saving" | "saved" | "error";

interface GeneralSettings {
  storeName: string;
  tagline: string;
  description: string;
}

interface ShippingSettings {
  freeShipping: string;
  shippingCost: string;
}

interface ShippingProvider {
  id: string;
  name: string;
  configured: boolean;
  enabled: boolean;
}

interface IntegrationStatus {
  id: string;
  name: string;
  configured: boolean;
  details: string;
}

const EMPTY_GENERAL: GeneralSettings = {
  storeName: siteConfig.name,
  tagline: siteConfig.tagline,
  description: siteConfig.description,
};

const EMPTY_SHIPPING: ShippingSettings = {
  freeShipping: String(siteConfig.shipping.freeThreshold),
  shippingCost: String(siteConfig.shipping.defaultCost),
};

const GENERAL_LABELS: Record<keyof GeneralSettings, string> = {
  storeName: "Nombre del local",
  tagline: "Tagline",
  description: "Descripción",
};

const SHIPPING_LABELS: Record<keyof ShippingSettings, string> = {
  freeShipping: "Envío gratis desde",
  shippingCost: "Costo de envío",
};

function changedFields<T extends object>(current: T, saved: T, labels: Record<keyof T, string>): string[] {
  return (Object.keys(labels) as (keyof T)[])
    .filter((key) => current[key] !== saved[key])
    .map((key) => labels[key]);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function AdminConfiguracionPage() {
  const { showToast } = useToast();

  const [shippingProviders, setShippingProviders] = useState<ShippingProvider[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [integrations, setIntegrations] = useState<IntegrationStatus[]>([]);
  const [loadingIntegrations, setLoadingIntegrations] = useState(true);

  const [general, setGeneral] = useState<GeneralSettings>(EMPTY_GENERAL);
  const [savedGeneral, setSavedGeneral] = useState<GeneralSettings>(EMPTY_GENERAL);
  const [generalState, setGeneralState] = useState<SaveState>("idle");
  const [generalError, setGeneralError] = useState("");

  const [shipping, setShipping] = useState<ShippingSettings>(EMPTY_SHIPPING);
  const [savedShipping, setSavedShipping] = useState<ShippingSettings>(EMPTY_SHIPPING);
  const [shippingState, setShippingState] = useState<SaveState>("idle");
  const [shippingError, setShippingError] = useState("");

  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/shipping/settings");
        const data = await res.json();
        if (!cancelled && data.ok) setShippingProviders(data.providers);
      } catch {
        if (!cancelled) setLoadingProviders(false); // Estado vacío honesto; no marca configurado.
      } finally {
        if (!cancelled) setLoadingProviders(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/integrations/status");
        const data = await res.json();
        if (!cancelled && data.ok) setIntegrations(data.integrations);
      } catch {
        // Estado vacío; no se inventa conexión.
      } finally {
        if (!cancelled) setLoadingIntegrations(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let failed = false;

      try {
        const res = await fetch("/api/page-content/configuracion", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo cargar información general.");
        const value = data.value && typeof data.value === "object" && !Array.isArray(data.value)
          ? (data.value as Partial<GeneralSettings>)
          : {};
        const loadedGeneral: GeneralSettings = {
          storeName: typeof value.storeName === "string" && value.storeName ? value.storeName : EMPTY_GENERAL.storeName,
          tagline: typeof value.tagline === "string" ? value.tagline : EMPTY_GENERAL.tagline,
          description: typeof value.description === "string" ? value.description : EMPTY_GENERAL.description,
        };
        if (!cancelled) {
          setGeneral(loadedGeneral);
          setSavedGeneral(loadedGeneral);
        }
      } catch (error) {
        failed = true;
        if (!cancelled) setLoadError(errorMessage(error, "No se pudo cargar información general."));
      }

      try {
        const res = await fetch("/api/shipping/costs", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo cargar envíos.");
        const loadedShipping: ShippingSettings = {
          freeShipping: String(data.freeThreshold ?? EMPTY_SHIPPING.freeShipping),
          shippingCost: String(data.defaultCost ?? EMPTY_SHIPPING.shippingCost),
        };
        if (!cancelled) {
          setShipping(loadedShipping);
          setSavedShipping(loadedShipping);
        }
      } catch (error) {
        failed = true;
        if (!cancelled) setLoadError(errorMessage(error, "No se pudo cargar envíos."));
      }

      if (!cancelled && !failed) setLoadError("");
    })();
    return () => { cancelled = true; };
  }, []);

  const toggleProvider = async (provider: string, enabled: boolean) => {
    try {
      const res = await fetch("/api/shipping/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, enabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.message || "No se pudo actualizar");
      setShippingProviders((prev) => prev.map((p) => (p.id === provider ? { ...p, enabled } : p)));
      showToast(enabled ? "Transportista habilitado" : "Transportista deshabilitado", "success");
    } catch (error) {
      showToast(errorMessage(error, "No se pudo actualizar"), "error");
    }
  };

  const changedGeneral = useMemo(() => changedFields(general, savedGeneral, GENERAL_LABELS), [general, savedGeneral]);
  const changedShipping = useMemo(() => changedFields(shipping, savedShipping, SHIPPING_LABELS), [shipping, savedShipping]);

  const updateGeneral = <K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) => {
    setGeneral((prev) => ({ ...prev, [key]: value }));
    setGeneralState("idle");
    setGeneralError("");
  };

  const updateShipping = <K extends keyof ShippingSettings>(key: K, value: string) => {
    setShipping((prev) => ({ ...prev, [key]: value }));
    setShippingState("idle");
    setShippingError("");
  };

  const handleSaveGeneral = async () => {
    const storeName = general.storeName.trim();
    if (!storeName) {
      setGeneralState("error");
      setGeneralError("El nombre del local no puede quedar vacío.");
      return;
    }
    if (storeName.length > 120) {
      setGeneralState("error");
      setGeneralError("El nombre del local puede tener hasta 120 caracteres.");
      return;
    }
    if (general.tagline.length > 180) {
      setGeneralState("error");
      setGeneralError("El tagline puede tener hasta 180 caracteres.");
      return;
    }
    if (general.description.length > 500) {
      setGeneralState("error");
      setGeneralError("La descripción puede tener hasta 500 caracteres.");
      return;
    }

    const nextGeneral = { ...general, storeName };
    setGeneralState("saving");
    setGeneralError("");
    try {
      // Releer + merge evita sobrescribir claves adicionales dentro de `page_content_configuracion`.
      let current: Record<string, unknown> = {};
      const currentRes = await fetch("/api/page-content/configuracion", { cache: "no-store" });
      const currentData = await currentRes.json();
      if (!currentRes.ok || !currentData.ok) throw new Error(currentData.message || "No se pudo verificar configuración actual.");
      if (currentData.value && typeof currentData.value === "object" && !Array.isArray(currentData.value)) {
        current = currentData.value as Record<string, unknown>;
      }

      const res = await fetch("/api/page-content/configuracion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          value: {
            ...current,
            storeName: nextGeneral.storeName,
            tagline: nextGeneral.tagline,
            description: nextGeneral.description,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo guardar.");

      setGeneral(nextGeneral);
      setSavedGeneral(nextGeneral);
      setGeneralState("saved");
      showToast("Información general guardada correctamente", "success");
    } catch (error) {
      const message = errorMessage(error, "No se pudo guardar.");
      setGeneralState("error");
      setGeneralError(message);
      showToast(message, "error");
    }
  };

  const handleSaveShipping = async () => {
    const free = Number(shipping.freeShipping);
    const cost = Number(shipping.shippingCost);
    if (!Number.isFinite(free) || free < 0 || !Number.isFinite(cost) || cost < 0) {
      setShippingState("error");
      setShippingError("Los valores de envío deben ser números válidos y no negativos.");
      return;
    }

    setShippingState("saving");
    setShippingError("");
    try {
      const res = await fetch("/api/shipping/costs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freeThreshold: free, defaultCost: cost }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.message || "No se pudo guardar.");

      const saved = { freeShipping: String(free), shippingCost: String(cost) };
      setShipping(saved);
      setSavedShipping(saved);
      setShippingState("saved");
      try { localStorage.setItem("aventus-shipping-config", JSON.stringify({ freeThreshold: free, defaultCost: cost })); } catch { /* caché no es fuente de verdad */ }
      showToast("Configuración de envíos guardada correctamente", "success");
    } catch (error) {
      const message = errorMessage(error, "No se pudo guardar la configuración.");
      setShippingState("error");
      setShippingError(message);
      showToast(message, "error");
    }
  };

  /** Exportación real admin-only, sin modificar registros. */
  const handleExportBackup = async () => {
    try {
      let products = dbProducts.getAll();
      try {
        const res = await fetch("/api/admin/product-costs");
        const data = await res.json();
        if (data?.ok && data.costs) {
          const costs = data.costs as Record<string, number | null>;
          products = products.map((p) => ({ ...p, cost: p.id in costs ? costs[p.id] ?? undefined : p.cost }));
        }
      } catch {
        // Backend local o sin sesión: usa costo que ya esté en memoria.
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
      showToast(errorMessage(error, "No se pudo generar el respaldo"), "error");
    }
  };

  const inputClass = "w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-gold-500";
  const labelClass = "block text-sm font-medium text-gray-700 mb-1";
  const sectionClass = "bg-white rounded-xl border border-gray-200 shadow-sm p-6";
  const buttonClass = "px-5 py-2.5 bg-gold-600 text-white font-medium rounded-lg hover:bg-gold-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors";

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Configuración</h1>
        <p className="text-sm text-gray-500 mt-1">Información general, envíos, integraciones y respaldo.</p>
      </div>

      {loadError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{loadError}</p>}

      <div className="space-y-6">
        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Información general</h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="storeName" className={labelClass}>{GENERAL_LABELS.storeName}</label>
              <input id="storeName" type="text" value={general.storeName} onChange={(e) => updateGeneral("storeName", e.target.value)} className={inputClass} maxLength={120} />
            </div>
            <div>
              <label htmlFor="tagline" className={labelClass}>{GENERAL_LABELS.tagline}</label>
              <input id="tagline" type="text" value={general.tagline} onChange={(e) => updateGeneral("tagline", e.target.value)} className={inputClass} maxLength={180} />
            </div>
            <div>
              <label htmlFor="description" className={labelClass}>{GENERAL_LABELS.description}</label>
              <textarea id="description" value={general.description} onChange={(e) => updateGeneral("description", e.target.value)} rows={3} className={inputClass} maxLength={500} />
            </div>
          </div>
          <SaveFooter
            state={generalState}
            error={generalError}
            changed={changedGeneral}
            onSave={handleSaveGeneral}
            buttonClass={buttonClass}
            buttonLabel="Guardar información general"
            disabled={changedGeneral.length === 0 && generalState !== "error"}
          />
        </section>

        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Envíos</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="freeShipping" className={labelClass}>Envío gratis desde ($)</label>
              <input id="freeShipping" type="number" min={0} step={1} value={shipping.freeShipping} onChange={(e) => updateShipping("freeShipping", e.target.value)} className={inputClass} />
            </div>
            <div>
              <label htmlFor="shippingCost" className={labelClass}>Costo de envío ($)</label>
              <input id="shippingCost" type="number" min={0} step={1} value={shipping.shippingCost} onChange={(e) => updateShipping("shippingCost", e.target.value)} className={inputClass} />
            </div>
          </div>
          <SaveFooter
            state={shippingState}
            error={shippingError}
            changed={changedShipping}
            onSave={handleSaveShipping}
            buttonClass={buttonClass}
            buttonLabel="Guardar envíos"
            disabled={changedShipping.length === 0 && shippingState !== "error"}
          />
        </section>

        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Estado de integraciones</h2>
          <p className="text-sm text-gray-500 mb-4">Muestra qué servicios externos están configurados en el servidor.</p>
          {loadingIntegrations ? <p className="text-sm text-gray-500">Cargando...</p> : integrations.length === 0 ? <p className="text-sm text-gray-500">No se pudo verificar integraciones.</p> : (
            <div className="space-y-3">
              {integrations.map((i) => (
                <div key={i.id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 border border-gray-200 rounded-lg">
                  <div className="min-w-0"><p className="font-medium text-gray-900">{i.name}</p><p className="text-xs text-gray-500 mt-1">{i.details}</p></div>
                  <span className={`shrink-0 px-3 py-1 text-xs font-medium rounded-full ${i.configured ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>{i.configured ? "Configurado" : "Pendiente"}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Transportistas de envío</h2>
          <p className="text-sm text-gray-500 mb-4">Habilitá o deshabilitá cada transportista. Los deshabilitados no aparecen en el checkout. Las credenciales se administran en el servidor.</p>
          {loadingProviders ? <p className="text-sm text-gray-500">Cargando...</p> : shippingProviders.length === 0 ? <p className="text-sm text-gray-500">No hay transportistas configurados.</p> : (
            <div className="space-y-3">
              {shippingProviders.map((p) => (
                <div key={p.id} className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 border border-gray-200 rounded-lg">
                  <div className="min-w-0"><p className="font-medium text-gray-900">{p.name}</p><p className="text-xs text-gray-500">{p.configured ? "Credenciales configuradas" : "Sin credenciales"}</p></div>
                  <button type="button" onClick={() => { void toggleProvider(p.id, !p.enabled); }} className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors ${p.enabled ? "bg-green-100 text-green-700 hover:bg-green-200" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>{p.enabled ? "Habilitado" : "Deshabilitado"}</button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-gray-900 mb-1">Respaldo de datos</h2>
          <p className="text-sm text-gray-500 mb-4">Descarga un respaldo JSON de catálogo, pedidos, home y carrito. No modifica datos.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => { void handleExportBackup(); }}
              title="Descarga un JSON con el catálogo (productos, categorías, marcas y géneros), pedidos, secciones del home y el carrito. El archivo queda en tu equipo; no se sube a la nube. Para recuperarlo se usa el script import-to-supabase, que hoy solo reimporta el catálogo."
              className="px-5 py-3 bg-gold-600 text-white font-medium rounded-lg hover:bg-gold-700 transition-colors"
            >
              Exportar respaldo (JSON)
            </button>
            <span className="text-xs text-gray-500">Backend activo: {getDataBackend()}</span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">
            Qué hace: descarga <code className="rounded bg-gray-100 px-1 py-0.5">aventus-dump-YYYY-MM-DD.json</code> a tu equipo (no se guarda en la nube ni modifica datos).
            Cómo se recupera: con <code className="rounded bg-gray-100 px-1 py-0.5">npm run import:supabase -- --file &lt;archivo.json&gt;</code> (dry-run) y luego <code className="rounded bg-gray-100 px-1 py-0.5">--execute</code>; hoy restaura solo el catálogo (productos, categorías, marcas, géneros y sus relaciones). Pedidos, home y carrito quedan en el JSON pero no se importan.
          </p>
        </section>

        <p className="text-sm text-gray-500">Información de contacto se administra en <strong>Contacto</strong>; información institucional en <strong>Nosotros</strong>.</p>
      </div>
    </div>
  );
}

function SaveFooter({
  state,
  error,
  changed,
  onSave,
  buttonClass,
  buttonLabel,
  disabled,
}: {
  state: SaveState;
  error: string;
  changed: string[];
  onSave: () => void | Promise<void>;
  buttonClass: string;
  buttonLabel: string;
  disabled: boolean;
}) {
  return (
    <div className="mt-5 border-t border-gray-100 pt-4">
      <div className="min-h-5 mb-3 text-xs">
        {changed.length > 0 ? <p className="text-amber-700">Campos modificados: {changed.join(", ")}</p> : state === "saved" ? <p className="text-green-700">Guardado correctamente.</p> : <p className="text-gray-400">Sin cambios pendientes.</p>}
      </div>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={() => { void onSave(); }} disabled={state === "saving" || disabled} className={buttonClass}>
        {state === "saving" ? "Guardando..." : buttonLabel}
      </button>
    </div>
  );
}
