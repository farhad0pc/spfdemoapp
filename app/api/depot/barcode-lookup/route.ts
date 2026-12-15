import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/authSession';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const USER_AGENT = 'CaesarCentralHub/3.1.6';
const PROVIDER_TIMEOUT_MS = 3500;

export interface PublicBarcodeMatch {
  found: boolean;
  source?: string;
  barcode: string;
  title?: string;
  brand?: string;
  categoryHint?: string;
  specification?: string;
  imageUrl?: string;
  gs1CountryCode?: string | null;
  isTurkishGs1: boolean;
}

export interface BarcodeLookupResult {
  foundInCatalog: boolean;
  found: boolean;
  name?: string;
  brand?: string;
  specification?: string;
  source?: string;
  gs1CountryCode?: string | null;
  isTurkishGs1: boolean;
  skippedReason?: 'URL_OR_NON_GTIN';
  catalogItem?: Record<string, unknown> | null;
  publicMatch: PublicBarcodeMatch;
}

interface UpcItemDbItem {
  title?: string;
  brand?: string;
  description?: string;
  dimension?: string;
  weight?: string;
  category?: string;
  images?: string[];
}

interface OpenFactsResponse {
  status?: number;
  product?: {
    product_name?: string;
    product_name_en?: string;
    product_name_tr?: string;
    brands?: string;
    generic_name?: string;
    quantity?: string;
    categories?: string;
    image_front_url?: string;
    image_url?: string;
  };
}

interface BarcodeLookupApiProduct {
  title?: string;
  product_name?: string;
  brand?: string;
  manufacturer?: string;
  category?: string;
  description?: string;
  images?: string[];
}

interface EanSearchItem {
  ean?: string;
  name?: string;
  categoryName?: string;
  issuingCountry?: string;
}

/**
 * Normalizes a scanned barcode while preserving leading zeros and strictly
 * rejecting URLs, domains, and non-GTIN free text.
 */
function normalizeGtinCode(rawCode: string): string | null {
  const trimmed = rawCode.trim();
  if (!trimmed || trimmed.length > 48) return null;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('www.') ||
    lower.includes('://') ||
    /\.[a-z]{2,}(\/|$)/i.test(trimmed)
  ) {
    return null;
  }

  // Strip common visual separator hyphens/spaces only if the remaining payload is purely digits
  const digitsOnly = trimmed.replace(/[\s-]+/g, '');
  if (/^\d+$/.test(digitsOnly)) {
    if (
      digitsOnly.length === 8 ||
      digitsOnly.length === 12 ||
      digitsOnly.length === 13 ||
      digitsOnly.length === 14
    ) {
      return digitsOnly;
    }
    return null;
  }

  return null;
}

/**
 * Resolves GS1 country prefix metadata from normalized GTIN-8/12/13/14.
 * Specifically flags 868 and 869 as GS1 Turkey (`TR`).
 */
function resolveGs1Metadata(gtin: string): {
  gs1CountryCode: string | null;
  isTurkishGs1: boolean;
} {
  // For ITF-14 (14 digits), strip leading packaging indicator digit to inspect EAN-13 prefix
  const ean13 =
    gtin.length === 14
      ? gtin.slice(1)
      : gtin.length === 12
        ? `0${gtin}`
        : gtin;

  if (ean13.length < 13) {
    return { gs1CountryCode: null, isTurkishGs1: false };
  }

  const p3 = Number(ean13.slice(0, 3));
  if (p3 === 868 || p3 === 869) {
    return { gs1CountryCode: 'TR', isTurkishGs1: true };
  }
  if (p3 >= 0 && p3 <= 139) {
    return { gs1CountryCode: 'US/CA', isTurkishGs1: false };
  }
  if (p3 >= 300 && p3 <= 379) {
    return { gs1CountryCode: 'FR', isTurkishGs1: false };
  }
  if (p3 >= 400 && p3 <= 440) {
    return { gs1CountryCode: 'DE', isTurkishGs1: false };
  }
  if (p3 >= 500 && p3 <= 509) {
    return { gs1CountryCode: 'GB', isTurkishGs1: false };
  }
  if (p3 === 529) {
    return { gs1CountryCode: 'CY', isTurkishGs1: false };
  }
  if (p3 === 520 || p3 === 521) {
    return { gs1CountryCode: 'GR', isTurkishGs1: false };
  }
  if (p3 >= 690 && p3 <= 699) {
    return { gs1CountryCode: 'CN', isTurkishGs1: false };
  }
  if (p3 >= 800 && p3 <= 839) {
    return { gs1CountryCode: 'IT', isTurkishGs1: false };
  }
  if (p3 >= 840 && p3 <= 849) {
    return { gs1CountryCode: 'ES', isTurkishGs1: false };
  }

  return { gs1CountryCode: null, isTurkishGs1: false };
}

interface ProviderHit {
  source: string;
  title?: string;
  brand?: string;
  categoryHint?: string;
  specification?: string;
  imageUrl?: string;
}

async function queryOpenFacts(
  host: 'world.openproductsfacts.org' | 'world.openfoodfacts.org',
  sourceLabel: string,
  code: string
): Promise<ProviderHit | null> {
  const res = await fetch(
    `https://${host}/api/v2/product/${encodeURIComponent(code)}.json`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as OpenFactsResponse;
  const prod = data.product;
  const resolvedTitle =
    prod?.product_name_tr || prod?.product_name_en || prod?.product_name;
  if (data.status !== 1 || !prod || (!resolvedTitle && !prod.brands)) {
    return null;
  }

  const specParts = [prod.generic_name, prod.quantity, prod.categories]
    .map((s) => (s ? s.trim() : ''))
    .filter(Boolean);

  return {
    source: sourceLabel,
    title: resolvedTitle?.trim() || undefined,
    brand: prod.brands?.trim() || undefined,
    categoryHint: prod.categories?.split(',')[0]?.trim() || undefined,
    specification: specParts.join(' • ').slice(0, 240) || undefined,
    imageUrl: prod.image_front_url || prod.image_url || undefined,
  };
}

async function queryUpcItemDb(code: string): Promise<ProviderHit | null> {
  const res = await fetch(
    `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(code)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { items?: UpcItemDbItem[] };
  const first = data.items?.[0];
  if (!first || (!first.title && !first.brand)) return null;

  const specParts = [
    first.description,
    first.dimension,
    first.weight,
    first.category,
  ]
    .map((s) => (s ? s.trim() : ''))
    .filter(Boolean);

  return {
    source: 'UPCitemdb',
    title: first.title?.trim() || undefined,
    brand: first.brand?.trim() || undefined,
    categoryHint: first.category?.trim() || undefined,
    specification: specParts.join(' • ').slice(0, 240) || undefined,
    imageUrl: first.images?.[0] || undefined,
  };
}

async function queryBarcodeLookupCom(
  code: string,
  apiKey: string
): Promise<ProviderHit | null> {
  const res = await fetch(
    `https://api.barcodelookup.com/v3/products?barcode=${encodeURIComponent(
      code
    )}&formatted=y&key=${encodeURIComponent(apiKey)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { products?: BarcodeLookupApiProduct[] };
  const first = data.products?.[0];
  const title = first?.title || first?.product_name;
  if (!first || (!title && !first.brand)) return null;

  const specParts = [first.description, first.category]
    .map((s) => (s ? s.trim() : ''))
    .filter(Boolean);

  return {
    source: 'BarcodeLookup',
    title: title?.trim() || undefined,
    brand: (first.brand || first.manufacturer)?.trim() || undefined,
    categoryHint: first.category?.trim() || undefined,
    specification: specParts.join(' • ').slice(0, 240) || undefined,
    imageUrl: first.images?.[0] || undefined,
  };
}

async function queryEanSearch(
  code: string,
  token: string
): Promise<ProviderHit | null> {
  const res = await fetch(
    `https://api.ean-search.org/api?token=${encodeURIComponent(
      token
    )}&op=barcode-lookup&ean=${encodeURIComponent(code)}&format=json`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as EanSearchItem[];
  const first = Array.isArray(data) ? data[0] : null;
  if (!first || !first.name) return null;

  return {
    source: 'EAN-Search',
    title: first.name.trim(),
    categoryHint: first.categoryName?.trim() || undefined,
    specification: first.categoryName?.trim() || undefined,
  };
}

/**
 * Read-only Inventory-First + Multi-Provider Public Barcode Lookup API.
 * Enforces in-handler authentication and NEVER mutates Supabase tables.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      {
        error: 'Authentication required. / Oturum doğrulanamadı.',
        error_en: 'Authentication required.',
        error_tr: 'Oturum doğrulanamadı.',
      },
      { status: 401 }
    );
  }

  const rawCode = request.nextUrl.searchParams.get('code') || '';
  const trimmedCode = rawCode.trim();
  const normalizedGtin = normalizeGtinCode(trimmedCode);

  if (!normalizedGtin) {
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: false,
      isTurkishGs1: false,
      gs1CountryCode: null,
      skippedReason: 'URL_OR_NON_GTIN',
      publicMatch: {
        found: false,
        barcode: trimmedCode,
        gs1CountryCode: null,
        isTurkishGs1: false,
      },
    });
  }

  const { gs1CountryCode, isTurkishGs1 } = resolveGs1Metadata(normalizedGtin);

  // 1. Inventory-First Check (public.inventory_catalog)
  try {
    const { data: catalogMatch } = await supabaseAdmin
      .from('inventory_catalog')
      .select('*')
      .or(
        `barcode_ean.eq.${normalizedGtin},legacy_code.ilike.${normalizedGtin},manufacturer_article.ilike.${normalizedGtin}`
      )
      .limit(1)
      .maybeSingle();

    if (catalogMatch) {
      return NextResponse.json<BarcodeLookupResult>({
        foundInCatalog: true,
        found: false,
        gs1CountryCode,
        isTurkishGs1,
        catalogItem: catalogMatch as Record<string, unknown>,
        publicMatch: {
          found: false,
          barcode: normalizedGtin,
          gs1CountryCode,
          isTurkishGs1,
        },
      });
    }
  } catch {
    // Non-fatal: fall through to public directory waterfall
  }

  // 2. Concurrent Priority Waterfall across Public Providers (3.5s per-provider timeout)
  const providerPromises: Array<Promise<ProviderHit | null>> = [];

  const barcodeLookupApiKey = process.env.BARCODE_LOOKUP_API_KEY?.trim();
  if (barcodeLookupApiKey) {
    providerPromises.push(
      queryBarcodeLookupCom(normalizedGtin, barcodeLookupApiKey)
    );
  }

  const eanSearchToken = process.env.EAN_SEARCH_TOKEN?.trim();
  if (eanSearchToken) {
    providerPromises.push(queryEanSearch(normalizedGtin, eanSearchToken));
  }

  providerPromises.push(
    queryOpenFacts(
      'world.openproductsfacts.org',
      'Open Products Facts',
      normalizedGtin
    ),
    queryOpenFacts(
      'world.openfoodfacts.org',
      'Open Food Facts',
      normalizedGtin
    ),
    queryUpcItemDb(normalizedGtin)
  );

  const settled = await Promise.allSettled(providerPromises);

  let bestHit: ProviderHit | null = null;
  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value) {
      bestHit = result.value;
      break;
    }
  }

  if (bestHit) {
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: true,
      name: bestHit.title,
      brand: bestHit.brand,
      specification: bestHit.specification,
      source: bestHit.source,
      gs1CountryCode,
      isTurkishGs1,
      publicMatch: {
        found: true,
        source: bestHit.source,
        barcode: normalizedGtin,
        title: bestHit.title,
        brand: bestHit.brand,
        categoryHint: bestHit.categoryHint,
        specification: bestHit.specification,
        imageUrl: bestHit.imageUrl,
        gs1CountryCode,
        isTurkishGs1,
      },
    });
  }

  return NextResponse.json<BarcodeLookupResult>({
    foundInCatalog: false,
    found: false,
    gs1CountryCode,
    isTurkishGs1,
    publicMatch: {
      found: false,
      barcode: normalizedGtin,
      gs1CountryCode,
      isTurkishGs1,
    },
  });
}
