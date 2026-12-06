import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  adminSessionCookieOptions,
  signAdminSession,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/admin-login-google
 * =================================
 * Emite la sesión de administrador firmada (`aventus_admin_session`) cuando el
 * usuario tiene una sesión Supabase válida (p.ej. Google OAuth) Y su perfil es
 * `profiles.role = 'admin'`.
 *
 * NO reemplaza `/api/auth/admin-login` (email + ADMIN_PASSWORD): es un camino
 * adicional para admins que usan Google. Un usuario Google no-admin NO entra a
 * `/admin`.
 */
export async function POST(req: NextRequest) {
  const header = req.headers.get("authorization");
  if (!header || !header.toLowerCase().startsWith("bearer ")) {
    return NextResponse.json({ ok: false, code: "UNAUTHORIZED", message: "No autorizado." }, { status: 401 });
  }

  const accessToken = header.slice(7).trim();
  if (!accessToken) {
    return NextResponse.json({ ok: false, code: "UNAUTHORIZED", message: "No autorizado." }, { status: 401 });
  }

  let admin;
  try {
    admin = getSupabaseAdmin();
  } catch {
    return NextResponse.json(
      { ok: false, code: "ADMIN_AUTH_UNCONFIGURED", message: "Falta SUPABASE_SERVICE_ROLE_KEY." },
      { status: 503 }
    );
  }

  // 1) Sesión Supabase válida (token de Google/email) contra auth.users.
  const { data: userData, error: userErr } = await admin.auth.getUser(accessToken);
  if (userErr || !userData.user) {
    return NextResponse.json({ ok: false, code: "UNAUTHORIZED", message: "Sesión inválida." }, { status: 401 });
  }
  const user = userData.user;

  // 2) Perfil admin. `prevent_role_change` impide que el usuario se auto-promueva.
  //    Se acepta `profiles.role='admin'` O email Google == `ADMIN_EMAIL`
  //    (la cuenta del panel, que `/api/auth/admin-login` valida con password).
  const { data: profile, error: profileErr } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileErr) {
    return NextResponse.json({ ok: false, code: "PROFILE_ERROR", message: profileErr.message }, { status: 500 });
  }
  const email = (user.email ?? "").trim().toLowerCase();
  const configuredAdminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const isProfileAdmin = profile?.role === "admin";
  const isEnvAdmin = !!configuredAdminEmail && email === configuredAdminEmail;
  if (!isProfileAdmin && !isEnvAdmin) {
    return NextResponse.json({ ok: false, code: "ADMIN_REQUIRED", message: "No tenés rol de administrador." }, { status: 403 });
  }

  // 3) Sesión de panel firmada (no la sesión de cliente).
  const subject = (user.email ?? user.id).trim().toLowerCase();
  const token = await signAdminSession({
    sub: subject,
    exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
  });
  if (!token) {
    return NextResponse.json(
      {
        ok: false,
        code: "ADMIN_SESSION_SECRET_MISSING",
        message: "Falta ADMIN_SESSION_SECRET (o ADMIN_PASSWORD con al menos 8 caracteres) para firmar la sesión del panel.",
      },
      { status: 503 }
    );
  }

  const isSecure =
    req.headers.get("x-forwarded-proto") === "https" ||
    req.nextUrl.protocol === "https:";

  const response = NextResponse.json({ ok: true, role: "admin" });
  response.cookies.set(
    ADMIN_SESSION_COOKIE,
    token,
    adminSessionCookieOptions(isSecure, ADMIN_SESSION_TTL_SECONDS)
  );
  return response;
}
