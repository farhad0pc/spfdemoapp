'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { startAuthentication } from '@simplewebauthn/browser';
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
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
  const [scanBridgeToken, setScanBridgeToken] = useState<string | null>(null);

  // Credential Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // TOTP Step-Up Challenge State
  const [mfaChallenge, setMfaChallenge] = useState<{
    factorId: string;
    email: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  // Forgot Password Modal State
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);

  // Pre-select module, preserve scan_bridge pairing token, and surface session/lockout/MFA notices
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const modParam = params.get('module');
    const bridgeParam = params.get('scan_bridge')?.trim() || null;

    if (bridgeParam) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setScanBridgeToken(bridgeParam);
    }

    if (isActiveModuleKey(modParam)) {
      setSelectedModule(modParam);
    } else if (bridgeParam) {
      setSelectedModule('depot');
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
    } else if (reason === 'mfa_required') {
      void (async () => {
        const { data: userRes } = await supabase.auth.getUser();
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const verifiedTotp = factors?.totp?.find(
          (f) => f.status === 'verified'
        );
        if (verifiedTotp && userRes.user?.email) {
          setSelectedModule((prev) => prev || 'purchasing');
          setMfaChallenge({
            factorId: verifiedTotp.id,
            email: userRes.user.email,
          });
        }
      })();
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
    btnPasskey:
      lang === 'tr'
        ? 'Passkey ile Giriş (Touch ID / Face ID)'
        : 'Sign in with Passkey (Touch ID / Face ID)',
    orDivider: lang === 'tr' ? 'veya biyometrik anahtar' : 'or biometric passkey',
    totpTitle:
      lang === 'tr'
        ? '2 Adımlı Doğrulama (TOTP)'
        : 'Two-Factor Verification (TOTP)',
    totpDesc:
      lang === 'tr'
        ? 'Doğrulayıcı uygulamanızdaki 6 haneli tek kullanımlık kodu giriniz.'
        : 'Enter the 6-digit code from your Authenticator App.',
    btnVerifyTotp:
      lang === 'tr' ? 'Doğrula ve Giriş Yap' : 'Verify & Complete Sign In',
    btnBackToCreds:
      lang === 'tr' ? '← Geri Dön' : '← Back to Sign In',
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

  const buildPostLoginUrl = (targetModule: ActiveModuleKey): string => {
    const nextParams = new URLSearchParams({ module: targetModule });
    if (scanBridgeToken) {
      nextParams.set('scan_bridge', scanBridgeToken);
    }
    return `/?${nextParams.toString()}`;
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
        const localizedErr =
          lang === 'tr'
            ? data.error_tr || data.error
            : data.error_en || data.error;
        setErrorMessage(
          localizedErr ||
            (lang === 'tr'
              ? 'Giriş yapılamadı. Bilgilerinizi kontrol ediniz.'
              : 'Authentication failed. Please check your credentials.')
        );
        setLoading(false);
        return;
      }

      if (data.mfa_required && data.factor_id) {
        setMfaChallenge({
          factorId: String(data.factor_id),
          email: String(data.email || email.trim().toLowerCase()),
        });
        setLoading(false);
        return;
      }

      setSuccessMessage(
        lang === 'tr'
          ? 'Kimlik doğrulandı. Yönlendiriliyorsunuz...'
          : 'Authenticated. Redirecting...'
      );

      setTimeout(() => {
        router.replace(buildPostLoginUrl(targetModule));
      }, 300);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setLoading(false);
    }
  };

  const handleTotpVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge || totpCode.trim().length < 6) return;

    setLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    const targetModule: ActiveModuleKey = selectedModule || 'purchasing';

    try {
      const res = await fetch('/api/auth/mfa/verify-totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'login',
          factor_id: mfaChallenge.factorId,
          code: totpCode.trim(),
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        const localizedErr =
          lang === 'tr'
            ? data.error_tr || data.error
            : data.error_en || data.error;
        setErrorMessage(
          localizedErr ||
            (lang === 'tr'
              ? 'Doğrulama kodu geçersiz.'
              : 'Invalid verification code.')
        );
        setLoading(false);
        return;
      }

      setSuccessMessage(
        lang === 'tr'
          ? '2FA doğrulandı. Yönlendiriliyorsunuz...'
          : '2FA verified. Redirecting...'
      );
      setTimeout(() => {
        router.replace(buildPostLoginUrl(targetModule));
      }, 300);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setPasskeyLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    const targetModule: ActiveModuleKey = selectedModule || 'purchasing';

    try {
      const optRes = await fetch('/api/auth/passkey/login-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim() ? email.trim().toLowerCase() : undefined,
        }),
      });

      const optData = await optRes.json();
      if (!optRes.ok || !optData.options) {
        const localizedErr =
          lang === 'tr'
            ? optData.error_tr || optData.error
            : optData.error_en || optData.error;
        setErrorMessage(
          localizedErr ||
            (lang === 'tr'
              ? 'Passkey oturumu başlatılamadı.'
              : 'Unable to start Passkey authentication.')
        );
        setPasskeyLoading(false);
        return;
      }

      const assertion = await startAuthentication({
        optionsJSON: optData.options as PublicKeyCredentialRequestOptionsJSON,
      });

      const verifyRes = await fetch('/api/auth/passkey/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response: assertion }),
      });

      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        const localizedErr =
          lang === 'tr'
            ? verifyData.error_tr || verifyData.error
            : verifyData.error_en || verifyData.error;
        setErrorMessage(
          localizedErr ||
            (lang === 'tr'
              ? 'Passkey doğrulanamadı.'
              : 'Passkey verification failed.')
        );
        setPasskeyLoading(false);
        return;
      }

      setSuccessMessage(
        lang === 'tr'
          ? 'Biyometrik Passkey doğrulandı. Yönlendiriliyorsunuz...'
          : 'Biometric Passkey verified. Redirecting...'
      );
      setTimeout(() => {
        router.replace(buildPostLoginUrl(targetModule));
      }, 300);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setPasskeyLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) return;
    setForgotLoading(true);
    setForgotMessage(null);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: forgotEmail.trim().toLowerCase(),
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;

      if (!res.ok) {
        const localizedErr =
          lang === 'tr'
            ? (typeof data.error_tr === 'string' && data.error_tr) ||
              (typeof data.error === 'string' && data.error)
            : (typeof data.error_en === 'string' && data.error_en) ||
              (typeof data.error === 'string' && data.error);
        setForgotMessage(
          localizedErr ||
            (lang === 'tr'
              ? 'Şifre sıfırlama bağlantısı gönderilemedi.'
              : 'Unable to send password reset link.')
        );
      } else {
        const localizedSuccess =
          lang === 'tr'
            ? (typeof data.message_tr === 'string' && data.message_tr) ||
              (typeof data.message === 'string' && data.message)
            : (typeof data.message_en === 'string' && data.message_en) ||
              (typeof data.message === 'string' && data.message);
        setForgotMessage(
          localizedSuccess ||
            (lang === 'tr'
              ? 'Bu e-posta adresine kayıtlı aktif bir kurumsal hesap varsa, parola sıfırlama bağlantısı gönderilmiştir.'
              : 'If an active corporate account matches this email, a password reset link has been sent.')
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
        /* STEP 2: CREDENTIAL & PASSKEY / TOTP AUTHENTICATION FORM */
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
              {/* Target Module Banner & <- Change Module Action */}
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
                    setMfaChallenge(null);
                    setSelectedModule(null);
                  }}
                  className="h-10 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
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

              {mfaChallenge ? (
                /* TOTP 2FA CHALLENGE STEP */
                <form onSubmit={handleTotpVerify} className="space-y-4">
                  <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800">
                    <div className="text-xs font-bold text-blue-900 dark:text-blue-200 uppercase">
                      {t.totpTitle}
                    </div>
                    <p className="text-[11px] font-light text-blue-700 dark:text-blue-300 mt-0.5">
                      {t.totpDesc}
                    </p>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                      {mfaChallenge.email}
                    </div>
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoFocus
                    required
                    value={totpCode}
                    onChange={(e) =>
                      setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="123456"
                    className="w-full h-10 px-3.5 text-center tracking-[0.45em] font-mono text-base font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMfaChallenge(null);
                        setTotpCode('');
                        setErrorMessage(null);
                      }}
                      className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {t.btnBackToCreds}
                    </button>
                    <button
                      type="submit"
                      disabled={loading || totpCode.length < 6}
                      className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
                    >
                      {loading ? '...' : t.btnVerifyTotp}
                    </button>
                  </div>
                </form>
              ) : (
                /* CREDENTIAL + PASSKEY AUTHENTICATION FORM */
                <>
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
                        className="w-full h-10 px-3.5 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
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
                        className="w-full h-10 px-3.5 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading || passkeyLoading}
                      className="w-full h-10 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
                    >
                      {loading ? '...' : t.btnLogin}
                    </button>
                  </form>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                    <span className="shrink-0 mx-3 text-[10px] font-light uppercase tracking-wider text-slate-400">
                      {t.orDivider}
                    </span>
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  </div>

                  <button
                    type="button"
                    disabled={loading || passkeyLoading}
                    onClick={handlePasskeyLogin}
                    className="w-full h-10 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-white rounded-xl border border-amber-500/40 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>🔐</span>
                    <span>{passkeyLoading ? '...' : t.btnPasskey}</span>
                  </button>
                </>
              )}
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
                className="w-full h-10 px-3.5 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden"
              />

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  className="h-10 px-4 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.btnCancel}
                </button>
                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="h-10 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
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
