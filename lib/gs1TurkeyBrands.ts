export type BarcodeClassification =
  | 'INVENTORY_MATCH'
  | 'IKEA_ARTICLE'
  | 'IKEA_CARTON'
  | 'GS1_TR'
  | 'GTIN_14'
  | 'EAN_13'
  | 'EAN_8'
  | 'UPC_A'
  | 'CODE_128'
  | 'UNKNOWN';

export interface IkeaBarcodeInfo {
  isIkea: boolean;
  isCarton: boolean;
  articleRaw: string;
  articleFormatted: string;
  supplierId?: string;
  productionWeek?: string;
  rawNormalized: string;
}

export interface Gs1PrefixEntry {
  prefix: string;
  brand: string;
  domain: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT';
  suggestedCategory: string;
}

export interface Gs1TurkeyResolution {
  gs1CountryCode: string | null;
  isTurkishGs1: boolean;
  matchedPrefix: string | null;
  brand: string | null;
  domain: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT' | null;
  suggestedCategory: string | null;
}

export interface TurkishBrandChip {
  label: string;
  value: string;
  featured: boolean;
  domain: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT';
  suggestedCategory: string;
}

/**
 * Verified GS1 Turkey (868/869) company prefixes.
 * Keep strictly to verified assignments — never fabricate unverified prefixes.
 */
export const GS1_TURKEY_VERIFIED_PREFIXES: readonly Gs1PrefixEntry[] = [
  {
    prefix: '8690842',
    brand: 'Arçelik / Beko / Grundig / Altus',
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    prefix: '8698902',
    brand: 'Vestel / Regal',
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
];

/**
 * Expanded Turkish brand quick-fill directory for depot registration
 * covering white goods, electrical appliances, hardware, and furniture.
 */
export const TURKISH_BRAND_QUICK_DIRECTORY: readonly TurkishBrandChip[] = [
  {
    label: 'Stilevs',
    value: 'STİLEVS',
    featured: true,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Stiller',
    value: 'STILLER',
    featured: true,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Arçelik',
    value: 'ARÇELİK',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Beko',
    value: 'BEKO',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Grundig',
    value: 'GRUNDİG',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Altus',
    value: 'ALTUS',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Vestel',
    value: 'VESTEL',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Regal',
    value: 'REGAL',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Bosch (BSH)',
    value: 'BOSCH',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Siemens (BSH)',
    value: 'SİEMENS',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Profilo',
    value: 'PROFİLO',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Kumtel',
    value: 'KUMTEL',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Arzum',
    value: 'ARZUM',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Fakir',
    value: 'FAKİR',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Karaca',
    value: 'KARACA',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mutfak & Ev Gereçleri',
  },
  {
    label: 'Korkmaz',
    value: 'KORKMAZ',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mutfak & Ev Gereçleri',
  },
  {
    label: 'İstikbal',
    value: 'İSTİKBAL',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Bellona',
    value: 'BELLONA',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Doğtaş',
    value: 'DOĞTAŞ',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Yataş / Enza Home',
    value: 'YATAŞ ENZA HOME',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Mondi',
    value: 'MONDİ',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Silverline',
    value: 'SİLVERLİNE',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Ferre',
    value: 'FERRE',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Simfer',
    value: 'SİMFER',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Uğur',
    value: 'UĞUR',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Beyaz Eşya & Elektrikli Aletler',
  },
  {
    label: 'Bürosit',
    value: 'BÜROSİT',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Mobilya & Ofis Donanımı',
  },
  {
    label: 'Viko',
    value: 'VİKO',
    featured: false,
    domain: 'CONSTRUCTION_MATERIALS',
    suggestedCategory: 'Elektrik & Aydınlatma',
  },
  {
    label: 'Kale',
    value: 'KALE',
    featured: false,
    domain: 'CONSTRUCTION_MATERIALS',
    suggestedCategory: 'Seramik & Yapı Kimyasalları',
  },
  {
    label: 'VitrA',
    value: 'VİTRA',
    featured: false,
    domain: 'CONSTRUCTION_MATERIALS',
    suggestedCategory: 'Vitrifiye & Armatür',
  },
  {
    label: 'Eczacıbaşı',
    value: 'ECZACIBAŞI',
    featured: false,
    domain: 'CONSTRUCTION_MATERIALS',
    suggestedCategory: 'Vitrifiye & Armatür',
  },
  {
    label: 'Faber-Castell',
    value: 'FABER-CASTELL',
    featured: false,
    domain: 'FURNISHING_AND_EQUIPMENT',
    suggestedCategory: 'Ofis & Kırtasiye',
  },
];

export function isUrlOrNonBarcodeNoise(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return true;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('www.') ||
    lower.includes('://') ||
    /\s/.test(trimmed) ||
    /\.[a-z]{2,}(\/|$)/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Strips separators (whitespace, hyphens, dots) for valid barcode strings
 * while returning null for URLs, domains, or invalid payload noise.
 */
export function normalizeBarcode(raw: string): string | null {
  const trimmed = raw.trim();
  if (isUrlOrNonBarcodeNoise(trimmed)) {
    return null;
  }

  // Strip visual separators (dots, hyphens)
  const compact = trimmed.replace(/[.\-\s]+/g, '');
  if (!compact || compact.length < 6 || compact.length > 32) {
    return null;
  }

  if (/^\d+$/.test(compact)) {
    return compact;
  }

  // Allow alphanumeric Code-128 / internal SKUs containing at least one digit
  if (/^[A-Za-z0-9_]+$/.test(compact) && /\d/.test(compact)) {
    return compact.toUpperCase();
  }

  return null;
}

export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) {
    return false;
  }
  const body = digits.slice(0, -1);
  const check = Number(digits.slice(-1));
  let sum = 0;
  // GS1 weight: right-to-left alternating 3, 1 starting from rightmost body digit
  for (let i = body.length - 1, pos = 0; i >= 0; i -= 1, pos += 1) {
    const n = Number(body[i]);
    sum += n * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === check;
}

/**
 * Unwraps a 14-digit GTIN-14 (`0` + valid 13-digit EAN-13) to canonical EAN-13.
 * Also handles 12-digit UPC-A when needed separately, preserving raw GTIN-14 if check digit mismatches.
 */
export function unwrapGtin14ToEan13(code: string): string | null {
  const clean = code.trim().replace(/[\s.-]+/g, '');
  if (!/^\d{14}$/.test(clean) || !clean.startsWith('0')) {
    return null;
  }
  const candidateEan13 = clean.slice(1);
  if (isValidGtinCheckDigit(candidateEan13)) {
    return candidateEan13;
  }
  return null;
}

export function formatIkeaArticleNumber(article8: string): string {
  const digits = article8.replace(/\D/g, '');
  if (digits.length !== 8) return article8;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 8)}`;
}

/**
 * Parses IKEA barcodes in 8-digit, dotted XXX.XXX.XX, 14-digit carton, and 18-digit carton formats.
 * Returns null if the input is not a recognized IKEA article/carton pattern.
 */
export function parseIkeaBarcode(raw: string): IkeaBarcodeInfo | null {
  const trimmed = raw.trim();
  if (!trimmed || isUrlOrNonBarcodeNoise(trimmed)) return null;

  // 1. Explicit dotted format: XXX.XXX.XX
  if (/^\d{3}\.\d{3}\.\d{2}$/.test(trimmed)) {
    const articleRaw = trimmed.replace(/\./g, '');
    return {
      isIkea: true,
      isCarton: false,
      articleRaw,
      articleFormatted: trimmed,
      rawNormalized: articleRaw,
    };
  }

  const digits = trimmed.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) return null;

  // 2. 18-digit IKEA Carton Label: 8-digit Article + 5-digit Supplier + 4-digit YYWW + 1 check/variant digit
  if (digits.length === 18) {
    const articleRaw = digits.slice(0, 8);
    const supplierId = digits.slice(8, 13);
    const yyww = digits.slice(13, 17);
    const week = Number(yyww.slice(2, 4));
    if (week >= 1 && week <= 53) {
      return {
        isIkea: true,
        isCarton: true,
        articleRaw,
        articleFormatted: formatIkeaArticleNumber(articleRaw),
        supplierId,
        productionWeek: yyww,
        rawNormalized: digits,
      };
    }
    return null;
  }

  // 3. 14-digit IKEA Carton Label (exclude valid GTIN-14 wrapping an EAN-13)
  if (digits.length === 14 && !unwrapGtin14ToEan13(digits) && !isValidGtinCheckDigit(digits)) {
    const articleRaw = digits.slice(0, 8);
    const supplierId = digits.slice(8, 13);
    return {
      isIkea: true,
      isCarton: true,
      articleRaw,
      articleFormatted: formatIkeaArticleNumber(articleRaw),
      supplierId,
      rawNormalized: digits,
    };
  }

  // 4. Undotted 8-digit IKEA Article Number (exclude valid retail EAN-8 check-digit codes)
  if (digits.length === 8 && !isValidGtinCheckDigit(digits)) {
    return {
      isIkea: true,
      isCarton: false,
      articleRaw: digits,
      articleFormatted: formatIkeaArticleNumber(digits),
      rawNormalized: digits,
    };
  }

  return null;
}

/**
 * Resolves GS1 country metadata and verified GS1 Turkey (868/869) company prefix hints.
 */
export function resolveGs1TurkeyPrefix(rawCode: string): Gs1TurkeyResolution {
  const clean = normalizeBarcode(rawCode);
  if (!clean || !/^\d+$/.test(clean)) {
    return {
      gs1CountryCode: null,
      isTurkishGs1: false,
      matchedPrefix: null,
      brand: null,
      domain: null,
      suggestedCategory: null,
    };
  }

  const unwrapped = unwrapGtin14ToEan13(clean);
  const ean13 = unwrapped
    ? unwrapped
    : clean.length === 14
      ? clean.slice(1)
      : clean.length === 12
        ? `0${clean}`
        : clean;

  if (ean13.length !== 13) {
    return {
      gs1CountryCode: null,
      isTurkishGs1: false,
      matchedPrefix: null,
      brand: null,
      domain: null,
      suggestedCategory: null,
    };
  }

  const p3 = Number(ean13.slice(0, 3));
  const isTurkishGs1 = p3 === 868 || p3 === 869;

  let gs1CountryCode: string | null = null;
  if (isTurkishGs1) gs1CountryCode = 'TR';
  else if (p3 >= 0 && p3 <= 139) gs1CountryCode = 'US/CA';
  else if (p3 >= 300 && p3 <= 379) gs1CountryCode = 'FR';
  else if (p3 >= 400 && p3 <= 440) gs1CountryCode = 'DE';
  else if (p3 >= 500 && p3 <= 509) gs1CountryCode = 'GB';
  else if (p3 === 529) gs1CountryCode = 'CY';
  else if (p3 === 520 || p3 === 521) gs1CountryCode = 'GR';
  else if (p3 >= 690 && p3 <= 699) gs1CountryCode = 'CN';
  else if (p3 >= 800 && p3 <= 839) gs1CountryCode = 'IT';
  else if (p3 >= 840 && p3 <= 849) gs1CountryCode = 'ES';

  if (!isTurkishGs1) {
    return {
      gs1CountryCode,
      isTurkishGs1: false,
      matchedPrefix: null,
      brand: null,
      domain: null,
      suggestedCategory: null,
    };
  }

  const verified = GS1_TURKEY_VERIFIED_PREFIXES.find((entry) =>
    ean13.startsWith(entry.prefix)
  );

  return {
    gs1CountryCode: 'TR',
    isTurkishGs1: true,
    matchedPrefix: verified?.prefix ?? null,
    brand: verified?.brand ?? null,
    domain: verified?.domain ?? null,
    suggestedCategory: verified?.suggestedCategory ?? null,
  };
}

export function classifyBarcodeCode(
  rawCode: string,
  scanFormat?: string
): BarcodeClassification {
  const ikea = parseIkeaBarcode(rawCode);
  if (ikea?.isIkea) {
    return ikea.isCarton ? 'IKEA_CARTON' : 'IKEA_ARTICLE';
  }

  const gs1 = resolveGs1TurkeyPrefix(rawCode);
  if (gs1.isTurkishGs1) {
    return 'GS1_TR';
  }

  const norm = normalizeBarcode(rawCode);
  if (!norm) return 'UNKNOWN';

  if (unwrapGtin14ToEan13(norm)) return 'GTIN_14';
  if (/^\d{13}$/.test(norm)) return 'EAN_13';
  if (/^\d{8}$/.test(norm)) return 'EAN_8';
  if (/^\d{12}$/.test(norm)) return 'UPC_A';

  if (scanFormat && scanFormat.toLowerCase().includes('code_128')) {
    return 'CODE_128';
  }

  return 'CODE_128';
}

export function isEligibleBarcodeForLookup(rawCode: string): boolean {
  const trimmed = rawCode.trim();
  if (!trimmed || isUrlOrNonBarcodeNoise(trimmed)) return false;

  if (parseIkeaBarcode(trimmed)) {
    return true;
  }

  const norm = normalizeBarcode(trimmed);
  if (!norm) return false;

  if (/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(norm)) {
    return true;
  }

  if (/^[A-Z0-9_]{6,32}$/.test(norm) && /\d/.test(norm)) {
    return true;
  }

  return false;
}
