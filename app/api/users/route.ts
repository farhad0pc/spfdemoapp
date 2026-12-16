import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ROLE_METADATA,
  areDepartmentsEquivalent,
  canChangeOperationalStatus,
  canChangeUserRole,
  canEditUserDetails,
  canSuspendAccount,
  canViewProtectedRoot,
  getAssignableTiersForCaller,
  getDefaultModulePermissions,
  getLegacyRoleForDepartmentAndTier,
  isProtectedRootUser,
  normalizeCanonicalDepartments,
  normalizeDepartmentCode,
  toLegacyDepartmentColumn,
  validateTier2PermissionGrant,
} from '@/lib/rbac';
import {
  getSessionFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';
import {
  AuthorityTier,
  RoleTier,
  DepartmentCode,
  OperationalStatus,
  TeamRecord,
  CorporateUserProfile,
  DepartmentCatalogRecord,
  DepartmentRoleRecord,
  ModulePermissionsMap,
  UserInvitation,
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
  const department: DepartmentCode = normalizeDepartmentCode(deptRaw);

  return {
    id: String(raw.id || raw.team_id || ''),
    name: String(
      raw.name || raw.name_en || raw.team_name || raw.code || 'Team'
    ),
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
        : raw.lead_user_id != null
        ? String(raw.lead_user_id)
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
    const effectiveTier =
      session.role === 'SYSTEM_ADMIN' && requestedPreviewRole
        ? effectiveMeta?.tier ?? 4
        : session.authorityTier ?? effectiveMeta?.tier ?? 4;

    // Strictly block Tiers 3–4 from User Management API
    if (effectiveTier >= 3) {
      return apiError(
        'Forbidden (403): User Management & RBAC is restricted to Tiers 0–2.',
        'Yetkisiz işlem (403): Kullanıcı Yönetimi ve RBAC ekranına yalnızca Kademe 0–2 erişebilir.',
        403
      );
    }

    const [
      { data: users, error: usersErr },
      { data: invites, error: invitesErr },
      deptsRes,
      deptRolesRes,
    ] = await Promise.all([
      supabaseAdmin
        .from('corporate_users')
        .select('*')
        .order('authority_tier', { ascending: true })
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('user_invitations')
        .select('*')
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('departments')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabaseAdmin
        .from('department_roles')
        .select('*')
        .eq('is_active', true)
        .order('default_tier', { ascending: true })
        .order('sort_order', { ascending: true }),
    ]);

    if (usersErr || invitesErr) {
      const errMsg = usersErr?.message || invitesErr?.message || 'Unknown error';
      return apiError(
        `Failed to load personnel directory: ${errMsg}`,
        `Personel listesi alınamadı: ${errMsg}`,
        500
      );
    }

    const rawDepartments = (deptsRes.data || []) as DepartmentCatalogRecord[];
    const departmentRoles = (
      deptRolesRes.error ? [] : deptRolesRes.data || []
    ) as DepartmentRoleRecord[];

    const allUsersRaw = (users || []) as CorporateUserProfile[];
    const callerRecord = session.email
      ? allUsersRaw.find(
          (u) => u.email?.toLowerCase() === session.email.toLowerCase()
        )
      : undefined;

    const callerDepartmentCode: string =
      session.role === 'SYSTEM_ADMIN' && requestedPreviewRole
        ? effectiveMeta?.department || 'TECH_OFFICE'
        : callerRecord?.department || session.department || effectiveMeta?.department || 'TECH_OFFICE';

    const callerDeptRecord = rawDepartments.find((d) =>
      session.role !== 'SYSTEM_ADMIN' && callerRecord?.department_id
        ? d.id === callerRecord.department_id
        : areDepartmentsEquivalent(d.code, callerDepartmentCode)
    );
    const callerDepartmentId =
      callerDeptRecord?.id || callerRecord?.department_id || null;

    // Fetch public.teams (gracefully empty if table not yet populated)
    let teams: TeamRecord[] = [];
    try {
      const { data: teamRows } = await supabaseAdmin
        .from('teams')
        .select('*')
        .order('name_en', { ascending: true });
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

    const enrichedDepartments = normalizeCanonicalDepartments(
      rawDepartments,
      allUsersRaw,
      canSeeRoot
    );

    const legacyDeptIdToCanonicalId = new Map<string, string>();
    rawDepartments.forEach((rd) => {
      const canonicalCode = normalizeDepartmentCode(rd.code);
      const canonicalRec = enrichedDepartments.find(
        (ed) => normalizeDepartmentCode(ed.code) === canonicalCode
      );
      if (canonicalRec) {
        legacyDeptIdToCanonicalId.set(rd.id, canonicalRec.id);
      }
    });

    // Filter protected root + Tier 2 department/tier barrier
    const normalizedUsers = allUsersRaw
      .filter((u) => {
        if (!canSeeRoot && isProtectedRootUser(u)) {
          return false;
        }
        if (effectiveTier === 2) {
          const uTier = u.authority_tier ?? ROLE_METADATA[u.role]?.tier ?? 4;
          if (uTier < 3) return false;
          if (callerDepartmentId && u.department_id) {
            return u.department_id === callerDepartmentId;
          }
          return areDepartmentsEquivalent(u.department, callerDepartmentCode);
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
        const resolvedDeptId =
          (u.department_id &&
            legacyDeptIdToCanonicalId.get(u.department_id)) ||
          u.department_id ||
          enrichedDepartments.find(
            (ed) =>
              normalizeDepartmentCode(ed.code) ===
              normalizeDepartmentCode(u.department)
          )?.id ||
          null;

        return {
          ...u,
          avatar_url: u.avatar_url ?? null,
          phone_number: u.phone_number ?? null,
          job_title: u.job_title ?? null,
          role_title: u.role_title ?? u.job_title ?? null,
          department_id: resolvedDeptId,
          department_role_id: u.department_role_id ?? null,
          module_permissions: u.module_permissions ?? null,
          team_id: u.team_id ?? null,
          team: u.team_id ? teamMap.get(u.team_id) || null : null,
          operational_status: resolvedOpStatus,
          is_protected_root: isRoot,
        };
      });

    const scopedInvitations = ((invites || []) as UserInvitation[]).filter(
      (inv) => {
        if (effectiveTier === 2) {
          const invTier = inv.target_tier ?? 4;
          if (invTier < 3) return false;
          if (callerDepartmentId && inv.department_id) {
            return inv.department_id === callerDepartmentId;
          }
          return areDepartmentsEquivalent(
            inv.target_department,
            callerDepartmentCode
          );
        }
        return true;
      }
    );

    const callerTeamId = callerRecord?.team_id || null;

    const isDevElevated =
      session.authorityTier === 0 && session.role === 'SYSTEM_ADMIN';

    return NextResponse.json({
      users: normalizedUsers,
      invitations: scopedInvitations,
      teams,
      departments: enrichedDepartments,
      departmentRoles,
      callerTeamId,
      callerDepartmentId,
      callerDepartmentCode,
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
      role_title,
      department_id,
      department_role_id,
      authority_tier: requestedTier,
      module_permissions,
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
      role_title?: string | null;
      department_id?: string | null;
      department_role_id?: string | null;
      authority_tier?: AuthorityTier;
      module_permissions?: ModulePermissionsMap | null;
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
    const effectiveActorTier =
      session.role === 'SYSTEM_ADMIN' && actor_role
        ? ROLE_METADATA[actor_role]?.tier ?? 4
        : session.authorityTier ?? ROLE_METADATA[effectiveActorRole]?.tier ?? 4;

    if (!targetUserId || !effectiveActorRole) {
      return apiError(
        'user_id and an authenticated session are required.',
        'user_id ve yetkili oturum zorunludur.',
        400
      );
    }

    if (effectiveActorTier >= 3) {
      return apiError(
        'Forbidden (403): Tiers 3–4 cannot modify user governance records.',
        'Yetkisiz işlem (403): Kademe 3–4 kullanıcı yönetişim kayıtlarını düzenleyemez.',
        403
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

    // Resolve actor profile & department catalog metadata
    let actorProfile: CorporateUserProfile | null = null;
    if (session?.email) {
      const { data: aData } = await supabaseAdmin
        .from('corporate_users')
        .select('*')
        .eq('email', session.email)
        .maybeSingle();
      actorProfile = (aData as CorporateUserProfile | null) || null;
    }

    const { data: allDepts } = await supabaseAdmin
      .from('departments')
      .select('*');
    const deptRows = (allDepts || []) as DepartmentCatalogRecord[];

    const actorDeptCode =
      session.role === 'SYSTEM_ADMIN' && actor_role
        ? ROLE_METADATA[actor_role]?.department || 'TECH_OFFICE'
        : actorProfile?.department || session.department || 'TECH_OFFICE';
    const actorDeptRow =
      deptRows.find((d) =>
        actorProfile?.department_id
          ? d.id === actorProfile.department_id
          : areDepartmentsEquivalent(d.code, actorDeptCode)
      ) || null;
    const actorDepartmentId =
      actorDeptRow?.id || actorProfile?.department_id || null;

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

    const isSelfTarget =
      session.userId === targetUser.id ||
      (Boolean(session.email && targetUser.email) &&
        session.email.trim().toLowerCase() ===
          targetUser.email.trim().toLowerCase());

    if (
      isSelfTarget &&
      (resolvedNewStatus !== undefined ||
        resolvedNewOpStatus !== undefined ||
        (resolvedNewRole && resolvedNewRole !== targetUser.role) ||
        (requestedTier !== undefined &&
          Number(requestedTier) !== Number(targetUser.authority_tier)) ||
        module_permissions !== undefined)
    ) {
      return NextResponse.json(
        {
          code: 'SELF_MODIFICATION_FORBIDDEN',
          error:
            'Forbidden (403): You cannot modify your own authority tier, module permissions, or account status.',
          error_en:
            'Forbidden (403): You cannot modify your own authority tier, module permissions, or account status.',
          error_tr:
            'Yetkisiz işlem (403): Kendi yetki kademenizi, modül izinlerinizi veya hesap durumunuzu değiştiremezsiniz.',
        },
        { status: 403 }
      );
    }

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
          actorProfile?.team_id,
          actorDepartmentId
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
    // 4. ROLE & DECOUPLED 4D RBAC ASSIGNMENT (TIER, DEPT, ROLE TITLE, MATRIX)
    // =========================================================================
    const has4DChanges =
      (resolvedNewRole && resolvedNewRole !== targetUser.role) ||
      requestedTier !== undefined ||
      department_id !== undefined ||
      department_role_id !== undefined ||
      role_title !== undefined ||
      module_permissions !== undefined;

    if (has4DChanges) {
      if (isSelfTarget) {
        return NextResponse.json(
          {
            code: 'SELF_MODIFICATION_FORBIDDEN',
            error:
              'Forbidden (403): You cannot modify your own corporate role, authority tier, or permissions.',
            error_en:
              'Forbidden (403): You cannot modify your own corporate role, authority tier, or permissions.',
            error_tr:
              'Yetkisiz işlem (403): Kendi kurumsal rolünüzü, yetki kademenizi veya izinlerinizi değiştiremezsiniz.',
          },
          { status: 403 }
        );
      }

      if (
        !canChangeUserRole(effectiveActorRole, targetUser, actorDepartmentId)
      ) {
        return apiError(
          `Forbidden (403): Role ${effectiveActorRole} cannot modify this user's RBAC assignment.`,
          `Yetkisiz işlem (403): ${effectiveActorRole} rolü, bu kullanıcının yetki atamasını değiştiremez.`,
          403
        );
      }

      const assignableTiers = getAssignableTiersForCaller(effectiveActorTier);
      const nextTier = (
        requestedTier !== undefined
          ? Math.min(Math.max(Number(requestedTier), 1), 4)
          : resolvedNewRole
          ? ROLE_METADATA[resolvedNewRole]?.tier ?? targetUser.authority_tier
          : targetUser.authority_tier
      ) as AuthorityTier;

      if (nextTier === 0 && !isTargetRoot) {
        return apiError(
          'Forbidden (403): Tier 0 cannot be assigned.',
          'Yetkisiz işlem (403): Kademe 0 atanamaz.',
          403
        );
      }

      if (!isTargetRoot && !assignableTiers.includes(nextTier)) {
        return apiError(
          `Forbidden (403): Tier ${effectiveActorTier} callers may only assign tiers strictly below their own (${assignableTiers.join(', ') || 'none'}).`,
          `Yetkisiz işlem (403): Kademe ${effectiveActorTier} kullanıcılar yalnızca kendi kademesinin altındaki seviyeleri atayabilir.`,
          403
        );
      }

      const targetCurrentTier =
        targetUser.authority_tier ?? ROLE_METADATA[targetUser.role]?.tier ?? 4;
      if (effectiveActorTier > 0 && targetCurrentTier <= effectiveActorTier) {
        return apiError(
          'Forbidden (403): You cannot modify a user at or above your own authority tier.',
          'Yetkisiz işlem (403): Kendi kademenizde veya üstündeki bir kullanıcıyı düzenleyemezsiniz.',
          403
        );
      }

      const nextDeptId =
        department_id !== undefined ? department_id : targetUser.department_id;
      const matchedDept =
        (nextDeptId ? deptRows.find((d) => d.id === nextDeptId) : null) ||
        deptRows.find((d) =>
          areDepartmentsEquivalent(
            d.code,
            resolvedNewRole
              ? ROLE_METADATA[resolvedNewRole]?.department
              : targetUser.department
          )
        ) ||
        null;

      if (
        effectiveActorTier === 2 &&
        actorDepartmentId &&
        matchedDept &&
        matchedDept.id !== actorDepartmentId
      ) {
        return apiError(
          'Forbidden (403): Department managers cannot transfer users outside their own department.',
          'Yetkisiz işlem (403): Departman yöneticileri personeli kendi departmanı dışına taşıyamaz.',
          403
        );
      }

      const nextDeptCode = matchedDept?.code || targetUser.department;
      const derivedLegacyRole =
        requestedTier !== undefined
          ? getLegacyRoleForDepartmentAndTier(nextDeptCode, nextTier)
          : resolvedNewRole && ROLE_METADATA[resolvedNewRole]
            ? resolvedNewRole
            : getLegacyRoleForDepartmentAndTier(nextDeptCode, nextTier);

      if (module_permissions !== undefined && module_permissions !== null) {
        if (effectiveActorTier === 2) {
          const check = validateTier2PermissionGrant(
            actorDeptRow?.code || actorDeptCode,
            actorDeptRow?.primary_module_key,
            module_permissions
          );
          if (!check.valid) {
            return apiError(
              `Forbidden (403): Department managers can only grant EDIT permissions within their own department module (blocked: ${check.forbiddenModules.join(', ')}).`,
              `Yetkisiz işlem (403): Departman yöneticileri yalnızca kendi birim modülünde DÜZENLEME (EDIT) yetkisi verebilir (engellenen: ${check.forbiddenModules.join(', ')}).`,
              403
            );
          }
        }
        updates.module_permissions = module_permissions;
        auditChanges.module_permissions = module_permissions;
      } else if (
        requestedTier !== undefined ||
        department_id !== undefined ||
        resolvedNewRole
      ) {
        // Recompute default permissions only if caller didn't send an explicit matrix and user had none
        if (!targetUser.module_permissions) {
          updates.module_permissions = getDefaultModulePermissions(
            nextTier,
            nextDeptCode,
            matchedDept?.primary_module_key
          );
        }
      }

      if (department_id !== undefined || matchedDept) {
        updates.department_id = matchedDept?.id || nextDeptId || null;
        updates.department = toLegacyDepartmentColumn(nextDeptCode);
        auditChanges.department = updates.department;
      }
      if (department_role_id !== undefined) {
        updates.department_role_id = department_role_id || null;
        auditChanges.department_role_id = updates.department_role_id;
      }
      if (role_title !== undefined) {
        const cleanRoleTitle =
          typeof role_title === 'string' && role_title.trim()
            ? role_title.trim()
            : null;
        updates.role_title = cleanRoleTitle;
        updates.job_title = cleanRoleTitle;
        auditChanges.role_title = cleanRoleTitle;
      }

      updates.role = derivedLegacyRole;
      updates.authority_tier = nextTier;
      auditChanges.role = { from: targetUser.role, to: derivedLegacyRole };
      auditChanges.authority_tier = {
        from: targetUser.authority_tier,
        to: nextTier,
      };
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
          actorProfile?.team_id,
          actorDepartmentId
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
      if (job_title !== undefined && role_title === undefined) {
        const cleanTitle =
          typeof job_title === 'string' && job_title.trim()
            ? job_title.trim()
            : null;
        updates.job_title = cleanTitle;
        updates.role_title = cleanTitle;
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

    // Keep public.user_team_memberships synchronized when department_id or team_id changes
    const effectiveDeptId =
      (updates.department_id as string | null | undefined) ??
      targetUser.department_id ??
      null;
    const effectiveTeamId =
      (updates.team_id as string | null | undefined) ??
      targetUser.team_id ??
      null;
    if (
      (department_id !== undefined || team_id !== undefined) &&
      effectiveDeptId
    ) {
      try {
        await supabaseAdmin
          .from('user_team_memberships')
          .delete()
          .eq('user_id', targetUserId)
          .eq('is_primary', true);

        await supabaseAdmin.from('user_team_memberships').insert([
          {
            user_id: targetUserId,
            department_id: effectiveDeptId,
            team_id: effectiveTeamId,
            is_primary: true,
            assigned_by: actorProfile?.id || session.userId || null,
          },
        ]);
      } catch {
        // Non-fatal if membership table constraint varies
      }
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
    } else if (has4DChanges) {
      await writeAuthAuditLog({
        actorUserId: session.userId,
        actorEmail: session.email,
        eventType:
          module_permissions !== undefined
            ? 'USER_PERMISSIONS_UPDATED'
            : 'USER_ROLE_CHANGED',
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
