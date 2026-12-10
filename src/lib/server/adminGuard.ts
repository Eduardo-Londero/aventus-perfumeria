/**
 * Guardas de las rutas /api/data/* y del panel
 * ============================================
 * Dos frenos antes de tocar la base, en este orden:
 *
 *  1. `requireSupabaseBackend` — el endpoint solo escribe si el build corre
 *     con `NEXT_PUBLIC_DATA_BACKEND=supabase`.
 *  2. `requireStaff` / `requireAdmin` — cookie de sesión firmada (HMAC).
 *     `requireStaff` admite admin y empleado; `requireAdmin` solo admin.
 *     Para empleados se revalida contra `profiles` que la cuenta siga activa,
 *     de modo que desactivar a alguien invalide sus peticiones aunque la
 *     cookie todavía no haya vencido.
 *
 * La clave `service_role` es BYPASSRLS: esta verificación ES la autorización.
 */

import { NextRequest, NextResponse } from "next/server";
import { DATA_BACKEND } from "@/lib/dataBackend";
import {
  BackendNotActiveError,
  ConfigError,
  ForbiddenError,
  UnauthorizedError,
  isApiError,
} from "@/lib/server/apiError";
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSession,
  type AdminSessionPayload,
} from "@/lib/session";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export function requireSupabaseBackend(): NextResponse | null {
  if (DATA_BACKEND === "supabase") return null;
  const error = new BackendNotActiveError();
  return errorResponse(error);
}

async function employeeIsActive(payload: AdminSessionPayload): Promise<boolean> {
  if (payload.role !== "employee") return true;
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("profiles")
      .select("id, role, is_active, session_version")
      .eq("id", payload.sub)
      .maybeSingle();
    if (error) return false;
    if (data?.role !== "employee" || data?.is_active !== true) return false;
    const currentSessionVersion =
      typeof data.session_version === "number" ? data.session_version : 1;
    const tokenSessionVersion =
      typeof payload.sessionVersion === "number" ? payload.sessionVersion : 1;
    return currentSessionVersion === tokenSessionVersion;
  } catch (error) {
    // Si no se puede verificar (configuración/red), se falla cerrado.
    if (!(error instanceof ConfigError) && typeof console !== "undefined") {
      console.error("[adminGuard] no se pudo verificar empleado:", error);
    }
    return false;
  }
}

/**
 * Verifica una sesión de panel (admin o empleado). Devuelve el payload o la
 * respuesta 401 lista para devolver.
 */
export async function requireStaff(
  req: NextRequest
): Promise<AdminSessionPayload | NextResponse> {
  const token = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const payload = await verifyAdminSession(token);
  if (!payload) return errorResponse(new UnauthorizedError());

  if (!(await employeeIsActive(payload))) {
    return errorResponse(
      new UnauthorizedError("La cuenta de empleado está desactivada o ya no existe.")
    );
  }

  return payload;
}

/**
 * Verifica una sesión EXCLUSIVAMENTE de administrador. Los empleados reciben
 * 403 aunque su cookie sea válida.
 */
export async function requireAdmin(
  req: NextRequest
): Promise<AdminSessionPayload | NextResponse> {
  const token = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const payload = await verifyAdminSession(token);
  if (!payload) return errorResponse(new UnauthorizedError());
  if (payload.role !== "admin") return errorResponse(new ForbiddenError());
  return payload;
}

/** Respuesta JSON de error coherente para cualquier `unknown`. */
export function errorResponse(error: unknown): NextResponse {
  if (isApiError(error)) {
    return NextResponse.json(
      { ok: false, code: error.code, message: error.message },
      { status: error.status }
    );
  }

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

  if (typeof console !== "undefined") {
    console.error("[api/data] error no controlado:", error);
  }
  return NextResponse.json(
    {
      ok: false,
      code: "INTERNAL",
      message: "Error interno al escribir en la base de datos.",
    },
    { status: 500 }
  );
}
