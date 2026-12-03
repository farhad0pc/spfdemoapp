import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  createSupabaseRouteClient,
  generateSessionId,
  getSessionIdFromRequest,
  getSessionStartedAtFromRequest,
  resolveActiveCorporateProfile,
  setSessionIdCookie,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';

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
    const body = (await request.json()) as {
      mode?: 'login' | 'enroll';
      factor_id?: string;
      code?: string;
    };

    const mode = body.mode || 'login';
    const factorId = (body.factor_id || '').trim();
    const code = (body.code || '').trim();

    const { supabase, applyCookies } = createSupabaseRouteClient(request);
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user) {
      return bilingualError(
        'Authentication session required.',
        'Kimlik doğrulama oturumu gereklidir.',
        401
      );
    }

    const { profile } = await resolveActiveCorporateProfile(user);
    if (!profile) {
      return bilingualError(
        'Account is inactive or suspended.',
        'Hesabınız aktif değil veya askıya alınmıştır.',
        403
      );
    }

    if (mode === 'login') {
      if (!factorId || !code) {
        return bilingualError(
          'Authenticator factor ID and 6-digit code are required.',
          'Doğrulayıcı faktör kimliği ve 6 haneli kod zorunludur.',
          400
        );
      }

      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code,
      });

      if (verifyErr) {
        await writeAuthAuditLog({
          actorUserId: profile.userId,
          actorEmail: profile.email,
          eventType: 'LOGIN_FAILED',
          authMethod: 'TOTP',
          targetRef: factorId,
          request,
          metadata: { reason: verifyErr.message },
        });
        return bilingualError(
          'Invalid 6-digit authenticator code. Please try again.',
          'Geçersiz 6 haneli doğrulama kodu. Lütfen tekrar deneyiniz.',
          401
        );
      }

      const sessionId =
        getSessionIdFromRequest(request) || generateSessionId();
      const startedAtSec =
        getSessionStartedAtFromRequest(request) ||
        Math.floor(Date.now() / 1000);
      const loginAt = new Date(startedAtSec * 1000);
      const nowIso = new Date().toISOString();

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
        authMethod: 'TOTP',
        targetRef: factorId,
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
        email: profile.email,
        role: profile.role,
        department: profile.department,
        authority_tier: profile.authorityTier,
        full_name: profile.fullName,
        avatar_url: profile.avatarUrl,
      });

      applyCookies(response);
      setSessionStartCookie(response, startedAtSec);
      setSessionIdCookie(response, sessionId);
      return response;
    }

    // mode === 'enroll'
    const { data: factorData } =
      await supabaseAdmin.auth.admin.mfa.listFactors({
        userId: user.id,
      });
    const verifiedFactor = (factorData?.factors || []).find(
      (f) =>
        f.factor_type === 'totp' &&
        f.status === 'verified' &&
        (!factorId || f.id === factorId)
    );

    if (!verifiedFactor) {
      return bilingualError(
        'Verified TOTP factor not found.',
        'Doğrulanmış TOTP faktörü bulunamadı.',
        400
      );
    }

    if (profile.authorityTier <= 1) {
      await supabaseAdmin
        .from('corporate_users')
        .update({
          mfa_enforced: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', profile.userId);
    }

    await writeAuthAuditLog({
      actorUserId: profile.userId,
      actorEmail: profile.email,
      eventType: 'MFA_ENROLLED',
      authMethod: 'TOTP',
      targetRef: verifiedFactor.id,
      request,
      sessionId: getSessionIdFromRequest(request),
      metadata: {
        friendly_name: verifiedFactor.friendly_name || 'Caesar Authenticator',
      },
    });

    const response = NextResponse.json({
      success: true,
      factor_id: verifiedFactor.id,
      message_en: 'Authenticator App (TOTP) enrolled successfully.',
      message_tr: 'Doğrulayıcı Uygulama (TOTP) başarıyla etkinleştirildi.',
    });
    applyCookies(response);
    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
