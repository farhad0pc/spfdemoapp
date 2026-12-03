import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ROLE_METADATA,
  canChangeOperationalStatus,
  canChangeUserRole,
  canEditUserDetails,
  canSuspendAccount,
  canViewProtectedRoot,
  isProtectedRootUser,
} from '@/lib/rbac';
import {
  getSessionFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';
import {
  RoleTier,
  DepartmentCode,
  OperationalStatus,
  TeamRecord,
  CorporateUserProfile,
} from '@/types/requisition';

const VALID_OPERATIONAL_STATUSES = new Set<OperationalStatus>([
  'ACTIVE',
  'ON_LEAVE',
  'SUSPENDED',
]);

function apiError(en: string, tr: string, status: number) {
  return NextResponse.json(
    {
      error: `${en} / ${tr}`,
      error_en: en,
      error_tr: tr,
    },
    { status }
  );
}

function normalizeTeamRow(raw: Record<string, unknown>): TeamRecord {
  const deptRaw = String(raw.department || 'TECH_OFFICE').toUpperCase();
  const validDepts: DepartmentCode[] = [
    'SYSTEM',
    'EXECUTIVE',
    'TECH_OFFICE',
    'PURCHASING',
    'DEPOT',
  ];
  const department: DepartmentCode = validDepts.includes(
    deptRaw as DepartmentCode
  )
    ? (deptRaw as DepartmentCode)
    : 'TECH_OFFICE';

  return {
    id: String(raw.id || raw.team_id || ''),
    name: String(raw.name || raw.team_name || 'Team'),
    code:
      raw.code != null
        ? String(raw.code)
        : raw.team_code != null
        ? String(raw.team_code)
        : null,
    department,
    leader_user_id:
      raw.leader_user_id != null
        ? String(raw.leader_user_id)
        : raw.leader_id != null
        ? String(raw.leader_id)
        : raw.manager_id != null
        ? String(raw.manager_id)
        : null,
    description: raw.description != null ? String(raw.description) : null,
    created_at: raw.created_at != null ? String(raw.created_at) : undefined,
  };
}

async function recordGovernanceAuditLog(params: {
  actorId?: string | null;
  actorEmail?: string | null;
  targetUserId: string;
  targetEmail?: string | null;
  actionType: string;
  changes: Record<string, unknown>;
}): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from('user_audit_logs').insert([
      {
        actor_user_id: params.actorId || null,
        target_user_id: params.targetUserId,
        action_type: params.actionType,
        changes_payload: {
          actor_email: params.actorEmail || null,
          target_email: params.targetEmail || null,
          ...params.changes,
        },
      },
    ]);
    if (error) {
      await supabaseAdmin.from('user_audit_logs').insert([
        {
          actor_id: params.actorId || null,
          target_id: params.targetUserId,
          action: params.actionType,
          details: {
            actor_email: params.actorEmail || null,
            target_email: params.targetEmail || null,
            ...params.changes,
          },
        },
      ]);
    }
  } catch {
    // Non-fatal if audit table columns vary
  }
}

export async function GET(request: NextRequest) {
  try {
    const requestedPreviewRole =
      (request.nextUrl.searchParams.get('role') as RoleTier) ||
      'TECH_OFFICE_USER';
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    // If SYSTEM_ADMIN session is active, allow role simulation preview via ?role=
    const effectiveRole: RoleTier =
      session.role === 'SYSTEM_ADMIN'
        ? requestedPreviewRole || 'SYSTEM_ADMIN'
        : session.role;
    const effectiveMeta = ROLE_METADATA[effectiveRole];

    let usersQuery = supabaseAdmin
      .from('corporate_users')
      .select('*')
      .order('authority_tier', { ascending: true })
      .order('created_at', { ascending: false });

    let invitesQuery = supabaseAdmin
      .from('user_invitations')
      .select('*')
      .order('created_at', { ascending: false });

    // Scope queries by department for Division Managers & Purchasing Agent
    if (
      effectiveMeta &&
      effectiveMeta.tier >= 2 &&
      effectiveRole !== 'SYSTEM_ADMIN' &&
      effectiveRole !== 'EXECUTIVE'
    ) {
      const dept: DepartmentCode = effectiveMeta.department;
      usersQuery = usersQuery.eq('department', dept);
      invitesQuery = invitesQuery.eq('target_department', dept);
    }

    const [{ data: users, error: usersErr }, { data: invites, error: invitesErr }] =
      await Promise.all([usersQuery, invitesQuery]);

    if (usersErr || invitesErr) {
      const errMsg = usersErr?.message || invitesErr?.message || 'Unknown error';
      return apiError(
        `Failed to load personnel directory: ${errMsg}`,
        `Personel listesi alınamadı: ${errMsg}`,
        500
      );
    }

    // Fetch public.teams (gracefully empty if table not yet populated)
    let teams: TeamRecord[] = [];
    try {
      const { data: teamRows } = await supabaseAdmin
        .from('teams')
        .select('*')
        .order('name', { ascending: true });
      if (teamRows) {
        teams = (teamRows as Record<string, unknown>[]).map(normalizeTeamRow);
      }
    } catch {
      teams = [];
    }

    const teamMap = new Map<string, TeamRecord>();
    teams.forEach((t) => {
      if (t.id) teamMap.set(t.id, t);
    });

    const canSeeRoot = canViewProtectedRoot(effectiveRole);

    // Filter out protected root account for Tiers 1-4 and normalize additive fields
    const normalizedUsers = ((users || []) as CorporateUserProfile[])
      .filter((u) => {
        if (!canSeeRoot && isProtectedRootUser(u)) {
          return false;
        }
        return true;
      })
      .map((u) => {
        const isRoot = isProtectedRootUser(u);
        const rawOpStatus = u.operational_status;
        const resolvedOpStatus: OperationalStatus = isRoot
          ? 'ACTIVE'
          : u.account_status === 'SUSPENDED'
          ? 'SUSPENDED'
          : rawOpStatus && VALID_OPERATIONAL_STATUSES.has(rawOpStatus)
          ? rawOpStatus
          : 'ACTIVE';

        return {
          ...u,
          avatar_url: u.avatar_url ?? null,
          phone_number: u.phone_number ?? null,
          job_title: u.job_title ?? null,
          team_id: u.team_id ?? null,
          team: u.team_id ? teamMap.get(u.team_id) || null : null,
          operational_status: resolvedOpStatus,
          is_protected_root: isRoot,
        };
      });

    // Resolve caller's own team_id from corporate_users
    let callerTeamId: string | null = null;
    if (session?.email) {
      const callerRecord = ((users || []) as CorporateUserProfile[]).find(
        (u) => u.email?.toLowerCase() === session.email.toLowerCase()
      );
      callerTeamId = callerRecord?.team_id || null;
    }

    const isDevElevated =
      session.authorityTier === 0 && session.role === 'SYSTEM_ADMIN';

    return NextResponse.json({
      users: normalizedUsers,
      invitations: invites || [],
      teams,
      callerTeamId,
      effectiveRole,
      isFailsafeActive: false,
      isDevElevated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }
    const body = await request.json();
    const {
      user_id,
      id,
      new_role,
      role,
      new_status,
      account_status,
      new_operational_status,
      operational_status,
      full_name,
      phone_number,
      job_title,
      team_id,
      actor_role,
    } = body as {
      user_id?: string;
      id?: string;
      new_role?: RoleTier;
      role?: RoleTier;
      new_status?: 'ACTIVE' | 'SUSPENDED';
      account_status?: 'ACTIVE' | 'SUSPENDED';
      new_operational_status?: OperationalStatus;
      operational_status?: OperationalStatus;
      full_name?: string;
      phone_number?: string | null;
      job_title?: string | null;
      team_id?: string | null;
      actor_role?: RoleTier;
    };

    const targetUserId = (user_id || id || '').trim();
    const resolvedNewRole = new_role ?? role;
    const resolvedNewStatus = new_status ?? account_status;
    const resolvedNewOpStatus = new_operational_status ?? operational_status;

    const effectiveActorRole: RoleTier | null =
      session.role === 'SYSTEM_ADMIN'
        ? actor_role || 'SYSTEM_ADMIN'
        : session.role;

    if (!targetUserId || !effectiveActorRole) {
      return apiError(
        'user_id and an authenticated session are required.',
        'user_id ve yetkili oturum zorunludur.',
        400
      );
    }

    const { data: targetUserRaw, error: fetchErr } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('id', targetUserId)
      .single();

    if (fetchErr || !targetUserRaw) {
      return apiError(
        'User record not found.',
        'Kullanıcı bulunamadı.',
        404
      );
    }

    const targetUser = targetUserRaw as CorporateUserProfile;
    const isTargetRoot = isProtectedRootUser(targetUser);

    // Resolve actor profile (for actorId and team scoping)
    let actorProfile: CorporateUserProfile | null = null;
    if (session?.email) {
      const { data: aData } = await supabaseAdmin
        .from('corporate_users')
        .select('*')
        .eq('email', session.email)
        .maybeSingle();
      actorProfile = (aData as CorporateUserProfile | null) || null;
    }

    // =========================================================================
    // 1. PROTECTED ROOT ACCOUNT IMMUTABILITY & SINGLE TIER 0 GUARD
    // =========================================================================
    if (resolvedNewRole === 'SYSTEM_ADMIN' && !isTargetRoot) {
      return apiError(
        'Forbidden (403): Additional Tier 0 System Administrators cannot be created.',
        'Yetkisiz işlem (403): Birden fazla Kademe 0 Sistem Yöneticisi atanamaz.',
        403
      );
    }

    if (isTargetRoot) {
      if (effectiveActorRole !== 'SYSTEM_ADMIN') {
        return apiError(
          'Forbidden (403): Protected Root (Tier 0) cannot be viewed or modified by other roles.',
          'Yetkisiz işlem (403): Korumalı Root (Tier 0) hesabı başka roller tarafından görüntülenemez veya düzenlenemez.',
          403
        );
      }

      if (
        (resolvedNewRole && resolvedNewRole !== 'SYSTEM_ADMIN') ||
        resolvedNewStatus === 'SUSPENDED' ||
        (resolvedNewOpStatus && resolvedNewOpStatus !== 'ACTIVE')
      ) {
        return apiError(
          'Forbidden (403): Protected Root (Tier 0) role or active status cannot be altered or suspended.',
          'Korumalı Root (Tier 0) hesabının rolü veya aktif durumu değiştirilemez ve askıya alınamaz.',
          403
        );
      }

      if (
        session.authorityTier !== 0 ||
        session.role !== 'SYSTEM_ADMIN' ||
        !session.isProtectedRoot
      ) {
        return apiError(
          'Forbidden (403): Modifying Protected Root requires an active Tier 0 Root session.',
          'Yetkisiz işlem (403): Korumalı Root (Tier 0) hesabında değişiklik yapmak için aktif Tier 0 Root yetkisi gereklidir.',
          403
        );
      }
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    const auditChanges: Record<string, unknown> = {};

    // =========================================================================
    // 2. OPTION 1: ACCOUNT SUSPENSION (STRICTLY TIER 0 & TIER 1)
    // =========================================================================
    if (resolvedNewStatus && resolvedNewStatus !== targetUser.account_status) {
      if (!canSuspendAccount(effectiveActorRole, targetUser)) {
        return apiError(
          'Forbidden (403): Account suspension/reinstatement is strictly restricted to Tier 0 (System Admin) and Tier 1 (Executive).',
          'Yetkisiz işlem (403): Hesap askıya alma / aktifleştirme yetkisi yalnızca Kademe 0 (Sistem Yöneticisi) ve Kademe 1 (Yönetim Kurulu) rollerine aittir.',
          403
        );
      }
      updates.account_status = resolvedNewStatus;
      updates.operational_status =
        resolvedNewStatus === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
      auditChanges.account_status = {
        from: targetUser.account_status,
        to: resolvedNewStatus,
      };
    }

    // =========================================================================
    // 3. OPTION 1: OPERATIONAL STATUS ('ACTIVE' | 'ON_LEAVE' | 'SUSPENDED')
    // =========================================================================
    if (
      resolvedNewOpStatus &&
      resolvedNewOpStatus !== targetUser.operational_status
    ) {
      if (!VALID_OPERATIONAL_STATUSES.has(resolvedNewOpStatus)) {
        return apiError(
          'Invalid operational status. Only ACTIVE, ON_LEAVE, or SUSPENDED are accepted.',
          'Geçersiz operasyonel durum. Yalnızca ACTIVE, ON_LEAVE veya SUSPENDED kabul edilir.',
          400
        );
      }

      if (
        resolvedNewOpStatus === 'SUSPENDED' &&
        !canSuspendAccount(effectiveActorRole, targetUser)
      ) {
        return apiError(
          'Forbidden (403): Only Tiers 0–1 can suspend user accounts.',
          'Yetkisiz işlem (403): Yalnızca Kademe 0–1 kullanıcı hesabını askıya alabilir.',
          403
        );
      }

      if (
        !canChangeOperationalStatus(
          effectiveActorRole,
          targetUser,
          actorProfile?.team_id
        )
      ) {
        return apiError(
          'Forbidden (403): You are not authorized to change this user operational duty status.',
          'Yetkisiz işlem (403): Bu personelin operasyonel durumunu (Aktif / İzinde) değiştirme yetkiniz bulunmamaktadır.',
          403
        );
      }

      updates.operational_status = resolvedNewOpStatus;
      auditChanges.operational_status = {
        from: targetUser.operational_status || 'ACTIVE',
        to: resolvedNewOpStatus,
      };
    }

    // =========================================================================
    // 4. ROLE ASSIGNMENT
    // =========================================================================
    if (resolvedNewRole && resolvedNewRole !== targetUser.role) {
        const isSelfRoleEdit =
          Boolean(session.email && targetUser.email) &&
          session.email.trim().toLowerCase() === targetUser.email.trim().toLowerCase();

        if (isSelfRoleEdit && effectiveActorRole !== 'SYSTEM_ADMIN') {
          return apiError(
            'Forbidden (403): You cannot modify your own corporate role or authority tier.',
            'Yetkisiz işlem (403): Kendi kurumsal rolünüzü veya yetki kademenizi değiştiremezsiniz.',
            403
          );
        }

      if (!canChangeUserRole(effectiveActorRole, targetUser)) {
        return apiError(
          `Forbidden (403): Role ${effectiveActorRole} cannot change this user's role.`,
          `Yetkisiz işlem (403): ${effectiveActorRole} rolü, bu kullanıcının rolünü değiştiremez.`,
          403
        );
      }
      const newMeta = ROLE_METADATA[resolvedNewRole];
        if (
          newMeta &&
          effectiveActorRole !== 'SYSTEM_ADMIN' &&
          ROLE_METADATA[effectiveActorRole]?.tier === 1 &&
          newMeta.tier < 2
        ) {
          return apiError(
            'Forbidden (403): Executives can only assign Tiers 2–4 to lower-tier users.',
            'Yetkisiz işlem (403): Yönetim Kurulu (Tier 1) yalnızca Tier 2–4 roller atayabilir.',
            403
          );
        }
      if (!newMeta) {
        return apiError(
          'Invalid target role definition.',
          'Geçersiz yeni rol tanımı.',
          400
        );
      }
      updates.role = resolvedNewRole;
      updates.department = newMeta.department;
      updates.authority_tier = newMeta.tier;
      auditChanges.role = { from: targetUser.role, to: resolvedNewRole };
    }

    // =========================================================================
    // 5. PROFILE & TEAM METADATA (full_name, phone_number, job_title, team_id)
    // =========================================================================
    const hasMetadataEdits =
      full_name !== undefined ||
      phone_number !== undefined ||
      job_title !== undefined ||
      team_id !== undefined;

    if (hasMetadataEdits) {
      if (
        !canEditUserDetails(
          effectiveActorRole,
          targetUser,
          actorProfile?.team_id
        )
      ) {
        return apiError(
          'Forbidden (403): You are not authorized to edit this personnel profile or team.',
          'Yetkisiz işlem (403): Bu personelin profil veya ekip bilgilerini düzenleme yetkiniz bulunmamaktadır.',
          403
        );
      }

      if (typeof full_name === 'string' && full_name.trim()) {
        updates.full_name = full_name.trim();
        auditChanges.full_name = full_name.trim();
      }
      if (phone_number !== undefined) {
        const cleanPhone =
          typeof phone_number === 'string' && phone_number.trim()
            ? phone_number.trim()
            : null;
        updates.phone_number = cleanPhone;
        auditChanges.phone_number = cleanPhone;
      }
      if (job_title !== undefined) {
        const cleanTitle =
          typeof job_title === 'string' && job_title.trim()
            ? job_title.trim()
            : null;
        updates.job_title = cleanTitle;
        auditChanges.job_title = cleanTitle;
      }
      if (team_id !== undefined) {
        const cleanTeamId =
          typeof team_id === 'string' && team_id.trim() ? team_id.trim() : null;
        updates.team_id = cleanTeamId;
        auditChanges.team_id = {
          from: targetUser.team_id || null,
          to: cleanTeamId,
        };
      }
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('corporate_users')
      .update(updates)
      .eq('id', targetUserId)
      .select()
      .single();

    if (updateErr) {
      return apiError(
        `Failed to update user record: ${updateErr.message}`,
        `Kullanıcı güncellenemedi: ${updateErr.message}`,
        500
      );
    }

    await recordGovernanceAuditLog({
      actorId: actorProfile?.id || session.userId || null,
      actorEmail: session.email || effectiveActorRole,
      targetUserId,
      targetEmail: targetUser.email,
      actionType: resolvedNewStatus
        ? `USER_ACCOUNT_${resolvedNewStatus}`
        : resolvedNewOpStatus
        ? `USER_OPERATIONAL_${resolvedNewOpStatus}`
        : resolvedNewRole
        ? 'USER_ROLE_CHANGED'
        : 'USER_PROFILE_UPDATED',
      changes: auditChanges,
    });

    if (
      resolvedNewStatus === 'SUSPENDED' ||
      resolvedNewOpStatus === 'SUSPENDED'
    ) {
      await writeAuthAuditLog({
        actorUserId: session.userId,
        actorEmail: session.email,
        eventType: 'USER_SUSPENDED',
        authMethod: 'SYSTEM',
        targetRef: targetUser.email,
        request,
        metadata: { target_user_id: targetUserId, changes: auditChanges },
      });
    }

    return NextResponse.json({
      success: true,
      message: 'User record updated. / Kullanıcı kaydı başarıyla güncellendi.',
      message_en: 'User record updated.',
      message_tr: 'Kullanıcı kaydı başarıyla güncellendi.',
      user: updated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
