import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireStaff, requireSupabaseBackend } from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ValidationError, NotFoundError } from "@/lib/server/apiError";

export const dynamic = "force-dynamic";

const ORDER_COLUMNS =
  "id, order_number, created_at, total_cents, subtotal_cents, shipping_cents, discount_cents, payment_status, fulfillment_status, shipping_status, payment_method, shipping_carrier, shipping_tracking_code, customer_name, customer_email, customer_phone";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ValidationError("ID de cliente inválido.");

    const admin = getSupabaseAdmin();

    const { data: customer, error: customerError } = await admin
      .from("customer_directory")
      .select(
        "id, email, full_name, phone, created_at, orders_count, last_order_at, total_spent_cents"
      )
      .eq("id", id)
      .maybeSingle();
    if (customerError) throw new Error(customerError.message);
    if (!customer) throw new NotFoundError("El cliente no existe.");

    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") || "1"));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize") || "20")));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data: orders, error: ordersError, count } = await admin
      .from("orders")
      .select(`${ORDER_COLUMNS}, order_items(product_id, name, quantity, unit_price_cents, line_total_cents)`, {
        count: "exact",
      })
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .range(from, to);
    if (ordersError) throw new Error(ordersError.message);

    return NextResponse.json({
      ok: true,
      customer,
      orders: orders ?? [],
      totalOrders: count ?? customer.orders_count ?? 0,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
