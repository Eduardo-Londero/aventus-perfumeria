import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/adminGuard";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ValidationError } from "@/lib/server/apiError";

export const dynamic = "force-dynamic";

const FREE_THRESHOLD_KEY = "shipping_free_threshold";
const DEFAULT_COST_KEY = "shipping_default_cost";

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return fallback;
}

async function readShippingCosts(): Promise<{ freeThreshold: number; defaultCost: number }> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("store_settings")
    .select("key,value")
    .in("key", [FREE_THRESHOLD_KEY, DEFAULT_COST_KEY]);
  if (error) throw new Error(error.message);

  const values = new Map<string, unknown>((data ?? []).map((row: { key: string; value: unknown }) => [row.key, row.value]));
  return {
    freeThreshold: asNumber(values.get(FREE_THRESHOLD_KEY), 200000),
    defaultCost: asNumber(values.get(DEFAULT_COST_KEY), 2500),
  };
}

/** GET público: valores no sensibles para que checkout muestre el total correcto. */
export async function GET() {
  try {
    return NextResponse.json({ ok: true, ...(await readShippingCosts()) });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "No se pudieron leer envíos." },
      { status: 500 }
    );
  }
}

/** PATCH admin-only: persiste envío gratis + costo. Valores en pesos. */
export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    let body: { freeThreshold?: unknown; defaultCost?: unknown } = {};
    try { body = await req.json(); } catch { body = {}; }

    const freeThreshold = body.freeThreshold;
    const defaultCost = body.defaultCost;

    if (typeof freeThreshold !== "number" || !Number.isFinite(freeThreshold) || freeThreshold < 0) {
      throw new ValidationError("El envío gratis debe ser un número válido no negativo.");
    }
    if (typeof defaultCost !== "number" || !Number.isFinite(defaultCost) || defaultCost < 0) {
      throw new ValidationError("El costo de envío debe ser un número válido no negativo.");
    }
    if (freeThreshold > 1_000_000_000 || defaultCost > 1_000_000_000) {
      throw new ValidationError("El valor es demasiado grande.");
    }

    const before = await readShippingCosts();
    const admin = getSupabaseAdmin();
    const { error } = await admin.from("store_settings").upsert(
      [
        { key: FREE_THRESHOLD_KEY, value: freeThreshold },
        { key: DEFAULT_COST_KEY, value: defaultCost },
      ],
      { onConflict: "key" }
    );
    if (error) throw new Error(error.message);

    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "shipping_costs_update",
      entity: "store_settings",
      entity_id: `${FREE_THRESHOLD_KEY},${DEFAULT_COST_KEY}`,
      module: "configuracion",
      description: `Cambió envío gratis a ${freeThreshold} y costo a ${defaultCost}`,
      before_data: before,
      after_data: { freeThreshold, defaultCost },
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true, freeThreshold, defaultCost });
  } catch (error) {
    return NextResponse.json(
      { ok: false, code: error instanceof ValidationError ? "VALIDATION" : "INTERNAL", message: error instanceof Error ? error.message : "No se pudo guardar." },
      { status: error instanceof ValidationError ? 400 : 500 }
    );
  }
}
