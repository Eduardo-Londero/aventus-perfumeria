import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireStaff } from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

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
