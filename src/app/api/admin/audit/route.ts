import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireAdmin } from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";

function safeTerm(value: string): string {
  return value.trim().replace(/[%_,]/g, " ").replace(/\s+/g, " ").slice(0, 100);
}

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize") || "30")));
    const employee = safeTerm(url.searchParams.get("employee") || url.searchParams.get("actor") || "");
    const moduleName = safeTerm(url.searchParams.get("module") || "");
    const action = safeTerm(url.searchParams.get("action") || url.searchParams.get("type") || "");
    const order = safeTerm(url.searchParams.get("order") || url.searchParams.get("orderNumber") || "");
    const dateFrom = url.searchParams.get("dateFrom") || url.searchParams.get("from") || "";
    const dateTo = url.searchParams.get("dateTo") || url.searchParams.get("to") || "";

    const admin = getSupabaseAdmin();
    let query = admin
      .from("audit_log")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    if (moduleName) query = query.ilike("module", `%${moduleName}%`);
    if (action) query = query.ilike("action", `%${action}%`);
    if (order) {
      query = query.or(`order_number.ilike.%${order}%,entity_id.ilike.%${order}%`);
    }
    if (employee) {
      query = query.or(`actor.ilike.%${employee}%,actor_name.ilike.%${employee}%`);
    }
    if (dateFrom) query = query.gte("created_at", `${dateFrom}T00:00:00.000Z`);
    if (dateTo) query = query.lte("created_at", `${dateTo}T23:59:59.999Z`);

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, error, count } = await query.range(from, to);
    if (error) throw new Error(error.message);

    return NextResponse.json({
      ok: true,
      entries: data ?? [],
      total: count ?? 0,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
