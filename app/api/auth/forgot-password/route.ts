import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { writeAuthAuditLog } from '@/lib/authSession';
import { sendPasswordRecoveryEmail } from '@/lib/emailService';
import {
  bilingualAuthError,
  hashResetToken,
  resolveOrProvisionAuthUserId,
  resolvePortalBaseUrl,
} from '@/lib/passwordRecovery';
import { CorporateUserProfile } from '@/types/requisition';

const CONSTANT_SUCCESS_EN =
  'If an active corporate account matches this email, a password reset link has been sent. Please check your inbox.';
const CONSTANT_SUCCESS_TR =
  'Bu e-posta adresine kayıtlı aktif bir kurumsal hesap varsa, parola sıfırlama bağlantısı gönderilmiştir. Lütfen gelen kutunuzu kontrol ediniz.';

function constantSuccessResponse() {
  return NextResponse.json({
    success: true,
    message: `${CONSTANT_SUCCESS_EN} / ${CONSTANT_SUCCESS_TR}`,
    message_en: CONSTANT_SUCCESS_EN,
    message_tr: CONSTANT_SUCCESS_TR,
  });
}

/**
 * POST /api/auth/forgot-password
 * Path B: Self-Service Password Recovery Dispatcher bypassing Supabase's 2/hr
 * built-in email limit via Gmail SMTP and bot-proof SHA-256 recovery tokens.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { email?: string };
    const cleanEmail =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return bilingualAuthError(
        'Please enter a valid corporate email address.',
        'Lütfen geçerli bir kurumsal e-posta adresi giriniz.',
        400
      );
    }

    // Per-email rate limit: max 3 tokens within 15 minutes
    const windowStartIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { count: recentCount } = await supabaseAdmin
      .from('password_reset_tokens')
      .select('id', { count: 'exact', head: true })
      .eq('email', cleanEmail)
      .gte('created_at', windowStartIso);

    if ((recentCount ?? 0) >= 3) {
      return bilingualAuthError(
        'Too many reset requests. Please wait 15 minutes before requesting another link.',
        'Çok fazla parola sıfırlama talebi gönderildi. Lütfen 15 dakika bekleyiniz.',
        429
      );
    }

    const { data: corpRaw } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .ilike('email', cleanEmail)
      .maybeSingle();

    // Prevent email enumeration for unknown or inactive accounts
    if (!corpRaw) {
      return constantSuccessResponse();
    }

    const corpUser = corpRaw as CorporateUserProfile;
    if (corpUser.account_status !== 'ACTIVE') {
      return constantSuccessResponse();
    }

    const resolvedAuth = await resolveOrProvisionAuthUserId(corpUser, {
      autoProvision: true,
    });
    if (!resolvedAuth.authUserId) {
      return constantSuccessResponse();
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour

    // Revoke previous open SELF_EMAIL tokens for this account
    await supabaseAdmin
      .from('password_reset_tokens')
      .update({ revoked_at: nowIso })
      .eq('corporate_user_id', corpUser.id)
      .eq('source', 'SELF_EMAIL')
      .is('used_at', null)
      .is('revoked_at', null);

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashResetToken(rawToken);

    const { error: insertErr } = await supabaseAdmin
      .from('password_reset_tokens')
      .insert([
        {
          corporate_user_id: corpUser.id,
          auth_user_id: resolvedAuth.authUserId,
          email: cleanEmail,
          token_hash: tokenHash,
          source: 'SELF_EMAIL',
          issued_by_user_id: null,
          expires_at: expiresAt,
        },
      ]);

    if (insertErr) {
      return bilingualAuthError(
        'Unable to process reset request at this time.',
        'Şu anda parola sıfırlama talebi işlenemedi.',
        500
      );
    }

    const baseUrl = resolvePortalBaseUrl(request);
    const recoveryUrl = `${baseUrl}/auth/accept-invite?reset_token=${encodeURIComponent(rawToken)}`;

    await sendPasswordRecoveryEmail({
      recipientEmail: cleanEmail,
      recipientName: corpUser.full_name || cleanEmail,
      targetRole: corpUser.role,
      targetDepartment: corpUser.department,
      recoveryUrl,
      expiresAt,
      source: 'SELF_EMAIL',
    });

    await writeAuthAuditLog({
      actorUserId: corpUser.id,
      actorEmail: cleanEmail,
      eventType: 'PASSWORD_RESET_REQUESTED',
      authMethod: 'SYSTEM',
      targetRef: resolvedAuth.authUserId,
      request,
      metadata: {
        source: 'SELF_EMAIL',
        expires_at: expiresAt,
      },
    });

    return constantSuccessResponse();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
