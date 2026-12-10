import { NextRequest, NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE, verifyAdminSession } from "@/lib/session";

/**
 * Guardia server-side del panel.
 * ==============================
 * - Sin cookie firmada: redirige al login.
 * - Admin: acceso completo.
 * - Empleado: acceso a operación diaria (productos, pedidos, clientes,
 *   contenido), pero NO a Dashboard, Empleados, Auditoría, Recursos ni
 *   Configuración. El Dashboard es solo del administrador.
 *
 * Esta guardia protege el ACCESO A LAS RUTAS. Las APIs vuelven a validar el
 * rol y, en empleados, que la cuenta siga activa.
 */

const EMPLOYEE_FORBIDDEN_PREFIXES = [
  "/admin/empleados",
  "/admin/auditoria",
  "/admin/recursos",
  "/admin/configuracion",
];

export async function middleware(req: NextRequest) {
  const token = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSession(token);

  if (session?.role === "admin") {
    return NextResponse.next();
  }

  if (session?.role === "employee") {
    const { pathname } = req.nextUrl;

    if (pathname === "/admin" || pathname === "/admin/") {
      const url = new URL("/admin/pedidos", req.url);
      return NextResponse.redirect(url);
    }

    if (
      EMPLOYEE_FORBIDDEN_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
      )
    ) {
      const url = new URL("/admin/pedidos", req.url);
      url.searchParams.set("reason", "forbidden");
      return NextResponse.redirect(url);
    }

    return NextResponse.next();
  }

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", req.nextUrl.pathname);
  loginUrl.searchParams.set("reason", token ? "session_expired" : "login_required");
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/admin/:path*"],
};
