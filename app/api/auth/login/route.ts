import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  clearAllAuthCookies,
  createSupabaseRouteClient,
  generateSessionId,
  getSessionFromRequest,
  resolveActiveCorporateProfile,
  setSessionIdCookie,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';
import { getUserMfaStatus, getWebAuthnConfig } from '@/lib/webauthn';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rawEmail = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!rawEmail.trim() || !password) {
      return NextResponse.json(
        {
          error:
            'E-posta ve parola zorunludur. / Email and password are required.',
          error_en: 'Email and password are required.',
          error_tr: 'E-posta ve parola zorunludur.',
        },
        { status: 400 }
      );
    }

    const cleanEmail = rawEmail.trim().toLowerCase();
    const { supabase, applyCookies } = createSupabaseRouteClient(request);

    const { data: authData, error: authError } =
      await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

    if (authError || !authData.session || !authData.user) {
      await writeAuthAuditLog({
        actorEmail: cleanEmail,
        eventType: 'LOGIN_FAILED',
        authMethod: 'PASSWORD',
        request,
        metadata: {
          reason: authError?.message || 'invalid_credentials',
        },
      });

      return NextResponse.json(
        {
          error:
            'Giriş yapılamadı. E-posta veya parolanızı kontrol ediniz. / Invalid email or password.',
          error_en: 'Invalid email or password.',
          error_tr: 'Giriş yapılamadı. E-posta veya parolanızı kontrol ediniz.',
        },
        { status: 401 }
      );
    }

    const { profile, reason } = await resolveActiveCorporateProfile(
      authData.user
    );

    if (!profile) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Proceed with lockout regardless
      }

      await writeAuthAuditLog({
        actorEmail: cleanEmail,
        eventType: 'LOGIN_FAILED',
        authMethod: 'PASSWORD',
        request,
        metadata: { reason: reason || 'account_not_active' },
      });

      const lockEn =
        reason === 'NOT_FOUND'
          ? 'Corporate user record not found. Contact your system administrator.'
          : 'Account is inactive or suspended. Contact your system administrator.';
      const lockTr =
        reason === 'NOT_FOUND'
          ? 'Kurumsal personel kaydı bulunamadı. Sistem yöneticisi ile iletişime geçiniz.'
          : 'Hesabınız aktif değil veya askıya alınmıştır. Sistem yöneticisi ile iletişime geçiniz.';

      const lockResponse = NextResponse.json(
        {
          error: `${lockEn} / ${lockTr}`,
          error_en: lockEn,
          error_tr: lockTr,
        },
        { status: 403 }
      );
      applyCookies(lockResponse);
      clearAllAuthCookies(request, lockResponse);
      return lockResponse;
    }

    const sessionId = generateSessionId();
    const loginAt = new Date();
    const startedAtSec = Math.floor(loginAt.getTime() / 1000);

    // Check if user has a verified TOTP factor requiring aal1 -> aal2 step-up challenge
    const [{ data: aalData }, { data: factorsData }] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
    ]);

    const verifiedTotp = factorsData?.totp?.find(
      (f) => f.status === 'verified'
    );

    if (
      aalData?.currentLevel === 'aal1' &&
      aalData?.nextLevel === 'aal2' &&
      verifiedTotp
    ) {
      const mfaResponse = NextResponse.json({
        success: true,
        mfa_required: true,
        factor_id: verifiedTotp.id,
        email: profile.email,
        role: profile.role,
      });
      applyCookies(mfaResponse);
      setSessionStartCookie(mfaResponse, startedAtSec);
      setSessionIdCookie(mfaResponse, sessionId);
      return mfaResponse;
    }

    const nowIso = loginAt.toISOString();
    await supabaseAdmin
      .from('corporate_users')
      .update({
        last_login_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', profile.userId);

    await writeAuthAuditLog({
      actorUserId: profile.userId,
      actorEmail: profile.email,
      eventType: 'LOGIN_SUCCESS',
      authMethod: 'PASSWORD',
      request,
      sessionId,
      loginAt,
      metadata: {
        role: profile.role,
        authority_tier: profile.authorityTier,
      },
    });

    const response = NextResponse.json({
      success: true,
      mfa_required: false,
      email: profile.email,
      role: profile.role,
      department: profile.department,
      authority_tier: profile.authorityTier,
      full_name: profile.fullName,
      avatar_url: profile.avatarUrl,
      is_protected_root: profile.isProtectedRoot,
    });

    applyCookies(response);
    setSessionStartCookie(response, startedAtSec);
    setSessionIdCookie(response, sessionId);
    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    const { rpID } = getWebAuthnConfig(request);
    const mfaStatus = await getUserMfaStatus(
      session.userId,
      session.authUserId,
      rpID
    );
    const enforcedTier = session.authorityTier <= 1;
    const gateRequired =
      enforcedTier && !mfaStatus.hasPasskey && !mfaStatus.hasTotp;

    return NextResponse.json({
      authenticated: true,
      email: session.email,
      role: session.role,
      department: session.department,
      authority_tier: session.authorityTier,
      full_name: session.fullName,
      avatar_url: session.avatarUrl,
      is_protected_root: session.isProtectedRoot,
      mfa_status: {
        required: gateRequired,
        enforced_tier: enforcedTier,
        has_passkey: mfaStatus.hasPasskey,
        has_totp: mfaStatus.hasTotp,
        passkey_count: mfaStatus.passkeys.length,
        rp_id: rpID,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
