import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { hasMercadoPagoConfig, createPreference, buildPreferenceItemsFromOrder } from "@/lib/mercadopago";
import { rateLimit, getClientIp } from "@/lib/server/rateLimit";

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

export async function POST(req: NextRequest) {
  const rl = rateLimit(`mp-pref:${getClientIp(req)}`, 20, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, message: "Demasiadas solicitudes. Intentá en un momento." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  if (!hasMercadoPagoConfig()) {
    return NextResponse.json(
      { ok: false, message: "Mercado Pago no está configurado en el servidor (falta MERCADOPAGO_ACCESS_TOKEN)." },
      { status: 503 }
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Body inválido." }, { status: 400 });
  }

  const orderNumber = String(body?.orderNumber ?? "").trim();
  if (!orderNumber) {
    return NextResponse.json({ ok: false, message: "Falta orderNumber." }, { status: 400 });
  }

  // Autenticación: el cliente debe mandar `Authorization: Bearer <supabase access_token>`.
  const userId = await getAuthenticatedUserId(req);
  if (!userId) {
    return NextResponse.json({ ok: false, message: "No autorizado." }, { status: 401 });
  }

  try {
    const admin = getSupabaseAdmin();

    // Fuente de verdad: el pedido en DB. NO se confían precios del cliente.
    const { data: order, error } = await admin
      .from("orders")
      .select(
        "id, order_number, user_id, payment_method, payment_status, subtotal_cents, shipping_cents, discount_cents, total_cents, customer_email, order_items(product_id, name, quantity, unit_price_cents)"
      )
      .eq("order_number", orderNumber)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!order) {
      return NextResponse.json({ ok: false, message: "Pedido no encontrado." }, { status: 404 });
    }

    // Solo el dueño del pedido puede generar su link de pago.
    if (order.user_id && order.user_id !== userId) {
      return NextResponse.json({ ok: false, message: "No autorizado." }, { status: 403 });
    }
    if (order.payment_method !== "mercado_pago") {
      return NextResponse.json({ ok: false, message: "El pedido no usa Mercado Pago." }, { status: 400 });
    }
    if (order.payment_status === "paid") {
      return NextResponse.json({
        ok: true,
        alreadyPaid: true,
        paymentStatus: order.payment_status,
        orderNumber: order.order_number,
        totalCents: order.total_cents,
      });
    }

    const payerEmail = body?.payerEmail
      ? String(body.payerEmail).trim()
      : order.customer_email || undefined;

    const items = buildPreferenceItemsFromOrder(order);

    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
    const notificationUrl = siteUrl ? `${siteUrl}/api/webhooks/mercadopago` : undefined;

    const pref = await createPreference({
      externalReference: order.order_number,
      items,
      payerEmail,
      notificationUrl,
    });

    // En modo prueba, redirigir al sandbox.
    const isTest = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").startsWith("TEST-");
    const redirectUrl = isTest && pref.sandbox_init_point ? pref.sandbox_init_point : pref.init_point;

    return NextResponse.json({
      ok: true,
      ...pref,
      redirect_url: redirectUrl,
      orderNumber: order.order_number,
      totalCents: order.total_cents,
      paymentStatus: order.payment_status,
    });
  } catch (err) {
    console.error("mercadopago preferences error", err);
    const message = err instanceof Error ? err.message : "Error creando preferencia.";
    return NextResponse.json({ ok: false, message }, { status: 500 });
  }
}
