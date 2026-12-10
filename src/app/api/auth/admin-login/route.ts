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
  type EmployeeRow,
} from "@/lib/server/staffService";
import type { User } from "@/types/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/admin-login
 * ==========================
 * Punto de entrada para la sesión de panel (admin O empleado).
 *
 * Flujo A (admin): email + contraseña `ADMIN_EMAIL` / `ADMIN_PASSWORD`,
 *   cookie HMAC con role="admin".
 *
 * Flujo B (empleado): usuario + contraseña. El servidor busca el empleado
 *   por `username`, verifica la contraseña contra Supabase Auth con el
 *   email técnico interno `username@empleados.aventus.local`, y emite cookie
 *   HMAC con role="employee". El empleado nunca ve ni necesita un email.
 *
 * Errores son genéricos para no revelar si un usuario existe.
 */

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS_PER_WINDOW = 10;

interface AttemptBucket {
  count: number;
  resetAt: number;
}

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

function invalidCredentials(ip: string) {
  registerFailure(ip);
  return NextResponse.json(
    { code: "INVALID_CREDENTIALS", message: "Usuario o contraseña incorrectos." },
    { status: 401 }
  );
}

function cookieSecure(req: NextRequest): boolean {
  return (
    req.headers.get("x-forwarded-proto") === "https" ||
    req.nextUrl.protocol === "https:"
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

  const payload = (body ?? {}) as {
    email?: unknown;
    username?: unknown;
    password?: unknown;
  };
  // El frontend envía `email`; aceptamos `username`. En empleados el valor
  // recibido es el USUARIO, no un email. Siempre se lo normaliza a minúsculas.
  const rawIdentifier =
    typeof payload.username === "string"
      ? payload.username
      : typeof payload.email === "string"
        ? payload.email
        : "";

  if (
    !rawIdentifier ||
    rawIdentifier.length === 0 ||
    rawIdentifier.length > 254 ||
    typeof payload.password !== "string" ||
    payload.password.length === 0 ||
    payload.password.length > 256
  ) {
    return NextResponse.json(
      { code: "INVALID_BODY", message: "Email y contraseña son requeridos." },
      { status: 400 }
    );
  }

  const trimmedPassword = payload.password;
  const trimmedIdentifier = rawIdentifier.trim().toLowerCase();

  // ---------- Flujo A: Administrador ----------
  const configuredEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const configuredPassword = process.env.ADMIN_PASSWORD;

  if (
    configuredEmail &&
    configuredPassword &&
    trimmedIdentifier === configuredEmail
  ) {
    const passwordMatches = await secureEquals(trimmedPassword, configuredPassword);
    if (passwordMatches) {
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
        adminSessionCookieOptions(cookieSecure(req), ADMIN_SESSION_TTL_SECONDS)
      );

      return response;
    }
    // Si el identifier coincide con el admin pero la clave no, NO probamos
    // como empleado; no queremos confundir el espacio de nombres.
    return invalidCredentials(ip);
  }

  // ---------- Flujo B: Empleado ----------
  try {
    const username = normalizeUsername(trimmedIdentifier);
    if (!username || username.includes("@")) {
      return invalidCredentials(ip);
    }

    const admin = getSupabaseAdmin();
    const { data: profileData, error } = await admin
      .from("profiles")
      .select(
        "id, username, first_name, last_name, full_name, phone, is_active, created_at, session_version"
      )
      .eq("role", "employee")
      .eq("is_active", true)
      .eq("username", username)
      .maybeSingle();

    if (error || !profileData) return invalidCredentials(ip);
    const profile = profileData as unknown as EmployeeRow;

    const internalEmail = employeeInternalEmail(username);
    const valid = await verifyEmployeePassword(internalEmail, trimmedPassword);
    if (!valid) return invalidCredentials(ip);

    // Marcar último login (no se expone password/token). No bloquea si falla.
    void admin
      .from("profiles")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", profile.id)
      .then(() => undefined, () => undefined);

    const name = employeeDisplayName(profile);
    const parts = name.split(/\s+/);
    const sessionUsername = profile.username || username;

    const token = await signAdminSession({
      sub: profile.id,
      role: "employee",
      name,
      sessionVersion:
        typeof (profile as { session_version?: number }).session_version === "number"
          ? (profile as { session_version: number }).session_version
          : 1,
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

    const user: User = {
      id: profile.id,
      name: parts[0] || "Empleado",
      lastName: parts.slice(1).join(" "),
      email: sessionUsername, // no se expone el email técnico interno
      username: sessionUsername,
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
      adminSessionCookieOptions(cookieSecure(req), ADMIN_SESSION_TTL_SECONDS)
    );

    return response;
  } catch (error) {
    // Si el backend no está disponible no revelamos detalles; no es
    // "credencial incorrecta". Sin embargo, si verifyEmployeePassword falla
    // por red, `valid=false`. Los errores reales se loguean server-side.
    if (typeof console !== "undefined") {
      console.error("[admin-login] error en login de empleado:", error);
    }
    return invalidCredentials(ip);
  }
}
