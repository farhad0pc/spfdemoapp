'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { supabase } from '@/lib/supabaseClient';
import { DICTIONARY, useCaesarLanguage } from '@/lib/i18n';
import ModuleLauncher, {
  ActiveModuleKey,
  isActiveModuleKey,
  renderLauncherModuleIcon,
} from '@/components/ModuleLauncher';

export default function LoginPage() {
  const router = useRouter();
  const [lang] = useCaesarLanguage();

  // Step 1 (Module Launcher) vs Step 2 (Credential Form)
  const [selectedModule, setSelectedModule] = useState<ActiveModuleKey | null>(
    null
  );

  // Credential Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Forgot Password Modal State
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);

  // Pre-select module and surface session/lockout notices from URL query params
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const modParam = params.get('module');
    if (isActiveModuleKey(modParam)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedModule(modParam);
    }

    const reason = params.get('reason');
    if (reason === 'session_expired') {
      setErrorMessage(
        lang === 'tr'
          ? 'Güvenlik politikası gereği 48 saatlik oturum süreniz dolmuştur. Lütfen tekrar giriş yapınız.'
          : 'Your 48-hour session limit has expired. Please sign in again.'
      );
    } else if (reason === 'account_locked') {
      setErrorMessage(
        lang === 'tr'
          ? 'Hesabınız aktif değil veya askıya alınmıştır. Sistem yöneticisi ile iletişime geçiniz.'
          : 'Your account is inactive or suspended. Please contact your system administrator.'
      );
    }

    if (params.get('activated') === '1') {
      setSuccessMessage(
        lang === 'tr'
          ? 'Hesap Durumu: AKTİF — Parolanızla giriş yapabilirsiniz.'
          : 'Account Status: ACTIVE — You may now sign in with your password.'
      );
    }
  }, [lang]);

  const tl = DICTIONARY[lang].launcher;
  const ts = DICTIONARY[lang].sidebar;

  const t = {
    title: tl.title,
    subtitle: tl.subtitle,
    badge: ts.version,
    lblEmail:
      lang === 'tr'
        ? 'Kurumsal E-posta Adresi'
        : 'Corporate Email Address',
    lblPassword: lang === 'tr' ? 'Parola' : 'Password',
    btnLogin: lang === 'tr' ? 'Sisteme Giriş Yap' : 'Sign In to Portal',
    forgotPassword: lang === 'tr' ? 'Şifremi Unuttum?' : 'Forgot Password?',
    forgotTitle:
      lang === 'tr'
        ? 'Şifre Sıfırlama Bağlantısı Gönder'
        : 'Send Password Reset Link',
    forgotDesc:
      lang === 'tr'
        ? 'Kayıtlı e-posta adresinizi giriniz. Şifre sıfırlama bağlantısı iletilecektir.'
        : 'Enter your corporate email to receive a password reset link.',
    btnSendReset:
      lang === 'tr' ? 'Sıfırlama Bağlantısı Gönder' : 'Send Reset Link',
    btnCancel: lang === 'tr' ? 'İptal' : 'Cancel',
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const targetModule: ActiveModuleKey = selectedModule || 'purchasing';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(
          data.error ||
            (lang === 'tr'
              ? 'Giriş yapılamadı. Bilgilerinizi kontrol ediniz.'
              : 'Authentication failed. Please check your credentials.')
        );
        setLoading(false);
        return;
      }

      setSuccessMessage(
        lang === 'tr'
          ? 'Kimlik doğrulandı. Yönlendiriliyorsunuz...'
          : 'Authenticated. Redirecting...'
      );

      setTimeout(() => {
        router.replace(`/?module=${encodeURIComponent(targetModule)}`);
      }, 300);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail) return;
    setForgotLoading(true);
    setForgotMessage(null);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        forgotEmail.trim().toLowerCase(),
        {
          redirectTo: `${window.location.origin}/login`,
        }
      );

      if (error) {
        setForgotMessage(error.message);
      } else {
        setForgotMessage(
          lang === 'tr'
            ? 'Şifre sıfırlama talimatları e-posta adresinize gönderildi.'
            : 'Password reset instructions have been sent to your email.'
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setForgotMessage(msg);
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-slate-50 dark:bg-[#090d16] flex flex-col justify-center pt-[max(1.25rem,env(safe-area-inset-top))] pb-24 px-4 sm:px-6 lg:px-8 transition-colors select-none font-sans">
      {/* STEP 1: PRE-AUTHENTICATION PRIMARY MODULE LAUNCHER */}
      {!selectedModule ? (
        <ModuleLauncher
          lang={lang}
          onSelectModule={(modKey) => {
            setErrorMessage(null);
            setSuccessMessage(null);
            setSelectedModule(modKey);
          }}
        />
      ) : (
        /* STEP 2: CREDENTIAL AUTHENTICATION FORM */
        <div className="w-full max-w-md mx-auto animate-fade-in">
          <div className="w-full text-center px-2">
            {/* Emblem */}
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-slate-900 border border-amber-500/40 p-2 shadow-xl mb-3">
              <Image
                src="https://res.cloudinary.com/iczztnnz/image/upload/v1796022626/caesar_hub_B_no_BG.png"
                alt="Caesar Emblem"
                width={48}
                height={48}
                className="object-contain"
                priority
              />
            </div>

            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white uppercase break-words">
              {t.title}
            </h2>
            <p className="mt-1 text-xs font-light tracking-[0.15em] text-slate-500 dark:text-slate-400 uppercase break-words">
              {t.subtitle}
            </p>
            <span className="inline-block mt-2 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-300 dark:border-amber-800">
              {t.badge}
            </span>
          </div>

          <div className="mt-5 w-full">
            <div className="w-full max-w-md mx-auto overflow-hidden bg-white dark:bg-[#0f172a] py-6 px-4 sm:py-7 sm:px-8 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 space-y-5">
              {/* Target Module Banner & <- Change Module Action (Wraps Cleanly on Mobile) */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center justify-center shrink-0">
                    <div className="scale-75">
                      {renderLauncherModuleIcon(selectedModule)}
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block truncate">
                      {tl.targetWorkspace}
                    </span>
                    <span className="text-xs font-bold text-slate-900 dark:text-white uppercase break-words leading-snug block">
                      {tl.modules[selectedModule]}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setSuccessMessage(null);
                    setSelectedModule(null);
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
                >
                  {tl.changeModule}
                </button>
              </div>

              {/* Feedback Alerts */}
              {errorMessage && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-400 flex items-center space-x-2">
                  <svg
                    className="w-4 h-4 shrink-0 text-rose-500"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <span className="break-words">{errorMessage}</span>
                </div>
              )}

              {successMessage && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center space-x-2">
                  <svg
                    className="w-4 h-4 shrink-0 text-emerald-500"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                  <span className="break-words">{successMessage}</span>
                </div>
              )}

              {/* Single Clean Credential Form */}
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    {t.lblEmail}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@caesar-projects.com"
                    className="w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      {t.lblPassword}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setForgotEmail(email);
                        setShowForgotModal(true);
                      }}
                      className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {t.forgotPassword}
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] h-11 sm:h-10 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
                >
                  {loading ? '...' : t.btnLogin}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* FORGOT PASSWORD MODAL */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm animate-fade-in">
          <div className="w-[calc(100vw-1rem)] sm:w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white uppercase">
              {t.forgotTitle}
            </h3>
            <p className="text-xs font-light text-slate-500 dark:text-slate-400">
              {t.forgotDesc}
            </p>

            {forgotMessage && (
              <div className="p-3 bg-blue-50 dark:bg-blue-950/60 rounded-xl text-xs font-bold text-blue-700 dark:text-blue-300">
                {forgotMessage}
              </div>
            )}

            <form onSubmit={handleForgotPassword} className="space-y-3">
              <input
                type="email"
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="name@caesar-projects.com"
                className="w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden"
              />

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  className="min-h-[44px] h-10 px-4 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.btnCancel}
                </button>
                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="min-h-[44px] h-10 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  {forgotLoading ? '...' : t.btnSendReset}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
