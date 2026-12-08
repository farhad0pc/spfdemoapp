import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  SESSION_ID_COOKIE_NAME,
  SESSION_START_COOKIE_NAME,
  clampCookieOptions,
  clearAllAuthCookies,
  computeSessionDurationSeconds,
  generateSessionId,
  getSessionIdFromRequest,
  getSupabaseEnv,
  isSessionWithin48Hours,
  resolveActiveCorporateProfile,
  setSessionIdCookie,
  setSessionStartCookie,
  writeAuthAuditLog,
} from '@/lib/authSession';
import { isPasskeyVerifiedSession } from '@/lib/webauthn';

const PUBLIC_PAGE_PREFIXES = ['/login', '/auth/accept-invite'];
const PUBLIC_API_PREFIXES = [
  '/api/approve',
  '/api/fx/rates',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/accept-invite',
  '/api/auth/reset-password',
  '/api/auth/forgot-password',
  '/api/auth/passkey/login-options',
  '/api/auth/passkey/login-verify',
];

function forwardDeepLinkParams(source: NextRequest, targetUrl: URL): void {
  const reqMod = source.nextUrl.searchParams.get('module');
  const reqBridge = source.nextUrl.searchParams.get('scan_bridge');
  if (reqMod) targetUrl.searchParams.set('module', reqMod);
  if (reqBridge) targetUrl.searchParams.set('scan_bridge', reqBridge);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Always pass through static assets, PWA manifest/SW/icons, Next.js internals, and local WASM binaries
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/wasm') ||
    pathname.startsWith('/icons') ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js' ||
    pathname === '/icon-192.png' ||
    pathname === '/icon-512.png' ||
    pathname === '/apple-touch-icon.png'
  ) {
    return NextResponse.next();
  }

  // 2. Allow strictly scoped public authentication API endpoints
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  const isPublicPage = PUBLIC_PAGE_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );
  const isAcceptInvitePage = pathname.startsWith('/auth/accept-invite');
  const isMfaVerifyApi = pathname.startsWith('/api/auth/mfa/verify-totp');
  const isApiRoute = pathname.startsWith('/api/');

  // 3. Initialize @supabase/ssr server client and synchronize cookies onto BOTH
  //    request.cookies and response.cookies inside setAll
  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, clampCookieOptions(options));
        });
        if (headers) {
          Object.entries(headers).forEach(([key, value]) => {
            response.headers.set(key, value);
          });
        }
      },
    },
  });

  // 4. Verify live Supabase Auth user (refreshes SSR cookies if needed)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // 5. Public onboarding & login routes (/login, /auth/accept-invite)
  if (isAcceptInvitePage) {
    return response;
  }

  if (isPublicPage) {
    if (user) {
      const ceiling = isSessionWithin48Hours(request, user);
      if (ceiling.valid) {
        const { profile } = await resolveActiveCorporateProfile(
          user,
          ceiling.startedAt
        );
        const { data: aalData } =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        const needsTotpStep =
          aalData?.currentLevel === 'aal1' &&
          aalData?.nextLevel === 'aal2' &&
          (!profile ||
            !isPasskeyVerifiedSession(request, profile.userId, user.id));

        const hasReason = request.nextUrl.searchParams.has('reason');
        if (profile && !hasReason && !needsTotpStep) {
          const homeUrl = new URL('/', request.url);
          forwardDeepLinkParams(request, homeUrl);
          const redirectRes = NextResponse.redirect(homeUrl);
          for (const cookie of response.cookies.getAll()) {
            redirectRes.cookies.set(cookie);
          }
          return redirectRes;
        }
      }
    }
    return response;
  }

  // 6. Enforce hard gate on protected API routes and pages (preserving ?module & ?scan_bridge)
  if (!user) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: 'Unauthorized: Valid authentication session required.' },
        { status: 401 }
      );
    }
    const loginUrl = new URL('/login', request.url);
    forwardDeepLinkParams(request, loginUrl);
    return NextResponse.redirect(loginUrl);
  }

  // 7. Enforce hard 48-hour session ceiling & log SESSION_EXPIRED in auth_audit_logs
  const ceiling = isSessionWithin48Hours(request, user);
  if (!ceiling.valid) {
    const existingSessionId = getSessionIdFromRequest(request);
    const loginAt =
      ceiling.startedAt > 0 ? new Date(ceiling.startedAt * 1000) : null;
    const logoutAt = new Date();
    const durationSec = loginAt
      ? computeSessionDurationSeconds(loginAt, logoutAt)
      : null;

    let actorUserId: string | null = null;
    let actorEmail = (user.email || 'unknown').trim().toLowerCase();
    try {
      const { data: corpRow } = await supabaseAdmin
        .from('corporate_users')
        .select('id, email')
        .eq('auth_user_id', user.id)
        .maybeSingle();
      if (corpRow) {
        actorUserId = String(corpRow.id);
        actorEmail = String(corpRow.email || actorEmail)
          .trim()
          .toLowerCase();
      }
    } catch {
      // Fall back to auth user email if lookup fails
    }

    await writeAuthAuditLog({
      actorUserId,
      actorEmail,
      eventType: 'SESSION_EXPIRED',
      authMethod: 'SYSTEM',
      request,
      sessionId: existingSessionId,
      loginAt,
      logoutAt,
      sessionDurationSeconds: durationSec,
      metadata: {
        reason: '48h_session_ceiling_reached',
      },
    });

    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Proceed to clear cookies regardless
    }
    const expiredUrl = new URL('/login?reason=session_expired', request.url);
    forwardDeepLinkParams(request, expiredUrl);
    const denyRes = isApiRoute
      ? NextResponse.json(
          { error: 'Session expired: 48-hour security ceiling reached.' },
          { status: 401 }
        )
      : NextResponse.redirect(expiredUrl);
    clearAllAuthCookies(request, denyRes);
    return denyRes;
  }

  // 8. Enforce immediate lockout if account_status !== 'ACTIVE'
  const { profile } = await resolveActiveCorporateProfile(
    user,
    ceiling.startedAt
  );
  if (!profile) {
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Proceed to clear cookies regardless
    }
    const lockRes = isApiRoute
      ? NextResponse.json(
          { error: 'Forbidden: Account is not active or has been suspended.' },
          { status: 403 }
        )
      : NextResponse.redirect(
          new URL('/login?reason=account_locked', request.url)
        );
    clearAllAuthCookies(request, lockRes);
    return lockRes;
  }

  // 9. Enforce pending TOTP challenge (aal1 -> aal2) unless authenticated via Passkey
  if (!isMfaVerifyApi) {
    const { data: aalData } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const needsTotpStep =
      aalData?.currentLevel === 'aal1' &&
      aalData?.nextLevel === 'aal2' &&
      !isPasskeyVerifiedSession(request, profile.userId, user.id);

    if (needsTotpStep) {
      if (isApiRoute) {
        return NextResponse.json(
          { error: 'MFA verification required (TOTP).' },
          { status: 401 }
        );
      }
      const mfaUrl = new URL('/login?reason=mfa_required', request.url);
      forwardDeepLinkParams(request, mfaUrl);
      return NextResponse.redirect(mfaUrl);
    }
  }

  // Never overwrite/reset existing session cookies on normal reloads or JWT refreshes;
  // only backfill if absent (e.g., browser-side onboarding flow).
  if (!request.cookies.get(SESSION_START_COOKIE_NAME)?.value) {
    setSessionStartCookie(response, ceiling.startedAt);
  }
  if (!request.cookies.get(SESSION_ID_COOKIE_NAME)?.value) {
    setSessionIdCookie(response, generateSessionId());
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest\\.webmanifest|manifest\\.json|sw\\.js|icon-192\\.png|icon-512\\.png|apple-touch-icon\\.png|icons/|wasm/).*)',
  ],
};
