import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  adminSessionCookieOptions,
  secureEquals,
  signAdminSession,
} from "@/lib/session";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import {
  employeeDisplayName,
  employeeInternalEmail,
  normalizeUsername,
  verifyEmployeePassword,
  EMPLOYEE_EMAIL_DOMAIN,
} from "@/lib/server/staffService";
import type { User } from "@/types/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/admin-login
 * ==========================
 * Punto de entrada para la sesión de panel (admin O empleado).
 *
 * Flujo A (admin):
 *   Lee ADMIN_EMAIL / ADMIN_PASSWORD SOLO en el servidor y valida esas
 *   credenciales. Emite cookie HMAC con role="admin".
 *
 * Flujo B (empleado):
 *   Si el email termina con @empleados.aventus.local o se reconoce como
 *   email técnico interno, valida la contraseña contra Supabase Auth.
 *   Emite cookie HMAC con role="employee".
 *
 * Seguridad: limitación de intentos por IP aplica a ambos flujos.
 */

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS_PER_WINDOW = 10;

interface AttemptBucket {
  count: number;
  resetAt: number;
}

// Límite de intentos en memoria (se reinicia junto con el proceso).
const attemptsByIp = new Map<string, AttemptBucket>();

function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const bucket = attemptsByIp.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    attemptsByIp.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_ATTEMPTS_PER_WINDOW;
}

function registerFailure(ip: string): void {
  const bucket = attemptsByIp.get(ip);
  if (bucket) bucket.count += 1;
}

/** Detecta si el email corresponde a un empleado técnico interno. */
function isEmployeeEmail(email: string): boolean {
  const lower = email.toLowerCase().trim();
  return (
    lower === process.env.ADMIN_EMAIL?.toLowerCase() ||
    lower.endsWith(`@${EMPLOYEE_EMAIL_DOMAIN.replace(/\./g, "\\.")}`) ||
    /^empleado-[0-9]+@/.test(lower)
  );
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);

  if (isRateLimited(ip)) {
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        message: "Demasiados intentos. Esperá un minuto y volvé a intentar.",
      },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_BODY", message: "Cuerpo de la petición inválido." },
      { status: 400 }
    );
  }

  const { email, password } = (body ?? {}) as { email?: unknown; password?: unknown };
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    email.length === 0 ||
    email.length > 254 ||
    password.length === 0 ||
    password.length > 256
  ) {
    return NextResponse.json(
      { code: "INVALID_BODY", message: "Email y contraseña son requeridos." },
      { status: 400 }
    );
  }

  const trimmedEmail = email.trim().toLowerCase();
  const trimmedPassword = password;

  // ---------- Flujo A: Administrador ----------
  const configuredEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const configuredPassword = process.env.ADMIN_PASSWORD;

  if (configuredEmail && configuredPassword && !isEmployeeEmail(trimmedEmail)) {
    const emailMatches = await secureEquals(
      trimmedEmail,
      configuredEmail
    );
    const passwordMatches = await secureEquals(trimmedPassword, configuredPassword);

    if (emailMatches && passwordMatches) {
      const token = await signAdminSession({
        sub: configuredEmail,
        exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
      });

      if (!token) {
        return NextResponse.json(
          {
            code: "ADMIN_SESSION_SECRET_MISSING",
            message:
              "Falta ADMIN_SESSION_SECRET (o ADMIN_PASSWORD con al menos 8 caracteres) para firmar la sesión del panel.",
          },
          { status: 503 }
        );
      }

      const isSecure =
        req.headers.get("x-forwarded-proto") === "https" ||
        req.nextUrl.protocol === "https:";

      const response = NextResponse.json({
        ok: true,
        role: "admin",
        user: {
          id: "admin-local",
          name: "Admin",
          lastName: "Aventus",
          email: configuredEmail,
          phone: "",
          role: "admin",
          createdAt: new Date().toISOString(),
        },
      });

      response.cookies.set(
        ADMIN_SESSION_COOKIE,
        token,
        adminSessionCookieOptions(isSecure, ADMIN_SESSION_TTL_SECONDS)
      );

      return response;
    }
  }

  // ---------- Flujo B: Empleado ----------
  if (isEmployeeEmail(trimmedEmail)) {
    try {
      const valid = await verifyEmployeePassword(trimmedEmail, trimmedPassword);
      if (!valid) {
        registerFailure(ip);
        return NextResponse.json(
          { code: "INVALID_CREDENTIALS", message: "Email o contraseña incorrectos." },
          { status: 401 }
        );
      }

      // Buscar el perfil de empleado para generar la sesión.
      const admin = getSupabaseAdmin();
      const { data: profile, error } = await admin
        .from("profiles")
        .select(
          "id, username, first_name, last_name, full_name, phone, is_active, created_at"
        )
        .eq("role", "employee")
        .eq("is_active", true)
        .maybeSingle();

      if (error || !profile) {
        registerFailure(ip);
        return NextResponse.json(
          { code: "INVALID_CREDENTIALS", message: "Credenciales incorrectas." },
          { status: 401 }
        );
      }

      if (!profile.is_active) {
        return NextResponse.json(
          { code: "ACCOUNT_DISABLED", message: "La cuenta de empleado está desactivada." },
          { status: 401 }
        );
      }

      const name = employeeDisplayName(profile as any);
      const parts = name.split(/\s+/);
      const username = (profile as any).username || `empleado-${Math.floor(Math.random() * 10000)}`;

      // Emitir sesión employee. Sub usa el UUID del perfil employee.
      const token = await signAdminSession({
        sub: profile.id,
        role: "employee",
        name: name,
        exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
      });

      if (!token) {
        return NextResponse.json(
          {
            code: "ADMIN_SESSION_SECRET_MISSING",
            message:
              "Falta ADMIN_SESSION_SECRET (o ADMIN_PASSWORD con al menos 8 caracteres) para firmar la sesión del panel.",
          },
          { status: 503 }
        );
      }

      const isSecure =
        req.headers.get("x-forwarded-proto") === "https" ||
        req.nextUrl.protocol === "https:";

      const user: User = {
        id: profile.id,
        name: parts[0] || "Empleado",
        lastName: parts.slice(1).join(" "),
        email: trimmedEmail,
        username,
        phone: profile.phone || "",
        role: "employee",
        createdAt: profile.created_at,
      };

      const response = NextResponse.json({
        ok: true,
        role: "employee",
        user,
      });

      response.cookies.set(
        ADMIN_SESSION_COOKIE,
        token,
        adminSessionCookieOptions(isSecure, ADMIN_SESSION_TTL_SECONDS)
      );

      return response;
    } catch (error) {
      registerFailure(ip);
      return errorResponse(error as unknown as unknown);
    }
  }

  // Si no reconocemos el email ni como admin ni como empleado.
  registerFailure(ip);
  return NextResponse.json(
    { code: "INVALID_CREDENTIALS", message: "Email o contraseña incorrectos." },
    { status: 401 }
  );
}

/** Función auxiliar para evitar repetir errorResponse. */
function errorResponse(error: unknown): NextResponse {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    const shaped = error as { code: string; status: number; message?: string };
    return NextResponse.json(
      {
        ok: false,
        code: shaped.code,
        message: shaped.message ?? "Error en la petición.",
      },
      { status: shaped.status }
    );
  }
  return NextResponse.json(
    { ok: false, code: "INTERNAL", message: "Error interno al iniciar sesión." },
    { status: 500 }
  );
}

/** Dominio de emails técnicos de empleados. */
const EMPLOYEE_EMAIL_DOMAIN = "empleados.aventus.login";
