import { NextRequest, NextResponse } from 'next/server';
import {
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import {
  clearWebAuthnChallengeCookie,
  getWebAuthnConfig,
  readWebAuthnChallengeCookie,
} from '@/lib/webauthn';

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

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return bilingualError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    const { rpID, expectedOrigin } = getWebAuthnConfig(request);
    const challengePayload = readWebAuthnChallengeCookie(
      request,
      'register',
      rpID
    );

    if (!challengePayload || challengePayload.userId !== session.userId) {
      return bilingualError(
        'Passkey registration challenge expired or invalid. Please try again.',
        'Passkey kayıt doğrulama süresi doldu veya geçersiz. Lütfen tekrar deneyin.',
        400
      );
    }

    const body = (await request.json()) as {
      response?: RegistrationResponseJSON;
      device_name?: string;
    };

    if (!body.response) {
      return bilingualError(
        'Missing WebAuthn registration response.',
        'WebAuthn kayıt yanıtı eksik.',
        400
      );
    }

    const verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challengePayload.challenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return bilingualError(
        'Passkey verification failed.',
        'Passkey doğrulaması başarısız oldu.',
        400
      );
    }

    const { credential } = verification.registrationInfo;
    const publicKeyBase64Url = Buffer.from(credential.publicKey).toString(
      'base64url'
    );
    const deviceName =
      typeof body.device_name === 'string' && body.device_name.trim()
        ? body.device_name.trim().slice(0, 80)
        : 'Passkey (Touch ID / Face ID)';
    const transports =
      Array.isArray(body.response.response?.transports) &&
      body.response.response.transports.length > 0
        ? body.response.response.transports
        : Array.isArray(credential.transports)
        ? credential.transports
        : null;

    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from('user_passkeys')
      .insert([
        {
          user_id: session.userId,
          credential_id: credential.id,
          public_key: publicKeyBase64Url,
          sign_count: Number(credential.counter || 0),
          rp_id: rpID,
          device_name: deviceName,
          transports,
        },
      ])
      .select('id, credential_id, device_name, rp_id, created_at, last_used_at')
      .single();

    if (insertErr) {
      return bilingualError(
        `Failed to store passkey: ${insertErr.message}`,
        `Passkey kaydedilemedi: ${insertErr.message}`,
        500
      );
    }

    if (session.authorityTier <= 1) {
      await supabaseAdmin
        .from('corporate_users')
        .update({
          mfa_enforced: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.userId);
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'MFA_ENROLLED',
      authMethod: 'PASSKEY',
      targetRef: credential.id,
      request,
      metadata: {
        rp_id: rpID,
        device_name: deviceName,
      },
    });

    const response = NextResponse.json({
      success: true,
      passkey: inserted,
      rp_id: rpID,
      message_en: 'Passkey enrolled successfully.',
      message_tr: 'Passkey (biyometrik anahtar) başarıyla kaydedildi.',
    });

    clearWebAuthnChallengeCookie(response);
    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
