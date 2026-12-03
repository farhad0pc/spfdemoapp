'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabaseClient';
import { ROLE_METADATA } from '@/lib/rbac';
import { useCaesarLanguage } from '@/lib/i18n';
import { RoleTier, DepartmentCode, AuthorityTier } from '@/types/requisition';

interface InviteMeta {
  valid: boolean;
  mode: 'token' | 'supabase' | 'recovery';
  email: string;
  full_name: string;
  target_role: RoleTier;
  target_department: DepartmentCode;
  target_tier: AuthorityTier;
  expires_at: string;
}

function AcceptInviteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [lang] = useCaesarLanguage();

  const token = searchParams.get('token')?.trim() || '';
  const resetToken = searchParams.get('reset_token')?.trim() || '';
  const code = searchParams.get('code')?.trim() || '';
  const tokenHash = searchParams.get('token_hash')?.trim() || '';
  const otpType = searchParams.get('type')?.trim() || 'invite';
  const recoveryParam = searchParams.get('recovery')?.trim() === '1';

  const [loading, setLoading] = useState<boolean>(true);
  const [inviteMeta, setInviteMeta] = useState<InviteMeta | null>(null);
  const [isRecoveryMode, setIsRecoveryMode] = useState<boolean>(
    Boolean(resetToken) || otpType === 'recovery' || recoveryParam
  );
  const [hashTokens, setHashTokens] = useState<{
    access_token: string;
    refresh_token: string;
  } | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string>('');
  const [recoveryTokenHash, setRecoveryTokenHash] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const t = {
    recoveryPkceNotice:
      lang === 'tr'
        ? 'Bu parola sıfırlama bağlantısı farklı bir cihazda açıldı. Lütfen sıfırlama isteğini başlattığınız tarayıcıdan açın veya sistem yöneticisinden yeni bir sıfırlama bağlantısı/geçici parola talep ediniz.'
        : 'This password recovery link was opened on a different device. Please open it in the browser where the reset was requested, or ask an administrator for a fresh reset link or temporary password.',
    verifying: isRecoveryMode
      ? lang === 'tr'
        ? 'Parola sıfırlama bağlantısı doğrulanıyor...'
        : 'Verifying password reset link...'
      : lang === 'tr'
      ? 'Davet bağlantısı doğrulanıyor...'
      : 'Verifying invitation link...',
    heading: isRecoveryMode
      ? lang === 'tr'
        ? 'PAROLA SIFIRLAMA & YENİ ŞİFRE BELİRLEME'
        : 'PASSWORD RECOVERY & RESET'
      : lang === 'tr'
      ? 'HESAP AKTİVASYONU & PAROLA BELİRLEME'
      : 'ACCOUNT ACTIVATION & PASSWORD SETUP',
    sub: isRecoveryMode
      ? lang === 'tr'
        ? 'Caesar Central Hub • Güvenli Parola Yenileme'
        : 'Caesar Central Hub • Secure Password Recovery'
      : lang === 'tr'
      ? 'Caesar Satın Alma & Operasyon Platformu • 2D RBAC Katılım'
      : 'Caesar Operations & Purchasing Platform • 2D RBAC Onboarding',
    invitedUser: isRecoveryMode
      ? lang === 'tr'
        ? 'Hesap Sahibi'
        : 'Account Holder'
      : lang === 'tr'
      ? 'Davet Edilen Kullanıcı'
      : 'Invited Personnel',
    verifiedBadge: isRecoveryMode
      ? lang === 'tr'
        ? 'GÜVENLİ SIFIRLAMA'
        : 'VERIFIED RECOVERY'
      : lang === 'tr'
      ? 'DOĞRULANDI'
      : 'VERIFIED',
    assignedRole: lang === 'tr' ? 'Atanan Rol' : 'Assigned Role',
    deptTier: lang === 'tr' ? 'Departman / Kademe' : 'Department / Tier',
    newPasswordLbl:
      lang === 'tr' ? 'Yeni Parola Belirleyin *' : 'Create New Password *',
    newPasswordPh:
      lang === 'tr' ? 'En az 8 karakter' : 'Minimum 8 characters',
    confirmPasswordLbl:
      lang === 'tr' ? 'Parolayı Yeniden Girin *' : 'Confirm Password *',
    confirmPasswordPh:
      lang === 'tr' ? 'Parolayı onaylayın' : 'Re-enter password',
    submitIdle: isRecoveryMode
      ? lang === 'tr'
        ? 'Yeni Parolayı Kaydet & Giriş Yap'
        : 'Save New Password & Sign In'
      : lang === 'tr'
      ? 'Parolayı Kaydet & Hesabı Aç'
      : 'Save Password & Activate Account',
    submitBusy: isRecoveryMode
      ? lang === 'tr'
        ? 'Parola Güncelleniyor...'
        : 'Updating Password...'
      : lang === 'tr'
      ? 'Hesap Aktifleştiriliyor...'
      : 'Activating Account...',
    backToLogin:
      lang === 'tr' ? 'Giriş Sayfasına Git' : 'Go to Sign In',
    invalidInvite: isRecoveryMode
      ? lang === 'tr'
        ? 'Parola sıfırlama belirteci eksik veya süresi dolmuş.'
        : 'Password reset token is missing or has expired.'
      : lang === 'tr'
      ? 'Davet belirteci eksik veya geçersiz.'
      : 'Invitation token is missing or invalid.',
    pwdMinErr:
      lang === 'tr'
        ? 'Parolanız en az 8 karakter uzunluğunda olmalıdır.'
        : 'Your password must be at least 8 characters long.',
    pwdMismatchErr:
      lang === 'tr'
        ? 'Parolalar birbiriyle eşleşmiyor.'
        : 'Passwords do not match.',
    activatedMsg: isRecoveryMode
      ? lang === 'tr'
        ? 'Parolanız güncellendi! Giriş sayfasına yönlendiriliyorsunuz...'
        : 'Password updated! Redirecting to sign in...'
      : lang === 'tr'
      ? 'Hesabınız AKTİF! Çalışma alanına yönlendiriliyorsunuz...'
      : 'Account ACTIVE! Redirecting to workspace...',
  };

  useEffect(() => {
    let ignore = false;

    const verifyInvite = async () => {
      try {
        // Track A/B Unified Bot-Proof Reset Token (?reset_token=<raw>)
        if (resetToken) {
          if (!ignore) {
            setIsRecoveryMode(true);
          }
          await supabase.auth.signOut({ scope: 'local' });

          const res = await fetch(
            `/api/auth/reset-password?token=${encodeURIComponent(resetToken)}`
          );
          const data = await res.json();

          if (ignore) return;

          if (!res.ok) {
            const localizedErr =
              lang === 'tr'
                ? data.error_tr || data.error
                : data.error_en || data.error;
            setErrorMessage(localizedErr || t.invalidInvite);
            return;
          }

          setInviteMeta(data as InviteMeta);
          return;
        }

        let accessTokenFromHash = '';
        let refreshTokenFromHash = '';
        let hashType = '';

        if (typeof window !== 'undefined' && window.location.hash) {
          const hashParams = new URLSearchParams(
            window.location.hash.replace(/^#/, '')
          );
          accessTokenFromHash = hashParams.get('access_token') || '';
          refreshTokenFromHash = hashParams.get('refresh_token') || '';
          hashType = hashParams.get('type') || '';
        }

        const effectiveRecovery =
          otpType === 'recovery' || recoveryParam || hashType === 'recovery';

        if (!ignore && effectiveRecovery) {
          setIsRecoveryMode(true);
        }

        const hasInviteCredential = Boolean(
          token || code || tokenHash || accessTokenFromHash
        );

        if (!hasInviteCredential) {
          await supabase.auth.signOut({ scope: 'local' });
          if (!ignore) {
            setErrorMessage(t.invalidInvite);
            setLoading(false);
          }
          return;
        }

        let exchangedAccessToken = accessTokenFromHash;
        let exchangedRefreshToken = refreshTokenFromHash;

        if (accessTokenFromHash && refreshTokenFromHash) {
          await supabase.auth.signOut({ scope: 'local' });
          await supabase.auth.setSession({
            access_token: accessTokenFromHash,
            refresh_token: refreshTokenFromHash,
          });
        } else if (code) {
          const { data: exchanged, error: exchangeErr } =
            await supabase.auth.exchangeCodeForSession(code);
          if (!exchangeErr && exchanged?.session?.access_token) {
            exchangedAccessToken = exchanged.session.access_token;
            exchangedRefreshToken = exchanged.session.refresh_token || '';
          } else if (effectiveRecovery) {
            if (!ignore) {
              setErrorMessage(t.recoveryPkceNotice);
              setLoading(false);
            }
            return;
          }
        } else if (tokenHash && effectiveRecovery) {
          const { data: otpData, error: otpErr } =
            await supabase.auth.verifyOtp({
              token_hash: tokenHash,
              type: 'recovery',
            });
          if (!otpErr && otpData?.session?.access_token) {
            exchangedAccessToken = otpData.session.access_token;
            exchangedRefreshToken = otpData.session.refresh_token || '';
          }
        } else if (!effectiveRecovery) {
          await supabase.auth.signOut({ scope: 'local' });
        }

        if (!ignore) {
          if (exchangedAccessToken) {
            setHashTokens({
              access_token: exchangedAccessToken,
              refresh_token: exchangedRefreshToken,
            });
          }
          if (code) setRecoveryCode(code);
          if (tokenHash) setRecoveryTokenHash(tokenHash);
        }

        const query = new URLSearchParams();
        const headers: Record<string, string> = {};

        if (token) {
          query.set('token', token);
        } else if (exchangedAccessToken) {
          query.set('invite_hash', '1');
          if (effectiveRecovery) query.set('type', 'recovery');
          headers.Authorization = `Bearer ${exchangedAccessToken}`;
        } else if (code) {
          query.set('code', code);
          if (effectiveRecovery) query.set('type', 'recovery');
        } else if (tokenHash) {
          query.set('token_hash', tokenHash);
          query.set('type', effectiveRecovery ? 'recovery' : otpType);
        }

        const qs = query.toString();
        const res = await fetch(
          `/api/auth/accept-invite${qs ? `?${qs}` : ''}`,
          { headers }
        );
        const data = await res.json();

        if (ignore) return;

        if (!res.ok) {
          const localizedErr =
            lang === 'tr'
              ? data.error_tr || data.error
              : data.error_en || data.error;
          setErrorMessage(localizedErr || t.invalidInvite);
          return;
        }

        const meta = data as InviteMeta;
        if (meta.mode === 'recovery') {
          setIsRecoveryMode(true);
        }
        setInviteMeta(meta);
      } catch (err: unknown) {
        if (ignore) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMessage(msg);
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    };

    void verifyInvite();
    return () => {
      ignore = true;
    };
  }, [
    token,
    resetToken,
    code,
    tokenHash,
    otpType,
    recoveryParam,
    lang,
    t.invalidInvite,
    t.recoveryPkceNotice,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteMeta) return;

    if (password.length < 8) {
      setErrorMessage(t.pwdMinErr);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage(t.pwdMismatchErr);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      if (resetToken) {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: resetToken,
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
              (lang === 'tr' ? 'Parola güncellenemedi.' : 'Password update failed.')
          );
          setSubmitting(false);
          return;
        }

        const localizedSuccess =
          lang === 'tr'
            ? data.message_tr || t.activatedMsg
            : data.message_en || t.activatedMsg;
        setSuccessMessage(localizedSuccess);
        setTimeout(() => {
          router.replace('/login');
        }, 1200);
        return;
      }

      const res = await fetch('/api/auth/accept-invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token || undefined,
          code: recoveryCode || code || undefined,
          token_hash: recoveryTokenHash || tokenHash || undefined,
          password,
          access_token: hashTokens?.access_token,
          refresh_token: hashTokens?.refresh_token,
          flow: isRecoveryMode ? 'recovery' : 'invite',
          type: isRecoveryMode ? 'recovery' : undefined,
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
            (lang === 'tr' ? 'İşlem başarısız oldu.' : 'Operation failed.')
        );
        setSubmitting(false);
        return;
      }

      setSuccessMessage(t.activatedMsg);
      setTimeout(() => {
        if (isRecoveryMode) {
          router.replace(data.authenticated ? '/' : '/login');
        } else {
          router.replace(data.authenticated ? '/?activated=1' : '/login?activated=1');
        }
      }, 900);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] flex items-center justify-center font-sans text-slate-500 dark:text-slate-400 text-xs font-light">
        {t.verifying}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] flex flex-col justify-center py-12 sm:px-6 lg:px-8 select-none font-sans">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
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

        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white uppercase">
          {t.heading}
        </h2>
        <p className="mt-1 text-xs font-light text-slate-500 dark:text-slate-400">
          {t.sub}
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-white dark:bg-[#0f172a] py-8 px-6 sm:px-10 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 space-y-5">
          {errorMessage && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-400">
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div className="space-y-3">
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {successMessage}
              </div>
              {isRecoveryMode && (
                <button
                  type="button"
                  onClick={() => router.replace('/login')}
                  className="w-full h-10 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
                >
                  {t.backToLogin}
                </button>
              )}
            </div>
          )}

          {inviteMeta && !successMessage && (
            <>
              <div className="p-4 bg-slate-50 dark:bg-slate-900/80 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t.invitedUser}
                  </span>
                  <span className="text-[9px] font-mono text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full">
                    {t.verifiedBadge}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {inviteMeta.full_name}
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {inviteMeta.email}
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold uppercase">
                      {t.assignedRole}
                    </span>
                    <span className="font-bold text-blue-600 dark:text-blue-400">
                      {lang === 'tr'
                        ? ROLE_METADATA[inviteMeta.target_role]?.titleTr ||
                          inviteMeta.target_role
                        : ROLE_METADATA[inviteMeta.target_role]?.titleEn ||
                          inviteMeta.target_role}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold uppercase">
                      {t.deptTier}
                    </span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {inviteMeta.target_department} (Tier {inviteMeta.target_tier})
                    </span>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    {t.newPasswordLbl}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.newPasswordPh}
                    className="w-full h-10 px-3.5 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    {t.confirmPasswordLbl}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t.confirmPasswordPh}
                    className="w-full h-10 px-3.5 text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
                >
                  {submitting ? t.submitBusy : t.submitIdle}
                </button>
              </form>
            </>
          )}

          {!inviteMeta && errorMessage && (
            <div className="text-center pt-2">
              <button
                type="button"
                onClick={() => router.push('/login')}
                className="h-10 px-4 bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
              >
                {t.backToLogin}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] flex items-center justify-center font-sans text-slate-500 dark:text-slate-400 text-xs font-light">
          ...
        </div>
      }
    >
      <AcceptInviteContent />
    </Suspense>
  );
}
