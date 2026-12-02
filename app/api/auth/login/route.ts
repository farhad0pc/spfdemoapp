import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  clearAllAuthCookies,
  createSupabaseRouteClient,
  getSessionFromRequest,
  resolveActiveCorporateProfile,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';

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
        },
        { status: 401 }
      );
    }

    const { profile, reason } = await resolveActiveCorporateProfile(
      authData.user
    );

    if (!profile) {
      try {
        await supabase.auth.signOut();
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

      const lockMessage =
        reason === 'NOT_FOUND'
          ? 'Kurumsal personel kaydı bulunamadı. Sistem yöneticisi ile iletişime geçiniz. / Corporate user record not found.'
          : 'Hesabınız aktif değil veya askıya alınmıştır. Sistem yöneticisi ile iletişime geçiniz. / Account is inactive or suspended.';

      const lockResponse = NextResponse.json(
        { error: lockMessage },
        { status: 403 }
      );
      applyCookies(lockResponse);
      clearAllAuthCookies(request, lockResponse);
      return lockResponse;
    }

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
      authMethod: 'PASSWORD',
      request,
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
      is_protected_root: profile.isProtectedRoot,
    });

    applyCookies(response);
    setSessionStartCookie(response);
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

    return NextResponse.json({
      authenticated: true,
      email: session.email,
      role: session.role,
      department: session.department,
      authority_tier: session.authorityTier,
      full_name: session.fullName,
      avatar_url: session.avatarUrl,
      is_protected_root: session.isProtectedRoot,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
