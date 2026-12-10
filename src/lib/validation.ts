/**
 * Validación compartida de teléfonos para pedidos.
 * ================================================
 * Regla pragmática compatible con la barrera en base de datos:
 *   - requerido (no vacío);
 *   - solo dígitos, espacios, guiones, paréntesis, puntos y un `+` inicial;
 *   - entre 6 y 20 dígitos;
 *   - no se rechazan prefijos internacionales; no se exige un país específico.
 *
 * `normalizePhoneForStorage` recorta espacios externos pero no inventa
 * prefijos ni altera formato interno. La base guarda el valor original
 * trimmed; la comparación de dígitos es sólo para validar.
 */
export function phoneDigits(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

export function normalizePhoneForStorage(value: string): string {
  return value.trim();
}

export function isValidPhone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  // `+` sólo se permite una vez, al principio. No permitimos letras ni `-`
  // si no separan dígitos; la regex permite separadores legibles.
  if (!/^\+?[0-9\s().-]+$/.test(trimmed)) return false;
  if ((trimmed.match(/\+/g) ?? []).length > 0 && !trimmed.startsWith("+")) return false;
  const digits = phoneDigits(trimmed);
  return digits.length >= 6 && digits.length <= 20;
}

export const PHONE_REQUIRED_MESSAGE = "Teléfono es obligatorio.";
export const PHONE_FORMAT_MESSAGE =
  "Ingresá un teléfono válido (entre 6 y 20 dígitos; podés usar +, espacios, guiones o paréntesis).";
