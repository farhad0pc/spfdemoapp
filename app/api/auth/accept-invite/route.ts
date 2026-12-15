import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import type { EmailOtpType, User } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  SESSION_MAX_AGE_SECONDS,
  createSupabaseRouteClient,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';
import { ROLE_METADATA } from '@/lib/rbac';
import {
  AuthorityTier,
  DepartmentCode,
  ModulePermissionsMap,
  RoleTier,
} from '@/types/requisition';

interface InviteRecord {
  invitation_id: string;
  email: string;
  full_name: string;
  target_role: RoleTier;
  target_department: DepartmentCode;
  target_tier: AuthorityTier;
  department_id?: string | null;
  department_role_id?: string | null;
  role_title?: string | null;
  module_permissions?: ModulePermissionsMap | null;
  status: string;
  expires_at: string;
}

interface CorporateRow {
  id: string;
  auth_user_id?: string | null;
  email: string;
  full_name: string;
  role: RoleTier;
  department: DepartmentCode;
  department_id?: string | null;
  department_role_id?: string | null;
  role_title?: string | null;
  module_permissions?: ModulePermissionsMap | null;
  authority_tier: number;
  account_status: string;
}

function bilingualError(en: string, tr: string, status: number) {
  return NextResponse.json(
    {
      error: `${en} / ${tr}`,
      error_en: en,
      error_tr: tr,
    },
    { status }
  );
}

async function resolveAuthUserByEmail(email: string): Promise<User | null> {
  const cleanEmail = email.trim().toLowerCase();
  const { data: profile } = await supabaseAdmin
    .from('corporate_users')
    .select('auth_user_id')
    .ilike('email', cleanEmail)
    .maybeSingle();

  if (profile?.auth_user_id) {
    const { data } = await supabaseAdmin.auth.admin.getUserById(
      String(profile.auth_user_id)
    );
    if (data?.user) return data.user;
  }

  const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  return (
    listData?.users.find(
      (u) => u.email?.trim().toLowerCase() === cleanEmail
    ) || null
  );
}

async function findPendingCorporateAndInvite(email: string): Promise<{
  corporateRow: CorporateRow | null;
  inviteRow: InviteRecord | null;
}> {
  const cleanEmail = email.trim().toLowerCase();
  const [{ data: corpData }, { data: invData }] = await Promise.all([
    supabaseAdmin
      .from('corporate_users')
      .select('*')
      .ilike('email', cleanEmail)
      .maybeSingle(),
    supabaseAdmin
      .from('user_invitations')
      .select('*')
      .ilike('email', cleanEmail)
      .eq('status', 'PENDING')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  return {
    corporateRow: (corpData as CorporateRow | null) || null,
    inviteRow: (invData as InviteRecord | null) || null,
  };
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')?.trim() || '';
  const code = request.nextUrl.searchParams.get('code')?.trim() || '';
  const tokenHashParam =
    request.nextUrl.searchParams.get('token_hash')?.trim() || '';
  const typeParam = (request.nextUrl.searchParams.get('type')?.trim() ||
    'invite') as EmailOtpType;
  const isInviteHashMode =
    request.nextUrl.searchParams.get('invite_hash')?.trim() === '1';
  const isRecoveryFlow =
    typeParam === 'recovery' ||
    request.nextUrl.searchParams.get('recovery')?.trim() === '1';

  // Mode 1: Direct copy-link token in user_invitations
  if (token) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const { data: invite, error } = await supabaseAdmin
      .from('user_invitations')
      .select('*')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error || !invite) {
      return bilingualError(
        'Invitation link not found or invalid.',
        'Davet bağlantısı bulunamadı veya geçersiz.',
        404
      );
    }

    if (invite.status !== 'PENDING') {
      return invite.status === 'ACCEPTED'
        ? bilingualError(
            'This invitation has already been accepted and activated.',
            'Bu davet zaten kabul edilmiş ve hesap aktifleştirilmiştir.',
            410
          )
        : bilingualError(
            'This invitation has been revoked by an administrator.',
            'Bu davet yöneticiniz tarafından iptal edilmiştir.',
            410
          );
    }

    if (new Date() > new Date(invite.expires_at)) {
      await supabaseAdmin
        .from('user_invitations')
        .update({ status: 'EXPIRED' })
        .eq('invitation_id', invite.invitation_id);

      return bilingualError(
        'This invitation has expired (48-hour limit). Please request a new invite.',
        'Bu davetin 48 saatlik geçerlilik süresi dolmuştur. Lütfen yöneticinizden yeni davet isteyiniz.',
        410
      );
    }

    return NextResponse.json({
      valid: true,
      mode: 'token',
      email: invite.email,
      full_name: invite.full_name,
      target_role: invite.target_role,
      target_department: invite.target_department,
      target_tier: invite.target_tier,
      role_title: invite.role_title || null,
      expires_at: invite.expires_at,
    });
  }

  // Mode 2: Explicit Supabase Auth callback (invite OR password recovery)
  // NEVER resolve an invitee from a pre-existing Admin session cookie.
  const authHeader = request.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!code && !tokenHashParam && !(isInviteHashMode && bearerToken)) {
    return bilingualError(
      isRecoveryFlow
        ? 'Password recovery token is missing, already used, or was opened on a different device.'
        : 'Invitation or recovery token is missing or invalid.',
      isRecoveryFlow
        ? 'Parola sıfırlama bağlantısı eksik, daha önce kullanılmış veya farklı bir cihazda açılmış.'
        : 'Davet veya parola sıfırlama belirteci (token) eksik ya da geçersiz.',
      400
    );
  }

  const { supabase, applyCookies } = createSupabaseRouteClient(request);
  let authUser: User | null = null;

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      authUser = data.user;
    }
  } else if (tokenHashParam) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHashParam,
      type: typeParam,
    });
    if (!error && data.user) {
      authUser = data.user;
    }
  } else if (isInviteHashMode && bearerToken) {
    const { data, error } = await supabaseAdmin.auth.getUser(bearerToken);
    if (!error && data.user) {
      authUser = data.user;
    }
  }

  if (!authUser || !authUser.email) {
    return bilingualError(
      'Verification token is invalid or has expired.',
      'Doğrulama belirteci (token) geçersiz veya süresi dolmuş.',
      400
    );
  }

  const cleanEmail = authUser.email.trim().toLowerCase();
  const { corporateRow, inviteRow } =
    await findPendingCorporateAndInvite(cleanEmail);

  if (corporateRow?.account_status === 'SUSPENDED') {
    const res = bilingualError(
      'This account has been suspended by an administrator.',
      'Bu hesap yöneticiniz tarafından askıya alınmıştır.',
      410
    );
    return applyCookies(res);
  }

  if (!isRecoveryFlow && corporateRow?.account_status === 'ACTIVE' && !inviteRow) {
    const res = bilingualError(
      'This invitation has already been accepted and activated.',
      'Bu davet zaten kabul edilmiş ve hesap aktifleştirilmiştir.',
      410
    );
    return applyCookies(res);
  }

  if (!isRecoveryFlow && inviteRow && new Date() > new Date(inviteRow.expires_at)) {
    await supabaseAdmin
      .from('user_invitations')
      .update({ status: 'EXPIRED' })
      .eq('invitation_id', inviteRow.invitation_id);
    const res = bilingualError(
      'This invitation has expired (48-hour limit). Please request a new invite.',
      'Bu davetin 48 saatlik geçerlilik süresi dolmuştur. Lütfen yöneticinizden yeni davet isteyiniz.',
      410
    );
    return applyCookies(res);
  }

  const meta = authUser.user_metadata || {};
  const targetRole = (corporateRow?.role ||
    inviteRow?.target_role ||
    (meta.role as RoleTier | undefined) ||
    'TECH_OFFICE_USER') as RoleTier;
  const roleMeta = ROLE_METADATA[targetRole];
  const targetDepartment =
    corporateRow?.department ||
    inviteRow?.target_department ||
    (meta.department as DepartmentCode | undefined) ||
    roleMeta.department;
  const targetTier = (corporateRow?.authority_tier ??
    inviteRow?.target_tier ??
    roleMeta.tier) as AuthorityTier;
  const fullName =
    corporateRow?.full_name ||
    inviteRow?.full_name ||
    String(meta.full_name || cleanEmail);
  const expiresAt =
    inviteRow?.expires_at ||
    new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();

  const res = NextResponse.json({
    valid: true,
    mode: isRecoveryFlow ? 'recovery' : 'supabase',
    email: cleanEmail,
    full_name: fullName,
    target_role: targetRole,
    target_department: targetDepartment,
    target_tier: targetTier,
    role_title: corporateRow?.role_title || inviteRow?.role_title || null,
    expires_at: expiresAt,
  });
  return applyCookies(res);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      token?: string;
      code?: string;
      token_hash?: string;
      password?: string;
      access_token?: string;
      refresh_token?: string;
      flow?: 'invite' | 'recovery';
      type?: string;
    };

    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const isRecoveryFlow =
      !rawToken && (body.flow === 'recovery' || body.type === 'recovery');

    if (!password) {
      return bilingualError(
        'New password is required.',
        'Yeni parola alanı zorunludur.',
        400
      );
    }

    if (password.length < 8) {
      return bilingualError(
        'Password must be at least 8 characters long.',
        'Parola en az 8 karakter uzunluğunda olmalıdır.',
        400
      );
    }

    const { supabase, applyCookies } = createSupabaseRouteClient(request);

    let email = '';
    let fullName = '';
    let targetRole: RoleTier = 'TECH_OFFICE_USER';
    let targetDepartment: DepartmentCode = 'TECH_OFFICE';
    let targetTier: AuthorityTier = 3;
    let targetDepartmentId: string | null = null;
    let targetDepartmentRoleId: string | null = null;
    let targetRoleTitle: string | null = null;
    let targetModulePermissions: ModulePermissionsMap | null = null;
    let authUserId = '';
    let invitationId: string | null = null;
    let wasAlreadyActive = false;

    if (rawToken) {
      // Mode 1: Direct ?token= invite activation
      const tokenHash = crypto
        .createHash('sha256')
        .update(rawToken)
        .digest('hex');

      const { data: invite, error: fetchError } = await supabaseAdmin
        .from('user_invitations')
        .select('*')
        .eq('token_hash', tokenHash)
        .maybeSingle();

      if (fetchError || !invite) {
        return bilingualError(
          'Invalid or missing invitation link.',
          'Geçersiz veya bulunamayan davet bağlantısı.',
          404
        );
      }

      if (invite.status !== 'PENDING') {
        return bilingualError(
          'This invitation is no longer active (already accepted or revoked).',
          'Bu davet aktif değil (kullanılmış veya iptal edilmiş).',
          410
        );
      }

      if (new Date() > new Date(invite.expires_at)) {
        await supabaseAdmin
          .from('user_invitations')
          .update({ status: 'EXPIRED' })
          .eq('invitation_id', invite.invitation_id);
        return bilingualError(
          'Invitation validity window (48 hours) has expired.',
          'Davetin geçerlilik süresi (48 saat) dolmuştur.',
          410
        );
      }

      email = String(invite.email).trim().toLowerCase();
      fullName = String(invite.full_name).trim();
      targetRole = invite.target_role as RoleTier;
      targetDepartment = invite.target_department as DepartmentCode;
      targetTier = Number(invite.target_tier) as AuthorityTier;
      targetDepartmentId = invite.department_id || null;
      targetDepartmentRoleId = invite.department_role_id || null;
      targetRoleTitle = invite.role_title || null;
      targetModulePermissions = invite.module_permissions || null;
      invitationId = invite.invitation_id;

      if (targetRole === 'SYSTEM_ADMIN' || targetTier === 0) {
        return bilingualError(
          'Forbidden: Tier 0 accounts cannot be created via invitations.',
          'Yetkisiz işlem: Davet yoluyla Tier 0 hesabı oluşturulamaz.',
          403
        );
      }

      const existingAuthUser = await resolveAuthUserByEmail(email);
      const userMetadata = {
        full_name: fullName,
        role: targetRole,
        department: targetDepartment,
        authority_tier: targetTier,
      };

      if (existingAuthUser) {
        authUserId = existingAuthUser.id;
        const { error: updateErr } =
          await supabaseAdmin.auth.admin.updateUserById(authUserId, {
            password,
            email_confirm: true,
            user_metadata: userMetadata,
          });
        if (updateErr) {
          return bilingualError(
            `Failed to update Auth account: ${updateErr.message}`,
            `Auth hesabı güncellenemedi: ${updateErr.message}`,
            500
          );
        }
      } else {
        const { data: created, error: createErr } =
          await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: userMetadata,
          });
        if (createErr || !created.user) {
          return bilingualError(
            `Failed to create Auth account: ${createErr?.message || 'Unknown error'}`,
            `Auth hesabı oluşturulamadı: ${createErr?.message || 'Bilinmeyen hata'}`,
            500
          );
        }
        authUserId = created.user.id;
      }
    } else {
      // Mode 2: Explicit Supabase Auth callback (invite OR password recovery)
      let user: User | null = null;
      if (body.access_token) {
        const { data, error } = await supabaseAdmin.auth.getUser(
          body.access_token
        );
        if (!error && data.user) {
          user = data.user;
        }
      }
      if (!user && body.code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(body.code);
        if (!error && data.user) {
          user = data.user;
        }
      }
      if (!user && body.token_hash && isRecoveryFlow) {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: body.token_hash,
          type: 'recovery',
        });
        if (!error && data.user) {
          user = data.user;
        }
      }
      if (!user) {
        const { data, error } = await supabase.auth.getUser();
        if (!error && data.user) {
          user = data.user;
        }
      }

      if (!user || !user.email) {
        return bilingualError(
          isRecoveryFlow
            ? 'No active recovery session found. If you opened this reset link on a second device, complete it in the requesting browser or ask an administrator for a temporary password/reset.'
            : 'No valid invitation or recovery session found. Please reopen your link.',
          isRecoveryFlow
            ? 'Aktif parola sıfırlama oturumu bulunamadı. Bağlantıyı başka bir cihazda açtıysanız isteği başlattığınız tarayıcıda tamamlayın veya yöneticiden geçici parola/sıfırlama talep edin.'
            : 'Geçerli davet veya parola sıfırlama oturumu bulunamadı. Lütfen bağlantıyı yeniden açın.',
          401
        );
      }

      email = user.email.trim().toLowerCase();
      authUserId = user.id;

      const { corporateRow, inviteRow } =
        await findPendingCorporateAndInvite(email);

      if (corporateRow?.account_status === 'SUSPENDED') {
        return bilingualError(
          'This account has been suspended.',
          'Bu hesap askıya alınmıştır.',
          403
        );
      }

      wasAlreadyActive = corporateRow?.account_status === 'ACTIVE';

      if (!isRecoveryFlow && wasAlreadyActive && !inviteRow) {
        return bilingualError(
          'Account is already active. Please sign in normally.',
          'Hesap zaten aktif. Lütfen normal giriş sayfasından oturum açın.',
          410
        );
      }

      if (!isRecoveryFlow && inviteRow && new Date() > new Date(inviteRow.expires_at)) {
        await supabaseAdmin
          .from('user_invitations')
          .update({ status: 'EXPIRED' })
          .eq('invitation_id', inviteRow.invitation_id);
        return bilingualError(
          'Invitation validity window (48 hours) has expired.',
          'Davetin geçerlilik süresi (48 saat) dolmuştur.',
          410
        );
      }

      const meta = user.user_metadata || {};
      targetRole = (corporateRow?.role ||
        inviteRow?.target_role ||
        (meta.role as RoleTier | undefined) ||
        'TECH_OFFICE_USER') as RoleTier;
      const roleMeta = ROLE_METADATA[targetRole];
      targetDepartment =
        corporateRow?.department ||
        inviteRow?.target_department ||
        (meta.department as DepartmentCode | undefined) ||
        roleMeta.department;
      targetTier = Number(
        corporateRow?.authority_tier ?? inviteRow?.target_tier ?? roleMeta.tier
      ) as AuthorityTier;
      fullName =
        corporateRow?.full_name ||
        inviteRow?.full_name ||
        String(meta.full_name || email);
      targetDepartmentId =
        corporateRow?.department_id || inviteRow?.department_id || null;
      targetDepartmentRoleId =
        corporateRow?.department_role_id ||
        inviteRow?.department_role_id ||
        null;
      targetRoleTitle =
        corporateRow?.role_title || inviteRow?.role_title || null;
      targetModulePermissions =
        corporateRow?.module_permissions ||
        inviteRow?.module_permissions ||
        null;
      invitationId = inviteRow?.invitation_id || null;

      if (!isRecoveryFlow && (targetRole === 'SYSTEM_ADMIN' || targetTier === 0)) {
        return bilingualError(
          'Forbidden: Tier 0 accounts cannot be activated via invitations.',
          'Yetkisiz işlem: Davet yoluyla Tier 0 hesabı aktifleştirilemez.',
          403
        );
      }

      const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(
        authUserId,
        {
          password,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            role: targetRole,
            department: targetDepartment,
            authority_tier: targetTier,
          },
        }
      );

      if (pwdErr) {
        return bilingualError(
          `Failed to save password: ${pwdErr.message}`,
          `Parola kaydedilemedi: ${pwdErr.message}`,
          500
        );
      }
    }

    const nowIso = new Date().toISOString();
    let corporateUserId: string | null = null;

    if (isRecoveryFlow && wasAlreadyActive) {
      // Preserve existing active profile; only refresh auth_user_id & last_login_at
      const { data: updatedRow, error: updErr } = await supabaseAdmin
        .from('corporate_users')
        .update({
          auth_user_id: authUserId,
          last_login_at: nowIso,
          updated_at: nowIso,
        })
        .ilike('email', email)
        .select('id')
        .maybeSingle();

      if (updErr) {
        return bilingualError(
          `Failed to update user login timestamp: ${updErr.message}`,
          `Kullanıcı oturum zamanı güncellenemedi: ${updErr.message}`,
          500
        );
      }
      corporateUserId = (updatedRow?.id as string | undefined) || null;
    } else {
      // Activate corporate_users profile bound to auth_user_id
      const { data: activatedProfile, error: profileError } =
        await supabaseAdmin
          .from('corporate_users')
          .upsert(
            [
              {
                email,
                full_name: fullName,
                role: targetRole,
                department: targetDepartment,
                authority_tier: targetTier,
                ...(targetDepartmentId
                  ? { department_id: targetDepartmentId }
                  : {}),
                ...(targetDepartmentRoleId
                  ? { department_role_id: targetDepartmentRoleId }
                  : {}),
                ...(targetRoleTitle
                  ? { role_title: targetRoleTitle, job_title: targetRoleTitle }
                  : {}),
                ...(targetModulePermissions
                  ? { module_permissions: targetModulePermissions }
                  : {}),
                auth_user_id: authUserId,
                account_status: 'ACTIVE',
                last_login_at: nowIso,
                updated_at: nowIso,
              },
            ],
            { onConflict: 'email' }
          )
          .select('id')
          .maybeSingle();

      if (profileError) {
        return bilingualError(
          `Failed to activate corporate profile: ${profileError.message}`,
          `Kullanıcı profili aktifleştirilemedi: ${profileError.message}`,
          500
        );
      }
      corporateUserId = (activatedProfile?.id as string | undefined) || null;
    }

    // Mark ALL matching PENDING rows in user_invitations as ACCEPTED
    await supabaseAdmin
      .from('user_invitations')
      .update({ status: 'ACCEPTED', accepted_at: nowIso })
      .ilike('email', email)
      .eq('status', 'PENDING');

    if (invitationId) {
      await supabaseAdmin
        .from('user_invitations')
        .update({ status: 'ACCEPTED', accepted_at: nowIso })
        .eq('invitation_id', invitationId);
    }

    // Sign in via @supabase/ssr so the user receives a clean 48h session
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    await writeAuthAuditLog({
      actorUserId: corporateUserId,
      actorEmail: email,
      eventType: isRecoveryFlow ? 'LOGIN_SUCCESS' : 'INVITE_ACCEPTED',
      authMethod: isRecoveryFlow ? 'PASSWORD' : 'INVITE',
      targetRef: authUserId,
      request,
      metadata: {
        ...(isRecoveryFlow
          ? { action: 'SELF_PASSWORD_RESET' }
          : { invitation_id: invitationId }),
        role: targetRole,
        department: targetDepartment,
        authority_tier: targetTier,
      },
    });

    const response = NextResponse.json({
      success: true,
      authenticated: !signInErr,
      flow: isRecoveryFlow ? 'recovery' : 'invite',
      email,
      role: targetRole,
      message: isRecoveryFlow
        ? 'Password updated successfully. / Parolanız başarıyla güncellendi.'
        : 'Your account has been activated. / Hesabınız başarıyla aktifleştirildi.',
      message_en: isRecoveryFlow
        ? 'Password updated successfully.'
        : 'Your account has been activated.',
      message_tr: isRecoveryFlow
        ? 'Parolanız başarıyla güncellendi.'
        : 'Hesabınız başarıyla aktifleştirildi.',
    });

    applyCookies(response);
    if (!signInErr) {
      setSessionStartCookie(response);
    }
    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
