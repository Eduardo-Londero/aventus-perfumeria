"use client";

import { useState, useMemo, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import {
  filterProducts,
  sortProducts,
  getUniqueBrands,
  getUniqueSizes,
  getUniqueOlfactoryFamilies,
  getPriceRange,
} from "@/data/products";
import { FilterState, Gender, Product, SortOption } from "@/types";
import { formatPrice } from "@/config/site";
import SearchBar from "@/components/products/SearchBar";
import ProductGrid from "@/components/products/ProductGrid";

/**
 * Catálogo a mostrar: lo carga la Server Component (src/app/perfumes/page.tsx)
 * desde Supabase y llega como prop. Así el HTML prerenderizado ya trae los
 * productos REALES (SEO y primer pintado) sin esperar hidratación en el
 * navegador ni pisar la semilla.
 *
 * `genders` viene del mismo catálogo: el filtro guarda IDS (`Product.gender`
 * es "hombre"/"mujer"/"unisex") y de acá sale el rótulo a mostrar. Antes se
 * guardaban rótulos ("Masculino") y se comparaban contra ids: el filtro nunca
 * filtraba.
 */
interface PerfumesClientProps {
  products: Product[];
  genders: Gender[];
}

const baseFilters: FilterState = {
  search: "",
  categories: [],
  brands: [],
  priceRange: [0, 0],
  sizes: [],
  gender: [],
  olfactoryFamily: [],
  onlyOffers: false,
  onlyNew: false,
  onlyInStock: false,
  sortBy: "featured",
};

/** Filtros por defecto calculados sobre el catálogo que llegó del servidor. */
function buildInitialFilters(products: Product[]): FilterState {
  return { ...baseFilters, priceRange: getPriceRange(products) };
}

/**
 * Componentes estables, fuera de `PerfumesClient`.
 *
 * Definirlos dentro del render crearía tipos de componente nuevos en cada
 * actualización. React los remontaría, perdiendo scroll interno, estado y foco
 * de los controles al filtrar. Mantener sus identidades estables conserva el
 * DOM; el estado comercial sigue viviendo exclusivamente en `PerfumesClient`.
 */
function FilterSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="w-full border-b border-charcoal-100 pb-6 mb-6">
      <h3 className="text-sm font-medium tracking-widest uppercase text-charcoal-900 mb-4">
        {title}
      </h3>
      {children}
    </section>
  );
}

function CheckboxItem({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label
      className={`flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-sm px-1.5 py-2 transition-colors ${
        checked
          ? "bg-gold-50 text-charcoal-950"
          : "text-charcoal-600 hover:text-charcoal-900 hover:bg-cream-100"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="mt-0.5 h-4 w-4 shrink-0 border border-charcoal-300 rounded-sm accent-gold-600"
      />
      <span className="min-w-0 flex-1 break-words text-sm leading-snug transition-colors">
        {label}
      </span>
    </label>
  );
}

export default function PerfumesClient({
  products,
  genders,
}: PerfumesClientProps) {
  const searchParams = useSearchParams();
  // El parámetro canónico es "categoria". Se acepta "category" como alias legado
  // para que enlaces antiguos no fallen en silencio mostrando todo el catálogo.
  const categoriaParam =
    searchParams.get("categoria") || searchParams.get("category");

  const [filters, setFilters] = useState<FilterState>(() => ({
    ...buildInitialFilters(products),
    categories: categoriaParam ? [categoriaParam] : [],
  }));
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);

  const brands = useMemo(() => getUniqueBrands(products), [products]);
  const sizes = useMemo(() => getUniqueSizes(products), [products]);
  const olfactoryFamilies = useMemo(
    () => getUniqueOlfactoryFamilies(products),
    [products]
  );

  /**
   * Opciones del filtro de género: SOLO los ids que realmente aparecen en el
   * catálogo (para no mostrar casilleros que no devuelven nada), en el orden
   * del catálogo de géneros y con su nombre a mostrar. Si un id no está en el
   * catálogo se usa su propia capitalización.
   */
  const genderOptions = useMemo(() => {
    const present = Array.from(new Set(products.map((p) => p.gender)));
    const index = new Map(genders.map((g) => [g.id, g] as const));
    const known = (id: string) => {
      const i = genders.findIndex((g) => g.id === id);
      return i === -1 ? genders.length : i;
    };

    return present
      .sort((a, b) => known(a) - known(b))
      .map((id) => {
        const gender = index.get(id);
        return {
          id,
          label:
            gender?.name ?? id.charAt(0).toUpperCase() + id.slice(1),
        };
      });
  }, [products, genders]);

  const [minPrice, maxPrice] = useMemo(
    () => getPriceRange(products),
    [products]
  );

  const filteredProducts = useMemo(() => {
    let result = filterProducts(
      {
        categories: filters.categories,
        brands: filters.brands,
        genders: filters.gender,
        sizes: filters.sizes,
        olfactoryFamilies: filters.olfactoryFamily,
        onlyOffers: filters.onlyOffers,
        onlyNew: filters.onlyNew,
        onlyInStock: filters.onlyInStock,
        priceRange: filters.priceRange,
      },
      products
    );

    if (filters.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.olfactoryFamily.toLowerCase().includes(q)
      );
    }

    return sortProducts(result, filters.sortBy);
  }, [filters, products]);

  const updateFilter = useCallback(
    <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const toggleArrayFilter = useCallback(
    <K extends "categories" | "brands" | "sizes" | "gender" | "olfactoryFamily">(
      key: K,
      value: string
    ) => {
      setFilters((prev) => {
        const arr = prev[key] as string[];
        const newArr = arr.includes(value)
          ? arr.filter((v) => v !== value)
          : [...arr, value];
        return { ...prev, [key]: newArr };
      });
    },
    []
  );

  const resetFilters = useCallback(() => {
    setFilters(buildInitialFilters(products));
  }, [products]);

  const activeFiltersCount =
    filters.categories.length +
    filters.brands.length +
    filters.sizes.length +
    filters.gender.length +
    filters.olfactoryFamily.length +
    (filters.onlyOffers ? 1 : 0) +
    (filters.onlyNew ? 1 : 0) +
    (filters.onlyInStock ? 1 : 0);

  const hasSearchFilter = filters.search.trim().length > 0;
  const hasPriceFilter =
    filters.priceRange[0] !== minPrice || filters.priceRange[1] !== maxPrice;
  const hasAnyFilters =
    activeFiltersCount > 0 || hasSearchFilter || hasPriceFilter;

  const sortOptions: { value: SortOption; label: string }[] = [
    { value: "featured", label: "Destacados" },
    { value: "best-sellers", label: "Más vendidos" },
    { value: "price-asc", label: "Precio: menor a mayor" },
    { value: "price-desc", label: "Precio: mayor a menor" },
    { value: "newest", label: "Más recientes" },
  ];

  const FiltersContent = (
    <div className="w-full min-w-0">
      {/* Search */}
      <FilterSection title="Buscar">
        <SearchBar
          value={filters.search}
          onSearch={(q) => updateFilter("search", q)}
          placeholder="Buscar perfumes..."
        />
      </FilterSection>

      {/* Categories */}
      <FilterSection title="Categoría">
        {["hombre", "mujer", "unisex"].map((cat) => (
          <CheckboxItem
            key={cat}
            label={cat.charAt(0).toUpperCase() + cat.slice(1)}
            checked={filters.categories.includes(cat)}
            onChange={() => toggleArrayFilter("categories", cat)}
          />
        ))}
      </FilterSection>

      {/* Gender — el valor es el ID del género ("hombre"), que es lo que
          compara filterProducts contra Product.gender. */}
      <FilterSection title="Género">
        {genderOptions.map((g) => (
          <CheckboxItem
            key={g.id}
            label={g.label}
            checked={filters.gender.includes(g.id)}
            onChange={() => toggleArrayFilter("gender", g.id)}
          />
        ))}
      </FilterSection>

      {/* Brands */}
      <FilterSection title="Marca">
        {brands.map((brand) => (
          <CheckboxItem
            key={brand}
            label={brand}
            checked={filters.brands.includes(brand)}
            onChange={() => toggleArrayFilter("brands", brand)}
          />
        ))}
      </FilterSection>

      {/* Price Range */}
      <FilterSection title="Precio">
        <div className="space-y-4">
          <div className="flex items-center justify-between text-sm text-charcoal-600">
            <span>{formatPrice(filters.priceRange[0])}</span>
            <span>{formatPrice(filters.priceRange[1])}</span>
          </div>
          <input
            type="range"
            min={minPrice}
            max={maxPrice}
            step={5000}
            value={filters.priceRange[1]}
            onChange={(e) =>
              updateFilter("priceRange", [
                filters.priceRange[0],
                Number(e.target.value),
              ])
            }
            className="w-full accent-gold-600"
          />
        </div>
      </FilterSection>

      {/* Sizes */}
      <FilterSection title="Tamaño">
        {sizes.map((size) => (
          <CheckboxItem
            key={size}
            label={size}
            checked={filters.sizes.includes(size)}
            onChange={() => toggleArrayFilter("sizes", size)}
          />
        ))}
      </FilterSection>

      {/* Olfactory Family */}
      <FilterSection title="Familia olfativa">
        {olfactoryFamilies.map((family) => (
          <CheckboxItem
            key={family}
            label={family}
            checked={filters.olfactoryFamily.includes(family)}
            onChange={() => toggleArrayFilter("olfactoryFamily", family)}
          />
        ))}
      </FilterSection>

      {/* Toggles */}
      <FilterSection title="Opciones">
        <CheckboxItem
          label="Solo ofertas"
          checked={filters.onlyOffers}
          onChange={() => updateFilter("onlyOffers", !filters.onlyOffers)}
        />
        <CheckboxItem
          label="Solo nuevos"
          checked={filters.onlyNew}
          onChange={() => updateFilter("onlyNew", !filters.onlyNew)}
        />
        <CheckboxItem
          label="Solo en stock"
          checked={filters.onlyInStock}
          onChange={() => updateFilter("onlyInStock", !filters.onlyInStock)}
        />
      </FilterSection>

      {/* Reset */}
      {hasAnyFilters && (
        <button
          type="button"
          onClick={resetFilters}
          className="w-full rounded-sm border border-charcoal-200 px-4 py-3 text-sm font-medium tracking-wide text-charcoal-600 transition-all hover:border-charcoal-900 hover:text-charcoal-900"
        >
          Limpiar filtros
          {activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ""}
        </button>
      )}
    </div>
  );

  return (
    <div className="bg-cream-50 min-h-screen">
      {/* Header */}
      <div className="bg-charcoal-950 text-cream-50 py-16">
        <div className="container-aventus">
          <p className="text-xs tracking-widest2 uppercase text-gold-400 mb-3">
            Catálogo
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl mb-4">Perfumes</h1>
          <p className="text-cream-50/70 max-w-2xl">
            Explorá nuestra colección completa de fragancias originales.
            Encontrá tu próximo perfume entre las mejores marcas del mundo.
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-[100rem] px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-8 lg:flex-row">
          {/* Sidebar Filters (Desktop) - Independent scroll */}
          <aside className="hidden w-[22rem] flex-shrink-0 lg:block">
            <div className="sticky top-28 max-h-[calc(100vh-8rem)] overflow-y-auto pr-3 scrollbar-thin">
              {FiltersContent}
            </div>
          </aside>

          {/* Main Content - Independent scroll */}
          <div className="flex-1 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto lg:pr-2 lg:scrollbar-thin">
            {/* Toolbar */}
            <div className="mb-8 flex w-full flex-col items-stretch justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 items-center gap-4">
                {/* Mobile filter button */}
                <button
                  type="button"
                  onClick={() => setIsMobileFiltersOpen(true)}
                  className="flex shrink-0 items-center gap-2 border border-charcoal-200 px-4 py-2.5 text-sm font-medium text-charcoal-700 transition-colors hover:border-charcoal-900 lg:hidden"
                >
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.5}
                      d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                    />
                  </svg>
                  Filtros
                  {activeFiltersCount > 0 && (
                    <span className="w-5 h-5 bg-gold-600 text-white text-xs rounded-full flex items-center justify-center">
                      {activeFiltersCount}
                    </span>
                  )}
                </button>

                <p className="text-sm text-charcoal-600">
                  <span className="font-medium text-charcoal-900">
                    {filteredProducts.length}
                  </span>{" "}
                  {filteredProducts.length === 1 ? "producto" : "productos"}
                </p>
              </div>

              {/* Sort */}
              <div className="flex w-full min-w-0 items-center gap-3 sm:w-auto">
                <label className="shrink-0 text-sm text-charcoal-600">
                  Ordenar:
                </label>
                <select
                  value={filters.sortBy}
                  onChange={(e) =>
                    updateFilter("sortBy", e.target.value as SortOption)
                  }
                  className="w-full min-w-[14rem] max-w-full border border-charcoal-200 bg-white px-3 py-2.5 text-sm text-charcoal-900 focus:outline-none focus:border-gold-500 sm:w-[15rem]"
                >
                  {sortOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Mobile Filters Modal */}
            {isMobileFiltersOpen && (
              <div className="fixed inset-0 z-[80] lg:hidden">
                <div
                  className="absolute inset-0 bg-charcoal-950/50"
                  onClick={() => setIsMobileFiltersOpen(false)}
                />
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Filtros"
                  className="absolute bottom-0 left-0 top-0 w-[min(100%,32rem)] overflow-y-auto bg-cream-50 p-4 overscroll-contain sm:p-6"
                >
                  <div className="mb-6 flex items-center justify-between">
                    <h2 className="font-serif text-xl">Filtros</h2>
                    <button
                      type="button"
                      onClick={() => setIsMobileFiltersOpen(false)}
                      aria-label="Cerrar filtros"
                      className="p-2 text-charcoal-600"
                    >
                      <svg
                        className="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={1.5}
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                    </button>
                  </div>
                  {FiltersContent}
                  <button
                    onClick={() => setIsMobileFiltersOpen(false)}
                    className="w-full btn-primary mt-6"
                  >
                    Ver {filteredProducts.length} productos
                  </button>
                </div>
              </div>
            )}

            {/* Products Grid */}
            {filteredProducts.length > 0 ? (
              <ProductGrid products={filteredProducts} columns={3} />
            ) : (
              <div className="text-center py-20">
                <svg
                  className="w-16 h-16 text-charcoal-200 mx-auto mb-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1}
                    d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                <h3 className="font-serif text-2xl text-charcoal-900 mb-2">
                  No se encontraron productos
                </h3>
                <p className="text-charcoal-500 mb-6">
                  Probá ajustando los filtros o buscando algo diferente.
                </p>
                <button onClick={resetFilters} className="btn-secondary">
                  Limpiar filtros
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
