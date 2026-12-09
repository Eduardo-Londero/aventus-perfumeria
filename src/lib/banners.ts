/**
 * Banners promocionales — lógica pura del CMS
 * ============================================
 * Módulo SIN I/O compartido por el servidor (tienda), el panel de
 * administración y el servicio de escritura: la lista blanca de tipos, el
 * control de vigencia por fechas y el estado que se muestra en el panel.
 *
 * Reglas de vigencia (fechas opcionales, formato `YYYY-MM-DD`):
 *   - `startDate` vacío → sin límite inferior;
 *   - `endDate` vacío   → sin límite superior;
 *   - sin ninguna fecha → el banner siempre está vigente mientras esté activo.
 * La comparación es de FECHAS en texto ISO (lexicográfica), no de instantes:
 * así no aparecen falsos negativos por zona horaria.
 */
import type { Banner } from "@/types/cms";

export const BANNER_TYPES = [
  "promotion",
  "discount",
  "collection",
  "season",
  "launch",
  "campaign",
] as const;

export type BannerType = (typeof BANNER_TYPES)[number];

export function isBannerType(value: unknown): value is BannerType {
  return (
    typeof value === "string" && (BANNER_TYPES as readonly string[]).includes(value)
  );
}

/** Etiqueta legible de cada tipo (para el select del panel). */
export const BANNER_TYPE_LABELS: Record<BannerType, string> = {
  promotion: "Promoción",
  discount: "Descuento",
  collection: "Colección",
  season: "Temporada",
  launch: "Lanzamiento",
  campaign: "Campaña",
};

/**
 * Explicación de cada tipo para la ayuda del formulario. El tipo es una
 * etiqueta organizativa: no cambia el comportamiento del banner.
 */
export const BANNER_TYPE_DESCRIPTIONS: Record<BannerType, string> = {
  promotion:
    "Banner destinado a comunicar una oferta comercial, beneficio especial o incentivo para que los clientes compren determinados productos.",
  discount:
    "Banner enfocado específicamente en comunicar una reducción de precio, porcentaje de descuento o rebaja sobre uno o varios productos.",
  collection:
    "Banner destinado a presentar un conjunto de productos relacionados entre sí, agrupados por estilo, categoría, temática o selección comercial.",
  season:
    "Banner pensado para comunicar productos, colecciones o propuestas asociadas a una época del año, como verano, invierno, primavera, otoño o fechas especiales.",
  launch:
    "Banner destinado a presentar productos nuevos, novedades o artículos que se incorporan recientemente al catálogo.",
  campaign:
    "Banner utilizado para comunicar una acción comercial, publicitaria o estratégica de la tienda, que puede incluir varios productos, categorías o promociones bajo una misma temática.",
};

// ============================================================
// Destinos del botón del banner
// ============================================================

export type BannerDestinationGroup =
  | "main"
  | "categories"
  | "brands"
  | "home";

export interface BannerDestination {
  /** Ruta que se guarda en `Banner.buttonLink`. */
  value: string;
  /** Nombre comprensible para quien administra la tienda. */
  label: string;
  group: BannerDestinationGroup;
}

export const BANNER_DESTINATION_GROUP_ORDER: BannerDestinationGroup[] = [
  "main",
  "categories",
  "brands",
  "home",
];

export const BANNER_DESTINATION_GROUP_LABELS: Record<
  BannerDestinationGroup,
  string
> = {
  main: "Páginas principales",
  categories: "Categorías y colecciones",
  brands: "Marcas",
  home: "Secciones del inicio",
};

/** Valor especial del `<select>` para habilitar una ruta personalizada. */
export const CUSTOM_BANNER_DESTINATION = "__custom__";

export interface BannerDestinationCategory {
  slug: string;
  name: string;
  isActive?: boolean;
  order?: number;
}

export interface BannerDestinationBrand {
  slug: string;
  name: string;
  isActive?: boolean;
  order?: number;
}

export interface BannerDestinationSection {
  type: string;
  isActive?: boolean;
  order?: number;
}

export interface BannerDestinationSources {
  categories?: BannerDestinationCategory[];
  brands?: BannerDestinationBrand[];
  sections?: BannerDestinationSection[];
}

/** Rutas fijas que existen de verdad en la tienda. */
const MAIN_DESTINATIONS: BannerDestination[] = [
  { value: "/", label: "Página principal", group: "main" },
  { value: "/perfumes", label: "Todos los productos", group: "main" },
  { value: "/ofertas", label: "Ofertas y promociones", group: "main" },
  { value: "/marcas", label: "Marcas", group: "main" },
  { value: "/nosotros", label: "Nosotros", group: "main" },
  { value: "/contacto", label: "Contacto", group: "main" },
  { value: "/faq", label: "Preguntas frecuentes", group: "main" },
  { value: "/favoritos", label: "Favoritos", group: "main" },
  { value: "/devoluciones", label: "Cambios y devoluciones", group: "main" },
  { value: "/terminos", label: "Términos y condiciones", group: "main" },
  { value: "/privacidad", label: "Política de privacidad", group: "main" },
  {
    value: "/arrepentimiento",
    label: "Botón de arrepentimiento",
    group: "main",
  },
];

/**
 * Anclas reales del home (ver `src/app/page.tsx`). Solo se ofrecen si la
 * sección está activa en el CMS: si está desactivada el home no la renderiza
 * y el ancla no existiría.
 */
const HOME_SECTION_DESTINATIONS: Record<
  string,
  { value: string; label: string }
> = {
  categories: { value: "/#categories", label: "Categorías" },
  featured: { value: "/#featured", label: "Productos destacados" },
  offers: { value: "/#offers", label: "Ofertas" },
  newArrivals: { value: "/#newArrivals", label: "Nuevos lanzamientos" },
  brands: { value: "/#brands", label: "Marcas" },
  about: { value: "/#about", label: "Sobre Aventus" },
  instagram: { value: "/#instagram", label: "Instagram" },
  contact: { value: "/#contact", label: "Contacto" },
};

function byOrderThenName(
  a: { order?: number; name?: string },
  b: { order?: number; name?: string }
): number {
  const order = (a.order ?? 0) - (b.order ?? 0);
  if (order !== 0) return order;
  return (a.name ?? "").localeCompare(b.name ?? "", "es");
}

/**
 * Construye los destinos del botón a partir de los datos REALES del CMS:
 * rutas fijas de la tienda + categorías, marcas y secciones del inicio
 * activas. Las rutas personalizadas no se incluyen acá: el panel ofrece una
 * opción aparte para conservarlas y editarlas.
 */
export function buildBannerDestinations(
  sources: BannerDestinationSources = {}
): BannerDestination[] {
  const seen = new Set<string>();
  const result: BannerDestination[] = [];

  const push = (destination: BannerDestination) => {
    if (!destination.value || seen.has(destination.value)) return;
    seen.add(destination.value);
    result.push(destination);
  };

  MAIN_DESTINATIONS.forEach(push);

  (sources.categories ?? [])
    .filter(
      (category) => category.isActive !== false && category.slug.trim() !== ""
    )
    .sort(byOrderThenName)
    .forEach((category) => {
      push({
        value: `/perfumes?categoria=${encodeURIComponent(category.slug)}`,
        label: category.name,
        group: "categories",
      });
    });

  (sources.brands ?? [])
    .filter((brand) => brand.isActive !== false && brand.slug.trim() !== "")
    .sort(byOrderThenName)
    .forEach((brand) => {
      push({
        value: `/marcas/${encodeURIComponent(brand.slug)}`,
        label: brand.name,
        group: "brands",
      });
    });

  (sources.sections ?? [])
    .filter((section) => section.isActive !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .forEach((section) => {
      const destination = HOME_SECTION_DESTINATIONS[section.type];
      if (destination) {
        push({ ...destination, group: "home" });
      }
    });

  return result;
}

/**
 * Un enlace interno del sitio empieza con "/" (incluye las anclas del home).
 * "//dominio" es externo (protocolo relativo), igual que http(s) o mailto.
 */
export function isInternalBannerLink(href: string): boolean {
  const value = href.trim();
  return value.startsWith("/") && !value.startsWith("//");
}

/** `YYYY-MM-DD` en hora local (para comparar contra los campos del banner). */
export function toDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** ¿El banner corresponde mostrar HOY? (activo + dentro del rango de fechas) */
export function isBannerActiveOn(banner: Banner, today: string = toDateKey()): boolean {
  if (!banner.isActive) return false;
  if (banner.startDate && today < banner.startDate) return false;
  if (banner.endDate && today > banner.endDate) return false;
  return true;
}

export type BannerStatus = "active" | "scheduled" | "expired" | "inactive";

/**
 * Estado para la etiqueta del panel. Sirve para que quien administra entienda
 * POR QUÉ un banner no aparece en la página (programado / vencido / inactivo).
 */
export function bannerStatus(
  banner: Banner,
  today: string = toDateKey()
): BannerStatus {
  if (!banner.isActive) return "inactive";
  if (banner.startDate && today < banner.startDate) return "scheduled";
  if (banner.endDate && today > banner.endDate) return "expired";
  return "active";
}

export const BANNER_STATUS_LABELS: Record<BannerStatus, string> = {
  active: "Vigente",
  scheduled: "Programado",
  expired: "Vencido",
  inactive: "Inactivo",
};

/** Los que la tienda debe mostrar hoy, en orden. */
export function selectVisibleBanners(
  banners: Banner[],
  today: string = toDateKey()
): Banner[] {
  return banners
    .filter((banner) => isBannerActiveOn(banner, today))
    .sort((a, b) => a.order - b.order);
}
