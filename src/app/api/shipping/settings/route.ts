import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/adminGuard";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import { getShippingSettings, setShippingSetting } from "@/lib/server/shippingSettings";
import { getShippingProviderStatus } from "@/lib/shipping";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const settings = await getShippingSettings();
    const status = getShippingProviderStatus();
    // Merge: configured (env) + enabled (db)
    const merged = status.map((s) => {
      const st = settings.find((x) => x.provider === s.id || x.provider === s.id.replace("_", ""));
      return {
        ...s,
        enabled: st ? st.enabled : true,
        updatedAt: st?.updatedAt ?? null,
        updatedBy: st?.updatedBy ?? null,
      };
    });
    return NextResponse.json({ ok: true, providers: merged });
  } catch (err) {
    // Si la tabla no existe, devolver solo status de env
    const status = getShippingProviderStatus();
    return NextResponse.json({
      ok: true,
      providers: status.map((s) => ({ ...s, enabled: true, updatedAt: null, updatedBy: null })),
      warning: err instanceof Error ? err.message : "No se pudieron leer settings",
    });
  }
}

export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const session = guard;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Body inválido." }, { status: 400 });
  }

  const provider = String(body?.provider ?? "").trim();
  const enabled = Boolean(body?.enabled);
  if (!provider) {
    return NextResponse.json({ ok: false, message: "Falta provider." }, { status: 400 });
  }

  try {
    const before = (await getShippingSettings().catch(() => [])).find(
      (p) => p.provider === provider
    );
    await setShippingSetting(provider, enabled, session.sub || "admin");
    await recordAudit({
      actor: { id: session.sub, name: session.name || session.sub, role: session.role },
      action: "shipping_provider_update",
      entity: "shipping_settings",
      entity_id: provider,
      module: "configuracion",
      description: `${enabled ? "Habilitó" : "Deshabilitó"} transportista ${provider}`,
      before_data: before ?? null,
      after_data: { provider, enabled },
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Error actualizando." },
      { status: 500 }
    );
  }
}