import { NextRequest, NextResponse } from "next/server";
import { hasEmailConfig, sendEmail } from "@/lib/server/emailService";
import { rateLimit, getClientIp } from "@/lib/server/rateLimit";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** POST /api/contact — formulario público de contacto con persistencia/envío real. */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`contact:${getClientIp(req)}`, 5, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, message: "Demasiados envíos. Esperá un minuto." },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return NextResponse.json({ ok: false, message: "Cuerpo inválido." }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!name) return NextResponse.json({ ok: false, message: "El nombre es requerido." }, { status: 400 });
  if (!email || !/\S+@\S+\.\S+/.test(email)) {
    return NextResponse.json({ ok: false, message: "El email no es válido." }, { status: 400 });
  }
  if (!message) return NextResponse.json({ ok: false, message: "El mensaje es requerido." }, { status: 400 });
  if (name.length > 120 || message.length > 5000 || subject.length > 120 || phone.length > 40) {
    return NextResponse.json({ ok: false, message: "Campos demasiado largos." }, { status: 400 });
  }

  if (!hasEmailConfig()) {
    // No simular: si no hay proveedor de email, se informa claramente.
    return NextResponse.json(
      { ok: false, message: "El envío de emails no está configurado. No se pudo enviar la consulta." },
      { status: 503 }
    );
  }

  let to = process.env.CONTACT_EMAIL || process.env.ADMIN_EMAIL || "info@aventus.com";
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "page_content_contacto")
      .maybeSingle();
    const value = data?.value as { email?: string } | null;
    if (value?.email) to = value.email;
  } catch {
    // Usar CONTACT_EMAIL/ADMIN_EMAIL si no se puede leer CMS.
  }

  const safeSubject = subject || "Consulta desde la web";
  const html = `
    <h2>Nueva consulta de contacto</h2>
    <p><strong>Nombre:</strong> ${escapeHtml(name)}</p>
    <p><strong>Email:</strong> ${escapeHtml(email)}</p>
    <p><strong>Teléfono:</strong> ${escapeHtml(phone || "—")}</p>
    <p><strong>Motivo:</strong> ${escapeHtml(safeSubject)}</p>
    <hr/>
    <p>${escapeHtml(message).replace(/\n/g, "<br/>")}</p>
  `;
  const text = `Nombre: ${name}\nEmail: ${email}\nTeléfono: ${phone || "—"}\nMotivo: ${safeSubject}\n\n${message}`;

  const result = await sendEmail({
    to,
    subject: `[Contacto] ${safeSubject}`,
    html,
    text,
    replyTo: email,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, message: result.message || "No se pudo enviar la consulta." },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true });
}
