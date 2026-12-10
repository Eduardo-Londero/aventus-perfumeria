import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireAdmin } from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";

const DEFAULT_PLAN = "inicial";

/**
 * GET /api/admin/resources  (admin-only)
 * =======================================
 * Devuelve uso real vs límites del plan. Conteos en vivo; nada hardcodeado.
 *   - fotos: filas `media_assets` (activas + reservadas) contra `plan_limits`
 *   - clientes: `profiles.role='customer'` contra `plan_limits`
 *   - plan activo: `store_settings.active_plan`
 */
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const admin = getSupabaseAdmin();

    const { data: settingRows, error: settingsError } = await admin
      .from("store_settings")
      .select("key, value")
      .in("key", ["active_plan", "low_stock_threshold"]);
    if (settingsError) throw new Error(settingsError.message);

    const settings = new Map<string, unknown>(
      (settingRows ?? []).map((row: { key: string; value: unknown }) => [row.key, row.value])
    );

    const rawPlan = settings.get("active_plan");
    const activePlan =
      typeof rawPlan === "string" ? rawPlan : DEFAULT_PLAN;

    const { data: plans, error: plansError } = await admin
      .from("plan_limits")
      .select("plan_code, name, photo_limit, customer_limit")
      .order("photo_limit", { ascending: true });
    if (plansError) throw new Error(plansError.message);

    const active =
      (plans ?? []).find((p: { plan_code: string }) => p.plan_code === activePlan) ??
      (plans ?? []).find((p: { plan_code: string }) => p.plan_code === DEFAULT_PLAN);

    const photoLimit = active?.photo_limit ?? 5000;
    const customerLimit = active?.customer_limit ?? 5000;

    const [photoCountRes, customerCountRes] = await Promise.all([
      admin
        .from("media_assets")
        .select("id", { count: "exact", head: true })
        .in("status", ["reserved", "active"]),
      admin
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("role", "customer"),
    ]);

    if (photoCountRes.error) throw new Error(photoCountRes.error.message);
    if (customerCountRes.error) throw new Error(customerCountRes.error.message);

    const photoUsed = photoCountRes.count ?? 0;
    const customerUsed = customerCountRes.count ?? 0;

    return NextResponse.json({
      ok: true,
      plan: activePlan,
      planName: active?.name ?? "Inicial",
      photoUsed,
      photoLimit,
      photoAvailable: Math.max(0, photoLimit - photoUsed),
      customerUsed,
      customerLimit,
      customerAvailable: Math.max(0, customerLimit - customerUsed),
      employeeUsed: null,
      plans: plans ?? [],
      lowStockThreshold:
        typeof settings.get("low_stock_threshold") === "number"
          ? (settings.get("low_stock_threshold") as number)
          : 5,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
