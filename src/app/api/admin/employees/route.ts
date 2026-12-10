import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireAdmin,
} from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ConflictError, ValidationError } from "@/lib/server/apiError";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import {
  employeeInternalEmail,
  optionalPhone,
  optionalText,
  validateEmployeePassword,
  validateUsername,
  type EmployeeRow,
} from "@/lib/server/staffService";

export const dynamic = "force-dynamic";

const MAX_EMPLOYEES = 5;

export interface EmployeeDto {
  id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  document: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  created_by: string | null;
}

function employeeDto(row: EmployeeRow & { created_by?: string | null }): EmployeeDto {
  return {
    id: row.id,
    username: row.username,
    first_name: row.first_name,
    last_name: row.last_name,
    full_name: row.full_name,
    document: row.document,
    phone: row.phone,
    is_active: row.is_active,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
    created_by: row.created_by ?? null,
  };
}

const EMPLOYEE_COLUMNS =
  "id, username, first_name, last_name, full_name, document, phone, is_active, created_at, last_login_at, created_by";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("profiles")
      .select(EMPLOYEE_COLUMNS)
      .eq("role", "employee")
      .order("created_at", { ascending: true });

    if (error) throw new Error(error.message);

    const employees = (data ?? []).map((row) =>
      employeeDto(row as unknown as EmployeeRow & { created_by?: string | null })
    );
    const used = employees.length;

    return NextResponse.json({
      ok: true,
      employees,
      used,
      max: MAX_EMPLOYEES,
      available: Math.max(0, MAX_EMPLOYEES - used),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      body = {};
    }

    const username = validateUsername(body.username);
    const password = validateEmployeePassword(body.password);
    const firstName = optionalText(body.first_name ?? body.firstName);
    const lastName = optionalText(body.last_name ?? body.lastName);
    const document = optionalText(body.document, 60);
    const phone = optionalPhone(body.phone);
    const fullName =
      [firstName, lastName].filter(Boolean).join(" ").trim() || username;

    const admin = getSupabaseAdmin();

    // Chequeo amigable; el trigger `profiles_max_employees` es la barrera real.
    const { count, error: countError } = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "employee");
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) >= MAX_EMPLOYEES) {
      throw new ConflictError(
        "Máximo 5 empleados permitidos. Los empleados desactivados cuentan; eliminá uno para liberar lugar."
      );
    }

    const { data: existingUsername, error: usernameError } = await admin
      .from("profiles")
      .select("id")
      .eq("role", "employee")
      .eq("username", username)
      .maybeSingle();
    if (usernameError) throw new Error(usernameError.message);
    if (existingUsername) throw new ConflictError("Ese usuario ya está en uso.");

    const { data: created, error: createError } =
      await admin.auth.admin.createUser({
        email: employeeInternalEmail(username),
        password,
        email_confirm: true,
        app_metadata: { role: "employee" },
        user_metadata: {
          username,
          first_name: firstName,
          last_name: lastName,
          full_name: fullName,
          phone,
          document,
        },
      });

    if (createError) {
      const msg = (createError.message || "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
        throw new ConflictError("Ese usuario ya está en uso.");
      }
      if (msg.includes("EMPLOYEE_LIMIT_REACHED")) {
        throw new ConflictError("Máximo 5 empleados permitidos.");
      }
      throw new ValidationError(
        "No se pudo crear el empleado. Revisá los datos o el usuario."
      );
    }

    const createdUser = created.user;
    if (!createdUser) throw new ValidationError("No se pudo crear el empleado.");

    // Completar datos no insertados por handle_new_user.
    const { error: profileError } = await admin
      .from("profiles")
      .update({
        role: "employee", // no se confía en raw_app_meta_data durante el INSERT
        username,
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
        document,
        phone,
        is_active: true,
        created_by: /^[0-9a-f-]{36}$/i.test(guard.sub) ? guard.sub : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", createdUser.id);

    if (profileError) {
      // No dejar auth.users huérfano si falla el perfil (p. ej. usuario
      // duplicado con mayúsculas, o trigger de límite).
      await admin.auth.admin.deleteUser(createdUser.id).catch(() => undefined);
      if (profileError.message.includes("EMPLOYEE_LIMIT_REACHED")) {
        throw new ConflictError("Máximo 5 empleados permitidos.");
      }
      if (profileError.message.includes("profiles_username_unique")) {
        throw new ConflictError("Ese usuario ya está en uso.");
      }
      throw new ValidationError("No se pudo crear el perfil de empleado.");
    }

    const { data: createdProfile, error: readError } = await admin
      .from("profiles")
      .select(EMPLOYEE_COLUMNS)
      .eq("id", createdUser.id)
      .maybeSingle();
    if (readError) throw new Error(readError.message);

    const resultEmployee = createdProfile
      ? employeeDto(
          createdProfile as unknown as EmployeeRow & { created_by?: string | null }
        )
      : { id: createdUser.id, username, is_active: true, created_at: new Date().toISOString() };

    await recordAudit({
      actor: {
        id: guard.sub,
        name: guard.name || guard.sub,
        role: guard.role,
      },
      action: "employee_create",
      entity: "profiles",
      entity_id: createdUser.id,
      module: "empleados",
      description: `Creó empleado ${username}`,
      before_data: null,
      after_data: resultEmployee,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ ok: true, employee: resultEmployee }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
