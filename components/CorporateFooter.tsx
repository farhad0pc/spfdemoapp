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
    <footer className="w-full border-t border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-[#090d16]/85 backdrop-blur-xs transition-colors font-sans select-none">
      <div className="w-full px-4 py-4 pb-20 sm:pb-5 flex flex-col items-center justify-center text-center gap-1">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs">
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

        <span className="text-[11px] font-light uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {tc.appSubtitle}
        </span>
      </div>
    </footer>
  );
}
