import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireStaff,
  requireSupabaseBackend,
} from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";

const CUSTOMER_COLUMNS =
  "id, email, full_name, phone, created_at, orders_count, last_order_at, total_spent_cents";

function safeSearchTerm(value: string): string {
  return value
    .trim()
    .replace(/[%_,]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 100);
}

export async function GET(req: NextRequest) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize") || "20")));
    const search = safeSearchTerm(url.searchParams.get("search") || url.searchParams.get("q") || "");

    const admin = getSupabaseAdmin();
    let query = admin
      .from("customer_directory")
      .select(CUSTOMER_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false });

    if (search) {
      const term = `%${search}%`;
      query = query.or(
        `full_name.ilike.${term},phone.ilike.${term},email.ilike.${term}`
      );
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, error, count } = await query.range(from, to);
    if (error) throw new Error(error.message);

    const customers = data ?? [];
    return NextResponse.json({
      ok: true,
      customers, // compatibilidad con la vista anterior
      total: count ?? 0,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
      search,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
