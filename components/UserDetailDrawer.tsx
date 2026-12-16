'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useState } from 'react';
import {
  AuthorityTier,
  CorporateUserProfile,
  DepartmentCatalogRecord,
  DepartmentRoleRecord,
  ModulePermissionsMap,
  OperationalStatus,
  RoleTier,
  TeamRecord,
} from '@/types/requisition';
import {
  ROLE_METADATA,
  areDepartmentsEquivalent,
  canChangeOperationalStatus,
  canChangeUserRole,
  canEditUserDetails,
  canSuspendAccount,
  getAssignableTiersForCaller,
  getDefaultModulePermissions,
  getLegacyRoleForDepartmentAndTier,
  isProtectedRootUser,
} from '@/lib/rbac';
import { DICTIONARY } from '@/lib/i18n';
import ConfirmActionModal from '@/components/ConfirmActionModal';
import ModulePermissionsMatrix from '@/components/ModulePermissionsMatrix';

interface UserDetailDrawerProps {
  isOpen: boolean;
  user: CorporateUserProfile | null;
  teams: TeamRecord[];
  departments?: DepartmentCatalogRecord[];
  departmentRoles?: DepartmentRoleRecord[];
  callerDepartmentId?: string | null;
  currentRole: RoleTier;
  currentUserEmail?: string;
  callerTeamId?: string | null;
  isDevElevated?: boolean;
  lang: 'tr' | 'en';
  onClose: () => void;
  onRequireDevVault?: () => void;
  onUpdated: () => void;
  onTeamCreated?: (team: TeamRecord) => void;
  onOpenAvatarModal?: (user: CorporateUserProfile) => void;
}

function resolveApiError(
  data: Record<string, unknown>,
  lang: 'tr' | 'en',
  fallbackTr: string,
  fallbackEn: string
): string {
  if (lang === 'tr' && typeof data.error_tr === 'string' && data.error_tr) {
    return data.error_tr;
  }
  if (lang === 'en' && typeof data.error_en === 'string' && data.error_en) {
    return data.error_en;
  }
  if (typeof data.error === 'string' && data.error.trim()) {
    return data.error;
  }
  return lang === 'tr' ? fallbackTr : fallbackEn;
}

function UserDetailDrawerContent({
  user,
  teams,
  departments = [],
  departmentRoles = [],
  callerDepartmentId = null,
  currentRole,
  currentUserEmail,
  callerTeamId,
  isDevElevated = false,
  lang,
  onClose,
  onRequireDevVault,
  onUpdated,
  onTeamCreated,
  onOpenAvatarModal,
}: Omit<UserDetailDrawerProps, 'isOpen' | 'user'> & {
  user: CorporateUserProfile;
}) {
  const actorMeta = ROLE_METADATA[currentRole];
  const actorTier = actorMeta?.tier ?? 4;
  const matchedInitialDept =
    departments.find((d) =>
      user.department_id
        ? d.id === user.department_id
        : areDepartmentsEquivalent(d.code, user.department)
    ) || null;
  const initialTier = (user.authority_tier ??
    ROLE_METADATA[user.role]?.tier ??
    4) as AuthorityTier;

  const [fullName, setFullName] = useState(user.full_name || '');
  const [phoneNumber, setPhoneNumber] = useState(user.phone_number || '');
  const [jobTitle, setJobTitle] = useState(
    user.role_title || user.job_title || ''
  );
  const [teamId, setTeamId] = useState<string>(user.team_id || '');
  const [addingTeamMode, setAddingTeamMode] = useState<boolean>(false);
  const [newTeamName, setNewTeamName] = useState<string>('');
  const [creatingTeam, setCreatingTeam] = useState<boolean>(false);
  const [selectedTier, setSelectedTier] = useState<AuthorityTier>(initialTier);
  const [selectedDeptId, setSelectedDeptId] = useState<string>(
    matchedInitialDept?.id || user.department_id || ''
  );
  const [selectedDeptRoleId, setSelectedDeptRoleId] = useState<string>(
    user.department_role_id || ''
  );
  const [useCustomRoleTitle, setUseCustomRoleTitle] = useState<boolean>(
    Boolean(user.role_title && !user.department_role_id)
  );
  const [modulePermissions, setModulePermissions] =
    useState<ModulePermissionsMap>(
      user.module_permissions ||
        getDefaultModulePermissions(
          initialTier,
          matchedInitialDept?.code || user.department,
          matchedInitialDept?.primary_module_key
        )
    );
  const [operationalStatus, setOperationalStatus] = useState<OperationalStatus>(
    user.operational_status ||
      (user.account_status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE')
  );
  const [saving, setSaving] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [tempPassword, setTempPassword] = useState('');
  const [resetTab, setResetTab] = useState<'link' | 'temp_password'>('link');
  const [sendResetEmail, setSendResetEmail] = useState(false);
  const [generatedRecoveryLink, setGeneratedRecoveryLink] = useState<
    string | null
  >(null);
  const [recoveryExpiresAt, setRecoveryExpiresAt] = useState<string | null>(
    null
  );
  const [copiedRecoveryLink, setCopiedRecoveryLink] = useState(false);
  const [pendingSaveProfile, setPendingSaveProfile] = useState(false);
  const [pendingResetMfa, setPendingResetMfa] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const tc = DICTIONARY[lang].common;
  const tdPers = DICTIONARY[lang].personnel;
  const tConfirm = DICTIONARY[lang].confirm;

  const isRootTarget = isProtectedRootUser(user);
  const isSelfTarget = Boolean(
    currentUserEmail &&
      user.email &&
      currentUserEmail.trim().toLowerCase() === user.email.trim().toLowerCase()
  );
  const meta = ROLE_METADATA[user.role];
  const allowSuspend = !isSelfTarget && canSuspendAccount(currentRole, user);
  const allowOpStatus =
    !isSelfTarget &&
    canChangeOperationalStatus(
      currentRole,
      user,
      callerTeamId,
      callerDepartmentId
    );
  const allowRoleChange =
    !isSelfTarget && canChangeUserRole(currentRole, user, callerDepartmentId);
  const allowDetailsEdit = canEditUserDetails(
    currentRole,
    user,
    callerTeamId,
    callerDepartmentId
  );
  const assignableTiers = getAssignableTiersForCaller(actorTier);
  const activeDeptCodeForTeams =
    departments.find((d) => d.id === selectedDeptId)?.code || user.department;
  const departmentTeams = teams.filter((tm) =>
    areDepartmentsEquivalent(tm.department, activeDeptCodeForTeams)
  );
  const isAccountSuspended = user.account_status === 'SUSPENDED';
  const isPendingInvite =
    user.account_status === 'PENDING_INVITE' ||
    user.account_status === 'INVITED';
  const hasMissingAuthIdentity = !user.auth_user_id;
  const canAdminActivate =
    (currentRole === 'SYSTEM_ADMIN' || currentRole === 'EXECUTIVE') &&
    !isRootTarget &&
    (isPendingInvite || hasMissingAuthIdentity);
  const canAdminResetPassword =
    currentRole === 'SYSTEM_ADMIN' ||
    (currentRole === 'EXECUTIVE' &&
      !isRootTarget &&
      (user.authority_tier ?? meta?.tier ?? 4) >= 2);
  const canAdminResetMfa =
    currentRole === 'SYSTEM_ADMIN' && !isRootTarget;

  const callerDeptRecord =
    departments.find((d) =>
      callerDepartmentId
        ? d.id === callerDepartmentId
        : areDepartmentsEquivalent(d.code, actorMeta?.department)
    ) || null;
  const selectedDeptRecord =
    departments.find((d) => d.id === selectedDeptId) || matchedInitialDept;
  const filteredDeptRoles = departmentRoles.filter(
    (r) =>
      (!selectedDeptId || r.department_id === selectedDeptId) &&
      r.default_tier === selectedTier
  );

  const handleCreateInlineTeam = async () => {
    const cleanName = newTeamName.trim();
    if (!cleanName || creatingTeam || actorTier > 1) return;
    setCreatingTeam(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/system/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'team',
          name: cleanName,
          department: activeDeptCodeForTeams,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        team?: TeamRecord;
      };
      if (!res.ok || !data.team) {
        setFeedback({
          type: 'error',
          text:
            data.error ||
            (lang === 'tr'
              ? 'Ekip oluşturulamadı.'
              : 'Failed to create team.'),
        });
        return;
      }
      onTeamCreated?.(data.team);
      setTeamId(data.team.id);
      setNewTeamName('');
      setAddingTeamMode(false);
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Sunucu hatası.' : 'Network error.',
      });
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (isRootTarget && !isDevElevated) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Korumalı Root (Tier 0) hesabı yalnızca aktif Tier 0 oturumuyla düzenlenebilir.'
            : 'Protected Root (Tier 0) requires an active Tier 0 session.',
      });
      return;
    }
    setFeedback(null);
    setPendingSaveProfile(true);
  };

  const handleExecuteSaveProfile = async () => {
    setPendingSaveProfile(false);
    setSaving(true);
    setFeedback(null);

    try {
      const payload: Record<string, unknown> = {
        user_id: user.id,
        id: user.id,
        full_name: fullName.trim(),
        phone_number: phoneNumber.trim() || null,
        job_title: jobTitle.trim() || null,
        team_id: teamId || null,
        actor_role: currentRole,
      };

      if (allowRoleChange && !isRootTarget) {
        const nextDeptCode =
          selectedDeptRecord?.code || user.department || 'TECHNICAL_OFFICE';
        const derivedRole =
          departments.length > 0
            ? getLegacyRoleForDepartmentAndTier(nextDeptCode, selectedTier)
            : user.role;
        payload.authority_tier = selectedTier;
        payload.department_id = selectedDeptId || null;
        payload.department_role_id = useCustomRoleTitle
          ? null
          : selectedDeptRoleId || null;
        payload.role_title = jobTitle.trim() || null;
        payload.module_permissions = modulePermissions;
        payload.new_role = derivedRole;
        payload.role = derivedRole;
      }

      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        if (data.code === 'DEV_VAULT_REQUIRED' && onRequireDevVault) {
          onRequireDevVault();
          return;
        }
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'Güncelleme başarısız.',
            'Update failed.'
          ),
        });
        return;
      }

      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Personel kartı güncellendi.'
            : 'Personnel record updated.',
      });
      onUpdated();
    } catch {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Sunucu bağlantı hatası.'
            : 'Network error while updating user.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleOperationalStatusChange = async (nextOp: 'ACTIVE' | 'ON_LEAVE') => {
    if (!allowOpStatus || isAccountSuspended) return;
    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.id,
          id: user.id,
          new_operational_status: nextOp,
          operational_status: nextOp,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'Operasyonel durum güncellenemedi.',
            'Failed to update operational status.'
          ),
        });
        return;
      }
      setOperationalStatus(nextOp);
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? `Operasyonel durum ${nextOp === 'ON_LEAVE' ? 'İzinde' : 'Aktif'} olarak güncellendi.`
            : `Operational status set to ${nextOp}.`,
      });
      onUpdated();
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAccountSuspension = async () => {
    if (!allowSuspend || isRootTarget) return;
    const nextActive = isAccountSuspended;
    const nextStatus = nextActive ? 'ACTIVE' : 'SUSPENDED';

    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.id,
          id: user.id,
          is_active: nextActive,
          new_status: nextStatus,
          account_status: nextStatus,
          new_operational_status: nextStatus,
          operational_status: nextStatus,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'Hesap durumu değiştirilemedi.',
            'Failed to change account status.'
          ),
        });
        return;
      }

      setOperationalStatus(nextStatus);
      setFeedback({
        type: 'success',
        text: nextActive
          ? lang === 'tr'
            ? 'Hesap yeniden aktifleştirildi.'
            : 'Account reinstated.'
          : lang === 'tr'
          ? 'Hesap askıya alındı.'
          : 'Account suspended.',
      });
      onUpdated();
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAdminActivateUser = async () => {
    if (!canAdminActivate) return;
    setAdminBusy(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/auth/admin-activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.id,
          email: user.email,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'Hesap yönetici tarafından aktifleştirilemedi.',
            'Failed to activate user account.'
          ),
        });
        return;
      }
      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Hesap AKTİF duruma getirildi ve bekleyen davetler kapatıldı.'
            : 'Account activated (ACTIVE) and pending invitations closed.',
      });
      onUpdated();
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAdminResetPassword = async (
    mode: 'link' | 'temp_password'
  ) => {
    if (!canAdminResetPassword) return;
    if (mode === 'temp_password' && tempPassword.length < 8) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Geçici parola en az 8 karakter olmalıdır.'
            : 'Temporary password must be at least 8 characters.',
      });
      return;
    }

    setAdminBusy(true);
    setFeedback(null);
    setGeneratedRecoveryLink(null);
    setRecoveryExpiresAt(null);
    setCopiedRecoveryLink(false);

    try {
      const res = await fetch('/api/auth/admin-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.id,
          mode,
          sendEmail: mode === 'link' ? sendResetEmail : false,
          temporary_password:
            mode === 'temp_password' ? tempPassword : undefined,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'Parola sıfırlama işlemi başarısız oldu.',
            'Password reset operation failed.'
          ),
        });
        return;
      }

      const issuedUrl =
        typeof data.recoveryUrl === 'string' && data.recoveryUrl
          ? data.recoveryUrl
          : typeof data.action_link === 'string' && data.action_link
          ? data.action_link
          : '';

      if (mode === 'link' && issuedUrl) {
        setGeneratedRecoveryLink(issuedUrl);
        if (typeof data.expiresAt === 'string' && data.expiresAt) {
          setRecoveryExpiresAt(data.expiresAt);
        }
        try {
          await navigator.clipboard.writeText(issuedUrl);
          setCopiedRecoveryLink(true);
          setTimeout(() => setCopiedRecoveryLink(false), 2000);
        } catch {
          // Clipboard optional
        }
        const emailDispatched = Boolean(data.emailSent);
        setFeedback({
          type: 'success',
          text: emailDispatched
            ? lang === 'tr'
              ? '24 saatlik sıfırlama bağlantısı oluşturuldu, kopyalandı ve e-posta ile gönderildi.'
              : '24-hour recovery link generated, copied, and emailed to user.'
            : lang === 'tr'
            ? '24 saatlik parola sıfırlama bağlantısı oluşturuldu ve panoya kopyalandı.'
            : '24-hour password recovery link generated and copied to clipboard.',
        });
      } else {
        setTempPassword('');
        setFeedback({
          type: 'success',
          text:
            lang === 'tr'
              ? 'Geçici parola başarıyla atandı.'
              : 'Temporary password assigned successfully.',
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAdminResetMfa = () => {
    if (!canAdminResetMfa) return;
    setPendingResetMfa(true);
  };

  const handleExecuteAdminResetMfa = async () => {
    if (!canAdminResetMfa) return;
    setPendingResetMfa(false);
    setAdminBusy(true);
    setFeedback(null);

    try {
      const res = await fetch('/api/auth/admin-reset-mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.id }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: resolveApiError(
            data,
            lang,
            'MFA sıfırlama başarısız oldu.',
            'Failed to reset MFA enrollments.'
          ),
        });
        return;
      }

      setFeedback({
        type: 'success',
        text:
          lang === 'tr'
            ? 'Tüm Passkey ve TOTP MFA kayıtları sıfırlandı (MFA_RESET kaydedildi).'
            : 'All Passkey and TOTP MFA enrollments reset (MFA_RESET logged).',
      });
      onUpdated();
    } catch {
      setFeedback({
        type: 'error',
        text: lang === 'tr' ? 'Bağlantı hatası.' : 'Network error.',
      });
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/65 backdrop-blur-xs font-sans animate-fade-in">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-md bg-white dark:bg-[#0f172a] border-l border-slate-200 dark:border-slate-800 h-full max-h-[100dvh] flex flex-col shadow-2xl pt-[env(safe-area-inset-top)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 block">
              {lang === 'tr'
                ? 'PERSONEL YÖNETİŞİM KARTI'
                : 'PERSONNEL GOVERNANCE CARD'}
            </span>
            <h3 className="text-base font-bold text-slate-900 dark:text-white uppercase truncate">
              {user.full_name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {/* Identity Banner */}
          <div className="flex items-center space-x-3.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800">
            <div className="relative shrink-0">
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.full_name}
                  className="w-14 h-14 rounded-full object-cover border border-slate-300 dark:border-slate-700"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-blue-600/10 text-blue-600 dark:text-blue-400 font-bold text-lg flex items-center justify-center border border-blue-500/20">
                  {(user.full_name || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              {onOpenAvatarModal &&
                (currentRole === 'SYSTEM_ADMIN' ||
                  (currentRole === 'EXECUTIVE' && !isRootTarget)) && (
                  <button
                    type="button"
                    onClick={() => onOpenAvatarModal(user)}
                    className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow-md cursor-pointer"
                    title={
                      lang === 'tr' ? 'Fotoğrafı Değiştir' : 'Update Avatar'
                    }
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                      />
                    </svg>
                  </button>
                )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {user.full_name}
                </span>
                {isRootTarget && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-purple-100 text-purple-800 dark:bg-purple-950/80 dark:text-purple-300 border border-purple-300 dark:border-purple-700">
                    {lang === 'tr' ? 'Korumalı Root' : 'Protected Root'}
                  </span>
                )}
                {isSelfTarget && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    {tdPers.selfEditLockedBadge}
                  </span>
                )}
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block truncate">
                {user.email}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
                  Tier {meta?.tier ?? user.authority_tier ?? 4} •{' '}
                  {lang === 'tr' ? meta?.titleTr : meta?.titleEn}
                </span>
                {user.team?.name && (
                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {user.team.name}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Protected Root Security Notice */}
          {isRootTarget && (
            <div className="p-3.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-300 dark:border-purple-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-purple-900 dark:text-purple-200 uppercase">
                  {lang === 'tr'
                    ? 'Sabit Korumalı Sistem Yöneticisi'
                    : 'Immutable Protected System Root'}
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    isDevElevated
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                  }`}
                >
                  {isDevElevated
                    ? lang === 'tr'
                      ? 'Tier 0 Doğrulandı'
                      : 'Tier 0 Verified'
                    : lang === 'tr'
                    ? 'Tier 0 Korumalı'
                    : 'Tier 0 Protected'}
                </span>
              </div>
              <p className="text-[11px] font-light text-purple-800 dark:text-purple-300 leading-relaxed">
                {lang === 'tr'
                  ? 'Bu hesap kalıcı olarak Tier 0 seviyesinde kilitlidir; askıya alınamaz veya yetkisi düşürülemez. Profil düzenlemeleri yalnızca doğrulanmış Tier 0 Supabase oturumuyla yapılabilir.'
                  : 'This account is permanently locked at Tier 0; it cannot be suspended or demoted. Metadata updates require a verified Tier 0 Supabase session.'}
              </p>
            </div>
          )}

          {/* Option 1 Operational Status & Account Suspension Controls (Non-Root Only) */}
          {!isRootTarget && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {lang === 'tr'
                      ? 'Operasyonel Saha Durumu (Aktif / İzinde)'
                      : 'Operational Duty Status (Active / On Leave)'}
                  </span>
                  {!allowOpStatus && (
                    <span className="text-[10px] font-light text-slate-400">
                      {lang === 'tr' ? 'Salt Okunur' : 'Read-only'}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!allowOpStatus || isAccountSuspended || saving}
                    onClick={() => handleOperationalStatusChange('ACTIVE')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer disabled:opacity-50 ${
                      operationalStatus === 'ACTIVE' && !isAccountSuspended
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-emerald-500'
                    }`}
                  >
                    {lang === 'tr' ? '● Aktif Görevde' : '● Active Duty'}
                  </button>
                  <button
                    type="button"
                    disabled={!allowOpStatus || isAccountSuspended || saving}
                    onClick={() => handleOperationalStatusChange('ON_LEAVE')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer disabled:opacity-50 ${
                      operationalStatus === 'ON_LEAVE' && !isAccountSuspended
                        ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-amber-500'
                    }`}
                  >
                    {lang === 'tr' ? '◐ İzinde (On Leave)' : '◐ On Leave'}
                  </button>
                </div>
              </div>

              {/* Tier 0 & Tier 1 Exclusive Account Suspension */}
              {allowSuspend && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      {lang === 'tr'
                        ? 'Kurumsal Hesap Erişimi (Tier 0–1)'
                        : 'Corporate Account Access (Tier 0–1)'}
                    </span>
                    <span className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                      {isAccountSuspended
                        ? lang === 'tr'
                          ? 'Hesap şu anda askıya alınmış durumda.'
                          : 'Account is currently suspended.'
                        : lang === 'tr'
                        ? 'Kullanıcı portala giriş yapabilir.'
                        : 'User is permitted to sign in.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleToggleAccountSuspension}
                    className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ${
                      isAccountSuspended
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                        : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                    }`}
                  >
                    {isAccountSuspended
                      ? lang === 'tr'
                        ? 'Hesabı Aktifleştir'
                        : 'Reinstate Account'
                      : lang === 'tr'
                      ? 'Hesabı Askıya Al'
                      : 'Suspend Account'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Profile & Team Assignment Form */}
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                {lang === 'tr' ? 'Ad Soyad' : 'Full Name'}
              </label>
              <input
                type="text"
                required
                disabled={!allowDetailsEdit}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {lang === 'tr' ? 'Unvan / Görev' : 'Job Title'}
                </label>
                <input
                  type="text"
                  disabled={!allowDetailsEdit}
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder={
                    lang === 'tr' ? 'Örn: Saha Şefi' : 'e.g. Site Lead'
                  }
                  className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {lang === 'tr' ? 'Telefon Numarası' : 'Phone Number'}
                </label>
                <input
                  type="tel"
                  disabled={!allowDetailsEdit}
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+90 533 000 0000"
                  className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 dark:text-white disabled:opacity-60"
                />
              </div>
            </div>

            {allowRoleChange && !isRootTarget && (
              <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
                {/* Step 1: Access Tier */}
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    {tdPers.step1Tier}
                  </label>
                  <select
                    value={selectedTier}
                    onChange={(e) => {
                      const nextT = Number(e.target.value) as AuthorityTier;
                      setSelectedTier(nextT);
                      const deptCode =
                        selectedDeptRecord?.code || user.department;
                      const matchingRole = departmentRoles.find(
                        (r) =>
                          r.department_id === selectedDeptId &&
                          r.default_tier === nextT
                      );
                      setSelectedDeptRoleId(matchingRole?.id || '');
                      if (matchingRole && !useCustomRoleTitle) {
                        setJobTitle(
                          lang === 'tr'
                            ? matchingRole.name_tr
                            : matchingRole.name_en
                        );
                      }
                      setModulePermissions(
                        getDefaultModulePermissions(
                          nextT,
                          deptCode,
                          selectedDeptRecord?.primary_module_key
                        )
                      );
                    }}
                    className="w-full min-h-[40px] h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
                  >
                    {assignableTiers.map((tVal) => (
                      <option key={`tier-opt-${tVal}`} value={tVal}>
                        Tier {tVal}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Step 2: Department & Team / Sub-Unit */}
                {departments.length > 0 && (
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                        {tdPers.step2DeptAndTeam}
                      </label>
                      <select
                        disabled={actorTier === 2}
                        value={selectedDeptId}
                        onChange={(e) => {
                          const nextDId = e.target.value;
                          setSelectedDeptId(nextDId);
                          setTeamId('');
                          const matchingRole = departmentRoles.find(
                            (r) =>
                              r.department_id === nextDId &&
                              r.default_tier === selectedTier
                          );
                          setSelectedDeptRoleId(matchingRole?.id || '');
                          if (matchingRole && !useCustomRoleTitle) {
                            setJobTitle(
                              lang === 'tr'
                                ? matchingRole.name_tr
                                : matchingRole.name_en
                            );
                          }
                        }}
                        className="w-full min-h-[40px] h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white disabled:opacity-60 cursor-pointer"
                      >
                        {departments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {lang === 'tr' ? dept.name_tr : dept.name_en}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                          {tdPers.lblTeamSubUnit}
                        </label>
                        {actorTier <= 1 && (
                          <button
                            type="button"
                            onClick={() => setAddingTeamMode((p) => !p)}
                            className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            {tdPers.addTeamBtn}
                          </button>
                        )}
                      </div>
                      <select
                        disabled={!allowDetailsEdit}
                        value={teamId}
                        onChange={(e) => setTeamId(e.target.value)}
                        className="w-full min-h-[40px] h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-light text-slate-900 dark:text-white disabled:opacity-60 cursor-pointer"
                      >
                        <option value="">{tdPers.noTeamSubUnit}</option>
                        {departmentTeams.map((tm) => (
                          <option key={tm.id} value={tm.id}>
                            {tm.name}
                          </option>
                        ))}
                      </select>

                      {addingTeamMode && actorTier <= 1 && (
                        <div className="mt-2 flex items-center gap-1.5">
                          <input
                            type="text"
                            value={newTeamName}
                            onChange={(e) => setNewTeamName(e.target.value)}
                            placeholder={tdPers.addTeamPlaceholder}
                            className="flex-1 h-9 px-3 rounded-lg text-xs font-light bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={!newTeamName.trim() || creatingTeam}
                            onClick={() => void handleCreateInlineTeam()}
                            className="h-9 px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            {tc.save}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Step 3: Department Role / Custom Title */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      {tdPers.step3RoleTitle}
                    </label>
                    <button
                      type="button"
                      onClick={() => setUseCustomRoleTitle((p) => !p)}
                      className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {tdPers.customRoleToggle}
                    </button>
                  </div>
                  {!useCustomRoleTitle && filteredDeptRoles.length > 0 ? (
                    <select
                      value={selectedDeptRoleId}
                      onChange={(e) => {
                        const rId = e.target.value;
                        setSelectedDeptRoleId(rId);
                        const rObj = filteredDeptRoles.find(
                          (r) => r.id === rId
                        );
                        if (rObj) {
                          setJobTitle(
                            lang === 'tr' ? rObj.name_tr : rObj.name_en
                          );
                        }
                      }}
                      className="w-full min-h-[40px] h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
                    >
                      <option value="">—</option>
                      {filteredDeptRoles.map((dr) => (
                        <option key={dr.id} value={dr.id}>
                          {lang === 'tr' ? dr.name_tr : dr.name_en} (Tier{' '}
                          {dr.default_tier})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                      placeholder={tdPers.customRolePlaceholder}
                      className="w-full min-h-[40px] h-10 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 text-xs font-light text-slate-900 dark:text-white"
                    />
                  )}
                </div>

                {/* Step 4: Granular Module & Sub-Module Permissions */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      {tdPers.step4Permissions}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setModulePermissions(
                          getDefaultModulePermissions(
                            selectedTier,
                            selectedDeptRecord?.code || user.department,
                            selectedDeptRecord?.primary_module_key
                          )
                        )
                      }
                      className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {tdPers.applyTierDefaultsBtn}
                    </button>
                  </div>
                  <ModulePermissionsMatrix
                    value={modulePermissions}
                    onChange={setModulePermissions}
                    actorTier={actorTier}
                    actorDepartmentCode={
                      callerDeptRecord?.code || actorMeta?.department
                    }
                    actorPrimaryModuleKey={
                      callerDeptRecord?.primary_module_key
                    }
                    lang={lang}
                  />
                </div>
              </div>
            )}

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

            {allowDetailsEdit && (
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {lang === 'tr' ? 'Kapat' : 'Close'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-colors shadow-md cursor-pointer"
                >
                  {saving
                    ? lang === 'tr'
                      ? 'Kaydediliyor...'
                      : 'Saving...'
                    : lang === 'tr'
                    ? 'Değişiklikleri Kaydet'
                    : 'Save Changes'}
                </button>
              </div>
            )}
          </form>

          {/* Tier 0-1 Admin Override Controls (Activate Pending Invite, Password Reset & Tier 0 MFA Reset) */}
          {(canAdminActivate || canAdminResetPassword || canAdminResetMfa) && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {lang === 'tr'
                    ? 'Yönetici Müdahale Kontrolleri (Tier 0–1)'
                    : 'Admin Override Controls (Tier 0–1)'}
                </span>
              </div>

              {canAdminActivate && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-amber-900 dark:text-amber-200 block">
                      {lang === 'tr'
                        ? 'Hesap Aktivasyonu & Auth Sağlama'
                        : 'Account Activation & Auth Provisioning'}
                    </span>
                    <span className="text-[11px] font-light text-amber-800 dark:text-amber-300">
                      {lang === 'tr'
                        ? 'Auth kimliği bağlar ve hesabı AKTİF duruma getirir.'
                        : 'Provisions Auth identity and activates account to ACTIVE.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={adminBusy}
                    onClick={handleAdminActivateUser}
                    className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    {lang === 'tr'
                      ? 'Hesabı Aktifleştir'
                      : 'Activate & Provision Account'}
                  </button>
                </div>
              )}

              {canAdminResetPassword && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {lang === 'tr'
                        ? 'Yönetici Parola Sıfırlama & Kurtarma'
                        : 'Admin Password Recovery & Reset'}
                    </span>
                    <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800 p-0.5">
                      <button
                        type="button"
                        onClick={() => setResetTab('link')}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-colors cursor-pointer ${
                          resetTab === 'link'
                            ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {lang === 'tr' ? '24s Bağlantı' : '24h Link'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setResetTab('temp_password')}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-colors cursor-pointer ${
                          resetTab === 'temp_password'
                            ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {lang === 'tr' ? 'Geçici Parola' : 'Temp Password'}
                      </button>
                    </div>
                  </div>

                  {resetTab === 'link' ? (
                    <div className="space-y-2.5">
                      <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={sendResetEmail}
                          onChange={(e) => setSendResetEmail(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-blue-600"
                        />
                        <span>
                          {lang === 'tr'
                            ? 'Bağlantıyı kurumsal e-posta adresine de gönder'
                            : 'Also dispatch link via corporate email'}
                        </span>
                      </label>

                      <button
                        type="button"
                        disabled={adminBusy}
                        onClick={() => handleAdminResetPassword('link')}
                        className="w-full h-10 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shadow-xs"
                      >
                        {adminBusy
                          ? lang === 'tr'
                            ? 'Oluşturuluyor...'
                            : 'Generating...'
                          : lang === 'tr'
                          ? '24 Saatlik Sıfırlama Bağlantısı Oluştur'
                          : 'Generate 24h Recovery Link'}
                      </button>

                      {generatedRecoveryLink && (
                        <div className="p-2.5 rounded-xl bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-900 space-y-2">
                          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
                            <span>
                              {lang === 'tr'
                                ? 'Tek Kullanımlık Kurtarma Bağlantısı'
                                : 'Single-Use Recovery URL'}
                            </span>
                            {recoveryExpiresAt && (
                              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                {new Date(recoveryExpiresAt).toLocaleString(
                                  lang === 'tr' ? 'tr-TR' : 'en-GB',
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }
                                )}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-600 dark:text-slate-300 break-all select-all">
                            {generatedRecoveryLink}
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  generatedRecoveryLink
                                );
                                setCopiedRecoveryLink(true);
                                setTimeout(
                                  () => setCopiedRecoveryLink(false),
                                  2000
                                );
                              } catch {
                                // Ignore clipboard denial
                              }
                            }}
                            className="h-10 w-full px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold transition-colors cursor-pointer"
                          >
                            {copiedRecoveryLink
                              ? lang === 'tr'
                                ? '✓ Bağlantı Panoya Kopyalandı'
                                : '✓ Link Copied to Clipboard'
                              : lang === 'tr'
                              ? 'Bağlantıyı Kopyala'
                              : 'Copy Link'}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={tempPassword}
                        onChange={(e) => setTempPassword(e.target.value)}
                        placeholder={
                          lang === 'tr'
                            ? 'Geçici parola (min 8 karakter)'
                            : 'Temporary password (min 8 chars)'
                        }
                        className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={adminBusy || tempPassword.length < 8}
                        onClick={() => handleAdminResetPassword('temp_password')}
                        className="h-10 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                      >
                        {lang === 'tr'
                          ? 'Geçici Parola Ata'
                          : 'Set Temp Password'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {canAdminResetMfa && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-rose-700 dark:text-rose-300 block">
                      {lang === 'tr'
                        ? 'MFA Sıfırlama (Passkey & TOTP)'
                        : 'Reset User MFA (Passkeys & TOTP)'}
                    </span>
                    <span className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                      {lang === 'tr'
                        ? 'Kullanıcının biyometrik ve TOTP kayıtlarını temizler (Tier 0).'
                        : 'Clears enrolled Passkeys and TOTP factors (Tier 0 only).'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={adminBusy}
                    onClick={handleAdminResetMfa}
                    className="h-10 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    {lang === 'tr' ? 'MFA Sıfırla' : 'Reset MFA'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      <ConfirmActionModal
        isOpen={pendingSaveProfile}
        variant="primary"
        title={tConfirm.saveUserTitle}
        description={tConfirm.saveUserDesc}
        contextBadge={`${user.full_name} (${user.email})`}
        confirmLabel={saving ? tc.saving : tConfirm.saveUserBtn}
        cancelLabel={tc.cancel}
        loading={saving}
        onConfirm={handleExecuteSaveProfile}
        onCancel={() => setPendingSaveProfile(false)}
      />

      <ConfirmActionModal
        isOpen={pendingResetMfa}
        variant="danger"
        title={tConfirm.resetMfaTitle}
        description={tConfirm.resetMfaDesc}
        contextBadge={`${user.full_name} (${user.email})`}
        confirmLabel={adminBusy ? tc.loading : tConfirm.resetMfaBtn}
        cancelLabel={tc.cancel}
        loading={adminBusy}
        onConfirm={handleExecuteAdminResetMfa}
        onCancel={() => setPendingResetMfa(false)}
      />
    </div>
  );
}

export default function UserDetailDrawer(props: UserDetailDrawerProps) {
  if (!props.isOpen || !props.user) return null;
  const targetUser = props.user;
  const keySig = `${targetUser.id}:${targetUser.updated_at || ''}:${targetUser.operational_status || ''}:${targetUser.account_status}:${targetUser.team_id || ''}:${targetUser.role}:${targetUser.authority_tier}:${targetUser.department_id || ''}`;
  return (
    <UserDetailDrawerContent
      key={keySig}
      {...props}
      user={targetUser}
    />
  );
}
