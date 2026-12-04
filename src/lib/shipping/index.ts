import { andreaniProvider } from "./andreani";
import type { ShippingAddress, PackageInfo, ShippingQuote, ShippingQuoteResult } from "./types";

export * from "./types";
export * from "./config";

// Correo Argentino fue eliminado: el único transportista es Andreani.
// `retiro_local` no es un `ShippingProvider`; es una opción de entrega del
// checkout y su flag vive en `shipping_settings`.
export const shippingProviders = [andreaniProvider];

export function getShippingProviderStatus() {
  return shippingProviders.map((p) => ({
    id: p.id,
    name: p.name,
    configured: p.isConfigured(),
  }));
}

export async function getShippingQuotes(
  address: ShippingAddress,
  pkg: PackageInfo
): Promise<{ quotes: ShippingQuote[]; results: ShippingQuoteResult[] }> {
  const results = await Promise.all(shippingProviders.map((p) => p.getQuotes(address, pkg)));
  const quotes = results.flatMap((r) => r.quotes);
  return { quotes, results };
}
