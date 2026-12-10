import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export type StaffRole = "admin" | "employee";

export interface AuditActor {
  id: string;
  name: string;
  role: StaffRole;
}

export interface AuditInput {
  actor: AuditActor;
  action: string;
  entity: string;
  entity_id?: string | null;
  module?: string | null;
  description?: string | null;
  order_number?: string | null;
  before_data?: unknown;
  after_data?: unknown;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
  user_agent?: string | null;
}

const SENSITIVE_KEYS = new Set([
  "password",
  "contraseña",
  "token",
  "access_token",
  "refresh_token",
  "service_role",
  "service_role_key",
  "secret",
  "api_key",
  "apikey",
  "smtp_password",
  "webhook_secret",
]);

/** Redacta recursivamente claves sensibles antes de guardar antes/después. */
export function sanitizeAuditData(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (value === null || value === undefined) return value ?? null;
  if (Array.isArray(value)) return value.map((v) => sanitizeAuditData(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeAuditData(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(value);
}

/** Registra una acción administrativa inmutable. Nunca guarda secretos. */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    const admin = getSupabaseAdmin();
    const actorName = input.actor.name || input.actor.id || "Panel";
    const row = {
      actor: actorName,
      actor_id: isUuid(input.actor.id) ? input.actor.id : null,
      actor_name: actorName,
      actor_role: input.actor.role,
      action: input.action,
      entity: input.entity,
      entity_id: input.entity_id ?? null,
      module: input.module ?? input.entity ?? null,
      description: input.description ?? null,
      order_number: input.order_number ?? null,
      before_data: sanitizeAuditData(input.before_data ?? null),
      after_data: sanitizeAuditData(input.after_data ?? null),
      metadata: sanitizeAuditData(input.metadata ?? null),
      ip: input.ip ?? null,
      user_agent: input.user_agent ?? null,
    };

    const { error } = await admin.from("audit_log").insert(row);
    if (error && typeof console !== "undefined") {
      console.error("[audit] no se pudo registrar:", error.message);
    }
  } catch (error) {
    // La auditoría no debe tumbar la operación principal si la tabla aún no
    // está disponible; pero NO se oculta: queda en logs server-side.
    if (typeof console !== "undefined") {
      console.error("[audit] error no controlado:", error);
    }
  }
}

export function requestIp(req: { headers: { get(name: string): string | null } }): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip");
}
