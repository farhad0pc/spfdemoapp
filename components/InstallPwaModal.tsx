'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useEffect, useState, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { DICTIONARY, useCaesarLanguage } from '@/lib/i18n';

export const PWA_INSTALL_OPEN_EVENT = 'caesar:open-pwa-install';
export const PWA_STANDALONE_CHANGED_EVENT = 'caesar:pwa-standalone-changed';
const PWA_DISMISS_STORAGE_KEY = 'caesar_pwa_install_dismissed_v306';
const SPLASH_SESSION_KEY = 'caesar_splash_seen_v296';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

function detectPlatformFlags() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isStandalone: false,
      isIos: false,
      isAndroid: false,
      isXiaomiRedmi: false,
    };
  }
  const ua = navigator.userAgent || '';
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isXiaomiRedmi = /Xiaomi|Redmi|POCO|MIUI|HyperOS|MiuiBrowser/i.test(ua);

  return { isStandalone, isIos, isAndroid, isXiaomiRedmi };
}

export default function InstallPwaModal() {
  const pathname = usePathname();
  const [lang] = useCaesarLanguage();
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState<boolean>(false);
  const [platform, setPlatform] = useState<{
    isStandalone: boolean;
    isIos: boolean;
    isAndroid: boolean;
    isXiaomiRedmi: boolean;
  }>({
    isStandalone: false,
    isIos: false,
    isAndroid: false,
    isXiaomiRedmi: false,
  });

  const dismissModal = useCallback((persist: boolean) => {
    setIsOpen(false);
    if (persist && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PWA_DISMISS_STORAGE_KEY, '1');
      } catch {
        // Ignore storage errors in private browsing
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const detected = detectPlatformFlags();
    const timer = window.setTimeout(() => {
      setPlatform(detected);
      window.dispatchEvent(
        new CustomEvent(PWA_STANDALONE_CHANGED_EVENT, {
          detail: { standalone: detected.isStandalone },
        })
      );
    }, 0);

    // Register root Service Worker for Chrome/Android PWA installability
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .catch((err) => {
          console.warn('[PWA SW] Registration notice:', err);
        });
    }

    let isDismissed = false;
    try {
      isDismissed =
        window.localStorage.getItem(PWA_DISMISS_STORAGE_KEY) === '1';
    } catch {
      isDismissed = false;
    }

    const isInviteRoute = pathname?.startsWith('/auth/accept-invite');
    let autoPromptTimer: number | null = null;

    const scheduleAutoOpen = () => {
      if (detected.isStandalone || isDismissed || isInviteRoute) return;
      if (autoPromptTimer) window.clearTimeout(autoPromptTimer);
      const waitForSplash = () => {
        let splashSeen = true;
        try {
          splashSeen = window.sessionStorage.getItem(SPLASH_SESSION_KEY) === '1';
        } catch {
          splashSeen = true;
        }
        if (splashSeen) {
          setIsOpen(true);
        } else {
          autoPromptTimer = window.setTimeout(waitForSplash, 900);
        }
      };
      autoPromptTimer = window.setTimeout(waitForSplash, 1400);
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      scheduleAutoOpen();
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      dismissModal(true);
      setPlatform((prev) => ({ ...prev, isStandalone: true }));
      window.dispatchEvent(
        new CustomEvent(PWA_STANDALONE_CHANGED_EVENT, {
          detail: { standalone: true },
        })
      );
    };

    const handleManualOpen = () => {
      setIsOpen(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener(PWA_INSTALL_OPEN_EVENT, handleManualOpen);

    // iOS Safari never fires beforeinstallprompt; gently prompt once if not dismissed
    if (detected.isIos && !detected.isStandalone && !isDismissed && !isInviteRoute) {
      scheduleAutoOpen();
    }

    return () => {
      window.clearTimeout(timer);
      if (autoPromptTimer) window.clearTimeout(autoPromptTimer);
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener(PWA_INSTALL_OPEN_EVENT, handleManualOpen);
    };
  }, [pathname, dismissModal]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissModal(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, dismissModal]);

  const handleNativeInstall = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        dismissModal(true);
      }
    } catch {
      // User cancelled or browser blocked prompt
    } finally {
      setInstalling(false);
      setDeferredPrompt(null);
    }
  };

  if (!isOpen || platform.isStandalone) return null;

  const tp = DICTIONARY[lang].pwa;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4 animate-fade-in select-none font-sans"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-title"
      onClick={() => dismissModal(true)}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-white dark:bg-[#0f172a] border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile sheet handle */}
        <div className="sm:hidden flex justify-center -mt-1 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/icon-192.png?v=3.0.6"
              alt="Caesar Central Hub"
              className="w-12 h-12 rounded-2xl border border-slate-200 dark:border-slate-700 shrink-0 bg-[#090d16]"
            />
            <div className="min-w-0">
              <span className="inline-block px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800 mb-1">
                {tp.badge}
              </span>
              <h2
                id="pwa-install-title"
                className="text-base font-bold text-slate-900 dark:text-white uppercase tracking-tight leading-tight"
              >
                {tp.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dismissModal(true)}
            aria-label={tp.btnDismiss}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        <p className="text-xs font-light text-slate-600 dark:text-slate-300 leading-relaxed">
          {tp.subtitle}
        </p>

        {/* Platform-Specific Install Flow */}
        {platform.isIos ? (
          <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              {tp.iosGuideTitle}
            </div>
            <div className="flex items-start gap-2.5 text-xs">
              <span className="w-6 h-6 rounded-lg bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                1
              </span>
              <div className="font-light text-slate-700 dark:text-slate-200 leading-snug pt-0.5">
                {tp.iosStep1}
              </div>
            </div>
            <div className="flex items-start gap-2.5 text-xs">
              <span className="w-6 h-6 rounded-lg bg-blue-600 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                2
              </span>
              <div className="font-light text-slate-700 dark:text-slate-200 leading-snug pt-0.5">
                {tp.iosStep2}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {deferredPrompt ? (
              <button
                type="button"
                onClick={handleNativeInstall}
                disabled={installing}
                className="w-full h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <svg
                  className="w-4 h-4 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                  />
                </svg>
                <span>{installing ? tp.installing : tp.btnInstallApp}</span>
              </button>
            ) : (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  {tp.chromeFallbackTitle}
                </div>
                <p className="font-light text-slate-600 dark:text-slate-300 leading-relaxed">
                  {tp.chromeFallbackDesc}
                </p>
              </div>
            )}

            {/* Concise 2-step Redmi / Xiaomi MIUI / HyperOS Shortcut Permission Note */}
            {(platform.isXiaomiRedmi || platform.isAndroid) && (
              <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-1.5 text-[11px]">
                <div className="font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider text-[10px]">
                  {tp.redmiNoteTitle}
                </div>
                <p className="font-light text-amber-900/90 dark:text-amber-200/90 leading-snug">
                  1. {tp.redmiStep1}
                </p>
                <p className="font-light text-amber-900/90 dark:text-amber-200/90 leading-snug">
                  2. {tp.redmiStep2}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Footer Dismiss */}
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={() => dismissModal(true)}
            className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
          >
            {tp.btnDismiss}
          </button>
        </div>
      </div>
    </div>
  );
}
