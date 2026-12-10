/**
 * Reemplazo del CMS del home (Fase D)
 * ===================================
 * `PUT /api/data/home_sections` recibe la lista COMPLETA de secciones que el
 * panel acaba de guardar y la deja exactamente así en la base (validar todo →
 * upsert → borrar lo que sobra). Esa mecánica vive en
 * `collectionReplaceService.ts`, compartida con el CMS de banners; acá sólo
 * se declaran los parámetros propios de este CMS (tabla, tope y mensajes).
 *
 * ¿Por qué un reemplazo de colección y no POST/PATCH/DELETE por fila (como el
 * catálogo)? Porque la sección NO es una fila independiente: su valor es el
 * conjunto (orden + activación). Reemplazar de a una produce estados
 * intermedios visibles y, en la primera guarda, PATCH sobre filas que todavía
 * no existen en la base (404). Acá la operación es una sola ida y vuelta.
 */

import { homeSectionToRow } from "@/lib/server/catalogWriteService";
import { replaceCollectionRows } from "@/lib/server/collectionReplaceService";
import { releaseUnreferencedMedia } from "@/lib/server/mediaService";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import type { HomeSectionRow } from "@/lib/homeSectionsMigration";

/** Tope generoso: el home tiene 10 secciones conocidas. */
const MAX_SECTIONS = 50;

/** `PUT /api/data/home_sections` — deja la colección exactamente como viene. */
export async function replaceHomeSections(
  body: unknown
): Promise<{ count: number }> {
  // Conservar referencias anteriores para liberar archivos que ya no se usan.
  const previousImages: string[] = [];
  try {
    const { data } = await getSupabaseAdmin().from("home_sections").select("content");
    const collect = (value: unknown): void => {
      if (typeof value === "string") {
        if (value.includes("/storage/v1/object/public/")) previousImages.push(value);
      } else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === "object") Object.values(value as object).forEach(collect);
    };
    (data ?? []).forEach((row: { content?: unknown }) => collect(row.content));
  } catch {
    // Si no se pueden leer anteriores no se arriesga borrar nada.
  }

  const result = await replaceCollectionRows<HomeSectionRow>(body, {
    table: "home_sections",
    noun: "secciones del home",
    listField: "sections",
    maxItems: MAX_SECTIONS,
    mapRow: homeSectionToRow,
    describeDuplicate: (id) =>
      `La sección "${id}" aparece más de una vez en la lista.`,
  });

  if (previousImages.length > 0) await releaseUnreferencedMedia(previousImages);
  return result;
}
