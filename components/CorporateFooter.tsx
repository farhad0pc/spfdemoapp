'use client';

import React from 'react';
import { DICTIONARY, Language } from '@/lib/i18n';

interface CorporateFooterProps {
  lang: Language;
}

export default function CorporateFooter({ lang }: CorporateFooterProps) {
  const tc = DICTIONARY[lang].common;
  const ts = DICTIONARY[lang].sidebar;

  return (
    <footer className="w-full border-t border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-[#090d16]/70 backdrop-blur-xs transition-colors font-sans select-none mt-auto">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 pb-24 sm:pb-20">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-xs">
            <span className="font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
              {tc.appName}
            </span>
            <span className="text-slate-400 dark:text-slate-600">•</span>
            <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-100/90 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-300/80 dark:border-amber-800 text-[10px] font-bold leading-none">
              {ts.version}
            </span>
            <span className="text-slate-400 dark:text-slate-600">•</span>
            <span className="font-light text-slate-500 dark:text-slate-400">
              © 2026
            </span>
          </div>

          <span className="text-[11px] font-light uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {tc.appSubtitle}
          </span>
        </div>
      </div>
    </footer>
  );
}
