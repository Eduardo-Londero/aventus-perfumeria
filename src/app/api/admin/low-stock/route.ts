import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireAdmin, requireStaff } from "@/lib/server/adminGuard";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ValidationError } from "@/lib/server/apiError";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/low-stock
 * Umbral de stock bajo accesible a admin y empleado. Fuente única:
 * `store_settings.low_stock_threshold`, default 5.
 */
export async function GET(req: NextRequest) {
  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "low_stock_threshold")
      .maybeSingle();
    if (error) throw new Error(error.message);

    const value = data?.value;
    const lowStockThreshold =
      typeof value === "number" && Number.isFinite(value) ? value : 5;

    return NextResponse.json({ ok: true, lowStockThreshold });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * PATCH /api/admin/low-stock  (admin-only)
 * Body: { lowStockThreshold: number } entero >= 0.
 */
export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    let body: { lowStockThreshold?: unknown } = {};
    try { body = await req.json(); } catch { body = {}; }

    const value = body.lowStockThreshold;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      throw new ValidationError("El umbral de stock bajo debe ser un número entero mayor o igual a 0.");
    }
    if (value > 1_000_000) throw new ValidationError("El umbral es demasiado grande.");

    const admin = getSupabaseAdmin();
    const { data: current } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "low_stock_threshold")
      .maybeSingle();

    const { error } = await admin
      .from("store_settings")
      .upsert({ key: "low_stock_threshold", value }, { onConflict: "key" });
    if (error) throw new Error(error.message);

    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "low_stock_threshold_update",
      entity: "store_settings",
      entity_id: "low_stock_threshold",
      module: "productos",
      description: `Cambió umbral de stock bajo a ${value}`,
      before_data: current?.value ?? null,
      after_data: value,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true, lowStockThreshold: value });
  } catch (error) {
    return errorResponse(error);
  }
}
