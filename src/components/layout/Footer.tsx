import Link from "next/link";
import { siteConfig, generateWhatsAppUrl } from "@/config/site";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

const shopLinks = [
  { href: "/perfumes", label: "Todos los perfumes" },
  { href: "/perfumes?categoria=hombre", label: "Perfumes de hombre" },
  { href: "/perfumes?categoria=mujer", label: "Perfumes de mujer" },
  { href: "/perfumes?categoria=unisex", label: "Perfumes unisex" },
  { href: "/ofertas", label: "Ofertas" },
];

const helpLinks = [
  { href: "/faq", label: "Preguntas frecuentes" },
  { href: "/contacto", label: "Contacto" },
  { href: "/terminos", label: "Términos y condiciones" },
  { href: "/privacidad", label: "Privacidad" },
  { href: "/devoluciones", label: "Cambios y devoluciones" },
  { href: "/arrepentimiento", label: "Botón de arrepentimiento" },
];

interface SiteConfiguration {
  storeName?: string;
  tagline?: string;
  description?: string;
}

interface ContactConfiguration {
  city?: string;
}

/** Lee configuración pública no sensible; `siteConfig` queda como respaldo inicial. */
async function readSiteConfiguration(): Promise<SiteConfiguration> {
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "page_content_configuracion")
      .maybeSingle();
    return data?.value && typeof data.value === "object" && !Array.isArray(data.value)
      ? (data.value as SiteConfiguration)
      : {};
  } catch {
    return {};
  }
}

async function readContactConfiguration(): Promise<ContactConfiguration> {
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from("store_settings")
      .select("value")
      .eq("key", "page_content_contacto")
      .maybeSingle();
    return data?.value && typeof data.value === "object" && !Array.isArray(data.value)
      ? (data.value as ContactConfiguration)
      : {};
  } catch {
    return {};
  }
}

/**
 * Footer completo con 4 columnas: Aventus, Tienda, Ayuda, Contacto.
 */
export default async function Footer() {
  const currentYear = 2026;
  const [stored, contact] = await Promise.all([readSiteConfiguration(), readContactConfiguration()]);
  const storeName = stored.storeName?.trim() || siteConfig.name;
  const tagline = stored.tagline?.trim() || siteConfig.tagline;
  const description = stored.description?.trim() || siteConfig.description;
  const city = contact.city?.trim() || siteConfig.store.city;

  return (
    <footer className="bg-charcoal-950 text-cream-50">
      <div className="container-aventus py-16 lg:py-20">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-12 lg:gap-8">
          {/* Columna 1: Aventus */}
          <div>
            <Link
              href="/"
              className="font-serif text-2xl tracking-tight text-cream-50 inline-block mb-4"
            >
              {storeName}
            </Link>
            <p className="text-xs tracking-wide uppercase text-gold-400 mb-3">{tagline}</p>
            <p className="text-sm text-cream-50/60 leading-relaxed mb-6">{description}</p>
            {/* Redes sociales */}
            <div className="flex items-center gap-4">
              {/* Instagram */}
              <a
                href={siteConfig.instagram.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                className="w-10 h-10 rounded-full border border-cream-50/20 flex items-center justify-center text-cream-50/60 hover:text-gold-400 hover:border-gold-400 transition-all duration-300"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
                </svg>
              </a>
              {/* WhatsApp */}
              <a
                href={generateWhatsAppUrl(siteConfig.whatsapp.message)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="WhatsApp"
                className="w-10 h-10 rounded-full border border-cream-50/20 flex items-center justify-center text-cream-50/60 hover:text-emerald-400 hover:border-emerald-400 transition-all duration-300"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                </svg>
              </a>
            </div>
          </div>

          {/* Columna 2: Tienda */}
          <div>
            <h3 className="text-xs font-semibold tracking-widest2 uppercase text-gold-400 mb-6">
              Tienda
            </h3>
            <ul className="space-y-3">
              {shopLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-cream-50/60 hover:text-cream-50 transition-colors duration-200"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Columna 3: Ayuda */}
          <div>
            <h3 className="text-xs font-semibold tracking-widest2 uppercase text-gold-400 mb-6">
              Ayuda
            </h3>
            <ul className="space-y-3">
              {helpLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-cream-50/60 hover:text-cream-50 transition-colors duration-200"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Columna 4: Contacto */}
          <div>
            <h3 className="text-xs font-semibold tracking-widest2 uppercase text-gold-400 mb-6">
              Contacto
            </h3>
            <ul className="space-y-4">
              {/* WhatsApp */}
              <li>
                <a
                  href={generateWhatsAppUrl(siteConfig.whatsapp.message)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 text-sm text-cream-50/60 hover:text-cream-50 transition-colors duration-200 group"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5"
                    fill="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                  </svg>
                  <span>
                    WhatsApp
                    <br />
                    <span className="text-cream-50/40">
                      {siteConfig.whatsapp.number}
                    </span>
                  </span>
                </a>
              </li>

              {/* Instagram */}
              <li>
                <a
                  href={siteConfig.instagram.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 text-sm text-cream-50/60 hover:text-cream-50 transition-colors duration-200"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-5 w-5 text-gold-400 flex-shrink-0 mt-0.5"
                    fill="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
                  </svg>
                  <span>
                    Instagram
                    <br />
                    <span className="text-cream-50/40">
                      {siteConfig.instagram.username}
                    </span>
                  </span>
                </a>
              </li>

              {/* Dirección */}
              <li className="flex items-start gap-3 text-sm text-cream-50/60">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5 text-gold-400 flex-shrink-0 mt-0.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
                <span>
                  {siteConfig.store.address}
                  <br />
                  <span className="text-cream-50/40">{city}</span>
                </span>
              </li>

              {/* Horarios */}
              <li className="flex items-start gap-3 text-sm text-cream-50/60">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5 text-gold-400 flex-shrink-0 mt-0.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                <div>
                  {siteConfig.store.hours.map((h) => (
                    <div key={h.days} className="flex justify-between gap-4">
                      <span className="text-cream-50/40">{h.days}</span>
                      <span>{h.hours}</span>
                    </div>
                  ))}
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Barra inferior con copyright */}
      <div className="border-t border-cream-50/10">
        <div className="container-aventus py-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-xs text-cream-50/40">
            &copy; {currentYear} {storeName}. Todos los derechos reservados.
          </p>
          <div className="flex items-center gap-6">
            <Link
              href="/faq"
              className="text-xs text-cream-50/40 hover:text-cream-50 transition-colors duration-200"
            >
              Preguntas frecuentes
            </Link>
            <Link
              href="/contacto"
              className="text-xs text-cream-50/40 hover:text-cream-50 transition-colors duration-200"
            >
              Contacto
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
