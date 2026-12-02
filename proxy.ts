import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import {
  SESSION_START_COOKIE_NAME,
  clampCookieOptions,
  clearAllAuthCookies,
  getSupabaseEnv,
  isSessionWithin48Hours,
  resolveActiveCorporateProfile,
  setSessionStartCookie,
} from '@/lib/authSession';
import { isPasskeyVerifiedSession } from '@/lib/webauthn';

const PUBLIC_PAGE_PREFIXES = ['/login', '/auth/accept-invite'];
const PUBLIC_API_PREFIXES = [
  '/api/approve',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/accept-invite',
  '/api/auth/passkey/login-options',
  '/api/auth/passkey/login-verify',
];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Always pass through static assets, Next.js internals, favicon, and local WASM binaries
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/wasm') ||
    pathname === '/favicon.ico'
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

  // 6. Enforce hard gate on protected API routes and pages
  if (!user) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: 'Unauthorized: Valid authentication session required.' },
        { status: 401 }
      );
    }
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // 7. Enforce hard 48-hour session ceiling
  const ceiling = isSessionWithin48Hours(request, user);
  if (!ceiling.valid) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Proceed to clear cookies regardless
    }
    const denyRes = isApiRoute
      ? NextResponse.json(
          { error: 'Session expired: 48-hour security ceiling reached.' },
          { status: 401 }
        )
      : NextResponse.redirect(
          new URL('/login?reason=session_expired', request.url)
        );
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
      await supabase.auth.signOut();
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
      return NextResponse.redirect(
        new URL('/login?reason=mfa_required', request.url)
      );
    }
  }

  // Ensure 48h session start cookie is present when session started from browser client
  if (!request.cookies.get(SESSION_START_COOKIE_NAME)?.value) {
    setSessionStartCookie(response, ceiling.startedAt);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|wasm/).*)'],
};
