import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { writeAuthAuditLog } from '@/lib/authSession';
import { ROLE_METADATA } from '@/lib/rbac';
import { bilingualAuthError, hashResetToken } from '@/lib/passwordRecovery';
import {
  AuthorityTier,
  DepartmentCode,
  RoleTier,
} from '@/types/requisition';

interface ResetTokenRow {
  id: string;
  corporate_user_id: string;
  auth_user_id: string;
  email: string;
  source: 'ADMIN_LINK' | 'SELF_EMAIL';
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
}

interface CorporateMetaRow {
  id: string;
  email: string;
  full_name: string;
  role: RoleTier;
  department: DepartmentCode;
  authority_tier: AuthorityTier;
  account_status: string;
}

async function validateResetTokenReadOnly(rawToken: string): Promise<{
  tokenRow?: ResetTokenRow;
  corporateRow?: CorporateMetaRow;
  errorResponse?: NextResponse;
}> {
  if (!rawToken) {
    return {
      errorResponse: bilingualAuthError(
        'Password reset token is missing.',
        'Parola sıfırlama belirteci (token) eksik.',
        400
      ),
    };
  }

  const tokenHash = hashResetToken(rawToken);
  const { data: tokenData, error: tokenErr } = await supabaseAdmin
    .from('password_reset_tokens')
    .select(
      'id, corporate_user_id, auth_user_id, email, source, expires_at, used_at, revoked_at'
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenData) {
    return {
      errorResponse: bilingualAuthError(
        'Password reset link is invalid or not found.',
        'Parola sıfırlama bağlantısı geçersiz veya bulunamadı.',
        404
      ),
    };
  }

  const tokenRow = tokenData as ResetTokenRow;

  if (tokenRow.used_at) {
    return {
      errorResponse: bilingualAuthError(
        'This password reset link has already been used.',
        'Bu parola sıfırlama bağlantısı daha önce kullanılmıştır.',
        410
      ),
    };
  }

  if (tokenRow.revoked_at) {
    return {
      errorResponse: bilingualAuthError(
        'This password reset link has been revoked because a newer request was issued.',
        'Yeni bir sıfırlama bağlantısı oluşturulduğu için bu bağlantı geçersiz kılınmıştır.',
        410
      ),
    };
  }

  if (new Date() > new Date(tokenRow.expires_at)) {
    return {
      errorResponse: bilingualAuthError(
        'This password reset link has expired. Please request a new reset link.',
        'Bu parola sıfırlama bağlantısının süresi dolmuştur. Lütfen yeni bir bağlantı talep ediniz.',
        410
      ),
    };
  }

  const { data: corpData, error: corpErr } = await supabaseAdmin
    .from('corporate_users')
    .select(
      'id, email, full_name, role, department, authority_tier, account_status'
    )
    .eq('id', tokenRow.corporate_user_id)
    .maybeSingle();

  if (corpErr || !corpData) {
    return {
      errorResponse: bilingualAuthError(
        'Associated corporate user account could not be found.',
        'İlişkili kurumsal kullanıcı hesabı bulunamadı.',
        404
      ),
    };
  }

  const corporateRow = corpData as CorporateMetaRow;
  if (corporateRow.account_status === 'SUSPENDED') {
    return {
      errorResponse: bilingualAuthError(
        'This account has been suspended by an administrator.',
        'Bu hesap sistem yöneticisi tarafından askıya alınmıştır.',
        403
      ),
    };
  }

  return { tokenRow, corporateRow };
}

/**
 * GET /api/auth/reset-password?token=<raw>
 * Strictly read-only validation endpoint so automated email scanners & chat
 * link-preview bots never consume or invalidate a reset token.
 */
export async function GET(request: NextRequest) {
  try {
    const rawToken = request.nextUrl.searchParams.get('token')?.trim() || '';
    const check = await validateResetTokenReadOnly(rawToken);
    if (check.errorResponse || !check.tokenRow || !check.corporateRow) {
      return check.errorResponse!;
    }

    const { tokenRow, corporateRow } = check;
    const roleMeta = ROLE_METADATA[corporateRow.role];

    return NextResponse.json({
      valid: true,
      mode: 'recovery',
      source: tokenRow.source,
      email: corporateRow.email,
      full_name: corporateRow.full_name,
      target_role: corporateRow.role,
      target_department: corporateRow.department || roleMeta.department,
      target_tier: corporateRow.authority_tier ?? roleMeta.tier,
      expires_at: tokenRow.expires_at,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/auth/reset-password
 * Atomically consumes a bot-proof reset token, updates the user's Supabase Auth
 * password, revokes any other open tokens, and logs PASSWORD_RESET_COMPLETED.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      token?: string;
      password?: string;
    };

    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (password.length < 8) {
      return bilingualAuthError(
        'Password must be at least 8 characters long.',
        'Parola en az 8 karakter uzunluğunda olmalıdır.',
        400
      );
    }

    const check = await validateResetTokenReadOnly(rawToken);
    if (check.errorResponse || !check.tokenRow || !check.corporateRow) {
      return check.errorResponse!;
    }

    const { tokenRow, corporateRow } = check;
    const nowIso = new Date().toISOString();

    // Claim token atomically first to prevent double-consumption race conditions
    const { data: claimedToken, error: claimErr } = await supabaseAdmin
      .from('password_reset_tokens')
      .update({ used_at: nowIso })
      .eq('id', tokenRow.id)
      .is('used_at', null)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle();

    if (claimErr || !claimedToken) {
      return bilingualAuthError(
        'This password reset link is no longer valid.',
        'Bu parola sıfırlama bağlantısı artık geçerli değil.',
        410
      );
    }

    const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(
      tokenRow.auth_user_id,
      {
        password,
        email_confirm: true,
      }
    );

    if (pwdErr) {
      // Revert claim so the user can retry if Auth update failed transiently
      await supabaseAdmin
        .from('password_reset_tokens')
        .update({ used_at: null })
        .eq('id', tokenRow.id);

      return bilingualAuthError(
        `Failed to update password: ${pwdErr.message}`,
        `Parola güncellenemedi: ${pwdErr.message}`,
        500
      );
    }

    // Revoke any remaining open tokens for this corporate user
    await supabaseAdmin
      .from('password_reset_tokens')
      .update({ revoked_at: nowIso })
      .eq('corporate_user_id', corporateRow.id)
      .neq('id', tokenRow.id)
      .is('used_at', null)
      .is('revoked_at', null);

    await writeAuthAuditLog({
      actorUserId: corporateRow.id,
      actorEmail: corporateRow.email,
      eventType: 'PASSWORD_RESET_COMPLETED',
      authMethod: 'PASSWORD',
      targetRef: tokenRow.auth_user_id,
      request,
      metadata: {
        source: tokenRow.source,
        token_id: tokenRow.id,
      },
    });

    return NextResponse.json({
      success: true,
      email: corporateRow.email,
      message:
        'Password updated successfully. You may now sign in with your new password. / Parolanız başarıyla güncellendi. Yeni parolanızla giriş yapabilirsiniz.',
      message_en:
        'Password updated successfully. You may now sign in with your new password.',
      message_tr:
        'Parolanız başarıyla güncellendi. Yeni parolanızla giriş yapabilirsiniz.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
