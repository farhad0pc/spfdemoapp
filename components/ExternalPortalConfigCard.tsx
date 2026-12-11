'use client';

import React, { useState } from 'react';
import { ExternalLink, RotateCcw, Save } from 'lucide-react';
import { DICTIONARY, Language } from '@/lib/i18n';
import {
  ExternalPortalConfig,
  validateHttpsExternalUrl,
} from '@/lib/externalPortal';

interface ExternalPortalConfigCardProps {
  config: ExternalPortalConfig;
  lang: Language;
  onConfigUpdated: (nextConfig: ExternalPortalConfig) => void;
  onShowToast?: (message: string, subMessage?: string) => void;
}

export default function ExternalPortalConfigCard({
  config,
  lang,
  onConfigUpdated,
  onShowToast,
}: ExternalPortalConfigCardProps) {
  const te = DICTIONARY[lang].externalPortal;

  const [titleEn, setTitleEn] = useState<string>(config.titleEn);
  const [titleTr, setTitleTr] = useState<string>(config.titleTr);
  const [url, setUrl] = useState<string>(config.url);
  const [saving, setSaving] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanEn = titleEn.trim();
    const cleanTr = titleTr.trim();
    if (!cleanEn || !cleanTr) {
      setErrorMsg(
        lang === 'tr'
          ? 'İngilizce ve Türkçe başlık alanları zorunludur.'
          : 'Both English and Turkish titles are required.'
      );
      return;
    }

    const urlCheck = validateHttpsExternalUrl(url);
    if (!urlCheck.valid) {
      setErrorMsg(lang === 'tr' ? urlCheck.reasonTr : urlCheck.reasonEn);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/system/external-portal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          titleEn: cleanEn,
          titleTr: cleanTr,
          url: urlCheck.normalizedUrl,
        }),
      });

      const data = (await res.json()) as {
        config?: ExternalPortalConfig;
        error?: string;
        error_en?: string;
        error_tr?: string;
      };

      if (!res.ok || !data.config) {
        const msg =
          lang === 'tr'
            ? data.error_tr || data.error || 'Güncelleme başarısız.'
            : data.error_en || data.error || 'Update failed.';
        setErrorMsg(msg);
        return;
      }

      setTitleEn(data.config.titleEn);
      setTitleTr(data.config.titleTr);
      setUrl(data.config.url);
      onConfigUpdated(data.config);
      onShowToast?.(te.savedToast, data.config.url);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setErrorMsg(null);
    setResetting(true);
    try {
      const res = await fetch('/api/system/external-portal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reset: true }),
      });

      const data = (await res.json()) as {
        config?: ExternalPortalConfig;
        error?: string;
        error_en?: string;
        error_tr?: string;
      };

      if (!res.ok || !data.config) {
        const msg =
          lang === 'tr'
            ? data.error_tr || data.error || 'Sıfırlama başarısız.'
            : data.error_en || data.error || 'Reset failed.';
        setErrorMsg(msg);
        return;
      }

      setTitleEn(data.config.titleEn);
      setTitleTr(data.config.titleTr);
      setUrl(data.config.url);
      onConfigUpdated(data.config);
      onShowToast?.(te.resetToast, data.config.url);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-sky-500/30 dark:border-sky-800/70 shadow-md overflow-hidden">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <ExternalLink className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              {te.devCardTitle}
            </h2>
          </div>
          <p className="text-xs font-light text-slate-500 dark:text-slate-400">
            {te.devCardSubtitle}
          </p>
        </div>
        <span
          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 border ${
            config.isCustom
              ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border-sky-300 dark:border-sky-800'
              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
          }`}
        >
          {config.isCustom ? te.statusCustom : te.statusDefault}
        </span>
      </div>

      <form onSubmit={handleSave} className="p-5 sm:p-6 space-y-4">
        {errorMsg && (
          <div
            role="alert"
            className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold"
          >
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="ext-portal-title-en"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
            >
              {te.lblTitleEn}
            </label>
            <input
              id="ext-portal-title-en"
              type="text"
              value={titleEn}
              onChange={(e) => setTitleEn(e.target.value)}
              maxLength={100}
              disabled={saving || resetting}
              className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="ext-portal-title-tr"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
            >
              {te.lblTitleTr}
            </label>
            <input
              id="ext-portal-title-tr"
              type="text"
              value={titleTr}
              onChange={(e) => setTitleTr(e.target.value)}
              maxLength={100}
              disabled={saving || resetting}
              className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="ext-portal-url"
            className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
          >
            {te.lblUrl}
          </label>
          <input
            id="ext-portal-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={saving || resetting}
            placeholder="https://caesar-web-app-script.vercel.app/"
            className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => void handleReset()}
            disabled={saving || resetting}
            className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{resetting ? te.btnResetting : te.btnReset}</span>
          </button>

          <button
            type="submit"
            disabled={saving || resetting}
            className="h-10 px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold uppercase tracking-wider inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? te.btnSaving : te.btnSave}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
