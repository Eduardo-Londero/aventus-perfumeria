import { NextRequest, NextResponse } from "next/server";
import { errorResponse, requireStaff } from "@/lib/server/adminGuard";
import { releaseUnreferencedMedia } from "@/lib/server/mediaService";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/media
 * =================
 * Solicita liberar URLs. El servidor verifica referencias antes de borrar
 * cualquier objeto; nunca confía en la lista enviada por el cliente.
 */
export async function DELETE(req: NextRequest) {
  const guard = await requireStaff(req);
  if (guard instanceof NextResponse) return guard;

  try {
    let body: unknown = null;
    try { body = await req.json(); } catch { body = null; }
    const urls =
      body && typeof body === "object" && Array.isArray((body as { urls?: unknown }).urls)
        ? ((body as { urls: unknown[] }).urls.filter((u): u is string => typeof u === "string"))
        : [];

    await releaseUnreferencedMedia(urls);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
