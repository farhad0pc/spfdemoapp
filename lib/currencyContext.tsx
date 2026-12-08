'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  DisplayCurrency,
  FALLBACK_RATES_FROM_GBP,
  FxRatesPayload,
  convertCurrencyFromGbp,
  convertCurrencyToGbp,
  formatCurrencyAmount,
  normalizeDisplayCurrency,
} from '@/lib/fxRates';

const STORAGE_KEY = 'caesar_display_currency_v309';

export interface CurrencyContextValue {
  displayCurrency: DisplayCurrency;
  setDisplayCurrency: (next: DisplayCurrency) => void;
  rates: Record<DisplayCurrency, number>;
  fxSource: string;
  fxDate: string;
  isFallback: boolean;
  isLoadingRates: boolean;
  convertFromGbp: (amountGbp: number, targetCurrency?: DisplayCurrency) => number;
  convertToGbp: (amount: number, fromCurrency?: string | null) => number;
  formatMoneyFromGbp: (
    amountGbp: number,
    options?: { currency?: DisplayCurrency; decimals?: number }
  ) => string;
  formatMoneyFromEurLegacy: (
    amountEur: number,
    options?: { currency?: DisplayCurrency; decimals?: number }
  ) => string;
}

const DEFAULT_CONTEXT: CurrencyContextValue = {
  displayCurrency: 'GBP',
  setDisplayCurrency: () => {},
  rates: { ...FALLBACK_RATES_FROM_GBP },
  fxSource: 'Fallback Reference (ECB/BoE)',
  fxDate: '',
  isFallback: true,
  isLoadingRates: false,
  convertFromGbp: (amountGbp, targetCurrency = 'GBP') =>
    convertCurrencyFromGbp(amountGbp, targetCurrency, FALLBACK_RATES_FROM_GBP),
  convertToGbp: (amount, fromCurrency = 'GBP') =>
    convertCurrencyToGbp(amount, fromCurrency, FALLBACK_RATES_FROM_GBP),
  formatMoneyFromGbp: (amountGbp, options) =>
    formatCurrencyAmount(
      convertCurrencyFromGbp(
        amountGbp,
        options?.currency ?? 'GBP',
        FALLBACK_RATES_FROM_GBP
      ),
      options?.currency ?? 'GBP',
      options?.decimals ?? 2
    ),
  formatMoneyFromEurLegacy: (amountEur, options) => {
    const gbp = convertCurrencyToGbp(amountEur, 'EUR', FALLBACK_RATES_FROM_GBP);
    const target = options?.currency ?? 'GBP';
    return formatCurrencyAmount(
      convertCurrencyFromGbp(gbp, target, FALLBACK_RATES_FROM_GBP),
      target,
      options?.decimals ?? 2
    );
  },
};

const CurrencyContext = createContext<CurrencyContextValue>(DEFAULT_CONTEXT);

export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const [displayCurrency, setDisplayCurrencyState] =
    useState<DisplayCurrency>('GBP');
  const [rates, setRates] = useState<Record<DisplayCurrency, number>>({
    ...FALLBACK_RATES_FROM_GBP,
  });
  const [fxSource, setFxSource] = useState<string>(
    'ECB / Frankfurter (Fallback Ready)'
  );
  const [fxDate, setFxDate] = useState<string>('');
  const [isFallback, setIsFallback] = useState<boolean>(true);
  const [isLoadingRates, setIsLoadingRates] = useState<boolean>(false);

  // Hydrate persisted display currency asynchronously after mount
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (stored) {
          setDisplayCurrencyState(normalizeDisplayCurrency(stored));
        }
      } catch {
        // Ignore storage errors
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Fetch public GBP-anchored FX rates once on mount
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadRates = async () => {
      if (active) setIsLoadingRates(true);
      try {
        const res = await fetch('/api/fx/rates', {
          method: 'GET',
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as Partial<FxRatesPayload>;
        if (!active || !payload?.rates) return;
        setRates({
          GBP: 1,
          EUR:
            Number(payload.rates.EUR) > 0
              ? Number(payload.rates.EUR)
              : FALLBACK_RATES_FROM_GBP.EUR,
          TRY:
            Number(payload.rates.TRY) > 0
              ? Number(payload.rates.TRY)
              : FALLBACK_RATES_FROM_GBP.TRY,
          USD:
            Number(payload.rates.USD) > 0
              ? Number(payload.rates.USD)
              : FALLBACK_RATES_FROM_GBP.USD,
        });
        if (payload.source) setFxSource(payload.source);
        if (payload.date) setFxDate(payload.date);
        setIsFallback(Boolean(payload.isFallback));
      } catch {
        // Retain fallback rates gracefully
      } finally {
        if (active) setIsLoadingRates(false);
      }
    };

    const timer = window.setTimeout(() => {
      void loadRates();
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const setDisplayCurrency = useCallback((next: DisplayCurrency) => {
    const normalized = normalizeDisplayCurrency(next);
    setDisplayCurrencyState(normalized);
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
      window.dispatchEvent(
        new CustomEvent('caesar:currency-changed', { detail: normalized })
      );
    } catch {
      // Ignore storage errors
    }
  }, []);

  const convertFromGbp = useCallback(
    (amountGbp: number, targetCurrency?: DisplayCurrency) =>
      convertCurrencyFromGbp(
        amountGbp,
        targetCurrency ?? displayCurrency,
        rates
      ),
    [displayCurrency, rates]
  );

  const convertToGbp = useCallback(
    (amount: number, fromCurrency?: string | null) =>
      convertCurrencyToGbp(amount, fromCurrency, rates),
    [rates]
  );

  const formatMoneyFromGbp = useCallback(
    (
      amountGbp: number,
      options?: { currency?: DisplayCurrency; decimals?: number }
    ) => {
      const target = options?.currency ?? displayCurrency;
      const converted = convertCurrencyFromGbp(amountGbp, target, rates);
      return formatCurrencyAmount(converted, target, options?.decimals ?? 2);
    },
    [displayCurrency, rates]
  );

  const formatMoneyFromEurLegacy = useCallback(
    (
      amountEur: number,
      options?: { currency?: DisplayCurrency; decimals?: number }
    ) => {
      const gbp = convertCurrencyToGbp(amountEur, 'EUR', rates);
      const target = options?.currency ?? displayCurrency;
      const converted = convertCurrencyFromGbp(gbp, target, rates);
      return formatCurrencyAmount(converted, target, options?.decimals ?? 2);
    },
    [displayCurrency, rates]
  );

  const value = useMemo<CurrencyContextValue>(
    () => ({
      displayCurrency,
      setDisplayCurrency,
      rates,
      fxSource,
      fxDate,
      isFallback,
      isLoadingRates,
      convertFromGbp,
      convertToGbp,
      formatMoneyFromGbp,
      formatMoneyFromEurLegacy,
    }),
    [
      displayCurrency,
      setDisplayCurrency,
      rates,
      fxSource,
      fxDate,
      isFallback,
      isLoadingRates,
      convertFromGbp,
      convertToGbp,
      formatMoneyFromGbp,
      formatMoneyFromEurLegacy,
    ]
  );

  return (
    <CurrencyContext.Provider value={value}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency(): CurrencyContextValue {
  return useContext(CurrencyContext);
}
