import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ROLE_METADATA,
  areDepartmentsEquivalent,
  getAssignableTiersForCaller,
  getDefaultModulePermissions,
  getLegacyRoleForDepartmentAndTier,
  toLegacyDepartmentColumn,
  validateTier2PermissionGrant,
} from '@/lib/rbac';
import {
  AuthorityTier,
  DepartmentCatalogRecord,
  DepartmentCode,
  DepartmentRoleRecord,
  ModulePermissionsMap,
  RoleTier,
} from '@/types/requisition';
import { sendUserInvitationEmail } from '@/lib/emailService';
import {
  SESSION_MAX_AGE_SECONDS,
  getSessionFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';

function resolveBaseUrl(request: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.WEBAUTHN_ORIGIN?.trim() ||
    request.nextUrl.origin
  ).replace(/\/+$/, '');
}

async function provisionSupabaseInvite(params: {
  email: string;
  fullName: string;
  targetRole: RoleTier;
  targetDepartment: DepartmentCode;
  targetTier: AuthorityTier;
  existingAuthUserId?: string | null;
  redirectTo: string;
}): Promise<{
  authUserId: string | null;
  actionLink: string | null;
  error?: string;
}> {
  const userMetadata = {
    full_name: params.fullName,
    role: params.targetRole,
    department: params.targetDepartment,
    authority_tier: params.targetTier,
  };

  const { data: linkData, error: linkError } =
    await supabaseAdmin.auth.admin.generateLink({
      type: 'invite',
      email: params.email,
      options: {
        data: userMetadata,
        redirectTo: params.redirectTo,
      },
    });

  if (!linkError && linkData?.user) {
    return {
      authUserId: linkData.user.id,
      actionLink: linkData.properties?.action_link || null,
    };
  }

  let resolvedAuthId = params.existingAuthUserId || null;
  if (!resolvedAuthId) {
    const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    const matched = listData?.users.find(
      (u) => u.email?.trim().toLowerCase() === params.email
    );
    resolvedAuthId = matched?.id || null;
  }

  if (!resolvedAuthId) {
    return {
      authUserId: null,
      actionLink: null,
      error: linkError?.message || 'Supabase invite provisioning failed.',
    };
  }

  await supabaseAdmin.auth.admin.updateUserById(resolvedAuthId, {
    user_metadata: userMetadata,
  });

  const { data: retryData } = await supabaseAdmin.auth.admin.generateLink({
    type: 'invite',
    email: params.email,
    options: {
      data: userMetadata,
      redirectTo: params.redirectTo,
    },
  });

  return {
    authUserId: resolvedAuthId,
    actionLink: retryData?.properties?.action_link || null,
  };
}

async function upsertPendingCorporateProfile(params: {
  email: string;
  fullName: string;
  targetRole: RoleTier;
  targetDepartment: DepartmentCode;
  targetTier: AuthorityTier;
  departmentId: string | null;
  departmentRoleId: string | null;
  teamId: string | null;
  roleTitle: string | null;
  modulePermissions: ModulePermissionsMap;
  authUserId: string | null;
}): Promise<{ error?: string }> {
  const nowIso = new Date().toISOString();
  const basePayload = {
    email: params.email,
    full_name: params.fullName,
    role: params.targetRole,
    department: params.targetDepartment,
    authority_tier: params.targetTier,
    department_id: params.departmentId,
    department_role_id: params.departmentRoleId,
    team_id: params.teamId,
    role_title: params.roleTitle,
    job_title: params.roleTitle,
    module_permissions: params.modulePermissions,
    auth_user_id: params.authUserId,
    updated_at: nowIso,
  };

  const { error: pendingErr } = await supabaseAdmin
    .from('corporate_users')
    .upsert(
      [{ ...basePayload, account_status: 'PENDING_INVITE' }],
      { onConflict: 'email' }
    );

  if (!pendingErr) {
    return {};
  }

  if (pendingErr.code === '23514' || pendingErr.code === '22P02') {
    const { error: fallbackErr } = await supabaseAdmin
      .from('corporate_users')
      .upsert(
        [{ ...basePayload, account_status: 'INVITED' }],
        { onConflict: 'email' }
      );
    if (!fallbackErr) {
      return {};
    }
    return { error: fallbackErr.message };
  }

  return { error: pendingErr.message };
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Oturum doğrulanamadı. / Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await request.json()) as {
      email?: string;
      full_name?: string;
      target_role?: RoleTier;
      target_tier?: AuthorityTier;
      department_id?: string | null;
      department_role_id?: string | null;
      team_id?: string | null;
      role_title?: string | null;
      module_permissions?: ModulePermissionsMap | null;
      actor_role?: RoleTier;
    };

    const effectiveActorRole: RoleTier =
      session.role === 'SYSTEM_ADMIN' && body.actor_role && ROLE_METADATA[body.actor_role]
        ? body.actor_role
        : session.role;
    const effectiveActorTier: AuthorityTier =
      session.role === 'SYSTEM_ADMIN' && body.actor_role && ROLE_METADATA[body.actor_role]
        ? ROLE_METADATA[body.actor_role].tier
        : session.authorityTier;

    if (effectiveActorTier >= 3) {
      return NextResponse.json(
        {
          error:
            'Forbidden (403): Tiers 3–4 are not authorized to invite team members. / Yetkisiz işlem (403): Kademe 3–4 davet gönderemez.',
          error_en: 'Forbidden (403): Tiers 3–4 are not authorized to invite team members.',
          error_tr: 'Yetkisiz işlem (403): Kademe 3–4 davet gönderemez.',
        },
        { status: 403 }
      );
    }

    const cleanEmail = (body.email || '').trim().toLowerCase();
    const cleanName = (body.full_name || '').trim();

    if (!cleanEmail || !cleanName) {
      return NextResponse.json(
        {
          error:
            'Zorunlu alanlar eksik: email, full_name / Missing required fields.',
        },
        { status: 400 }
      );
    }

    // Reject Tier 0 creation explicitly
    if (
      body.target_role === 'SYSTEM_ADMIN' ||
      (body.target_tier !== undefined && Number(body.target_tier) === 0)
    ) {
      return NextResponse.json(
        {
          error:
            'Forbidden: Only one protected Tier 0 System Administrator is permitted. / Yetkisiz işlem: Yalnızca tek bir korumalı Tier 0 Sistem Yöneticisi bulunabilir.',
          error_en:
            'Forbidden: Only one protected Tier 0 System Administrator is permitted.',
          error_tr:
            'Yetkisiz işlem: Yalnızca tek bir korumalı Tier 0 Sistem Yöneticisi bulunabilir.',
        },
        { status: 403 }
      );
    }

    const [{ data: deptRows }, { data: deptRoleRows }] = await Promise.all([
      supabaseAdmin.from('departments').select('*').eq('is_active', true),
      supabaseAdmin.from('department_roles').select('*').eq('is_active', true),
    ]);

    const departments = (deptRows || []) as DepartmentCatalogRecord[];
    const departmentRoles = (deptRoleRows || []) as DepartmentRoleRecord[];

    // Resolve caller's own department for Tier 2 barrier
    const callerDeptCode =
      session.role === 'SYSTEM_ADMIN' && body.actor_role
        ? ROLE_METADATA[effectiveActorRole]?.department || 'TECH_OFFICE'
        : session.department;
    const callerDeptRecord =
      departments.find((d) =>
        session.role !== 'SYSTEM_ADMIN' && session.departmentId
          ? d.id === session.departmentId
          : areDepartmentsEquivalent(d.code, callerDeptCode)
      ) || null;

    // Resolve target tier
    const fallbackRoleMeta = body.target_role
      ? ROLE_METADATA[body.target_role]
      : null;
    const selectedDeptRole = body.department_role_id
      ? departmentRoles.find((r) => r.id === body.department_role_id) || null
      : null;

    const rawTargetTier =
      body.target_tier ??
      selectedDeptRole?.default_tier ??
      fallbackRoleMeta?.tier;

    if (
      rawTargetTier === undefined ||
      rawTargetTier === null ||
      Number(rawTargetTier) < 1 ||
      Number(rawTargetTier) > 4
    ) {
      return NextResponse.json(
        {
          error:
            'Geçerli bir yetki kademesi (Tier 1–4) seçilmelidir. / A valid authority tier (1–4) is required.',
        },
        { status: 400 }
      );
    }
    const targetTier = Number(rawTargetTier) as AuthorityTier;
    const assignableTiers = getAssignableTiersForCaller(effectiveActorTier);
    if (!assignableTiers.includes(targetTier)) {
      return NextResponse.json(
        {
          error: `Forbidden (403): Tier ${effectiveActorTier} callers may only invite tiers strictly below their own (${assignableTiers.join(', ') || 'none'}).`,
          error_en: `Forbidden (403): Tier ${effectiveActorTier} callers may only invite tiers strictly below their own (${assignableTiers.join(', ') || 'none'}).`,
          error_tr: `Yetkisiz işlem (403): Kademe ${effectiveActorTier} kullanıcılar yalnızca kendi kademesinin altındaki seviyeleri davet edebilir.`,
        },
        { status: 403 }
      );
    }

    // Resolve target department
    let targetDeptRecord: DepartmentCatalogRecord | null = null;
    if (body.department_id) {
      targetDeptRecord =
        departments.find((d) => d.id === body.department_id) || null;
    } else if (selectedDeptRole) {
      targetDeptRecord =
        departments.find((d) => d.id === selectedDeptRole.department_id) ||
        null;
    } else if (fallbackRoleMeta) {
      targetDeptRecord =
        departments.find((d) =>
          areDepartmentsEquivalent(d.code, fallbackRoleMeta.department)
        ) || null;
    } else if (effectiveActorTier === 2) {
      targetDeptRecord = callerDeptRecord;
    }

    // Enforce Tier 2 department barrier
    if (effectiveActorTier === 2) {
      if (!callerDeptRecord) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Caller department could not be verified. / Yetkisiz işlem (403): Yönetici departmanı doğrulanamadı.',
          },
          { status: 403 }
        );
      }
      if (targetDeptRecord && targetDeptRecord.id !== callerDeptRecord.id) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Department managers can only invite members into their own department. / Yetkisiz işlem (403): Departman yöneticileri yalnızca kendi departmanlarına davet gönderebilir.',
            error_en:
              'Forbidden (403): Department managers can only invite members into their own department.',
            error_tr:
              'Yetkisiz işlem (403): Departman yöneticileri yalnızca kendi departmanlarına davet gönderebilir.',
          },
          { status: 403 }
        );
      }
      targetDeptRecord = callerDeptRecord;
    }

    if (!targetDeptRecord && !fallbackRoleMeta) {
      return NextResponse.json(
        { error: 'Geçersiz departman seçimi. / Invalid target department.' },
        { status: 400 }
      );
    }

    const targetDeptCode =
      targetDeptRecord?.code || fallbackRoleMeta?.department || 'TECHNICAL_OFFICE';
    const targetDepartment = toLegacyDepartmentColumn(targetDeptCode);
    const targetRole: RoleTier =
      body.target_role && ROLE_METADATA[body.target_role]
        ? body.target_role
        : getLegacyRoleForDepartmentAndTier(targetDeptCode, targetTier);

    const roleTitle =
      (typeof body.role_title === 'string' && body.role_title.trim()) ||
      selectedDeptRole?.name_en ||
      ROLE_METADATA[targetRole]?.titleEn ||
      targetRole;

    const requestedPermissions = body.module_permissions || null;
    if (effectiveActorTier === 2 && requestedPermissions) {
      const check = validateTier2PermissionGrant(
        callerDeptRecord?.code || callerDeptCode,
        callerDeptRecord?.primary_module_key,
        requestedPermissions
      );
      if (!check.valid) {
        return NextResponse.json(
          {
            error: `Forbidden (403): Department managers can only grant EDIT permissions on their own department module (blocked: ${check.forbiddenModules.join(', ')}).`,
            error_en: `Forbidden (403): Department managers can only grant EDIT permissions on their own department module (blocked: ${check.forbiddenModules.join(', ')}).`,
            error_tr: `Yetkisiz işlem (403): Departman yöneticileri yalnızca kendi birim modülünde DÜZENLEME (EDIT) yetkisi verebilir (engellenen: ${check.forbiddenModules.join(', ')}).`,
          },
          { status: 403 }
        );
      }
    }

    const resolvedPermissions: ModulePermissionsMap =
      requestedPermissions ||
      getDefaultModulePermissions(
        targetTier,
        targetDeptCode,
        targetDeptRecord?.primary_module_key
      );

    const { data: existingUser } = await supabaseAdmin
      .from('corporate_users')
      .select('id, email, account_status, auth_user_id')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (existingUser && existingUser.account_status === 'ACTIVE') {
      return NextResponse.json(
        {
          error:
            'Bu e-posta adresiyle kayıtlı aktif bir kullanıcı zaten mevcut. / An active user with this email already exists.',
        },
        { status: 409 }
      );
    }

    // Revoke any previously pending invitations for this email
    await supabaseAdmin
      .from('user_invitations')
      .update({ status: 'REVOKED', revoked_at: new Date().toISOString() })
      .eq('email', cleanEmail)
      .eq('status', 'PENDING');

    const baseUrl = resolveBaseUrl(request);
    const redirectTo = `${baseUrl}/auth/accept-invite`;

    const provisioned = await provisionSupabaseInvite({
      email: cleanEmail,
      fullName: cleanName,
      targetRole,
      targetDepartment,
      targetTier,
      existingAuthUserId:
        (existingUser?.auth_user_id as string | null | undefined) || null,
      redirectTo,
    });

    if (provisioned.error || !provisioned.authUserId) {
      return NextResponse.json(
        {
          error:
            'Supabase Auth daveti oluşturulamadı: ' +
            (provisioned.error || 'Unknown error'),
        },
        { status: 500 }
      );
    }

    const profileUpsert = await upsertPendingCorporateProfile({
      email: cleanEmail,
      fullName: cleanName,
      targetRole,
      targetDepartment,
      targetTier,
      departmentId: targetDeptRecord?.id || null,
      departmentRoleId: selectedDeptRole?.id || null,
      teamId: body.team_id?.trim() || null,
      roleTitle,
      modulePermissions: resolvedPermissions,
      authUserId: provisioned.authUserId,
    });

    if (profileUpsert.error) {
      return NextResponse.json(
        {
          error:
            'Kurumsal kullanıcı davet profili oluşturulamadı: ' +
            profileUpsert.error,
        },
        { status: 500 }
      );
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const expiresAt = new Date(
      Date.now() + SESSION_MAX_AGE_SECONDS * 1000
    ).toISOString();

    const { data: inviteRecord, error: insertError } = await supabaseAdmin
      .from('user_invitations')
      .insert([
        {
          email: cleanEmail,
          full_name: cleanName,
          target_role: targetRole,
          target_department: targetDepartment,
          target_tier: targetTier,
          department_id: targetDeptRecord?.id || null,
          department_role_id: selectedDeptRole?.id || null,
          role_title: roleTitle,
          module_permissions: resolvedPermissions,
          token_hash: tokenHash,
          status: 'PENDING',
          invited_by_uuid: session.userId,
          expires_at: expiresAt,
        },
      ])
      .select()
      .single();

    if (insertError) {
      return NextResponse.json(
        { error: 'Davet kaydı oluşturulamadı: ' + insertError.message },
        { status: 500 }
      );
    }

    const inviteUrl = `${baseUrl}/auth/accept-invite?token=${rawToken}`;
    const emailInviteUrl = provisioned.actionLink || inviteUrl;

    await sendUserInvitationEmail({
      recipientEmail: cleanEmail,
      recipientName: cleanName,
      targetRole,
      targetDepartment,
      roleTitle,
      targetTier,
      inviterName: session.fullName || session.email,
      inviterRole: session.role,
      inviteUrl: emailInviteUrl,
      expiresAt,
    });

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'INVITE_SENT',
      authMethod: 'INVITE',
      targetRef: cleanEmail,
      request,
      metadata: {
        invitation_id: inviteRecord.invitation_id,
        target_role: targetRole,
        target_department: targetDepartment,
        department_id: targetDeptRecord?.id || null,
        department_role_id: selectedDeptRole?.id || null,
        role_title: roleTitle,
        target_tier: targetTier,
        auth_user_id: provisioned.authUserId,
      },
    });

    return NextResponse.json({
      success: true,
      invitation_id: inviteRecord.invitation_id,
      auth_user_id: provisioned.authUserId,
      invite_url: inviteUrl,
      expires_at: expiresAt,
      message: `${cleanName} için 48 saat geçerli davet oluşturuldu.`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
