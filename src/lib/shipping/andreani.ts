import { hasAndreaniConfig, getAndreaniConfig } from "./config";
import type { ShippingAddress, PackageInfo, ShippingQuote, ShippingQuoteResult, ShippingProvider } from "./types";

// ============================================================================
// Andreani (proveedor de envíos)
// ============================================================================
//   - base QA:    https://apisqa.andreani.com   (ANDREANI_DEBUG=true)
//   - base prod:  https://apis.andreani.com
//   - login:      GET {base}/login  Basic base64(user:pass) → header x-authorization-token
//   - cotizar:    GET {base}/v1/tarifas?cpDestino=&cpOrigen=&contrato=&cliente=&sucursalOrigen=&bultos=
//   - crear envío:POST {base}/v2/ordenes-de-envio
//   - etiqueta:   GET {base}/v2/ordenes-de-envio/{nro}/etiquetas?tipo=
//   - tracking:   GET {base}/v1/envios/{nro}/trazas
//
// Optimizaciones aplicadas:
//   - cache del token de login (no re-login por cada request);
//   - reintento único ante 401 (token vencido) con nuevo login;
//   - base desde config; `ANDREANI_API_BASE` no existe (no se usa);
//   - normalización de CP; envío `cpOrigen` (SHIPPING_ORIGIN_POSTAL_CODE);
//   - `valorDeclarado` por bulto; peso real por gramo; kilos >= 0.01;
//   - mapeo tolerante de tarifas; resultado claro si no hay tarifas.
// ============================================================================

const ANDREANI_TOKEN_TTL_MS = 30 * 60 * 1000;

let cachedToken: { value: string; expiresAt: number } | null = null;

function andreaniBase(): string {
  return getAndreaniConfig().base;
}

function basicAuth(): string {
  const { username, password } = getAndreaniConfig();
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

/** Normaliza código postal argentino: sin espacios, mayúsculas. */
export function normalizeCp(cp: string): string {
  return (cp || "").toUpperCase().replace(/\s+/g, "").trim();
}

async function andreaniLogin(): Promise<string> {
  const res = await fetch(`${andreaniBase()}/login`, {
    method: "GET",
    headers: {
      Authorization: basicAuth(),
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`Andreani login falló: ${res.status}`);
  }
  const token =
    res.headers.get("x-authorization-token") ||
    res.headers.get("X-Authorization-Token") ||
    res.headers.get("x-authorization-token");
  if (!token) throw new Error("Andreani no devolvió token de autorización.");
  cachedToken = { value: token, expiresAt: Date.now() + ANDREANI_TOKEN_TTL_MS };
  return token;
}

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  return andreaniLogin();
}

async function rawFetch(
  path: string,
  init: RequestInit,
  token: string
): Promise<Response> {
  return fetch(`${andreaniBase()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-authorization-token": token,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

async function parseBody(res: Response): Promise<any> {
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return data;
}

async function andreaniFetch(path: string, init: RequestInit = {}): Promise<any> {
  // 1er intento con token cacheado; si 401, re-login una vez y reintento.
  let token = await getToken();
  let res = await rawFetch(path, init, token);
  if (res.status === 401) {
    cachedToken = null;
    token = await andreaniLogin();
    res = await rawFetch(path, init, token);
  }
  const data = await parseBody(res);
  if (!res.ok) {
    throw new Error(typeof data === "string" ? data : data?.message || `Andreani ${res.status}`);
  }
  return data;
}

/** Solo para tests: limpia el cache de token. */
export function resetAndreaniTokenCacheForTests(): void {
  cachedToken = null;
}

function num(...vals: any[]): number {
  for (const v of vals) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

export const andreaniProvider: ShippingProvider = {
  name: "Andreani",
  id: "andreani",
  isConfigured() {
    return hasAndreaniConfig();
  },
  async getQuotes(address: ShippingAddress, pkg: PackageInfo): Promise<ShippingQuoteResult> {
    if (!hasAndreaniConfig()) {
      return { provider: "andreani", configured: false, ok: false, message: "Andreani no configurado.", quotes: [] };
    }

    const cfg = getAndreaniConfig();
    const cpDestino = normalizeCp(address.postalCode);
    if (!cpDestino) {
      return { provider: "andreani", configured: true, ok: false, message: "Falta código postal.", quotes: [] };
    }

    // Un único bulto agregado. Peso >= 10g para no rechazar; kilos = gramos/1000.
    const bultos = [
      {
        altoCm: Math.max(1, pkg.heightCm || 10),
        anchoCm: Math.max(1, pkg.widthCm || 10),
        largoCm: Math.max(1, pkg.lengthCm || 10),
        kilos: Math.max(0.01, (pkg.weightGrams || 500) / 1000),
        valorDeclarado: pkg.declaredValue ?? 0,
      },
    ];

    const params = new URLSearchParams();
    params.set("cpDestino", cpDestino);
    // Origen del envío: sin CP de origen Andreani no puede calcular bien la tarifa.
    if (cfg.originPostalCode) params.set("cpOrigen", normalizeCp(cfg.originPostalCode));
    params.set("contrato", cfg.contrato);
    params.set("cliente", cfg.cliente);
    if (cfg.sucursalOrigen) params.set("sucursalOrigen", cfg.sucursalOrigen);
    params.set("bultos", JSON.stringify(bultos));

    try {
      const data = await andreaniFetch(`/v1/tarifas?${params.toString()}`, { method: "GET" });

      // Andreani puede devolver array, {tarifas:[...]}, {options:[...]} o un objeto único.
      const items: any[] = Array.isArray(data)
        ? data
        : data?.tarifas || data?.options || data?.results || (data ? [data] : []);

      const quotes: ShippingQuote[] = items
        .filter((it: any) => it && num(it.tarifa, it.precio, it.amount, it.price, it.valor, it.tarifaTotal) > 0)
        .map((it: any) => ({
          provider: "andreani" as const,
          service: String(it.servicio || it.service || it.modalidad || it.producto || "Andreani"),
          price: num(it.tarifa, it.precio, it.amount, it.price, it.valor, it.tarifaTotal),
          estimatedDays:
            it.plazoEntrega || it.estimatedDays || it.tiempoEntrega || it.plazo || undefined,
          raw: it,
        }));

      return {
        provider: "andreani",
        configured: true,
        ok: quotes.length > 0,
        message: quotes.length === 0 ? "Sin tarifas disponibles." : undefined,
        quotes,
      };
    } catch (err) {
      return {
        provider: "andreani",
        configured: true,
        ok: false,
        message: err instanceof Error ? err.message : "Error cotizando con Andreani.",
        quotes: [],
      };
    }
  },
  async createShipment(input: any): Promise<{ ok: boolean; message?: string; trackingCode?: string }> {
    if (!hasAndreaniConfig()) return { ok: false, message: "Andreani no configurado." };
    try {
      const data = await andreaniFetch("/v2/ordenes-de-envio", { method: "POST", body: JSON.stringify(input) });
      const tn =
        data?.numeroAndreani ||
        data?.numeroEnvio ||
        data?.numeroDeEtiqueta ||
        data?.trackingNumber ||
        data?.id;
      return { ok: true, trackingCode: tn };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Error creando envío." };
    }
  },
  async cancelShipment(_trackingNumber: string): Promise<{ ok: boolean; message?: string }> {
    // Andreani no expone cancelación en esta API (según SDK). Se deja como no soportado.
    return { ok: false, message: "Cancelación no soportada por la API de Andreani." };
  },
  async generateLabel(
    trackingNumber: string,
    tipo: string = ""
  ): Promise<{ ok: boolean; message?: string; fileBase64?: string; fileName?: string }> {
    if (!hasAndreaniConfig()) return { ok: false, message: "Andreani no configurado." };
    try {
      const suffix = tipo ? `?tipo=${encodeURIComponent(tipo)}` : "";
      const token = await getToken();
      let res = await fetch(
        `${andreaniBase()}/v2/ordenes-de-envio/${encodeURIComponent(trackingNumber)}/etiquetas${suffix}`,
        { method: "GET", headers: { "x-authorization-token": token } }
      );
      if (res.status === 401) {
        cachedToken = null;
        const t = await andreaniLogin();
        res = await fetch(
          `${andreaniBase()}/v2/ordenes-de-envio/${encodeURIComponent(trackingNumber)}/etiquetas${suffix}`,
          { method: "GET", headers: { "x-authorization-token": t } }
        );
      }
      if (!res.ok) throw new Error(`Andreani ${res.status}`);
      const buf = await res.arrayBuffer();
      const base64 = Buffer.from(buf).toString("base64");
      return { ok: true, fileBase64: base64, fileName: `${trackingNumber}.pdf` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Error generando etiqueta." };
    }
  },
  async getTracking(
    trackingCode: string
  ): Promise<{ ok: boolean; message?: string; status?: string; url?: string; data?: any }> {
    if (!hasAndreaniConfig()) return { ok: false, message: "Andreani no configurado." };
    try {
      const data = await andreaniFetch(`/v1/envios/${encodeURIComponent(trackingCode)}/trazas`, { method: "GET" });
      const last = Array.isArray(data) ? data[data.length - 1] : data;
      const status = last?.estado || last?.status || last?.evento || last?.event?.[0]?.status;
      return { ok: true, status, data };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Error consultando tracking." };
    }
  },
};
