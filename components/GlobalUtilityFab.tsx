'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  DICTIONARY,
  useCaesarLanguage,
  useCaesarTheme,
} from '@/lib/i18n';
import CurrencyToggleFab from '@/components/CurrencyToggleFab';

export const DEPOT_SCANNER_OPEN_EVENT = 'caesar:open-depot-scanner';
export const DEPOT_SCANNER_AVAILABILITY_EVENT =
  'caesar:depot-scanner-availability';
export const DEPOT_SCANNER_QUERY_EVENT =
  'caesar:query-depot-scanner-availability';

export default function GlobalUtilityFab() {
  const pathname = usePathname();
  const [lang, setLang] = useCaesarLanguage();
  const [theme, setTheme] = useCaesarTheme();
  const [scannerAvailable, setScannerAvailable] = useState<boolean>(false);
  const tf = DICTIONARY[lang].fab;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
  }, [lang, theme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleAvailability = (event: Event) => {
      const custom = event as CustomEvent<{ available?: boolean }>;
      setScannerAvailable(Boolean(custom.detail?.available));
    };

    window.addEventListener(
      DEPOT_SCANNER_AVAILABILITY_EVENT,
      handleAvailability as EventListener
    );
    window.dispatchEvent(new CustomEvent(DEPOT_SCANNER_QUERY_EVENT));

    return () => {
      window.removeEventListener(
        DEPOT_SCANNER_AVAILABILITY_EVENT,
        handleAvailability as EventListener
      );
    };
  }, [pathname]);

  const isPreAuthRoute =
    pathname?.startsWith('/login') || pathname?.startsWith('/auth');
  const showScannerButton =
    !isPreAuthRoute && pathname === '/' && scannerAvailable;

  const scannerLabel =
    lang === 'tr'
      ? 'Depo Barkod Tara / Scan Depot Barcode'
      : 'Scan Depot Barcode / Depo Barkod Tara';

  const handleOpenScanner = () => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(DEPOT_SCANNER_OPEN_EVENT));
  };

  const containerPositionClass = isPreAuthRoute
    ? 'fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2.5'
    : 'fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 sm:right-6 md:bottom-5 md:right-6 md:left-auto z-40 flex flex-col items-end gap-2.5';

  return (
    <div className={`${containerPositionClass} font-sans select-none`}>
      {showScannerButton && (
        <button
          type="button"
          onClick={handleOpenScanner}
          title={scannerLabel}
          aria-label={scannerLabel}
          className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-lg flex items-center justify-center transition-all cursor-pointer active:scale-95"
        >
          <svg
            className="w-5 h-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M4 7V5a1 1 0 011-1h2M17 4h2a1 1 0 011 1v2M4 17v2a1 1 0 001 1h2M17 20h2a1 1 0 001-1v-2M7 8.5v7M10 8.5v7M14 8.5v7M17 8.5v7"
            />
          </svg>
        </button>
      )}

      <div className="flex items-center gap-2.5">
        {!isPreAuthRoute && <CurrencyToggleFab />}

        <div className="flex items-center space-x-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-1.5 rounded-full border border-slate-300/90 dark:border-slate-700/90 shadow-xl transition-all">
          <button
            type="button"
            onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}
            title={lang === 'tr' ? tf.switchToEnglish : tf.switchToTurkish}
            className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {lang === 'tr' ? 'TR' : 'EN'}
          </button>

          <div className="w-px h-5 bg-slate-300 dark:bg-slate-700" />

          <button
            type="button"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            title={theme === 'dark' ? tf.switchToLight : tf.switchToDark}
            className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
        </div>
      </div>
    </div>
  );
}
