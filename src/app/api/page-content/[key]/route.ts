import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireStaff } from "@/lib/server/adminGuard";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const ALLOWED_KEYS = new Set(["nosotros", "contacto", "configuracion"]);

function readPublicSupabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

async function keyFromCtx(ctx: { params: Promise<{ key: string }> }): Promise<string | null> {
  const { key } = await ctx.params;
  if (!ALLOWED_KEYS.has(key)) return null;
  return key;
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const key = await keyFromCtx(ctx);
  if (!key) return NextResponse.json({ ok: false, message: "Clave no permitida." }, { status: 404 });

  try {
    const supabase = readPublicSupabase();
    if (!supabase) return NextResponse.json({ ok: true, value: null });

    const { data, error } = await supabase
      .from("store_settings")
      .select("value")
      .eq("key", `page_content_${key}`)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, value: data?.value ?? null });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const key = await keyFromCtx(ctx);
  if (!key) return NextResponse.json({ ok: false, message: "Clave no permitida." }, { status: 404 });

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  try {
    let value: unknown = null;
    try {
      const body = await req.json();
      value = body && typeof body === "object" && "value" in body ? body.value : body;
    } catch {
      value = null;
    }

    const admin = getSupabaseAdmin();
    const storageKey = `page_content_${key}`;
    const { data: before } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", storageKey)
      .maybeSingle();

    const { error } = await admin
      .from("store_settings")
      .upsert({ key: storageKey, value }, { onConflict: "key" });
    if (error) throw new Error(error.message);

    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: `${key}_update`,
      entity: "store_settings",
      entity_id: storageKey,
      module: key,
      description: `Actualizó contenido de ${key}`,
      before_data: before?.value ?? null,
      after_data: value,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
