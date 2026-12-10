import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireStaff } from "@/lib/server/adminGuard";
import { employeeDisplayName, getEmployeeById } from "@/lib/server/staffService";
import type { User } from "@/types/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/admin-session
 * ===========================
 * Devuelve la sesión REAL del panel (admin o empleado) validada en servidor.
 * El cliente la usa para restaurar la UI sin confiar solo en localStorage.
 */
export async function GET(req: NextRequest) {
  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  if (guard.role === "admin") {
    const user: User = {
      id: guard.sub,
      name: guard.name || "Admin",
      lastName: "Aventus",
      email: guard.sub.includes("@") ? guard.sub : "",
      phone: "",
      role: "admin",
      createdAt: new Date().toISOString(),
    };
    return NextResponse.json({ ok: true, user });
  }

  try {
    const employee = await getEmployeeById(guard.sub);
    if (!employee) {
      return NextResponse.json(
        { ok: false, code: "UNAUTHORIZED", message: "La cuenta ya no existe." },
        { status: 401 }
      );
    }
    const full = employeeDisplayName(employee);
    const parts = full.split(/\s+/);
    const user: User = {
      id: employee.id,
      name: parts[0] || "Empleado",
      lastName: parts.slice(1).join(" "),
      email: employee.username || "",
      username: employee.username || undefined,
      phone: employee.phone || "",
      role: "employee",
      createdAt: employee.created_at,
    };
    return NextResponse.json({ ok: true, user });
  } catch (error) {
    return errorResponse(error);
  }
}
