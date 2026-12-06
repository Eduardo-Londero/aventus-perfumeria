import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  andreaniProvider,
  resetAndreaniTokenCacheForTests,
  splitStreetNumber,
  toAndreaniRegion,
} from "@/lib/shipping/andreani";

function makeResp(opts: { ok?: boolean; status?: number; body?: string; token?: string }) {
  const headers = new Headers();
  if (opts.token) headers.set("x-authorization-token", opts.token);
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers,
    async text() {
      return opts.body ?? "";
    },
    async arrayBuffer() {
      return new TextEncoder().encode(opts.body ?? "").buffer;
    },
  } as unknown as Response;
}

function loginResp() {
  return makeResp({ token: "TEST-TOKEN" });
}

describe("andreaniProvider.getQuotes", () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.ANDREANI_USERNAME = "user";
    process.env.ANDREANI_PASSWORD = "pass";
    process.env.ANDREANI_CLIENTE = "cliente";
    process.env.ANDREANI_CONTRATO = "contrato";
    process.env.ANDREANI_DEBUG = "false";
    process.env.SHIPPING_ORIGIN_POSTAL_CODE = "c1000";
    delete process.env.ANDREANI_SUCURSAL_ORIGEN;
    resetAndreaniTokenCacheForTests();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    process.env = env;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("no configurado si faltan credenciales", async () => {
    delete process.env.ANDREANI_CONTRATO;
    const r = await andreaniProvider.getQuotes(
      { postalCode: "C1425" },
      { weightGrams: 500, heightCm: 10, widthCm: 10, lengthCm: 10 }
    );
    expect(r.configured).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.quotes).toEqual([]);
  });

  it("cotiza con CP destino/origen, peso y valor declarado; mapea tarifas", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp())
      .mockResolvedValueOnce(
        makeResp({
          body: JSON.stringify([
            { tarifa: "1234.5", servicio: "Domicilio", plazoEntrega: "3 dias" },
            { sinPrecio: true },
          ]),
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const r = await andreaniProvider.getQuotes(
      { postalCode: "c1425" },
      { weightGrams: 1000, heightCm: 5, widthCm: 5, lengthCm: 5, declaredValue: 1000 }
    );

    expect(r.ok).toBe(true);
    expect(r.quotes).toHaveLength(1);
    expect(r.quotes[0]).toMatchObject({
      provider: "andreani",
      service: "Domicilio",
      price: 1234.5,
      estimatedDays: "3 dias",
    });

    // 1er fetch = login; 2do = tarifas
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const tarifasUrl = fetchMock.mock.calls[1][0] as string;
    expect(tarifasUrl).toContain("/v1/tarifas");
    expect(tarifasUrl).toContain("cpDestino=C1425"); // normalizado
    expect(tarifasUrl).toContain("cpOrigen=C1000"); // origen normalizado
    expect(tarifasUrl).toContain("contrato=contrato");
    expect(tarifasUrl).toContain("cliente=cliente");
    const bultos = JSON.parse(new URL(tarifasUrl).searchParams.get("bultos") || "[]");
    expect(bultos[0].kilos).toBe(1); // 1000g
    expect(bultos[0].valorDeclarado).toBe(1000);
    expect(bultos[0].altoCm).toBe(5);
  });

  it("cachea el token de login entre cotizaciones", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp())
      .mockResolvedValueOnce(makeResp({ body: "[]" }))
      .mockResolvedValueOnce(makeResp({ body: "[]" }));
    vi.stubGlobal("fetch", fetchMock);

    const pkg = { weightGrams: 500, heightCm: 10, widthCm: 10, lengthCm: 10 };
    await andreaniProvider.getQuotes({ postalCode: "C1425" }, pkg);
    await andreaniProvider.getQuotes({ postalCode: "C1426" }, pkg);

    const loginCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith("/login"));
    expect(loginCalls).toHaveLength(1); // un solo login para 2 cotizaciones
  });

  it("reintenta una vez con nuevo login ante 401", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp()) // login inicial
      .mockResolvedValueOnce(makeResp({ ok: false, status: 401, body: "unauthorized" })) // tarifas 401
      .mockResolvedValueOnce(loginResp()) // re-login
      .mockResolvedValueOnce(makeResp({ body: JSON.stringify([{ tarifa: 500, servicio: "X" }]) })); // retry
    vi.stubGlobal("fetch", fetchMock);

    const r = await andreaniProvider.getQuotes(
      { postalCode: "C1425" },
      { weightGrams: 500, heightCm: 10, widthCm: 10, lengthCm: 10 }
    );
    expect(r.ok).toBe(true);
    expect(r.quotes[0].price).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("falta CP → sin tarifas, sin error", async () => {
    const r = await andreaniProvider.getQuotes(
      { postalCode: "  " },
      { weightGrams: 500, heightCm: 10, widthCm: 10, lengthCm: 10 }
    );
    expect(r.ok).toBe(false);
    expect(r.message).toBe("Falta código postal.");
  });
});

describe("toAndreaniRegion", () => {
  it("acepta el código ISO ya escrito", () => {
    expect(toAndreaniRegion("AR-B")).toBe("AR-B");
    expect(toAndreaniRegion("ar-c")).toBe("AR-C");
  });

  it("traduce el nombre de la provincia (con y sin acentos)", () => {
    expect(toAndreaniRegion("Buenos Aires")).toBe("AR-B");
    expect(toAndreaniRegion("Córdoba")).toBe("AR-X");
    expect(toAndreaniRegion("Tucumán")).toBe("AR-T");
    expect(toAndreaniRegion("Ciudad Autónoma de Buenos Aires")).toBe("AR-C");
    expect(toAndreaniRegion("CABA")).toBe("AR-C");
  });

  it("devuelve vacío si no se reconoce (Andreani lo infiere del CP)", () => {
    expect(toAndreaniRegion("")).toBe("");
    expect(toAndreaniRegion("Otra")).toBe("");
  });
});

describe("splitStreetNumber", () => {
  it("separa el número final", () => {
    expect(splitStreetNumber("Av. Siempreviva 742")).toEqual({
      calle: "Av. Siempreviva",
      numero: "742",
    });
    expect(splitStreetNumber("Calle 5  1234")).toEqual({ calle: "Calle 5", numero: "1234" });
  });

  it("entiende la marca de número (nº / n°)", () => {
    expect(splitStreetNumber("Av. Corrientes nº 1234")).toEqual({
      calle: "Av. Corrientes",
      numero: "1234",
    });
  });

  it("sin número separable devuelve la dirección entera en calle", () => {
    expect(splitStreetNumber("Ruta 8 km")).toEqual({ calle: "Ruta 8 km", numero: "" });
    expect(splitStreetNumber("")).toEqual({ calle: "", numero: "" });
  });

  it("una dirección que es solo número va a `numero`", () => {
    expect(splitStreetNumber("1234")).toEqual({ calle: "", numero: "1234" });
  });
});

describe("andreaniProvider.createShipment", () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.ANDREANI_USERNAME = "user";
    process.env.ANDREANI_PASSWORD = "pass";
    process.env.ANDREANI_CLIENTE = "cliente";
    process.env.ANDREANI_CONTRATO = "contrato";
    process.env.ANDREANI_DEBUG = "false";
    resetAndreaniTokenCacheForTests();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    process.env = env;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lee el número de envío de `bultos[0].numeroDeEnvio` (respuesta real v2)", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp())
      .mockResolvedValueOnce(
        makeResp({
          body: JSON.stringify({
            estado: "En proceso",
            tipo: "B2C",
            bultos: [{ numeroDeBulto: "1", numeroDeEnvio: "AA123456789AR" }],
          }),
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const r = await andreaniProvider.createShipment!({ contrato: "C" });

    expect(r.ok).toBe(true);
    expect(r.trackingCode).toBe("AA123456789AR");
  });

  it("si la respuesta no trae número de envío queda en undefined (para avisar)", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp())
      .mockResolvedValueOnce(makeResp({ body: JSON.stringify({ estado: "En proceso" }) }));
    vi.stubGlobal("fetch", fetchMock);

    const r = await andreaniProvider.createShipment!({ contrato: "C" });
    expect(r.ok).toBe(true);
    expect(r.trackingCode).toBeUndefined();
  });

  it("no está configurado sin credenciales", async () => {
    delete process.env.ANDREANI_CONTRATO;
    const r = await andreaniProvider.createShipment!({ contrato: "C" });
    expect(r.ok).toBe(false);
    expect(r.message).toBe("Andreani no configurado.");
  });

  it("propaga el detalle del 400 (campo: mensaje) en lugar de 'Andreani 400'", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(loginResp())
      .mockResolvedValueOnce(
        makeResp({
          ok: false,
          status: 400,
          body: JSON.stringify({
            detail: "Payload inválido",
            errors: [{ field: "destino.postal.codigoPostal", message: "CP inválido" }],
          }),
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const r = await andreaniProvider.createShipment!({ contrato: "C" });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("destino.postal.codigoPostal");
    expect(r.message).toContain("CP inválido");
  });
});
