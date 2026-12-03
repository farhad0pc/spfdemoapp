import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import { sendPasswordRecoveryEmail } from '@/lib/emailService';
import {
  bilingualAuthError,
  hashResetToken,
  resolveOrProvisionAuthUserId,
  resolvePortalBaseUrl,
} from '@/lib/passwordRecovery';
import { isProtectedRootUser } from '@/lib/rbac';
import { CorporateUserProfile } from '@/types/requisition';

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return bilingualAuthError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    if (session.authorityTier > 1) {
      return bilingualAuthError(
        'Forbidden (403): Admin password reset is restricted to Tier 0 and Tier 1.',
        'Yetkisiz işlem (403): Yönetici parola sıfırlama yetkisi yalnızca Kademe 0 ve Kademe 1 yöneticilerine aittir.',
        403
      );
    }

    const body = (await request.json()) as {
      user_id?: string;
      mode?: 'link' | 'recovery_link' | 'temp_password';
      temporary_password?: string;
      sendEmail?: boolean;
    };

    const targetUserId = body.user_id?.trim() || '';
    const rawMode = body.mode || 'temp_password';
    const isLinkMode = rawMode === 'link' || rawMode === 'recovery_link';
    const sendEmail = body.sendEmail === true;
    const tempPassword =
      typeof body.temporary_password === 'string'
        ? body.temporary_password
        : '';

    if (!targetUserId) {
      return bilingualAuthError(
        'user_id is required.',
        'user_id alanı zorunludur.',
        400
      );
    }

    if (!isLinkMode && rawMode !== 'temp_password') {
      return bilingualAuthError(
        'Invalid reset mode.',
        'Geçersiz parola sıfırlama modu.',
        400
      );
    }

    if (!isLinkMode && tempPassword.length < 8) {
      return bilingualAuthError(
        'Temporary password must be at least 8 characters long.',
        'Geçici parola en az 8 karakter uzunluğunda olmalıdır.',
        400
      );
    }

    const { data: targetRaw, error: fetchErr } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('id', targetUserId)
      .single();

    if (fetchErr || !targetRaw) {
      return bilingualAuthError(
        'Target user not found.',
        'Hedef kullanıcı bulunamadı.',
        404
      );
    }

    const targetUser = targetRaw as CorporateUserProfile;
    const targetIsRoot = isProtectedRootUser(targetUser);
    const targetTier = Number(targetUser.authority_tier ?? 4);

    if (session.authorityTier === 1) {
      if (targetIsRoot || targetTier < 2) {
        return bilingualAuthError(
          'Forbidden (403): Tier 1 Executive can only reset passwords for Tiers 2–4.',
          'Yetkisiz işlem (403): Kademe 1 yönetici yalnızca Kademe 2–4 kullanıcılarının parolasını sıfırlayabilir.',
          403
        );
      }
    }

    if (
      targetIsRoot &&
      (session.authorityTier !== 0 || !session.isProtectedRoot)
    ) {
      return bilingualAuthError(
        'Forbidden (403): Only Protected Tier 0 Root may reset the root account password.',
        'Yetkisiz işlem (403): Root hesabının parolasını yalnızca Korumalı Tier 0 Root sıfırlayabilir.',
        403
      );
    }

    if (targetUser.account_status === 'SUSPENDED') {
      return bilingualAuthError(
        'Cannot issue password reset for a suspended account.',
        'Askıya alınmış bir hesap için parola sıfırlama işlemi yapılamaz.',
        403
      );
    }

    const cleanEmail = targetUser.email.trim().toLowerCase();
    const resolvedAuth = await resolveOrProvisionAuthUserId(targetUser, {
      autoProvision: true,
      initialPassword: !isLinkMode ? tempPassword : undefined,
    });

    if (!resolvedAuth.authUserId) {
      return bilingualAuthError(
        `Failed to resolve Auth identity: ${resolvedAuth.error || 'Unknown error'}`,
        `Auth kimliği çözümlenemedi: ${resolvedAuth.error || 'Bilinmeyen hata'}`,
        500
      );
    }

    const authUserId = resolvedAuth.authUserId;

    if (isLinkMode) {
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(
        Date.now() + 24 * 60 * 60 * 1000
      ).toISOString(); // 24 hours

      // Revoke open tokens previously issued for this user
      await supabaseAdmin
        .from('password_reset_tokens')
        .update({ revoked_at: nowIso })
        .eq('corporate_user_id', targetUser.id)
        .is('used_at', null)
        .is('revoked_at', null);

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashResetToken(rawToken);

      const { error: insertErr } = await supabaseAdmin
        .from('password_reset_tokens')
        .insert([
          {
            corporate_user_id: targetUser.id,
            auth_user_id: authUserId,
            email: cleanEmail,
            token_hash: tokenHash,
            source: 'ADMIN_LINK',
            issued_by_user_id: session.userId,
            expires_at: expiresAt,
          },
        ]);

      if (insertErr) {
        return bilingualAuthError(
          `Failed to issue recovery link: ${insertErr.message}`,
          `Sıfırlama bağlantısı oluşturulamadı: ${insertErr.message}`,
          500
        );
      }

      const baseUrl = resolvePortalBaseUrl(request);
      const recoveryUrl = `${baseUrl}/auth/accept-invite?reset_token=${encodeURIComponent(rawToken)}`;

      let emailSent = false;
      if (sendEmail) {
        const mailResult = await sendPasswordRecoveryEmail({
          recipientEmail: cleanEmail,
          recipientName: targetUser.full_name || cleanEmail,
          targetRole: targetUser.role,
          targetDepartment: targetUser.department,
          recoveryUrl,
          expiresAt,
          source: 'ADMIN_LINK',
          issuedByName: session.fullName || session.email,
        });
        emailSent = Boolean(mailResult?.sent);
      }

      await writeAuthAuditLog({
        actorUserId: session.userId,
        actorEmail: session.email,
        eventType: 'ADMIN_RECOVERY_LINK_ISSUED',
        authMethod: 'SYSTEM',
        targetRef: cleanEmail,
        request,
        metadata: {
          mode: 'link',
          source: 'ADMIN_LINK',
          target_user_id: targetUser.id,
          target_email: cleanEmail,
          auth_user_id: authUserId,
          send_email: sendEmail,
          email_sent: emailSent,
          expires_at: expiresAt,
        },
      });

      return NextResponse.json({
        success: true,
        mode: rawMode,
        recoveryUrl,
        action_link: recoveryUrl,
        expiresAt,
        emailSent,
        auth_user_id: authUserId,
        message: emailSent
          ? '24-hour recovery link generated and emailed. / 24 saatlik sıfırlama bağlantısı oluşturuldu ve e-posta ile gönderildi.'
          : '24-hour recovery link generated. / 24 saatlik parola sıfırlama bağlantısı oluşturuldu.',
        message_en: emailSent
          ? '24-hour recovery link generated and emailed.'
          : '24-hour recovery link generated.',
        message_tr: emailSent
          ? '24 saatlik sıfırlama bağlantısı oluşturuldu ve e-posta ile gönderildi.'
          : '24 saatlik parola sıfırlama bağlantısı oluşturuldu.',
      });
    }

    // mode === 'temp_password'
    if (!resolvedAuth.freshlyCreatedWithInitialPassword) {
      const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(
        authUserId,
        {
          password: tempPassword,
          email_confirm: true,
        }
      );

      if (pwdErr) {
        return bilingualAuthError(
          `Failed to set temporary password: ${pwdErr.message}`,
          `Geçici parola atanamadı: ${pwdErr.message}`,
          500
        );
      }
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'PASSWORD_CHANGED',
      authMethod: 'SYSTEM',
      targetRef: cleanEmail,
      request,
      metadata: {
        action: 'ADMIN_TEMP_PASSWORD_SET',
        mode: 'temp_password',
        target_user_id: targetUser.id,
        target_email: cleanEmail,
        auth_user_id: authUserId,
      },
    });

    return NextResponse.json({
      success: true,
      mode: 'temp_password',
      auth_user_id: authUserId,
      message: 'Temporary password applied. / Geçici parola başarıyla atandı.',
      message_en: 'Temporary password applied.',
      message_tr: 'Geçici parola başarıyla atandı.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
