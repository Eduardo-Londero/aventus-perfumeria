import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { andreaniProvider, resetAndreaniTokenCacheForTests } from "@/lib/shipping/andreani";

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
