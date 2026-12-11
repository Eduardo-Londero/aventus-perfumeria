"use client";

import { useState, useCallback } from "react";

interface SearchBarProps {
  onSearch: (query: string) => void;
  /** Valor controlado. Si se omite, conserva el estado interno heredado. */
  value?: string;
  placeholder?: string;
  className?: string;
}

export default function SearchBar({
  onSearch,
  value,
  placeholder = "Buscar perfumes, marcas, notas...",
  className = "",
}: SearchBarProps) {
  const [internalQuery, setInternalQuery] = useState("");
  const query = value ?? internalQuery;

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextValue = e.target.value;
      if (value === undefined) setInternalQuery(nextValue);
      onSearch(nextValue);
    },
    [onSearch, value]
  );

  const handleClear = useCallback(() => {
    if (value === undefined) setInternalQuery("");
    onSearch("");
  }, [onSearch, value]);

  return (
    <div className={`relative ${className}`}>
      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
        <svg
          className="w-5 h-5 text-charcoal-400"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.5}
            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
      </div>
      <input
        type="text"
        value={query}
        onChange={handleChange}
        placeholder={placeholder}
        className="w-full min-w-0 pl-12 pr-10 py-3.5 bg-white border border-charcoal-200 text-charcoal-900 placeholder-charcoal-400 focus:outline-none focus:border-gold-500 transition-colors duration-200"
      />
      {query && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Limpiar búsqueda"
          className="absolute inset-y-0 right-0 pr-4 flex items-center text-charcoal-400 hover:text-charcoal-600 transition-colors"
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
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
