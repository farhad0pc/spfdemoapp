'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { supabase } from '@/lib/supabaseClient';
import { CorporateUserProfile, RoleTier } from '@/types/requisition';
import { ROLE_METADATA, isProtectedRootUser } from '@/lib/rbac';
import { compressImageToWebP } from '@/lib/imageCompression';
import WebcamCaptureModal from '@/components/WebcamCaptureModal';

interface DepartmentSummary {
  id: string;
  code: string;
  name_en: string;
  name_tr: string;
}

interface TeamMembershipSummary {
  id: string;
  name: string;
  department: string;
  is_primary?: boolean;
}

interface SupervisorSummary {
  id: string;
  full_name: string;
  email: string;
  job_title?: string | null;
  role: RoleTier;
  department: string;
}

interface PasskeySummary {
  id: string;
  credential_id: string;
  device_name: string | null;
  rp_id: string;
  last_used_at: string | null;
  created_at: string;
}

interface TotpFactorSummary {
  id: string;
  friendly_name: string | null;
  factor_type: string;
  status: string;
  created_at: string;
}

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'tr' | 'en';
  currentRole: RoleTier;
  onProfileUpdated?: (patch: {
    fullName?: string;
    avatarUrl?: string | null;
  }) => void;
}

export default function UserProfileModal({
  isOpen,
  onClose,
  lang,
  currentRole,
  onProfileUpdated,
}: UserProfileModalProps) {
  const [profile, setProfile] = useState<CorporateUserProfile | null>(null);
  const [departments, setDepartments] = useState<DepartmentSummary[]>([]);
  const [teams, setTeams] = useState<TeamMembershipSummary[]>([]);
  const [supervisor, setSupervisor] = useState<SupervisorSummary | null>(null);
  const [rpId, setRpId] = useState<string>('');
  const [mfaRequired, setMfaRequired] = useState<boolean>(false);
  const [passkeyVerified, setPasskeyVerified] = useState<boolean>(false);
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [totpFactors, setTotpFactors] = useState<TotpFactorSummary[]>([]);

  // In-app Account Password change state (Path C)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [isWebcamOpen, setIsWebcamOpen] = useState(false);

  // TOTP enrollment state inside My Profile
  const [totpSetup, setTotpSetup] = useState<{
    factorId: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [passkeyLabel, setPasskeyLabel] = useState('MacBook Touch ID / Device');

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadProfileData = useCallback(async () => {
    try {
      const res = await fetch('/api/users/me', { method: 'GET' });
      const data = await res.json();
      if (res.ok && data.user) {
        const u = data.user as CorporateUserProfile;
        setProfile(u);
        setFullName(u.full_name || '');
        setPhoneNumber(u.phone_number || '');
        if (data.organization) {
          setDepartments(
            (data.organization.departments || []) as DepartmentSummary[]
          );
          setTeams((data.organization.teams || []) as TeamMembershipSummary[]);
          setSupervisor(
            (data.organization.supervisor || null) as SupervisorSummary | null
          );
        }
        if (data.security) {
          setRpId(String(data.security.rp_id || ''));
          setMfaRequired(Boolean(data.security.mfa_required));
          setPasskeyVerified(Boolean(data.security.passkey_verified));
          setPasskeys((data.security.passkeys || []) as PasskeySummary[]);
          setTotpFactors(
            (data.security.totp_factors || []) as TotpFactorSummary[]
          );
        }
      }
    } catch {
      // Ignore load errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let ignore = false;
    fetch('/api/users/me', { method: 'GET' })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ignore || !ok || !data?.user) return;
        const u = data.user as CorporateUserProfile;
        setProfile(u);
        setFullName(u.full_name || '');
        setPhoneNumber(u.phone_number || '');
        if (data.organization) {
          setDepartments(
            (data.organization.departments || []) as DepartmentSummary[]
          );
          setTeams((data.organization.teams || []) as TeamMembershipSummary[]);
          setSupervisor(
            (data.organization.supervisor || null) as SupervisorSummary | null
          );
        }
        if (data.security) {
          setRpId(String(data.security.rp_id || ''));
          setMfaRequired(Boolean(data.security.mfa_required));
          setPasskeyVerified(Boolean(data.security.passkey_verified));
          setPasskeys((data.security.passkeys || []) as PasskeySummary[]);
          setTotpFactors(
            (data.security.totp_factors || []) as TotpFactorSummary[]
          );
        }
      })
      .catch(() => {
        // Ignore load errors
      })
      .finally(() => {
        if (!ignore) {
          setLoading(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const roleMeta = ROLE_METADATA[profile?.role || currentRole];
  const isRoot = isProtectedRootUser(profile);
  const verifiedTotp = totpFactors.filter((f) => f.status === 'verified');
  const hasAnyMfa = passkeys.length > 0 || verifiedTotp.length > 0;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!passkeyVerified && !currentPassword) {
      setPasswordFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Mevcut parolanızı giriniz.'
            : 'Please enter your current password.',
      });
      return;
    }

    if (newPassword.length < 8) {
      setPasswordFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Yeni parola en az 8 karakter uzunluğunda olmalıdır.'
            : 'New password must be at least 8 characters long.',
      });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Yeni parolalar birbiriyle eşleşmiyor.'
            : 'New passwords do not match.',
      });
      return;
    }

    setPasswordBusy(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passkeyVerified ? undefined : currentPassword,
          newPassword,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;

      if (!res.ok) {
        const errMsg =
          lang === 'tr'
            ? (typeof data.error_tr === 'string' && data.error_tr) ||
              (typeof data.error === 'string' && data.error)
            : (typeof data.error_en === 'string' && data.error_en) ||
              (typeof data.error === 'string' && data.error);
        setPasswordFeedback({
          type: 'error',
          text:
            errMsg ||
            (lang === 'tr'
              ? 'Parola güncellenemedi.'
              : 'Failed to update password.'),
        });
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      const okMsg =
        lang === 'tr'
          ? (typeof data.message_tr === 'string' && data.message_tr) ||
            'Parolanız başarıyla güncellendi.'
          : (typeof data.message_en === 'string' && data.message_en) ||
            'Your password has been updated.';
      setPasswordFeedback({
        type: 'success',
        text: okMsg,
      });
    } catch {
      setPasswordFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Sunucu bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleSaveSelfProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;

    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          phone_number: phoneNumber.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text:
            data.error ||
            (lang === 'tr'
              ? 'Profil güncellenemedi.'
              : 'Failed to update profile.'),
        });
        return;
      }

      if (data.user) {
        setProfile(data.user as CorporateUserProfile);
      }
      onProfileUpdated?.({ fullName: fullName.trim() });
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Kişisel profil bilgileriniz güncellendi.'
            : 'Your personal profile has been updated.',
      });
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Sunucu bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAvatarFile = async (file: File) => {
    if (!profile) return;
    setAvatarBusy(true);
    setFeedback(null);

    try {
      const compressed = await compressImageToWebP(file, 256, 0.82);
      if (compressed.previewUrl) {
        URL.revokeObjectURL(compressed.previewUrl);
      }
      const formData = new FormData();
      formData.append('user_id', profile.id);
      formData.append('file', compressed.file);

      const res = await fetch('/api/users/avatar', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text:
            data.error ||
            (lang === 'tr'
              ? 'Profil fotoğrafı yüklenemedi.'
              : 'Failed to upload avatar.'),
        });
        return;
      }

      const nextUrl = (data.avatar_url as string) || null;
      setProfile((prev) => (prev ? { ...prev, avatar_url: nextUrl } : prev));
      onProfileUpdated?.({ avatarUrl: nextUrl });
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Profil fotoğrafınız güncellendi.'
            : 'Profile photo updated.',
      });
    } catch {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Fotoğraf işlenirken hata oluştu.'
            : 'Error processing photo.',
      });
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!profile) return;
    setAvatarBusy(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/users/avatar', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: profile.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text:
            data.error ||
            (lang === 'tr'
              ? 'Fotoğraf kaldırılamadı.'
              : 'Failed to remove avatar.'),
        });
        return;
      }

      setProfile((prev) => (prev ? { ...prev, avatar_url: null } : prev));
      onProfileUpdated?.({ avatarUrl: null });
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Profil fotoğrafınız kaldırıldı.'
            : 'Profile photo removed.',
      });
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAddPasskey = async () => {
    setMfaBusy(true);
    setFeedback(null);

    try {
      const optRes = await fetch('/api/auth/passkey/register-options', {
        method: 'POST',
      });
      const optData = await optRes.json();
      if (!optRes.ok || !optData.options) {
        setFeedback({
          type: 'error',
          text:
            lang === 'tr'
              ? optData.error_tr || optData.error || 'Passkey başlatılamadı.'
              : optData.error_en ||
                optData.error ||
                'Failed to start Passkey registration.',
        });
        setMfaBusy(false);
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
          device_name: passkeyLabel.trim() || 'Passkey (Touch ID / Face ID)',
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        setFeedback({
          type: 'error',
          text:
            lang === 'tr'
              ? verifyData.error_tr ||
                verifyData.error ||
                'Passkey doğrulanamadı.'
              : verifyData.error_en ||
                verifyData.error ||
                'Passkey verification failed.',
        });
        setMfaBusy(false);
        return;
      }

      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Yeni Passkey (biyometrik anahtar) eklendi.'
            : 'New Passkey enrolled successfully.',
      });
      await loadProfileData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'error', text: msg });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleRemovePasskey = async (passkeyId: string) => {
    if (
      mfaRequired &&
      passkeys.length <= 1 &&
      verifiedTotp.length === 0
    ) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Kademe 0–1 hesaplarında başka MFA yöntemi yokken son Passkey kaldırılamaz. Önce bir doğrulayıcı uygulama ekleyin.'
            : 'Tier 0–1 accounts cannot remove their last Passkey without an active Authenticator App factor.',
      });
      return;
    }

    setMfaBusy(true);
    setFeedback(null);

    try {
      const res = await fetch(`/api/auth/passkey/${passkeyId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text:
            lang === 'tr'
              ? data.error_tr || data.error || 'Passkey kaldırılamadı.'
              : data.error_en || data.error || 'Failed to remove passkey.',
        });
        return;
      }
      setFeedback({
        type: 'success',
        text:
          lang === 'tr' ? 'Passkey kaldırıldı.' : 'Passkey removed.',
      });
      await loadProfileData();
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleStartTotpEnroll = async () => {
    setMfaBusy(true);
    setFeedback(null);

    try {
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
        setFeedback({
          type: 'error',
          text:
            error?.message ||
            (lang === 'tr'
              ? 'TOTP kurulumu başlatılamadı.'
              : 'Failed to start TOTP setup.'),
        });
        return;
      }

      setTotpSetup({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      });
      setTotpVerifyCode('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'error', text: msg });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmTotpEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpSetup || totpVerifyCode.trim().length < 6) return;

    setMfaBusy(true);
    setFeedback(null);

    try {
      const { error: challengeErr } =
        await supabase.auth.mfa.challengeAndVerify({
          factorId: totpSetup.factorId,
          code: totpVerifyCode.trim(),
        });

      if (challengeErr) {
        setFeedback({
          type: 'error',
          text:
            lang === 'tr'
              ? 'Geçersiz 6 haneli doğrulama kodu.'
              : 'Invalid 6-digit verification code.',
        });
        return;
      }

      await fetch('/api/auth/mfa/verify-totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'enroll',
          factor_id: totpSetup.factorId,
        }),
      });

      setTotpSetup(null);
      setTotpVerifyCode('');
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Doğrulayıcı uygulama (TOTP) başarıyla etkinleştirildi.'
            : 'Authenticator App (TOTP) enabled.',
      });
      await loadProfileData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'error', text: msg });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleRemoveTotpFactor = async (factorId: string) => {
    if (
      mfaRequired &&
      verifiedTotp.length <= 1 &&
      passkeys.length === 0
    ) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Kademe 0–1 hesaplarında aktif Passkey yokken son TOTP faktörü kaldırılamaz.'
            : 'Tier 0–1 accounts cannot disable their last TOTP factor without an active Passkey.',
      });
      return;
    }

    setMfaBusy(true);
    setFeedback(null);

    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) {
        setFeedback({ type: 'error', text: error.message });
        return;
      }
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Doğrulayıcı uygulama bağlantısı kaldırıldı.'
            : 'Authenticator App factor removed.',
      });
      await loadProfileData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'error', text: msg });
    } finally {
      setMfaBusy(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-4 font-sans animate-fade-in">
        <div className="bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 rounded-2xl w-[calc(100vw-1rem)] sm:w-full max-w-xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 block">
                {lang === 'tr'
                  ? 'KİŞİSEL KURUMSAL PROFİL'
                  : 'PERSONAL CORPORATE PROFILE'}
              </span>
              <h2 className="text-base font-bold text-slate-900 dark:text-white uppercase">
                {lang === 'tr'
                  ? 'Profilim, Organizasyon & Güvenlik'
                  : 'My Profile, Organization & Security'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close"
            >
              ✕
            </button>
          </div>

          {/* Content */}
          <div className="p-5 overflow-y-auto space-y-5 flex-1">
            {loading && !profile ? (
              <div className="py-12 text-center text-xs text-slate-500 font-light">
                {lang === 'tr' ? 'Profil yükleniyor...' : 'Loading profile...'}
              </div>
            ) : (
              <>
                {/* Avatar & Identity Card */}
                <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                  <div className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-blue-500/30 bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    {profile?.avatar_url ? (
                      <img
                        src={profile.avatar_url}
                        alt={profile.full_name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                        {(profile?.full_name || profile?.email || 'U')
                          .charAt(0)
                          .toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {profile?.full_name || '—'}
                      </h3>
                      {isRoot && (
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-300 dark:border-purple-700">
                          {lang === 'tr' ? 'Korumalı Root' : 'Protected Root'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                      {profile?.email || '—'}
                    </p>

                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadAvatarFile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        disabled={avatarBusy || !profile}
                        onClick={() => setIsWebcamOpen(true)}
                        className="h-10 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        {lang === 'tr' ? 'Kamera' : 'Camera'}
                      </button>
                      <button
                        type="button"
                        disabled={avatarBusy || !profile}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        {lang === 'tr' ? 'Cihazdan Yükle' : 'Upload Photo'}
                      </button>
                      {profile?.avatar_url && (
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={handleRemoveAvatar}
                          className="h-10 px-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 text-[11px] font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        >
                          {lang === 'tr' ? 'Kaldır' : 'Remove'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Read-Only Governance Badges */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      {lang === 'tr' ? 'Kurumsal Rol' : 'Corporate Role'}
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white block mt-0.5 truncate">
                      {lang === 'tr' ? roleMeta?.titleTr : roleMeta?.titleEn}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      {lang === 'tr' ? 'Departman & Kademe' : 'Dept & Tier'}
                    </span>
                    <span className="font-bold text-blue-600 dark:text-blue-400 block mt-0.5">
                      {roleMeta?.department} • Tier {roleMeta?.tier ?? 4}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 col-span-2 sm:col-span-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      {lang === 'tr' ? 'Ekip & Durum' : 'Team & Status'}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 block mt-0.5 truncate">
                      {profile?.team?.name ||
                        teams[0]?.name ||
                        (lang === 'tr' ? 'Genel Merkez' : 'Central Hub')}{' '}
                      • {profile?.operational_status || 'ACTIVE'}
                    </span>
                  </div>
                </div>

                {/* Organization & Supervisor Hierarchy */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                    {lang === 'tr'
                      ? 'Organizasyon & Bağlı Olduğu Yönetici'
                      : 'Organization & Immediate Supervisor'}
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                        {lang === 'tr' ? 'Departmanlar' : 'Department(s)'}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {departments.length > 0 ? (
                          departments.map((d) => (
                            <span
                              key={d.id}
                              className="px-2 py-0.5 rounded-lg bg-blue-100/80 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 text-[11px] font-bold"
                            >
                              {lang === 'tr' ? d.name_tr : d.name_en}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs font-light text-slate-500">
                            {roleMeta?.department}
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                        {lang === 'tr' ? 'Ekipler' : 'Team(s)'}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {teams.length > 0 ? (
                          teams.map((tm) => (
                            <span
                              key={tm.id}
                              className="px-2 py-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-bold"
                            >
                              {tm.name}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                            {lang === 'tr'
                              ? 'Genel Merkez (Ekip Atanmamış)'
                              : 'Central Hub (No Team Assigned)'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                      {lang === 'tr'
                        ? 'Doğrudan Bağlı Yönetici (Supervisor)'
                        : 'Immediate Supervisor'}
                    </span>
                    {supervisor ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-bold text-slate-900 dark:text-white block">
                            {supervisor.full_name}
                          </span>
                          <span className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                            {supervisor.job_title ||
                              (lang === 'tr'
                                ? ROLE_METADATA[supervisor.role]?.titleTr
                                : ROLE_METADATA[supervisor.role]?.titleEn) ||
                              supervisor.role}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {supervisor.email}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                        {lang === 'tr'
                          ? 'Üst Düzey / Yönetici Atanmamış'
                          : 'Top-Level / None Assigned'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Security & Biometric MFA (Passkeys + TOTP) */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                        {lang === 'tr'
                          ? 'Güvenlik & Biyometrik MFA'
                          : 'Security & Biometric MFA'}
                      </span>
                      {rpId && (
                        <span className="text-[10px] font-mono font-light text-slate-400">
                          RP ID: {rpId}
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        hasAnyMfa
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : mfaRequired
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {hasAnyMfa
                        ? lang === 'tr'
                          ? 'MFA Etkin'
                          : 'MFA Active'
                        : mfaRequired
                        ? lang === 'tr'
                          ? 'Zorunlu (Eksik)'
                          : 'Required'
                        : lang === 'tr'
                        ? 'İsteğe Bağlı'
                        : 'Optional'}
                    </span>
                  </div>

                  {/* Passkey List & Enrollment */}
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 block">
                      {lang === 'tr'
                        ? 'Passkey Anahtarları (Touch ID / Face ID)'
                        : 'Passkeys (Touch ID / Face ID)'}
                    </span>

                    {passkeys.length > 0 ? (
                      <div className="space-y-1.5">
                        {passkeys.map((pk) => (
                          <div
                            key={pk.id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                          >
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">
                                🔐 {pk.device_name || 'Passkey'}
                              </span>
                              <span className="text-[10px] font-light text-slate-400">
                                {pk.last_used_at
                                  ? `${
                                      lang === 'tr' ? 'Son kullanım:' : 'Last used:'
                                    } ${new Date(
                                      pk.last_used_at
                                    ).toLocaleDateString()}`
                                  : lang === 'tr'
                                  ? 'Henüz kullanılmadı'
                                  : 'Never used'}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={mfaBusy}
                              onClick={() => handleRemovePasskey(pk.id)}
                              className="h-10 px-3 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                            >
                              {lang === 'tr' ? 'Kaldır' : 'Remove'}
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                        {lang === 'tr'
                          ? 'Bu alan adı için kayıtlı Passkey bulunmuyor.'
                          : 'No Passkeys enrolled for this domain yet.'}
                      </p>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={passkeyLabel}
                        onChange={(e) => setPasskeyLabel(e.target.value)}
                        placeholder={
                          lang === 'tr'
                            ? 'Cihaz etiketi (Örn: MacBook Touch ID)'
                            : 'Device label (e.g. MacBook Touch ID)'
                        }
                        className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={mfaBusy}
                        onClick={handleAddPasskey}
                        className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                      >
                        {lang === 'tr' ? '+ Passkey Ekle' : '+ Add Passkey'}
                      </button>
                    </div>
                  </div>

                  {/* TOTP Authenticator App Fallback */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                        {lang === 'tr'
                          ? 'Doğrulayıcı Uygulama (TOTP)'
                          : 'Authenticator App (TOTP)'}
                      </span>
                      {!totpSetup && (
                        <button
                          type="button"
                          disabled={mfaBusy}
                          onClick={handleStartTotpEnroll}
                          className="h-10 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold transition-colors cursor-pointer"
                        >
                          {lang === 'tr'
                            ? 'Doğrulayıcı Ekle'
                            : 'Enable Authenticator App'}
                        </button>
                      )}
                    </div>

                    {verifiedTotp.length > 0 && (
                      <div className="space-y-1.5">
                        {verifiedTotp.map((tf) => (
                          <div
                            key={tf.id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                          >
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">
                                📱 {tf.friendly_name || 'Authenticator App'}
                              </span>
                              <span className="text-[10px] font-light text-emerald-600 dark:text-emerald-400">
                                {lang === 'tr' ? 'Doğrulandı' : 'Verified'}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={mfaBusy}
                              onClick={() => handleRemoveTotpFactor(tf.id)}
                              className="h-10 px-3 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                            >
                              {lang === 'tr' ? 'Devre Dışı' : 'Disable'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {totpSetup && (
                      <form
                        onSubmit={handleConfirmTotpEnroll}
                        className="p-3 rounded-xl bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-900 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row items-center gap-3">
                          <img
                            src={totpSetup.qrCode}
                            alt="TOTP QR"
                            className="w-28 h-28 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5 text-center sm:text-left">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              {lang === 'tr'
                                ? 'Uygulama ile Okutun veya Kodu Girin'
                                : 'Scan QR or Enter Secret'}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-slate-800 dark:text-slate-200 break-all select-all block">
                              {totpSetup.secret}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            required
                            value={totpVerifyCode}
                            onChange={(e) =>
                              setTotpVerifyCode(
                                e.target.value.replace(/\D/g, '').slice(0, 6)
                              )
                            }
                            placeholder={
                              lang === 'tr' ? '6 haneli kod' : '6-digit code'
                            }
                            className="flex-1 h-10 px-3 text-center tracking-[0.3em] font-mono text-xs font-bold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                          />
                          <button
                            type="submit"
                            disabled={mfaBusy || totpVerifyCode.length < 6}
                            className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            {lang === 'tr' ? 'Doğrula' : 'Verify'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTotpSetup(null);
                              setTotpVerifyCode('');
                            }}
                            className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
                          >
                            {lang === 'tr' ? 'İptal' : 'Cancel'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>

                {/* Account Password / Security (Path C) */}
                <form
                  onSubmit={handleChangePassword}
                  className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {lang === 'tr'
                        ? 'Hesap Parolası / Güvenlik'
                        : 'Account Password / Security'}
                    </span>
                    {passkeyVerified && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                        {lang === 'tr'
                          ? 'Passkey Doğrulamalı Oturum'
                          : 'Passkey-Verified Session'}
                      </span>
                    )}
                  </div>

                  {passkeyVerified && (
                    <p className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                      {lang === 'tr'
                        ? 'Bu oturum biyometrik Passkey ile doğrulandığı için mevcut parolanızı girmeden yeni hesap parolası belirleyebilirsiniz.'
                        : 'Because this session was authenticated via Passkey, you may set or update your account password directly without entering a current password.'}
                    </p>
                  )}

                  {!passkeyVerified && (
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {lang === 'tr' ? 'Mevcut Parola' : 'Current Password'}
                      </label>
                      <input
                        type="password"
                        required
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {lang === 'tr'
                          ? 'Yeni Parola (Min 8)'
                          : 'New Password (Min 8)'}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={
                          lang === 'tr' ? 'En az 8 karakter' : 'At least 8 characters'
                        }
                        className="w-full h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {lang === 'tr'
                          ? 'Yeni Parolayı Onayla'
                          : 'Confirm New Password'}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder={
                          lang === 'tr'
                            ? 'Parolayı tekrar girin'
                            : 'Re-enter new password'
                        }
                        className="w-full h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {passwordFeedback && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-bold ${
                        passwordFeedback.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {passwordFeedback.text}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={passwordBusy || !profile}
                      className="w-full sm:w-auto h-10 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      {passwordBusy
                        ? lang === 'tr'
                          ? 'Parola Güncelleniyor...'
                          : 'Updating Password...'
                        : passkeyVerified
                        ? lang === 'tr'
                          ? 'Parolayı Belirle / Güncelle'
                          : 'Set / Update Password'
                        : lang === 'tr'
                        ? 'Parolayı Güncelle'
                        : 'Update Password'}
                    </button>
                  </div>
                </form>

                {/* Self-Service Editable Fields */}
                <form onSubmit={handleSaveSelfProfile} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {lang === 'tr' ? 'Ad Soyad' : 'Full Name'}
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {lang === 'tr' ? 'Telefon Numarası' : 'Phone Number'}
                      </label>
                      <input
                        type="tel"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="+90 533 000 0000"
                        className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {feedback && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-bold ${
                        feedback.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {feedback.text}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="w-full sm:w-auto h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {lang === 'tr' ? 'Kapat' : 'Close'}
                    </button>
                    <button
                      type="submit"
                      disabled={saving || !profile}
                      className="w-full sm:w-auto h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-colors shadow-md cursor-pointer"
                    >
                      {saving
                        ? lang === 'tr'
                          ? 'Kaydediliyor...'
                          : 'Saving...'
                        : lang === 'tr'
                        ? 'Profilimi Güncelle'
                        : 'Save Profile'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>

      <WebcamCaptureModal
        isOpen={isWebcamOpen}
        lang={lang}
        onClose={() => setIsWebcamOpen(false)}
        onCaptured={(captured) => {
          setIsWebcamOpen(false);
          if (captured.previewUrl) {
            URL.revokeObjectURL(captured.previewUrl);
          }
          void handleUploadAvatarFile(captured.file);
        }}
      />
    </>
  );
}
