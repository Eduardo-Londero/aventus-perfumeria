import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireAdmin,
  requireSupabaseBackend,
} from "@/lib/server/adminGuard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { centsToPesos } from "@/lib/orderMapping";

export const dynamic = "force-dynamic";

/**
 * Costos de adquisición por producto (solo admin).
 *
 * `products.cost_cents` NO se incluye en el catálogo público (`supabaseCatalog`)
 * para no filtrar el costo a los clientes. El panel de productos pide este
 * endpoint autenticado y combina los valores con el catálogo en memoria.
 */
export async function GET(req: NextRequest) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("products")
      .select("id, cost_cents");
    if (error) throw new Error(error.message);

    const costs: Record<string, number | null> = {};
    for (const row of data ?? []) {
      costs[row.id] =
        row.cost_cents == null ? null : centsToPesos(row.cost_cents);
    }

    return NextResponse.json({ ok: true, costs });
  } catch (error) {
    return errorResponse(error);
  }
}
