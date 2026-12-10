/**
 * Servicio de personal del panel
 * ==============================
 * Los empleados usan Supabase Auth con un email técnico interno (no visible)
 * y un nombre de usuario para ingresar. La autoridad del rol vive en
 * `profiles.role` y en la cookie HMAC; nunca en localStorage.
 */

import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ForbiddenError, ValidationError } from "@/lib/server/apiError";

function emailIsValid(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export const EMPLOYEE_EMAIL_DOMAIN = "empleados.aventus.local";

export function normalizeUsername(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

export function validateUsername(value: unknown): string {
  const username = normalizeUsername(value);
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) {
    throw new ValidationError(
      "El usuario debe tener entre 3 y 30 caracteres: letras minúsculas, números, punto, guion o guion bajo."
    );
  }
  return username;
}

export function employeeInternalEmail(username: string): string {
  return `${username}@${EMPLOYEE_EMAIL_DOMAIN}`;
}

export function validateEmployeePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) {
    throw new ValidationError("La contraseña debe tener entre 8 y 128 caracteres.");
  }
  return value;
}

export function optionalText(value: unknown, max = 120): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new ValidationError("El valor debe ser texto.");
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new ValidationError(`El texto no puede superar ${max} caracteres.`);
  }
  return trimmed;
}

export function optionalEmail(value: unknown): string | null {
  const email = optionalText(value, 254);
  if (!email) return null;
  if (!emailIsValid(email)) {
    throw new ValidationError("El email no tiene un formato válido.");
  }
  return email.toLowerCase();
}

export function optionalPhone(value: unknown): string | null {
  const phone = optionalText(value, 40);
  if (!phone) return null;
  const normalized = phoneDigits(phone);
  if (normalized.length < 6) {
    throw new ValidationError("El teléfono debe tener al menos 6 dígitos.");
  }
  return phone;
}

/**
 * Verifica contraseña contra Supabase Auth usando la API pública. No se
 * guardan contraseñas ni se crean sesiones de Supabase: solo se confirma
 * la credencial para emitir nuestra cookie HMAC.
 */
export async function verifyEmployeePassword(
  email: string,
  password: string
): Promise<boolean> {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "")
    .replace(/\/$/, "");
  const anonKey =
    process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

  if (!url || !anonKey) return false;

  try {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface EmployeeRow {
  id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  phone: string | null;
  document: string | null;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  session_version?: number;
}

export function employeeDisplayName(row: EmployeeRow): string {
  const explicit = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  return explicit || row.full_name?.trim() || row.username || "Empleado";
}

export async function getEmployeeById(id: string): Promise<EmployeeRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("profiles")
    .select(
      "id, username, first_name, last_name, full_name, phone, document, is_active, created_at, last_login_at, session_version"
    )
    .eq("id", id)
    .eq("role", "employee")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as EmployeeRow | null) ?? null;
}

export async function assertEmployee(id: string): Promise<EmployeeRow> {
  const employee = await getEmployeeById(id);
  if (!employee) throw new ForbiddenError("El empleado no existe o fue eliminado.");
  return employee;
}
