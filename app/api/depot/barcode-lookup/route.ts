import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/authSession';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  BarcodeClassification,
  IkeaBarcodeInfo,
  classifyBarcodeCode,
  isUrlOrNonBarcodeNoise,
  normalizeBarcode,
  parseIkeaBarcode,
  resolveGs1TurkeyPrefix,
  unwrapGtin14ToEan13,
} from '@/lib/gs1TurkeyBrands';

const USER_AGENT = 'CaesarCentralHub/3.2.4';
const PROVIDER_TIMEOUT_MS = 3000;

export interface IkeaEnrichmentMetadata {
  articleNumber: string;
  rawArticle: string;
  seriesName?: string;
  typeName?: string;
  measurements?: string;
  colorVariant?: string;
  supplierId?: string;
  productionWeek?: string;
  isCarton: boolean;
  localeSource?: 'tr/tr' | 'gb/en' | 'offline';
  productUrl?: string;
  imageUrl?: string;
}

export interface PublicBarcodeMatch {
  found: boolean;
  source?: string;
  barcode: string;
  normalizedBarcode?: string;
  unwrappedEan13?: string | null;
  classification?: BarcodeClassification;
  title?: string;
  brand?: string;
  categoryHint?: string;
  suggestedDomain?: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT';
  specification?: string;
  imageUrl?: string;
  gs1CountryCode?: string | null;
  isTurkishGs1: boolean;
  gs1MatchedPrefix?: string | null;
  ikeaMetadata?: IkeaEnrichmentMetadata | null;
}

export interface BarcodeLookupResult {
  foundInCatalog: boolean;
  found: boolean;
  classification: BarcodeClassification;
  normalizedBarcode: string;
  unwrappedEan13: string | null;
  name?: string;
  brand?: string;
  specification?: string;
  source?: string;
  gs1CountryCode?: string | null;
  isTurkishGs1: boolean;
  gs1MatchedPrefix?: string | null;
  suggestedDomain?: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT';
  suggestedCategory?: string | null;
  ikeaInfo?: IkeaBarcodeInfo | null;
  ikeaMetadata?: IkeaEnrichmentMetadata | null;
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

interface IkeaSearchProductItem {
  name?: string;
  typeName?: string;
  itemNo?: string;
  itemNoGlobal?: string;
  itemMeasureReferenceText?: string;
  mainImageUrl?: string;
  pipUrl?: string;
  validDesignText?: string;
}

interface IkeaSearchApiResponse {
  searchResultPage?: {
    products?: {
      main?: {
        items?: Array<{
          type?: string;
          product?: IkeaSearchProductItem;
        }>;
      };
    };
  };
}

interface ProviderHit {
  source: string;
  title?: string;
  brand?: string;
  categoryHint?: string;
  specification?: string;
  imageUrl?: string;
}

async function queryIkeaLocale(
  locale: 'tr/tr' | 'gb/en',
  articleRaw: string
): Promise<IkeaSearchProductItem | null> {
  try {
    const endpoint = `https://sik.search.blue.cdtapps.com/${locale}/search-result-page?q=${encodeURIComponent(
      articleRaw
    )}&types=PRODUCT`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as IkeaSearchApiResponse;
    const items = data.searchResultPage?.products?.main?.items || [];
    const matched =
      items.find(
        (it) =>
          it.product &&
          (it.product.itemNo === articleRaw ||
            it.product.itemNoGlobal === articleRaw)
      )?.product ||
      items.find((it) => Boolean(it.product?.name))?.product ||
      null;
    return matched;
  } catch {
    return null;
  }
}

async function enrichIkeaBarcode(
  ikeaInfo: IkeaBarcodeInfo
): Promise<{
  metadata: IkeaEnrichmentMetadata;
  title: string;
  specification: string;
  source: string;
}> {
  let localeSource: 'tr/tr' | 'gb/en' | 'offline' = 'offline';
  let product = await queryIkeaLocale('tr/tr', ikeaInfo.articleRaw);
  if (product) {
    localeSource = 'tr/tr';
  } else {
    product = await queryIkeaLocale('gb/en', ikeaInfo.articleRaw);
    if (product) {
      localeSource = 'gb/en';
    }
  }

  const seriesName = product?.name?.trim() || undefined;
  const typeName = product?.typeName?.trim() || undefined;
  const measurements = product?.itemMeasureReferenceText?.trim() || undefined;
  const colorVariant = product?.validDesignText?.trim() || undefined;
  const imageUrl = product?.mainImageUrl?.trim() || undefined;
  const rawPip = product?.pipUrl?.trim() || '';
  const productUrl = rawPip
    ? rawPip.startsWith('http')
      ? rawPip
      : `https://www.ikea.com/${localeSource === 'offline' ? 'tr/tr' : localeSource}${rawPip.startsWith('/') ? '' : '/'}${rawPip}`
    : undefined;

  const titleParts = [
    seriesName ? `IKEA ${seriesName}` : `IKEA ${ikeaInfo.articleFormatted}`,
    typeName,
    colorVariant,
  ].filter(Boolean);

  const specParts = [
    `IKEA Art: ${ikeaInfo.articleFormatted}`,
    typeName,
    measurements,
    colorVariant,
    ikeaInfo.supplierId ? `Supplier #${ikeaInfo.supplierId}` : undefined,
    ikeaInfo.productionWeek ? `Prod Week ${ikeaInfo.productionWeek}` : undefined,
  ].filter(Boolean);

  const metadata: IkeaEnrichmentMetadata = {
    articleNumber: ikeaInfo.articleFormatted,
    rawArticle: ikeaInfo.articleRaw,
    seriesName,
    typeName,
    measurements,
    colorVariant,
    supplierId: ikeaInfo.supplierId,
    productionWeek: ikeaInfo.productionWeek,
    isCarton: ikeaInfo.isCarton,
    localeSource,
    productUrl,
    imageUrl,
  };

  const source =
    localeSource === 'tr/tr'
      ? 'IKEA Catalog (TR)'
      : localeSource === 'gb/en'
        ? 'IKEA Catalog (GB)'
        : 'IKEA Offline Decoder';

  return {
    metadata,
    title: titleParts.join(' — '),
    specification: specParts.join(' • ').slice(0, 240),
    source,
  };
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

async function findCatalogItemByCandidates(
  candidates: string[]
): Promise<Record<string, unknown> | null> {
  const unique = Array.from(new Set(candidates.filter(Boolean)));
  if (unique.length === 0) return null;

  for (const candidate of unique) {
    const isSafeFilterVal = /^[A-Za-z0-9._-]+$/.test(candidate);
    if (isSafeFilterVal) {
      const { data: primaryHit } = await supabaseAdmin
        .from('inventory_catalog')
        .select('*')
        .or(
          `barcode_ean.eq.${candidate},legacy_code.ilike.${candidate},manufacturer_article.ilike.${candidate}`
        )
        .limit(1)
        .maybeSingle();

      if (primaryHit) {
        return primaryHit as Record<string, unknown>;
      }
    } else {
      const { data: exactHit } = await supabaseAdmin
        .from('inventory_catalog')
        .select('*')
        .eq('barcode_ean', candidate)
        .limit(1)
        .maybeSingle();

      if (exactHit) {
        return exactHit as Record<string, unknown>;
      }
    }
  }

  // Zero-SQL secondary/carton barcode lookup inside attributes.alternate_barcodes JSONB array
  for (const candidate of unique) {
    const { data: altHit } = await supabaseAdmin
      .from('inventory_catalog')
      .select('*')
      .contains('attributes', { alternate_barcodes: [candidate] })
      .limit(1)
      .maybeSingle();

    if (altHit) {
      return altHit as Record<string, unknown>;
    }
  }

  return null;
}

/**
 * 5-Layer Accuracy-First Barcode Lookup API:
 * Layer 1: Normalize & Classify (GTIN-14 -> EAN-13 unwrap, IKEA article/carton parse, URL block)
 * Layer 2: Inventory-First Supabase match (barcode_ean, legacy_code, manufacturer_article, attributes.alternate_barcodes)
 * Layer 3: IKEA Public Enrichment (tr/tr primary -> gb/en fallback + deterministic offline decoder)
 * Layer 4: GS1 Turkey (868/869) verified prefix intelligence
 * Layer 5: Bounded Free Public API Waterfall (3.0s per-provider timeout)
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
  const scanFormat = request.nextUrl.searchParams.get('format') || undefined;

  if (!trimmedCode || isUrlOrNonBarcodeNoise(trimmedCode)) {
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: false,
      classification: 'UNKNOWN',
      normalizedBarcode: '',
      unwrappedEan13: null,
      isTurkishGs1: false,
      gs1CountryCode: null,
      skippedReason: 'URL_OR_NON_GTIN',
      publicMatch: {
        found: false,
        barcode: trimmedCode,
        isTurkishGs1: false,
        gs1CountryCode: null,
      },
    });
  }

  // Layer 1: Normalize & Classify
  const ikeaInfo = parseIkeaBarcode(trimmedCode);
  const normalizedCode = normalizeBarcode(trimmedCode);
  if (!normalizedCode) {
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: false,
      classification: 'UNKNOWN',
      normalizedBarcode: '',
      unwrappedEan13: null,
      isTurkishGs1: false,
      gs1CountryCode: null,
      skippedReason: 'URL_OR_NON_GTIN',
      publicMatch: {
        found: false,
        barcode: trimmedCode,
        isTurkishGs1: false,
        gs1CountryCode: null,
      },
    });
  }

  const unwrappedEan13 = unwrapGtin14ToEan13(normalizedCode);
  const classification = classifyBarcodeCode(trimmedCode, scanFormat);
  const primaryQueryCode = unwrappedEan13 || normalizedCode;

  // Layer 4 precomputation: GS1 Turkey (868/869) prefix metadata
  const gs1 = resolveGs1TurkeyPrefix(primaryQueryCode);

  // Layer 2: Inventory-First DB Match (including attributes.alternate_barcodes & IKEA article forms)
  const dbCandidates = [trimmedCode, normalizedCode];
  if (unwrappedEan13) {
    dbCandidates.push(unwrappedEan13);
  }
  if (ikeaInfo?.isIkea) {
    dbCandidates.push(ikeaInfo.articleRaw, ikeaInfo.articleFormatted);
  }

  try {
    const catalogMatch = await findCatalogItemByCandidates(dbCandidates);
    if (catalogMatch) {
      return NextResponse.json<BarcodeLookupResult>({
        foundInCatalog: true,
        found: false,
        classification: 'INVENTORY_MATCH',
        normalizedBarcode: normalizedCode,
        unwrappedEan13,
        gs1CountryCode: gs1.gs1CountryCode,
        isTurkishGs1: gs1.isTurkishGs1,
        gs1MatchedPrefix: gs1.matchedPrefix,
        suggestedDomain: gs1.domain || undefined,
        suggestedCategory: gs1.suggestedCategory,
        ikeaInfo,
        catalogItem: catalogMatch,
        publicMatch: {
          found: false,
          barcode: primaryQueryCode,
          normalizedBarcode: normalizedCode,
          unwrappedEan13,
          classification: 'INVENTORY_MATCH',
          gs1CountryCode: gs1.gs1CountryCode,
          isTurkishGs1: gs1.isTurkishGs1,
          gs1MatchedPrefix: gs1.matchedPrefix,
        },
      });
    }
  } catch {
    // Non-fatal: continue through enrichment waterfall
  }

  // Layer 3: IKEA Public Enrichment (tr/tr primary -> gb/en fallback + deterministic offline fallback)
  if (ikeaInfo?.isIkea) {
    const ikeaResult = await enrichIkeaBarcode(ikeaInfo);
    const categoryHint = ikeaResult.metadata.typeName || 'Mobilya & Donanım';

    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: true,
      classification,
      normalizedBarcode: normalizedCode,
      unwrappedEan13,
      name: ikeaResult.title,
      brand: 'IKEA',
      specification: ikeaResult.specification,
      source: ikeaResult.source,
      gs1CountryCode: 'SE',
      isTurkishGs1: false,
      suggestedDomain: 'FURNISHING_AND_EQUIPMENT',
      suggestedCategory: categoryHint,
      ikeaInfo,
      ikeaMetadata: ikeaResult.metadata,
      publicMatch: {
        found: true,
        source: ikeaResult.source,
        barcode: ikeaInfo.articleFormatted,
        normalizedBarcode: normalizedCode,
        unwrappedEan13,
        classification,
        title: ikeaResult.title,
        brand: 'IKEA',
        categoryHint,
        suggestedDomain: 'FURNISHING_AND_EQUIPMENT',
        specification: ikeaResult.specification,
        imageUrl: ikeaResult.metadata.imageUrl,
        gs1CountryCode: 'SE',
        isTurkishGs1: false,
        ikeaMetadata: ikeaResult.metadata,
      },
    });
  }

  // Non-IKEA codes outside 8/12/13/14-digit GTIN formats skip paid/public GTIN APIs gracefully
  const isStandardNumericGtin = /^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(
    primaryQueryCode
  );
  if (!isStandardNumericGtin) {
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: false,
      classification,
      normalizedBarcode: normalizedCode,
      unwrappedEan13,
      gs1CountryCode: gs1.gs1CountryCode,
      isTurkishGs1: gs1.isTurkishGs1,
      gs1MatchedPrefix: gs1.matchedPrefix,
      publicMatch: {
        found: false,
        barcode: normalizedCode,
        normalizedBarcode: normalizedCode,
        unwrappedEan13,
        classification,
        gs1CountryCode: gs1.gs1CountryCode,
        isTurkishGs1: gs1.isTurkishGs1,
        gs1MatchedPrefix: gs1.matchedPrefix,
      },
    });
  }

  // Layer 5: Bounded Free Public API Waterfall (3.0s per-provider timeout)
  const providerPromises: Array<Promise<ProviderHit | null>> = [];

  const barcodeLookupApiKey = process.env.BARCODE_LOOKUP_API_KEY?.trim();
  if (barcodeLookupApiKey) {
    providerPromises.push(
      queryBarcodeLookupCom(primaryQueryCode, barcodeLookupApiKey)
    );
  }

  const eanSearchToken = process.env.EAN_SEARCH_TOKEN?.trim();
  if (eanSearchToken) {
    providerPromises.push(queryEanSearch(primaryQueryCode, eanSearchToken));
  }

  providerPromises.push(
    queryOpenFacts(
      'world.openproductsfacts.org',
      'Open Products Facts',
      primaryQueryCode
    ),
    queryOpenFacts(
      'world.openfoodfacts.org',
      'Open Food Facts',
      primaryQueryCode
    ),
    queryUpcItemDb(primaryQueryCode)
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
    const resolvedBrand = bestHit.brand || gs1.brand || undefined;
    const resolvedCategory =
      bestHit.categoryHint || gs1.suggestedCategory || undefined;
    const resolvedDomain = gs1.domain || undefined;

    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: true,
      classification,
      normalizedBarcode: normalizedCode,
      unwrappedEan13,
      name: bestHit.title,
      brand: resolvedBrand,
      specification: bestHit.specification,
      source: bestHit.source,
      gs1CountryCode: gs1.gs1CountryCode,
      isTurkishGs1: gs1.isTurkishGs1,
      gs1MatchedPrefix: gs1.matchedPrefix,
      suggestedDomain: resolvedDomain,
      suggestedCategory: resolvedCategory || null,
      publicMatch: {
        found: true,
        source: bestHit.source,
        barcode: primaryQueryCode,
        normalizedBarcode: normalizedCode,
        unwrappedEan13,
        classification,
        title: bestHit.title,
        brand: resolvedBrand,
        categoryHint: resolvedCategory,
        suggestedDomain: resolvedDomain,
        specification: bestHit.specification,
        imageUrl: bestHit.imageUrl,
        gs1CountryCode: gs1.gs1CountryCode,
        isTurkishGs1: gs1.isTurkishGs1,
        gs1MatchedPrefix: gs1.matchedPrefix,
      },
    });
  }

  // Verified GS1 Turkey prefix fallback when upstream directories have no item hit
  if (gs1.isTurkishGs1 && gs1.brand) {
    const prefixSpec = `GS1 Türkiye (${gs1.matchedPrefix}) • ${gs1.brand}`;
    return NextResponse.json<BarcodeLookupResult>({
      foundInCatalog: false,
      found: true,
      classification: 'GS1_TR',
      normalizedBarcode: normalizedCode,
      unwrappedEan13,
      brand: gs1.brand,
      specification: prefixSpec,
      source: 'GS1 Türkiye Prefix Registry',
      gs1CountryCode: 'TR',
      isTurkishGs1: true,
      gs1MatchedPrefix: gs1.matchedPrefix,
      suggestedDomain: gs1.domain || undefined,
      suggestedCategory: gs1.suggestedCategory,
      publicMatch: {
        found: true,
        source: 'GS1 Türkiye Prefix Registry',
        barcode: primaryQueryCode,
        normalizedBarcode: normalizedCode,
        unwrappedEan13,
        classification: 'GS1_TR',
        brand: gs1.brand,
        categoryHint: gs1.suggestedCategory || undefined,
        suggestedDomain: gs1.domain || undefined,
        specification: prefixSpec,
        gs1CountryCode: 'TR',
        isTurkishGs1: true,
        gs1MatchedPrefix: gs1.matchedPrefix,
      },
    });
  }

  return NextResponse.json<BarcodeLookupResult>({
    foundInCatalog: false,
    found: false,
    classification,
    normalizedBarcode: normalizedCode,
    unwrappedEan13,
    gs1CountryCode: gs1.gs1CountryCode,
    isTurkishGs1: gs1.isTurkishGs1,
    gs1MatchedPrefix: gs1.matchedPrefix,
    publicMatch: {
      found: false,
      barcode: primaryQueryCode,
      normalizedBarcode: normalizedCode,
      unwrappedEan13,
      classification,
      gs1CountryCode: gs1.gs1CountryCode,
      isTurkishGs1: gs1.isTurkishGs1,
      gs1MatchedPrefix: gs1.matchedPrefix,
    },
  });
}
