export type DisplayCurrency = 'GBP' | 'EUR' | 'TRY' | 'USD';

export const SUPPORTED_CURRENCIES: DisplayCurrency[] = [
  'GBP',
  'EUR',
  'TRY',
  'USD',
];

export const CURRENCY_SYMBOLS: Record<DisplayCurrency, string> = {
  GBP: '£',
  EUR: '€',
  TRY: '₺',
  USD: '$',
};

/**
 * Deterministic ECB / Frankfurter reference rates (units per 1 GBP).
 * Used as immediate SSR/client baseline and offline fallback when live FX fetch is unavailable.
 */
export const FALLBACK_RATES_FROM_GBP: Record<DisplayCurrency, number> = {
  GBP: 1,
  EUR: 1.17,
  USD: 1.27,
  TRY: 44.5,
};

export interface FxRatesPayload {
  base: 'GBP';
  rates: Record<DisplayCurrency, number>;
  date: string;
  source: string;
  isFallback: boolean;
  cachedAt: string;
}

export function normalizeDisplayCurrency(
  raw: string | null | undefined
): DisplayCurrency {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'GBP' || upper === 'EUR' || upper === 'TRY' || upper === 'USD') {
    return upper;
  }
  return 'GBP';
}

export function convertCurrencyToGbp(
  amount: number,
  fromCurrency: string | null | undefined,
  ratesFromGbp: Record<DisplayCurrency, number> = FALLBACK_RATES_FROM_GBP
): number {
  const num = Number(amount);
  if (!Number.isFinite(num) || num === 0) return 0;
  const code = (fromCurrency || 'GBP').trim().toUpperCase();
  if (code === 'GBP') return num;
  const rate =
    code === 'EUR' || code === 'TRY' || code === 'USD'
      ? Number(ratesFromGbp[code] || FALLBACK_RATES_FROM_GBP[code])
      : 1;
  if (!Number.isFinite(rate) || rate <= 0) return num;
  return Number((num / rate).toFixed(4));
}

export function convertCurrencyFromGbp(
  amountGbp: number,
  toCurrency: DisplayCurrency,
  ratesFromGbp: Record<DisplayCurrency, number> = FALLBACK_RATES_FROM_GBP
): number {
  const num = Number(amountGbp);
  if (!Number.isFinite(num) || num === 0) return 0;
  if (toCurrency === 'GBP') return num;
  const rate = Number(
    ratesFromGbp[toCurrency] || FALLBACK_RATES_FROM_GBP[toCurrency]
  );
  if (!Number.isFinite(rate) || rate <= 0) return num;
  return Number((num * rate).toFixed(4));
}

export function formatCurrencyAmount(
  amount: number,
  currency: DisplayCurrency,
  decimals = 2
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const symbol = CURRENCY_SYMBOLS[currency] || '£';
  return `${symbol}${safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export interface CatalogPriceLike {
  base_cost_gbp?: number | null;
  valued_unit_price_gbp?: number | null;
  base_cost_eur?: number | null;
  commercial_markup_pct?: number | null;
  source_currency?: string | null;
  source_unit_price?: number | null;
}

/**
 * Resolves authoritative unit base cost in GBP (£), prioritizing base_cost_gbp,
 * then converting source_unit_price + source_currency, then converting legacy base_cost_eur.
 */
export function resolveItemUnitCostGbp(
  item: CatalogPriceLike | null | undefined,
  ratesFromGbp: Record<DisplayCurrency, number> = FALLBACK_RATES_FROM_GBP
): number {
  if (!item) return 0;
  if (
    item.base_cost_gbp !== null &&
    item.base_cost_gbp !== undefined &&
    Number.isFinite(Number(item.base_cost_gbp))
  ) {
    return Math.max(0, Number(item.base_cost_gbp));
  }

  if (
    item.source_unit_price !== null &&
    item.source_unit_price !== undefined &&
    Number(item.source_unit_price) > 0 &&
    item.source_currency
  ) {
    return Math.max(
      0,
      convertCurrencyToGbp(
        Number(item.source_unit_price),
        item.source_currency,
        ratesFromGbp
      )
    );
  }

  if (
    item.base_cost_eur !== null &&
    item.base_cost_eur !== undefined &&
    Number(item.base_cost_eur) > 0
  ) {
    return Math.max(
      0,
      convertCurrencyToGbp(Number(item.base_cost_eur), 'EUR', ratesFromGbp)
    );
  }

  return 0;
}

/**
 * Resolves authoritative valued unit price (including commercial markup) in GBP (£).
 */
export function resolveItemValuedPriceGbp(
  item: CatalogPriceLike | null | undefined,
  ratesFromGbp: Record<DisplayCurrency, number> = FALLBACK_RATES_FROM_GBP
): number {
  if (!item) return 0;
  if (
    item.valued_unit_price_gbp !== null &&
    item.valued_unit_price_gbp !== undefined &&
    Number.isFinite(Number(item.valued_unit_price_gbp))
  ) {
    return Math.max(0, Number(item.valued_unit_price_gbp));
  }

  const baseGbp = resolveItemUnitCostGbp(item, ratesFromGbp);
  const markup = Number(item.commercial_markup_pct ?? 15);
  return Number((baseGbp * (1 + markup / 100)).toFixed(4));
}
