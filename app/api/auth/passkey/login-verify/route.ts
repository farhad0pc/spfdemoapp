import { NextRequest, NextResponse } from 'next/server';
import {
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  createSupabaseRouteClient,
  generateSessionId,
  setSessionIdCookie,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';
import {
  clearWebAuthnChallengeCookie,
  getWebAuthnConfig,
  readWebAuthnChallengeCookie,
  setPasskeyVerifiedCookie,
} from '@/lib/webauthn';
import { ROLE_METADATA } from '@/lib/rbac';
import { RoleTier } from '@/types/requisition';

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
    const { rpID, expectedOrigin } = getWebAuthnConfig(request);
    const challengePayload = readWebAuthnChallengeCookie(
      request,
      'login',
      rpID
    );

    if (!challengePayload) {
      return bilingualError(
        'Passkey sign-in challenge expired or invalid. Please try again.',
        'Passkey giriş doğrulama süresi doldu veya geçersiz. Lütfen tekrar deneyin.',
        400
      );
    }

    const body = (await request.json()) as {
      response?: AuthenticationResponseJSON;
    };

    if (!body.response?.id) {
      return bilingualError(
        'Missing WebAuthn assertion payload.',
        'WebAuthn doğrulama verisi eksik.',
        400
      );
    }

    const { data: passkeyRow } = await supabaseAdmin
      .from('user_passkeys')
      .select('*')
      .eq('credential_id', body.response.id)
      .eq('rp_id', rpID)
      .maybeSingle();

    if (!passkeyRow) {
      const errRes = bilingualError(
        'Passkey credential not recognized for this domain.',
        'Bu alan adı için Passkey kimliği tanınmadı.',
        401
      );
      clearWebAuthnChallengeCookie(errRes);
      return errRes;
    }

    const { data: corpUser } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('id', passkeyRow.user_id)
      .maybeSingle();

    if (!corpUser || corpUser.account_status !== 'ACTIVE') {
      await writeAuthAuditLog({
        actorUserId: corpUser?.id || null,
        actorEmail: corpUser?.email || 'unknown',
        eventType: 'LOGIN_FAILED',
        authMethod: 'PASSKEY',
        request,
        metadata: { reason: 'account_not_active', rp_id: rpID },
      });
      const lockRes = bilingualError(
        'Account is inactive or suspended. Contact your administrator.',
        'Hesabınız aktif değil veya askıya alınmıştır. Sistem yöneticisi ile iletişime geçiniz.',
        403
      );
      clearWebAuthnChallengeCookie(lockRes);
      return lockRes;
    }

    const cleanEmail = String(corpUser.email).trim().toLowerCase();

    if (
      challengePayload.email &&
      challengePayload.email.trim().toLowerCase() !== cleanEmail
    ) {
      const mismatchRes = bilingualError(
        'Passkey does not match the entered email address.',
        'Passkey girilen e-posta adresi ile eşleşmiyor.',
        401
      );
      clearWebAuthnChallengeCookie(mismatchRes);
      return mismatchRes;
    }

    const publicKeyBytes = new Uint8Array(
      Buffer.from(String(passkeyRow.public_key), 'base64url')
    );

    const verification = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: challengePayload.challenge,
      expectedOrigin,
      expectedRPID: rpID,
      credential: {
        id: String(passkeyRow.credential_id),
        publicKey: publicKeyBytes,
        counter: Number(passkeyRow.sign_count || 0),
        transports: Array.isArray(passkeyRow.transports)
          ? (passkeyRow.transports as string[])
          : undefined,
      },
      requireUserVerification: false,
    });

    if (!verification.verified) {
      await writeAuthAuditLog({
        actorUserId: corpUser.id,
        actorEmail: cleanEmail,
        eventType: 'LOGIN_FAILED',
        authMethod: 'PASSKEY',
        request,
        metadata: { reason: 'signature_invalid', rp_id: rpID },
      });
      const failRes = bilingualError(
        'Passkey cryptographic verification failed.',
        'Passkey kriptografik doğrulaması başarısız oldu.',
        401
      );
      clearWebAuthnChallengeCookie(failRes);
      return failRes;
    }

    const loginAt = new Date();
    const nowIso = loginAt.toISOString();
    const startedAtSec = Math.floor(loginAt.getTime() / 1000);
    const sessionId = generateSessionId();

    await supabaseAdmin
      .from('user_passkeys')
      .update({
        sign_count: Number(verification.authenticationInfo.newCounter),
        last_used_at: nowIso,
      })
      .eq('id', passkeyRow.id);

    // Ensure auth_user_id is bound
    let authUserId = corpUser.auth_user_id ? String(corpUser.auth_user_id) : '';
    if (!authUserId) {
      const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      const matched = listData?.users.find(
        (u) => u.email?.trim().toLowerCase() === cleanEmail
      );
      if (matched) {
        authUserId = matched.id;
        await supabaseAdmin
          .from('corporate_users')
          .update({ auth_user_id: authUserId })
          .eq('id', corpUser.id);
      }
    }

    if (!authUserId) {
      return bilingualError(
        'Auth identity not linked to corporate profile.',
        'Kurumsal profile bağlı Auth kimliği bulunamadı.',
        403
      );
    }

    // Mint genuine @supabase/ssr session without requiring password
    const { data: linkData, error: linkErr } =
      await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: cleanEmail,
      });

    const hashedToken = linkData?.properties?.hashed_token;
    if (linkErr || !hashedToken) {
      return bilingualError(
        `Failed to establish session: ${linkErr?.message || 'Missing token'}`,
        `Oturum oluşturulamadı: ${linkErr?.message || 'Belirteç eksik'}`,
        500
      );
    }

    const { supabase, applyCookies } = createSupabaseRouteClient(request);
    const { error: otpErr } = await supabase.auth.verifyOtp({
      token_hash: hashedToken,
      type: 'magiclink',
    });

    if (otpErr) {
      return bilingualError(
        `Failed to verify session token: ${otpErr.message}`,
        `Oturum belirteci doğrulanamadı: ${otpErr.message}`,
        500
      );
    }

    await supabaseAdmin
      .from('corporate_users')
      .update({
        last_login_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', corpUser.id);

    const role = (corpUser.role || 'TECH_OFFICE_USER') as RoleTier;
    const tier = Number(
      corpUser.authority_tier ?? ROLE_METADATA[role]?.tier ?? 4
    );

    await writeAuthAuditLog({
      actorUserId: corpUser.id,
      actorEmail: cleanEmail,
      eventType: 'LOGIN_SUCCESS',
      authMethod: 'PASSKEY',
      targetRef: String(passkeyRow.credential_id),
      request,
      sessionId,
      loginAt,
      metadata: {
        rp_id: rpID,
        role,
        authority_tier: tier,
        passkey_id: passkeyRow.id,
      },
    });

    const response = NextResponse.json({
      success: true,
      email: cleanEmail,
      role,
      department: corpUser.department,
      authority_tier: tier,
      full_name: corpUser.full_name,
      avatar_url: corpUser.avatar_url || null,
    });

    applyCookies(response);
    setSessionStartCookie(response, startedAtSec);
    setSessionIdCookie(response, sessionId);
    setPasskeyVerifiedCookie(response, String(corpUser.id), authUserId);
    clearWebAuthnChallengeCookie(response);
    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
