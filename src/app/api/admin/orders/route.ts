/**
 * GET/POST /api/admin/orders — listado (paginado/filtrado) y creación manual
 * ===========================================================================
 * Única vía de lectura/escritura de TODOS los pedidos para el administrador.
 * Usa service_role (BYPASSRLS); la cookie del panel es la autorización.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireStaff,
  requireSupabaseBackend,
} from "@/lib/server/adminGuard";
import {
  fetchOrders,
  fetchOrderSummary,
  createManualOrder,
  type OrderFilters,
  type ManualOrderInput,
} from "@/lib/server/ordersService";
import type { PaymentMethod } from "@/types/domain";
import { recordAudit, requestIp } from "@/lib/server/auditService";

export const dynamic = "force-dynamic";

/** Redacta datos internos de costo/margen para empleados. */
export function sanitizeOrderForEmployee<T>(order: T): T {
  if (!order || typeof order !== "object") return order;
  const clone = { ...(order as Record<string, unknown>) };
  for (const key of [
    "cost",
    "costCents",
    "cost_cents",
    "margin",
    "profit",
    "grossProfit",
    "marginPct",
  ]) {
    delete clone[key];
  }
  if (Array.isArray(clone.items)) {
    clone.items = clone.items.map((item) =>
      sanitizeOrderForEmployee(item as Record<string, unknown>)
    );
  }
  return clone as T;
}

export async function GET(req: NextRequest) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  const url = new URL(req.url);
  const summary = url.searchParams.get("summary") === "1";

  try {
    if (summary) {
      const dateFrom = url.searchParams.get("dateFrom") || undefined;
      const dateTo = url.searchParams.get("dateTo") || undefined;
      const data = await fetchOrderSummary(dateFrom, dateTo);
      return NextResponse.json({ ok: true, ...data });
    }

    const filters: OrderFilters = {
      search: url.searchParams.get("search") || undefined,
      paymentStatus: url.searchParams.get("paymentStatus") || undefined,
      paymentMethod: (url.searchParams.get("paymentMethod") || undefined) as PaymentMethod | undefined,
      shippingStatus: url.searchParams.get("shippingStatus") || undefined,
      fulfillmentStatus: url.searchParams.get("fulfillmentStatus") || undefined,
      noTracking: url.searchParams.get("noTracking") === "1",
      alert: url.searchParams.get("alert") || undefined,
      dateFrom: url.searchParams.get("dateFrom") || undefined,
      dateTo: url.searchParams.get("dateTo") || undefined,
      paymentGranularity: (url.searchParams.get("paymentGranularity") || undefined) as "day" | "month" | "year" | undefined,
      paymentDateFrom: url.searchParams.get("paymentDateFrom") || undefined,
      paymentDateTo: url.searchParams.get("paymentDateTo") || undefined,
      sort: (url.searchParams.get("sort") as any) || "created_at",
      order: (url.searchParams.get("order") as any) || "desc",
      page: Number(url.searchParams.get("page") || "1"),
      pageSize: Number(url.searchParams.get("pageSize") || "20"),
    };

    const result = await fetchOrders(filters);
    const orders =
      guard.role === "employee"
        ? result.orders.map((order) => sanitizeOrderForEmployee(order))
        : result.orders;
    return NextResponse.json({ ok: true, orders, total: result.total });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_BODY", message: "Cuerpo inválido." },
      { status: 400 }
    );
  }

  // El guard devuelve el payload del admin (sub = id del admin de panel).
  const adminId = (guard as any)?.sub ? `admin:${(guard as any).sub}` : "admin:panel";

  try {
    const order = await createManualOrder(body as ManualOrderInput, adminId);
    await recordAudit({
      actor: { id: guard.sub, name: guard.name || guard.sub, role: guard.role },
      action: "order_create",
      entity: "orders",
      entity_id: order.id,
      module: "pedidos",
      description: `Creó pedido ${order.id}`,
      before_data: null,
      after_data: order,
      order_number: order.id,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    return NextResponse.json(
      { ok: true, order: guard.role === "employee" ? sanitizeOrderForEmployee(order) : order },
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
