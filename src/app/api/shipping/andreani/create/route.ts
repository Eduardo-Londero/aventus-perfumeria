import { NextRequest, NextResponse } from "next/server";
import { verifyAdminSession, ADMIN_SESSION_COOKIE } from "@/lib/session";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { andreaniProvider, splitStreetNumber, toAndreaniRegion } from "@/lib/shipping/andreani";
import { getAndreaniConfig } from "@/lib/shipping/config";

/** IVA aplicado al valor declarado: ConImpuestos = SinImpuestos × (1 + tasa). */
const IVA_RATE = 0.21;

export async function POST(req: NextRequest) {
  const token = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSession(token);
  if (!session) {
    return NextResponse.json({ ok: false, message: "No autorizado." }, { status: 401 });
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

  if (!andreaniProvider.isConfigured()) {
    return NextResponse.json({ ok: false, message: "Andreani no configurado." }, { status: 400 });
  }

  const cfg = getAndreaniConfig();
  if (!cfg.originPostalCode) {
    return NextResponse.json(
      { ok: false, message: "Falta SHIPPING_ORIGIN_POSTAL_CODE (código postal de origen)." },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdmin();
  const { data: order, error } = await admin
    .from("orders")
    .select("*, order_items(*)")
    .eq("order_number", orderNumber)
    .maybeSingle();

  if (error || !order) {
    return NextResponse.json({ ok: false, message: "Pedido no encontrado." }, { status: 404 });
  }

  const customerName = order.ship_recipient_name || order.customer_name || "Cliente";

  // Un único bulto agregado. Andreani no recibe un paquete por ítem: el peso
  // total se suma por unidad (0.5kg/u.; si el catálogo aporta `weight_grams`
  // en `order_items`, se usa) y el valor declarado es el subtotal de productos.
  const items: any[] = order.order_items ?? [];
  const totalKilos = items.reduce(
    (sum, it) =>
      sum +
      Math.max(
        0.01,
        ((it.weight_grams ?? it.weightGrams ?? 500) / 1000) * (it.quantity || 1)
      ),
    0
  );
  const declaredWithTax = Math.round(
    items.reduce((sum, it) => sum + (it.line_total_cents || 0), 0) / 100
  );
  const declaredNoTax = Math.round(declaredWithTax / (1 + IVA_RATE));

  // Direcciones: `calle` y `numero` son campos separados para Andreani y en
  // la base vienen juntos en `ship_street` ("Av. Siempreviva 742").
  const originStreet = splitStreetNumber(
    `${process.env.SHIPPING_SENDER_STREET || ""} ${process.env.SHIPPING_SENDER_STREET_NUMBER || ""}`
  );
  const destStreet = splitStreetNumber(order.ship_street || "");

  const phone = (v: string) => (v ? [{ tipo: 1, numero: v }] : []);

  // Contrato oficial de POST /v2/ordenes-de-envio (OpenAPI de
  // developers.andreani.com). Ojo con los nombres: no existen `cliente`,
  // `provincia`, `nombre`, `telefono` ni `valorDeclarado` — van `region`,
  // `pais`, `nombreCompleto`, `telefonos[]` y `valorDeclaradoSin/ConImpuestos`.
  // `destinatario` es un ARRAY, no un objeto.
  const payload: Record<string, any> = {
    contrato: cfg.contrato,
    origen: {
      postal: {
        codigoPostal: cfg.originPostalCode,
        calle: originStreet.calle.slice(0, 45),
        numero: originStreet.numero.slice(0, 45),
        localidad: (process.env.SHIPPING_SENDER_CITY || "").slice(0, 45),
        region: toAndreaniRegion(process.env.SHIPPING_SENDER_PROVINCE || ""),
        pais: "Argentina",
      },
    },
    destino: {
      postal: {
        codigoPostal: order.ship_postal_code || "",
        calle: destStreet.calle.slice(0, 45),
        numero: destStreet.numero.slice(0, 45),
        localidad: (order.ship_city || "").slice(0, 45),
        region: toAndreaniRegion(order.ship_province || ""),
        pais: "Argentina",
      },
    },
    remitente: {
      nombreCompleto: (process.env.SHIPPING_SENDER_NAME || "Aventus Perfumería").slice(0, 45),
      email: process.env.SHIPPING_SENDER_EMAIL || "",
      telefonos: phone(process.env.SHIPPING_SENDER_PHONE || ""),
    },
    destinatario: [
      {
        nombreCompleto: customerName.slice(0, 45),
        email: order.customer_email || "",
        telefonos: phone(order.customer_phone || ""),
      },
    ],
    productoAEntregar: process.env.SHIPPING_PRODUCT_NAME || "Perfumes y cosméticos",
    bultos: [
      {
        kilos: Math.max(0.01, totalKilos || 0.5),
        altoCm: 10,
        anchoCm: 10,
        largoCm: 10,
        volumenCm: 1000,
        valorDeclaradoSinImpuestos: declaredNoTax,
        valorDeclaradoConImpuestos: declaredWithTax,
      },
    ],
  };

  // Documento del remitente: solo si está configurado (Andreani lo usa para
  // el remito). El del destinatario no se pide en el checkout, así que no se
  // envía en lugar de inventar un número.
  const senderDoc = (process.env.SHIPPING_SENDER_DOC_NUMERO || "").trim();
  if (senderDoc) {
    payload.remitente.documentoTipo = process.env.SHIPPING_SENDER_DOC_TIPO || "DNI";
    payload.remitente.documentoNumero = senderDoc;
  }

  const result = await andreaniProvider.createShipment!(payload);

  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.message || "No se pudo crear el envío." }, { status: 400 });
  }

  // El envío YA existe en Andreani aunque no hayamos podido leer el número de
  // seguimiento: igual se marca como despachado para no perder el estado y no
  // se ofrece volver a generarlo (evita duplicar envíos).
  const patch: Record<string, any> = {
    shipping_carrier: "Andreani",
    shipping_status: "despachado",
    shipping_dispatched_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (result.trackingCode) patch.shipping_tracking_code = result.trackingCode;
  await admin.from("orders").update(patch).eq("id", order.id);

  await admin.from("order_activity_log").insert({
    order_id: order.id,
    actor: session.sub || "admin",
    event_type: "shipping_created",
    field: "shipping_tracking_code",
    new_value: result.trackingCode ?? null,
    metadata: { provider: "andreani" },
  });

  return NextResponse.json({
    ok: true,
    trackingCode: result.trackingCode ?? null,
    message: result.trackingCode
      ? undefined
      : "El envío se creó en Andreani pero la API no devolvió el número de seguimiento. Cargalo manualmente.",
  });
}
