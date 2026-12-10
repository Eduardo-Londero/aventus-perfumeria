import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireAdmin } from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/server/apiError";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import {
  getEmployeeById,
  optionalPhone,
  optionalText,
  validateEmployeePassword,
  type EmployeeRow,
} from "@/lib/server/staffService";

export const dynamic = "force-dynamic";

const EMPLOYEE_COLUMNS =
  "id, username, first_name, last_name, full_name, document, phone, is_active, created_at, last_login_at, created_by";

async function requireEmployee(id: string): Promise<EmployeeRow> {
  if (!id || id.length > 64) throw new ValidationError("ID de empleado inválido.");
  const employee = await getEmployeeById(id);
  if (!employee) throw new NotFoundError("El empleado no existe.");
  return employee;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const { id } = await ctx.params;
    const employee = await requireEmployee(id);
    return NextResponse.json({ ok: true, employee });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const { id } = await ctx.params;
    const beforeEmployee = await requireEmployee(id);

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      body = {};
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const passwordWillChange =
      body.password !== undefined && body.password !== null && body.password !== "";
    const activeStateWillChange = typeof body.is_active === "boolean";
    if (passwordWillChange || activeStateWillChange) {
      updates.session_version = (beforeEmployee.session_version ?? 1) + 1;
    }

    if ("first_name" in body || "firstName" in body) {
      updates.first_name = optionalText(body.first_name ?? body.firstName);
    }
    if ("last_name" in body || "lastName" in body) {
      updates.last_name = optionalText(body.last_name ?? body.lastName);
    }
    if ("document" in body) updates.document = optionalText(body.document, 60);
    if ("phone" in body) updates.phone = optionalPhone(body.phone);
    if ("is_active" in body) {
      if (typeof body.is_active !== "boolean") {
        throw new ValidationError("is_active debe ser true/false.");
      }
      updates.is_active = body.is_active;
    }

    // Nombre completo si se tocó nombre/apellido.
    if (updates.first_name !== undefined || updates.last_name !== undefined) {
      const adminCheck = getSupabaseAdmin();
      const current = await adminCheck
        .from("profiles")
        .select("first_name, last_name, username")
        .eq("id", id)
        .maybeSingle();
      const firstName =
        updates.first_name !== undefined
          ? (updates.first_name as string | null)
          : current.data?.first_name;
      const lastName =
        updates.last_name !== undefined
          ? (updates.last_name as string | null)
          : current.data?.last_name;
      updates.full_name =
        [firstName, lastName].filter(Boolean).join(" ").trim() ||
        current.data?.username ||
        null;
    }

    const admin = getSupabaseAdmin();

    const { error: profileError } = await admin
      .from("profiles")
      .update(updates)
      .eq("id", id)
      .eq("role", "employee");
    if (profileError) throw new ValidationError("No se pudo actualizar el empleado.");

    // Cambio de contraseña opcional. La contraseña NO vive en profiles ni en
    // auditoría; se actualiza en Supabase Auth.
    if (passwordWillChange) {
      const password = validateEmployeePassword(body.password);
      const { error: passwordError } = await admin.auth.admin.updateUserById(id, {
        password,
      });
      if (passwordError) {
        throw new ValidationError("No se pudo cambiar la contraseña.");
      }
    }

    // Invalidar sesión de Supabase Auth del empleado; nuestra cookie HMAC se
    // bloquea vía `profiles.is_active`. Una desactivación no borra datos.
    if (updates.is_active === false) {
      await admin.auth.admin.signOut(id, "global").catch(() => undefined);
    }

    const { data, error } = await admin
      .from("profiles")
      .select(EMPLOYEE_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);

    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "employee_update",
      entity: "profiles",
      entity_id: id,
      module: "empleados",
      description: `Actualizó empleado ${beforeEmployee.username || id}`,
      before_data: beforeEmployee,
      after_data: data,
      metadata: { changed_fields: Object.keys(body), password_changed: Boolean(body.password) },
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true, employee: data });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const { id } = await ctx.params;
    const beforeEmployee = await requireEmployee(id);

    const admin = getSupabaseAdmin();
    // Borrar en auth.users cascadea el perfil. El log de auditoría NO se
    // borra: el nombre del actor se conserva en `audit_log`.
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) throw new ConflictError("No se pudo eliminar el empleado.");

    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "employee_delete",
      entity: "profiles",
      entity_id: id,
      module: "empleados",
      description: `Eliminó empleado ${beforeEmployee.username || id}`,
      before_data: beforeEmployee,
      after_data: null,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return errorResponse(error);
  }
}
