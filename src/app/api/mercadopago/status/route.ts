import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

/** Verifica el JWT de Supabase Auth (Bearer) y devuelve `user.id`. */
async function getAuthenticatedUserId(req: NextRequest): Promise<string | null> {
  const header = req.headers.get("authorization");
  if (!header || !header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.auth.getUser(token);
    if (error) return null;
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * GET /api/mercadopago/status?order=AV-XXXX
 *
 * Estado de pago real del pedido (fuente de verdad = `orders`, actualizado por
 * el webhook de Mercado Pago). Requiere `Authorization: Bearer <jwt>` y ser el
 * dueño del pedido. No confía el `status` que devuelve la página de retorno.
 */
export async function GET(req: NextRequest) {
  const orderNumber = String(req.nextUrl.searchParams.get("order") ?? "").trim();
  if (!orderNumber) {
    return NextResponse.json({ ok: false, message: "Falta order." }, { status: 400 });
  }

  const userId = await getAuthenticatedUserId(req);
  if (!userId) {
    return NextResponse.json({ ok: false, message: "No autorizado." }, { status: 401 });
  }

  try {
    const admin = getSupabaseAdmin();
    const { data: order, error } = await admin
      .from("orders")
      .select(
        "order_number, user_id, payment_method, payment_status, payment_paid_at, payment_amount_paid_cents, payment_transaction_ref, total_cents"
      )
      .eq("order_number", orderNumber)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!order) {
      return NextResponse.json({ ok: false, message: "Pedido no encontrado." }, { status: 404 });
    }
    if (!order.user_id || order.user_id !== userId) {
      return NextResponse.json({ ok: false, message: "No autorizado." }, { status: 403 });
    }

    return NextResponse.json({
      ok: true,
      orderNumber: order.order_number,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
      paid: order.payment_status === "paid",
      paymentPaidAt: order.payment_paid_at,
      paymentAmountPaidCents: order.payment_amount_paid_cents ?? null,
      paymentTransactionRef: order.payment_transaction_ref ?? null,
      totalCents: order.total_cents ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Error consultando estado." },
      { status: 500 }
    );
  }
}
