/**
 * PATCH / DELETE /api/data/[entity]/[id]  (Fase C-2)
 * ===================================================
 * Modificación y baja de catálogo. PATCH recibe el objeto COMPLETO de la app
 * (el cliente ya lo fusionó en memoria) y lo persiste completo: así la
 * validación siempre se hace sobre el estado final, nunca sobre un parche
 * parcial.
 *
 * DELETE no lleva cuerpo. Para productos exige además que no haya
 * `order_items` referenciando el id (el esquema no tiene FK ahí por diseño:
 * `order_items` es un snapshot histórico).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  errorResponse,
  requireStaff,
  requireSupabaseBackend,
} from "@/lib/server/adminGuard";
import { deleteEntity, updateEntity } from "@/lib/server/catalogWriteService";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import {
  CATALOG_ENTITIES,
  isCatalogEntity,
  type CatalogEntity,
} from "@/lib/catalogEntities";
import {
  InvalidBodyError,
  InvalidEntityError,
  ValidationError,
} from "@/lib/server/apiError";
import { recordAudit, requestIp } from "@/lib/server/auditService";

export const dynamic = "force-dynamic";

interface EntityContext {
  params: Promise<{ entity: string; id: string }>;
}

async function resolveTarget(
  req: NextRequest,
  ctx: EntityContext
): Promise<
  | {
      entity: CatalogEntity;
      id: string;
      role: "admin" | "employee";
      actor: { id: string; name: string; role: "admin" | "employee" };
    }
  | NextResponse
> {
  const backend = requireSupabaseBackend();
  if (backend) return backend;

  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  const { entity, id } = await ctx.params;
  if (!isCatalogEntity(entity)) {
    return errorResponse(
      new InvalidEntityError(
        `Entidad desconocida "${entity}". Las válidas son: ${CATALOG_ENTITIES.join(", ")}.`
      )
    );
  }
  if (typeof id !== "string" || id.trim() === "") {
    return errorResponse(new ValidationError("El ID del registro es obligatorio."));
  }
  if (id.length > 64) {
    return errorResponse(new ValidationError("El ID del registro es demasiado largo."));
  }
  return {
    entity,
    id,
    role: guard.role,
    actor: {
      id: guard.sub,
      name: guard.name || guard.sub,
      role: guard.role,
    },
  };
}

export async function PATCH(req: NextRequest, ctx: EntityContext) {
  const target = await resolveTarget(req, ctx);
  if (target instanceof NextResponse) return target;
  const { entity, id, role, actor } = target;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(new InvalidBodyError());
  }

  try {
    const admin = getSupabaseAdmin();
    const { data: beforeData } = await admin
      .from(entity)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    const updated = await updateEntity(entity, id, body, role);

    const { data: afterData } = await admin
      .from(entity)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    await recordAudit({
      actor,
      action: `${entity}_update`,
      entity,
      entity_id: id,
      module: entity,
      description: `Editó registro ${id} en ${entity}`,
      before_data: beforeData ?? body,
      after_data: afterData ?? body,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({
      ok: true,
      action: "update",
      entity,
      id: updated.id,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: NextRequest, ctx: EntityContext) {
  const target = await resolveTarget(req, ctx);
  if (target instanceof NextResponse) return target;
  const { entity, id, actor } = target;

  try {
    const admin = getSupabaseAdmin();
    const { data: beforeData } = await admin
      .from(entity)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    const removed = await deleteEntity(entity, id);

    await recordAudit({
      actor,
      action: `${entity}_delete`,
      entity,
      entity_id: id,
      module: entity,
      description: `Eliminó registro ${id} en ${entity}`,
      before_data: beforeData ?? null,
      after_data: null,
      ip: requestIp(req),
      user_agent: req.headers.get("user-agent"),
    });

    return NextResponse.json({
      ok: true,
      action: "delete",
      entity,
      id: removed.id,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
