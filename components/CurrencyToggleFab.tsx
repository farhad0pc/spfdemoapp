'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  CURRENCY_SYMBOLS,
  DisplayCurrency,
  SUPPORTED_CURRENCIES,
} from '@/lib/fxRates';
import { useCurrency } from '@/lib/currencyContext';
import { useCaesarLanguage } from '@/lib/i18n';

const CURRENCY_LABELS: Record<
  DisplayCurrency,
  { tr: string; en: string; code: DisplayCurrency }
> = {
  GBP: { code: 'GBP', tr: 'İngiliz Sterlini', en: 'British Pound' },
  EUR: { code: 'EUR', tr: 'Euro', en: 'Euro' },
  TRY: { code: 'TRY', tr: 'Türk Lirası', en: 'Turkish Lira' },
  USD: { code: 'USD', tr: 'ABD Doları', en: 'US Dollar' },
};

export default function CurrencyToggleFab() {
  const pathname = usePathname();
  const [lang] = useCaesarLanguage();
  const {
    displayCurrency,
    setDisplayCurrency,
    rates,
    fxSource,
    fxDate,
    isFallback,
  } = useCurrency();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const isPreAuthRoute =
    pathname?.startsWith('/login') || pathname?.startsWith('/auth');
  if (isPreAuthRoute) {
    return null;
  }

  const activeSymbol = CURRENCY_SYMBOLS[displayCurrency];
  const toggleAria =
    lang === 'tr'
      ? `Para birimini değiştir (Aktif: ${displayCurrency})`
      : `Switch display currency (Active: ${displayCurrency})`;

  const fxCaption = isFallback
    ? lang === 'tr'
      ? 'Resmi Referans Kur (Yedek)'
      : 'Reference FX Rate (Fallback)'
    : fxDate
      ? `${fxSource} • ${fxDate}`
      : fxSource;

  return (
    <div ref={containerRef} className="relative flex flex-col items-end">
      {open && (
        <div
          role="menu"
          aria-label={
            lang === 'tr' ? 'Para Birimi Seçimi' : 'Currency Selector'
          }
          className="absolute bottom-full right-0 mb-2.5 z-50 w-56 rounded-2xl border border-slate-200 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl p-2 text-slate-900 dark:text-slate-100"
        >
          <div className="px-2 py-1 border-b border-slate-100 dark:border-slate-800 mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {lang === 'tr' ? 'Gösterim Para Birimi' : 'Display Currency'}
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              {lang === 'tr' ? 'Baz: £ GBP' : 'Base: £ GBP'}
            </span>
          </div>

          <div className="space-y-1">
            {SUPPORTED_CURRENCIES.map((code) => {
              const isSelected = displayCurrency === code;
              const symbol = CURRENCY_SYMBOLS[code];
              const rate = rates[code] ?? 1;
              return (
                <button
                  key={code}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setDisplayCurrency(code);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-bold'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold text-xs">
                      {symbol}
                    </span>
                    <span>{code}</span>
                    <span
                      className={`text-[10px] font-normal ${
                        isSelected
                          ? 'text-slate-300 dark:text-slate-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {lang === 'tr'
                        ? CURRENCY_LABELS[code].tr
                        : CURRENCY_LABELS[code].en}
                    </span>
                  </span>
                  <span
                    className={`text-[10px] tabular-nums ${
                      isSelected
                        ? 'text-amber-300 dark:text-amber-700'
                        : 'text-slate-400'
                    }`}
                  >
                    {code === 'GBP' ? '1.00' : rate.toFixed(code === 'TRY' ? 2 : 3)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 pt-1.5 px-2 border-t border-slate-100 dark:border-slate-800 text-[10px] font-light text-slate-400 truncate">
            {fxCaption}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={`${fxCaption} • ${displayCurrency}`}
        aria-label={toggleAria}
        aria-expanded={open}
        className="flex items-center gap-1.5 h-[54px] px-3.5 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-300/90 dark:border-slate-700/90 shadow-xl text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-amber-500/70 transition-all cursor-pointer"
      >
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-500 text-slate-950 text-[11px] font-bold">
          {activeSymbol}
        </span>
        <span className="tracking-wider">{displayCurrency}</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`text-slate-400 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        >
          <path d="m18 15-6-6-6 6" />
        </svg>
      </button>
    </div>
  );
}
