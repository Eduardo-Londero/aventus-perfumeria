import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

const BUCKET = "imagenes";

function storagePathFromPublicUrl(url: string): string | null {
  // Supabase pública: /storage/v1/object/public/imagenes/<path>
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const raw = url.slice(idx + marker.length).split("?")[0].split("#")[0];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function uniqueUrls(urls: Array<string | null | undefined>): string[] {
  return Array.from(new Set(urls.filter((u): u is string => typeof u === "string" && u.trim() !== "")));
}

/**
 * Si `urls` contiene archivos propios que ya no tienen ninguna referencia,
 * borra el objeto de Storage y su fila `media_assets`. Nunca toca URLs externas
 * ni archivos que sigan siendo referenciados.
 */
export async function releaseUnreferencedMedia(
  urls: Array<string | null | undefined>
): Promise<void> {
  const targets = uniqueUrls(urls);
  if (targets.length === 0) return;

  const admin = getSupabaseAdmin();

  for (const url of targets) {
    const storagePath = storagePathFromPublicUrl(url);
    if (!storagePath) continue; // URL externa o no de nuestro bucket

    const { data: inUse, error } = await admin.rpc("media_url_in_use", { p_url: url });
    if (error) {
      if (typeof console !== "undefined") console.error("[media] no se pudo verificar referencias:", error.message);
      continue; // ante error no se borra
    }
    if (inUse === true) continue;

    // Borrar objeto de Storage. Si no existe, no se considera fatal.
    const removal = await admin.storage.from(BUCKET).remove([storagePath]);
    if (removal.error && typeof console !== "undefined") {
      console.error("[media] no se pudo borrar objeto:", removal.error.message);
    }

    await admin.from("media_assets").delete().eq("storage_path", storagePath);
    await admin.from("media_assets").delete().eq("public_url", url);
  }
}
