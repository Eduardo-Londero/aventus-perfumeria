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

/**
 * Provincia → `region` ISO 3166-2:AR que exige Andreani en
 * `origen.postal` / `destino.postal` (ej. `AR-B`). Acepta el código ya
 * escrito (`AR-B`, `ar-b`) o el nombre de la provincia; si no se reconoce
 * devuelve vacío para que Andreani lo infiera del código postal.
 */
const PROVINCE_REGIONS: Array<[string, string]> = [
  ["ciudad autonoma de buenos aires", "AR-C"],
  ["capital federal", "AR-C"],
  ["caba", "AR-C"],
  ["buenos aires", "AR-B"],
  ["catamarca", "AR-K"],
  ["chaco", "AR-H"],
  ["chubut", "AR-U"],
  ["cordoba", "AR-X"],
  ["corrientes", "AR-W"],
  ["entre rios", "AR-E"],
  ["formosa", "AR-P"],
  ["jujuy", "AR-Y"],
  ["la pampa", "AR-L"],
  ["la rioja", "AR-F"],
  ["mendoza", "AR-M"],
  ["misiones", "AR-N"],
  ["neuquen", "AR-Q"],
  ["rio negro", "AR-R"],
  ["salta", "AR-A"],
  ["san juan", "AR-J"],
  ["san luis", "AR-D"],
  ["santa cruz", "AR-Z"],
  ["santa fe", "AR-S"],
  ["santiago del estero", "AR-G"],
  ["tierra del fuego", "AR-V"],
  ["tucuman", "AR-T"],
];

export function toAndreaniRegion(province: string): string {
  const raw = (province || "").trim();
  if (!raw) return "";
  const up = raw.toUpperCase();
  if (/^AR-[A-Z]$/.test(up)) return up;
  const normalized = up
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  for (const [name, code] of PROVINCE_REGIONS) {
    if (normalized === name) return code;
  }
  return "";
}

/**
 * Separa `calle` y `numero`, que Andreani exige como campos distintos y que
 * en la base vienen juntos ("Av. Siempreviva 742"). Si no se puede separar,
 * se devuelve la dirección entera en `calle` y `numero` vacío (el schema de
 * Andreani los declara anulables).
 */
export function splitStreetNumber(address: string): { calle: string; numero: string } {
  const raw = (address || "").replace(/\s+/g, " ").trim();
  if (!raw) return { calle: "", numero: "" };
  // Caso "5" (solo número).
  if (/^\d+[a-zA-Z]?$/.test(raw)) return { calle: "", numero: raw };
  // Toma el último token si es numérico: "Av. Santa Fe 1234".
  const m = raw.match(/^(.*?)\s+(?:n[º°o]\s*)?(\d+[a-zA-Z]?)$/i);
  if (m && m[1].trim()) return { calle: m[1].trim(), numero: m[2].trim() };
  return { calle: raw, numero: "" };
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
    // Andreani devuelve `{ detail, errors: [{ field, message }] }` en los 400:
    // sin leer `errors` el admin solo ve "Andreani 400" y no sabe qué corregir.
    const parts: string[] = [];
    if (typeof data === "string") {
      parts.push(data);
    } else {
      if (data?.message) parts.push(String(data.message));
      if (data?.detail) parts.push(String(data.detail));
      if (Array.isArray(data?.errors)) {
        for (const e of data.errors) {
          const msg = e?.field ? `${e.field}: ${e?.message ?? ""}` : String(e?.message ?? "");
          if (msg.trim()) parts.push(msg);
        }
      }
    }
    throw new Error(parts.filter(Boolean).join(" · ") || `Andreani ${res.status}`);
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
      // En la respuesta de `/v2/ordenes-de-envio` el número de envío viene
      // dentro de `bultos[].numeroDeEnvio` (los campos raíz `numeroAndreani`
      // etc. no existen en esta versión). Si no se lee de ahí, `tn` queda
      // undefined y la ruta NO guarda el tracking: el envío se crea en
      // Andreani pero el pedido queda sin seguimiento.
      const tn =
        data?.bultos?.[0]?.numeroDeEnvio ||
        data?.numeroDeEnvio ||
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
