import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  getSessionFromRequest,
  getSessionIdFromRequest,
  getSupabaseEnv,
  writeAuthAuditLog,
} from '@/lib/authSession';
import { isPasskeyVerifiedSession } from '@/lib/webauthn';
import { bilingualAuthError } from '@/lib/passwordRecovery';

/**
 * POST /api/auth/change-password
 * Path C: Authenticated self-service password update from My Profile.
 * Requires currentPassword verification unless the current session was verified via Passkey.
 */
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

    const body = (await request.json()) as {
      currentPassword?: string;
      newPassword?: string;
    };

    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword =
      typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8) {
      return bilingualAuthError(
        'New password must be at least 8 characters long.',
        'Yeni parola en az 8 karakter uzunluğunda olmalıdır.',
        400
      );
    }

    const passkeyVerified = isPasskeyVerifiedSession(
      request,
      session.userId,
      session.authUserId
    );

    if (!passkeyVerified) {
      if (!currentPassword) {
        return bilingualAuthError(
          'Current password is required.',
          'Mevcut parola alanı zorunludur.',
          400
        );
      }

      // Verify current password without touching browser SSR cookies
      const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
      const verifierClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });

      const { error: verifyErr } = await verifierClient.auth.signInWithPassword({
        email: session.email.trim().toLowerCase(),
        password: currentPassword,
      });

      if (verifyErr) {
        return bilingualAuthError(
          'Current password is incorrect.',
          'Mevcut parolanız hatalı.',
          401
        );
      }
    }

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(
      session.authUserId,
      {
        password: newPassword,
      }
    );

    if (updateErr) {
      return bilingualAuthError(
        `Failed to update password: ${updateErr.message}`,
        `Parola güncellenemedi: ${updateErr.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'PASSWORD_CHANGED',
      authMethod: passkeyVerified ? 'PASSKEY' : 'PASSWORD',
      targetRef: session.authUserId,
      request,
      sessionId: getSessionIdFromRequest(request),
      metadata: {
        action: 'SELF_PASSWORD_CHANGED',
        passkey_verified_session: passkeyVerified,
      },
    });

    return NextResponse.json({
      success: true,
      message:
        'Your password has been updated. / Parolanız başarıyla güncellendi.',
      message_en: 'Your password has been updated.',
      message_tr: 'Parolanız başarıyla güncellendi.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
