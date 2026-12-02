'use client';

/* eslint-disable @next/next/no-img-element */
import React, { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { supabase } from '@/lib/supabaseClient';

interface MandatoryMfaGateModalProps {
  isOpen: boolean;
  lang: 'tr' | 'en';
  userEmail: string;
  roleTitle: string;
  rpId?: string;
  onEnrolled: () => void;
  onLogout: () => void;
}

export default function MandatoryMfaGateModal({
  isOpen,
  lang,
  userEmail,
  roleTitle,
  rpId,
  onEnrolled,
  onLogout,
}: MandatoryMfaGateModalProps) {
  const [activeTab, setActiveTab] = useState<'PASSKEY' | 'TOTP'>('PASSKEY');
  const [deviceName, setDeviceName] = useState('MacBook Touch ID / Face ID');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // TOTP Enrollment State
  const [totpFactorId, setTotpFactorId] = useState<string | null>(null);
  const [totpQrUri, setTotpQrUri] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  if (!isOpen) return null;

  const t = {
    badge:
      lang === 'tr'
        ? 'ZORUNLU GÜVENLİK KAPISI • KADEME 0–1'
        : 'MANDATORY SECURITY GATE • TIER 0–1',
    title:
      lang === 'tr'
        ? 'Çok Faktörlü Kimlik Doğrulama (MFA) Kurulumu'
        : 'Multi-Factor Authentication (MFA) Setup Required',
    subtitle:
      lang === 'tr'
        ? 'Üst yönetim ve sistem yöneticisi hesaplarının çalışma alanına erişebilmesi için en az bir Passkey (Touch ID / Face ID) veya Doğrulayıcı Uygulama (TOTP) tanımlaması zorunludur.'
        : 'Executive and System Administrator accounts must enroll at least one Passkey (Touch ID / Face ID) or Authenticator App (TOTP) before accessing workspace modules.',
    tabPasskey:
      lang === 'tr'
        ? 'Passkey (Touch ID / Face ID)'
        : 'Passkey (Touch ID / Face ID)',
    tabTotp:
      lang === 'tr'
        ? 'Doğrulayıcı Uygulama (TOTP)'
        : 'Authenticator App (TOTP)',
    deviceLabel:
      lang === 'tr' ? 'Cihaz / Anahtar Etiketi' : 'Device / Passkey Label',
    enrollPasskey:
      lang === 'tr'
        ? 'Biyometrik Passkey Kaydet'
        : 'Enroll Biometric Passkey',
    passkeyBusy:
      lang === 'tr' ? 'Cihaz bekleniyor...' : 'Waiting for authenticator...',
    startTotp:
      lang === 'tr'
        ? 'QR Kodu Oluştur'
        : 'Generate Authenticator QR Code',
    scanQr:
      lang === 'tr'
        ? 'Google Authenticator, 1Password veya Authy ile QR kodu okutun ya da gizli anahtarı girin:'
        : 'Scan this QR code with Google Authenticator, 1Password, or Authy, or enter the secret key:',
    secretLbl: lang === 'tr' ? 'Gizli Anahtar' : 'Secret Key',
    codeLbl:
      lang === 'tr' ? '6 Haneli Doğrulama Kodu' : '6-Digit Verification Code',
    verifyTotp:
      lang === 'tr' ? 'Kodu Doğrula & Etkinleştir' : 'Verify & Activate TOTP',
    signOut: lang === 'tr' ? 'Oturumu Kapat' : 'Sign Out',
  };

  const handleEnrollPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const optRes = await fetch('/api/auth/passkey/register-options', {
        method: 'POST',
      });
      const optData = await optRes.json();
      if (!optRes.ok || !optData.options) {
        setErrorMsg(
          lang === 'tr'
            ? optData.error_tr || optData.error || 'Kayıt başlatılamadı.'
            : optData.error_en || optData.error || 'Failed to start registration.'
        );
        setBusy(false);
        return;
      }

      const registrationResponse = await startRegistration({
        optionsJSON: optData.options as PublicKeyCredentialCreationOptionsJSON,
      });

      const verifyRes = await fetch('/api/auth/passkey/register-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          response: registrationResponse,
          device_name: deviceName.trim() || 'Primary Passkey',
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        setErrorMsg(
          lang === 'tr'
            ? verifyData.error_tr || verifyData.error || 'Passkey doğrulanamadı.'
            : verifyData.error_en || verifyData.error || 'Passkey verification failed.'
        );
        setBusy(false);
        return;
      }

      setSuccessMsg(
        lang === 'tr'
          ? 'Passkey başarıyla kaydedildi! Çalışma alanına aktarılıyorsunuz...'
          : 'Passkey enrolled! Unlocking workspace...'
      );
      setTimeout(() => {
        onEnrolled();
      }, 600);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleStartTotp = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      // Clean up any stale unverified TOTP factors so enrollment never collides
      const { data: existingFactors } = await supabase.auth.mfa.listFactors();
      for (const f of existingFactors?.totp || []) {
        if (f.status !== 'verified') {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Caesar Authenticator (${Date.now()})`,
      });

      if (error || !data) {
        setErrorMsg(
          error?.message ||
            (lang === 'tr'
              ? 'TOTP kurulumu başlatılamadı.'
              : 'Failed to initialize TOTP enrollment.')
        );
        setBusy(false);
        return;
      }

      setTotpFactorId(data.id);
      setTotpQrUri(data.totp.qr_code);
      setTotpSecret(data.totp.secret);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpFactorId || totpCode.trim().length < 6) return;

    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const { error: challengeErr } =
        await supabase.auth.mfa.challengeAndVerify({
          factorId: totpFactorId,
          code: totpCode.trim(),
        });

      if (challengeErr) {
        setErrorMsg(
          lang === 'tr'
            ? 'Geçersiz 6 haneli kod. Lütfen tekrar deneyin.'
            : 'Invalid 6-digit code. Please try again.'
        );
        setBusy(false);
        return;
      }

      await fetch('/api/auth/mfa/verify-totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'enroll',
          factor_id: totpFactorId,
        }),
      });

      setSuccessMsg(
        lang === 'tr'
          ? 'Doğrulayıcı uygulama etkinleştirildi! Çalışma alanına aktarılıyorsunuz...'
          : 'Authenticator App activated! Unlocking workspace...'
      );
      setTimeout(() => {
        onEnrolled();
      }, 600);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-3 sm:p-4 font-sans animate-fade-in">
      <div className="bg-white dark:bg-[#0f172a] border-2 border-amber-500/40 rounded-2xl w-[calc(100vw-1rem)] sm:w-full max-w-lg max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/20">
          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700 mb-1.5">
            {t.badge}
          </span>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white uppercase">
            {t.title}
          </h2>
          <p className="text-xs font-light text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
            {t.subtitle}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span>{userEmail}</span>
            <span>•</span>
            <span className="font-bold text-blue-600 dark:text-blue-400">
              {roleTitle}
            </span>
            {rpId && (
              <>
                <span>•</span>
                <span>RP: {rpId}</span>
              </>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Method Switcher */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('PASSKEY');
                setErrorMsg(null);
              }}
              className={`h-10 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                activeTab === 'PASSKEY'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              {t.tabPasskey}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('TOTP');
                setErrorMsg(null);
              }}
              className={`h-10 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                activeTab === 'TOTP'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              {t.tabTotp}
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              {successMsg}
            </div>
          )}

          {activeTab === 'PASSKEY' ? (
            <form
              onSubmit={handleEnrollPasskey}
              className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t.deviceLabel}
                </label>
                <input
                  type="text"
                  required
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="w-full h-10 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider transition-colors shadow-md cursor-pointer"
              >
                {busy ? t.passkeyBusy : t.enrollPasskey}
              </button>
            </form>
          ) : (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-4">
              {!totpQrUri ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStartTotp}
                  className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider transition-colors shadow-md cursor-pointer"
                >
                  {busy ? '...' : t.startTotp}
                </button>
              ) : (
                <form onSubmit={handleVerifyTotp} className="space-y-4">
                  <p className="text-xs font-light text-slate-600 dark:text-slate-300">
                    {t.scanQr}
                  </p>
                  <div className="flex flex-col items-center gap-2">
                    <img
                      src={totpQrUri}
                      alt="TOTP QR Code"
                      className="w-40 h-40 rounded-xl bg-white p-2 border border-slate-200"
                    />
                    {totpSecret && (
                      <div className="w-full p-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          {t.secretLbl}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-900 dark:text-white select-all break-all">
                          {totpSecret}
                        </span>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                      {t.codeLbl}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      value={totpCode}
                      onChange={(e) =>
                        setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="123456"
                      className="w-full h-10 px-3.5 text-center tracking-[0.4em] font-mono text-sm font-bold rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || totpCode.length < 6}
                    className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider transition-colors shadow-md cursor-pointer"
                  >
                    {busy ? '...' : t.verifyTotp}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
          <button
            type="button"
            onClick={onLogout}
            className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {t.signOut}
          </button>
        </div>
      </div>
    </div>
  );
}
