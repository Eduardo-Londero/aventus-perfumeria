/**
 * GET/PATCH /api/admin/orders/[id] — detalle y actualización de un pedido
 */

import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireStaff,
  requireSupabaseBackend,
} from "@/lib/server/adminGuard";
import { ForbiddenError } from "@/lib/server/apiError";
import { sanitizeOrderForEmployee } from "@/app/api/admin/orders/route";
import { recordAudit, requestIp } from "@/lib/server/auditService";
import { fetchOrder, updateOrder } from "@/lib/server/ordersService";
import type { OrderUpdateInput } from "@/lib/server/ordersService";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  try {
    const order = await fetchOrder(id);
    if (!order) {
      return NextResponse.json({ ok: false, code: "NOT_FOUND", message: "Pedido no encontrado." }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      order: guard.role === "employee" ? sanitizeOrderForEmployee(order) : order,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, code: "INVALID_BODY", message: "Cuerpo inválido." }, { status: 400 });
  }

  const adminId = (guard as any)?.sub ? `admin:${(guard as any).sub}` : "admin:panel";

  const input = body as OrderUpdateInput;
  if (guard.role === "employee") {
    if (input.payment?.status === "refunded") {
      return errorResponse(new ForbiddenError("Los reembolsos son exclusivos del administrador."));
    }
    if (input.internalNotes !== undefined) {
      return errorResponse(new ForbiddenError("Las notas internas son exclusivas del administrador."));
    }
  }

  try {
    const before = await fetchOrder(id).catch(() => null);
    const order = await updateOrder(id, input, adminId);
    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "order_update",
      entity: "orders",
      entity_id: id,
      module: "pedidos",
      description: `Actualizó pedido ${id}`,
      before_data: before,
      after_data: order,
      order_number: id,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    return NextResponse.json({
      ok: true,
      order: guard.role === "employee" ? sanitizeOrderForEmployee(order) : order,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
