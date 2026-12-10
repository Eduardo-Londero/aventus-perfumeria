"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";

interface ImageGalleryFieldProps {
  label?: string;
  value: string[];
  onChange: (value: string[]) => void;
  maxWidth?: number;
  recommended?: { width: number; height: number };
  hint?: string;
  maxItems?: number;
}

/**
 * Galería múltiple real para el panel:
 *  - subida múltiple;
 *  - agregar URL externa (no consume cupo propio);
 *  - quitar;
 *  - reordenar con controles explícitos;
 *  - la primera imagen es la principal.
 * Los duplicados exactos no se agregan para no confundir; el cupo se verifica
 * también en `/api/upload`, no solo aquí.
 */
export default function ImageGalleryField({
  label = "Fotografías",
  value,
  onChange,
  maxWidth = 1200,
  recommended,
  hint,
  maxItems = 20,
}: ImageGalleryFieldProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sessionUploadedUrls = useRef<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState("");

  const images = Array.isArray(value) ? value.filter(Boolean) : [];

  // Si se sube, se quita y/o se cancela sin guardar, liberar al salir.
  // `/api/media` vuelve a verificar referencias, así nunca borra una imagen
  // que haya quedado realmente vinculada.
  useEffect(() => {
    const sessionUploadedRef = sessionUploadedUrls;
    return () => {
      const uploaded = sessionUploadedRef.current;
      if (uploaded.length === 0) return;
      void fetch("/api/media", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls: uploaded }),
      }).catch(() => undefined);
    };
  }, []);

  const removeAt = (index: number) => {
    onChange(images.filter((_, i) => i !== index));
    // La limpieza de Storage ocurre al GUARDAR, no al cancelar. El servidor
    // comprueba si otra entidad sigue referenciando la misma URL.
  };

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const appendUrls = (urls: string[]) => {
    const seen = new Set(images);
    const additions = urls.filter((u) => u && !seen.has(u));
    if (additions.length === 0) {
      setNotice("Esa imagen ya está en la galería.");
      return;
    }
    const available = Math.max(0, maxItems - images.length);
    const accepted = additions.slice(0, available);
    if (accepted.length < additions.length) setNotice(`Máximo ${maxItems} imágenes por producto.`);
    else setNotice(null);
    onChange([...images, ...accepted]);
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setError(null);
    setUploading(true);
    const uploadedUrls: string[] = [];
    try {
      for (const file of files) {
        if (images.length + uploadedUrls.length >= maxItems) break;
        const body = new FormData();
        body.append("file", file);
        body.append("maxWidth", String(maxWidth));
        if (recommended) body.append("aspectRatio", `${recommended.width}:${recommended.height}`);

        const res = await fetch("/api/upload", { method: "POST", body });
        const data = (await res.json()) as { ok?: boolean; url?: string; message?: string };
        if (!res.ok || !data.ok || !data.url) {
          throw new Error(data.message || `No se pudo subir ${file.name}`);
        }
        uploadedUrls.push(data.url);
        sessionUploadedUrls.current.push(data.url);
      }
      appendUrls(uploadedUrls);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al subir imagen");
      // Si alguna se subió antes del error, no se pierde; se agrega lo que
      // se alcanzó a confirmar en `media_assets`.
      if (uploadedUrls.length > 0) appendUrls(uploadedUrls);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <label className="block text-sm font-medium text-gray-700">{label}</label>
        <span className="text-xs text-gray-500">{images.length}/{maxItems}</span>
      </div>

      <div className="flex flex-wrap gap-3">
        {images.map((url, index) => (
          <div key={`${url}-${index}`} className="relative w-28">
            <div className="relative w-28 h-28 bg-gray-100 border border-gray-200 rounded-lg overflow-hidden">
              <Image src={url} alt={`Imagen ${index + 1}`} fill sizes="112px" className="object-cover" />
              {index === 0 && (
                <span className="absolute top-1 left-1 px-2 py-0.5 text-[10px] rounded bg-gold-600 text-white">Principal</span>
              )}
            </div>
            <div className="mt-1 grid grid-cols-3 gap-1 text-xs">
              <button type="button" onClick={() => move(index, -1)} disabled={index === 0} className="px-2 py-1 border rounded disabled:opacity-30" aria-label="Mover antes">←</button>
              <button type="button" onClick={() => removeAt(index)} className="px-2 py-1 border rounded text-red-600" aria-label="Quitar">×</button>
              <button type="button" onClick={() => move(index, 1)} disabled={index === images.length - 1} className="px-2 py-1 border rounded disabled:opacity-30" aria-label="Mover después">→</button>
            </div>
          </div>
        ))}
        {images.length === 0 && (
          <div className="w-28 h-28 border border-dashed rounded-lg flex items-center justify-center text-xs text-gray-400">Sin imagen</div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || images.length >= maxItems}
          className="px-4 py-2 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg disabled:opacity-50"
        >
          {uploading ? "Subiendo..." : "Subir fotos"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif"
          onChange={handleFiles}
          className="hidden"
        />
      </div>

      <div className="flex gap-2 max-w-xl">
        <input
          type="url"
          value={externalUrl}
          onChange={(e) => setExternalUrl(e.target.value)}
          placeholder="Agregar URL externa..."
          className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm"
        />
        <button
          type="button"
          onClick={() => { appendUrls([externalUrl.trim()]); setExternalUrl(""); }}
          disabled={!externalUrl.trim() || images.length >= maxItems}
          className="px-3 py-2 border rounded-lg text-sm disabled:opacity-50"
        >
          Agregar
        </button>
      </div>

      {error && <p className="text-xs text-red-500">{error}</p>}
      {notice && <p className="text-xs text-amber-600">{notice}</p>}
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
      <p className="text-xs text-gray-400">
        JPG/PNG/HEIC hasta 10 MB por foto. Las subidas se optimizan; las URLs externas se guardan pero no consumen cupo propio.
      </p>
    </div>
  );
}
