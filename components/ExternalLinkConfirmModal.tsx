'use client';

import React, { useEffect } from 'react';
import { ExternalLink, Globe, ShieldAlert, X } from 'lucide-react';
import { DICTIONARY, Language } from '@/lib/i18n';
import {
  ExternalPortalConfig,
  resolveExternalPortalTitle,
  validateHttpsExternalUrl,
} from '@/lib/externalPortal';

interface ExternalLinkConfirmModalProps {
  isOpen: boolean;
  config: ExternalPortalConfig;
  lang: Language;
  onClose: () => void;
}

export default function ExternalLinkConfirmModal({
  isOpen,
  config,
  lang,
  onClose,
}: ExternalLinkConfirmModalProps) {
  const te = DICTIONARY[lang].externalPortal;
  const resolvedTitle = resolveExternalPortalTitle(config, lang);
  const urlValidation = validateHttpsExternalUrl(config.url);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleContinue = () => {
    if (!urlValidation.valid) return;
    window.open(urlValidation.normalizedUrl, '_blank', 'noopener,noreferrer');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fade-in font-sans"
      role="dialog"
      aria-modal="true"
      aria-labelledby="external-link-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/80 dark:bg-slate-900/60">
          <div className="space-y-1 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
              <ExternalLink className="w-3 h-3" />
              {te.badgeExternal}
            </span>
            <h2
              id="external-link-modal-title"
              className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white uppercase tracking-wide break-words"
            >
              {resolvedTitle}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={te.btnCancel}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70">
            <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-bold uppercase tracking-wide text-amber-900 dark:text-amber-300">
                {te.modalTitle}
              </p>
              <p className="text-xs font-light text-amber-800 dark:text-amber-200/90 leading-relaxed">
                {te.modalWarning}
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              {te.destinationLabel}
            </span>
            {urlValidation.valid ? (
              <p className="text-xs sm:text-sm font-bold text-sky-700 dark:text-sky-300 break-all select-all">
                {urlValidation.normalizedUrl}
              </p>
            ) : (
              <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                {te.invalidUrlBlocked}
              </p>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {te.btnCancel}
          </button>

          <button
            type="button"
            disabled={!urlValidation.valid}
            onClick={handleContinue}
            className="h-10 px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{te.btnContinue}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
