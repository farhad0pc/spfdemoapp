import crypto from 'crypto';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { parseUserAgent } from '@/lib/deviceParser';
import { PROTECTED_ROOT_EMAIL, ROLE_METADATA } from '@/lib/rbac';
import {
  AuthorityTier,
  DepartmentCode,
  ModulePermissionsMap,
  RoleTier,
  UserAccountStatus,
} from '@/types/requisition';

export const SESSION_MAX_AGE_SECONDS = 48 * 3600; // 48 hours
export const SESSION_START_COOKIE_NAME = 'caesar_session_started_at';
export const SESSION_ID_COOKIE_NAME = 'caesar_session_id';
export const LEGACY_COOKIE_NAMES = [
  'caesar_session',
  'caesar_failsafe_session',
  'caesar_dev_elevated',
  'caesar_passkey_verified',
  'caesar_webauthn_challenge',
] as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface VerifiedAuthSession {
  userId: string;
  authUserId: string;
  email: string;
  role: RoleTier;
  department: DepartmentCode;
  departmentId: string | null;
  departmentRoleId: string | null;
  roleTitle: string | null;
  modulePermissions: ModulePermissionsMap | null;
  authorityTier: AuthorityTier;
  fullName: string;
  avatarUrl: string | null;
  teamId: string | null;
  accountStatus: UserAccountStatus;
  isProtectedRoot: boolean;
  sessionStartedAt: number;
}

export type AuthSessionPayload = VerifiedAuthSession;

export type AuthAuditEventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'SESSION_EXPIRED'
  | 'INVITE_SENT'
  | 'INVITE_ACCEPTED'
  | 'USER_SUSPENDED'
  | 'MFA_ENROLLED'
  | 'MFA_RESET'
  | 'APPROVAL_GRANTED'
  | 'APPROVAL_REJECTED'
  | 'ADMIN_RECOVERY_LINK_ISSUED'
  | 'PASSWORD_RESET_REQUESTED'
  | 'PASSWORD_RESET_COMPLETED'
  | 'PASSWORD_CHANGED'
  | 'EXTERNAL_PORTAL_UPDATED'
  | 'DEPARTMENT_CREATED'
  | 'DEPARTMENT_UPDATED'
  | 'DEPARTMENT_ROLE_UPDATED'
  | 'USER_PERMISSIONS_UPDATED'
  | 'USER_ROLE_CHANGED';

export type AuthAuditMethod =
  | 'PASSWORD'
  | 'PASSKEY'
  | 'TOTP'
  | 'INVITE'
  | 'APPROVAL_TOKEN'
  | 'SYSTEM';

export function getSupabaseEnv(): { supabaseUrl: string; supabaseAnonKey: string } {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return { supabaseUrl, supabaseAnonKey };
}

export function clampCookieOptions(options?: CookieOptions): CookieOptions {
  const isDeleting = options?.maxAge === 0;
  const maxAge = isDeleting
    ? 0
    : options?.maxAge !== undefined
    ? Math.min(Number(options.maxAge), SESSION_MAX_AGE_SECONDS)
    : SESSION_MAX_AGE_SECONDS;

  return {
    ...options,
    path: options?.path ?? '/',
    sameSite: options?.sameSite ?? 'lax',
    secure: options?.secure ?? process.env.NODE_ENV === 'production',
    maxAge,
  };
}

interface PendingCookieEntry {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Creates a @supabase/ssr server client for Next.js Route Handlers.
 * Collects all cookie writes and response headers so they can be applied
 * atomically to whichever NextResponse the handler returns.
 */
export function createSupabaseRouteClient(request: NextRequest) {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
  const pendingCookies = new Map<string, PendingCookieEntry>();
  const pendingHeaders = new Map<string, string>();

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        const merged = new Map<string, { name: string; value: string }>();
        for (const c of request.cookies.getAll()) {
          merged.set(c.name, { name: c.name, value: c.value });
        }
        for (const [name, entry] of pendingCookies.entries()) {
          if (entry.options.maxAge === 0 || entry.value === '') {
            merged.delete(name);
          } else {
            merged.set(name, { name: entry.name, value: entry.value });
          }
        }
        return Array.from(merged.values());
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value, options } of cookiesToSet) {
          pendingCookies.set(name, {
            name,
            value,
            options: clampCookieOptions(options),
          });
        }
        if (headers) {
          for (const [key, val] of Object.entries(headers)) {
            pendingHeaders.set(key, val);
          }
        }
      },
    },
  });

  function applyCookies(response: NextResponse): NextResponse {
    for (const { name, value, options } of pendingCookies.values()) {
      response.cookies.set(name, value, options);
    }
    for (const [key, val] of pendingHeaders.entries()) {
      response.headers.set(key, val);
    }
    return response;
  }

  return { supabase, applyCookies };
}

/**
 * Creates a @supabase/ssr client for React Server Components.
 */
export async function createSupabaseServerComponentClient() {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, clampCookieOptions(options));
          }
        } catch {
          // Called from a read-only Server Component context; proxy handles refresh.
        }
      },
    },
  });
}

export function generateSessionId(): string {
  return crypto.randomUUID();
}

export function getSessionIdFromRequest(request: NextRequest): string | null {
  const raw = request.cookies.get(SESSION_ID_COOKIE_NAME)?.value?.trim();
  if (!raw || !UUID_REGEX.test(raw)) return null;
  return raw;
}

export function getSessionStartedAtFromRequest(
  request: NextRequest
): number | null {
  const raw = request.cookies.get(SESSION_START_COOKIE_NAME)?.value;
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function computeSessionDurationSeconds(
  loginAt: Date | string,
  logoutAt: Date | string
): number {
  const startMs =
    loginAt instanceof Date ? loginAt.getTime() : Date.parse(loginAt);
  const endMs =
    logoutAt instanceof Date ? logoutAt.getTime() : Date.parse(logoutAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

/**
 * Enforces the hard 48-hour session ceiling from initial authentication.
 */
export function isSessionWithin48Hours(
  request: NextRequest,
  authUser?: User | null
): { valid: boolean; startedAt: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const rawCookie = request.cookies.get(SESSION_START_COOKIE_NAME)?.value;

  if (rawCookie) {
    const parsed = Number(rawCookie);
    if (Number.isFinite(parsed) && parsed > 0) {
      if (parsed > nowSec + 300) {
        return { valid: false, startedAt: 0 };
      }
      if (nowSec - parsed > SESSION_MAX_AGE_SECONDS) {
        return { valid: false, startedAt: parsed };
      }
      return { valid: true, startedAt: parsed };
    }
  }

  if (authUser?.last_sign_in_at) {
    const signInMs = Date.parse(authUser.last_sign_in_at);
    if (Number.isFinite(signInMs)) {
      const signInSec = Math.floor(signInMs / 1000);
      if (nowSec - signInSec <= SESSION_MAX_AGE_SECONDS) {
        return { valid: true, startedAt: signInSec };
      }
      return { valid: false, startedAt: signInSec };
    }
  }

  return { valid: false, startedAt: 0 };
}

export function setSessionStartCookie(
  response: NextResponse,
  startedAtSec?: number
): void {
  const value = String(startedAtSec ?? Math.floor(Date.now() / 1000));
  response.cookies.set(SESSION_START_COOKIE_NAME, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function setSessionIdCookie(
  response: NextResponse,
  sessionId: string
): void {
  response.cookies.set(SESSION_ID_COOKIE_NAME, sessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearAllAuthCookies(
  request: NextRequest,
  response: NextResponse
): void {
  const expireOpts: CookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  };

  response.cookies.set(SESSION_START_COOKIE_NAME, '', expireOpts);
  response.cookies.set(SESSION_ID_COOKIE_NAME, '', expireOpts);
  for (const legacyName of LEGACY_COOKIE_NAMES) {
    response.cookies.set(legacyName, '', expireOpts);
  }

  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith('sb-')) {
      response.cookies.set(cookie.name, '', {
        path: '/',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 0,
      });
    }
  }
}

interface RawCorporateUserRow {
  id: string;
  auth_user_id?: string | null;
  email: string;
  full_name: string;
  role: RoleTier;
  department: DepartmentCode;
  department_id?: string | null;
  department_role_id?: string | null;
  role_title?: string | null;
  module_permissions?: ModulePermissionsMap | null;
  authority_tier?: number | null;
  account_status?: string | null;
  avatar_url?: string | null;
  team_id?: string | null;
  is_protected_root?: boolean | null;
}

/**
 * Resolves the live public.corporate_users profile for a verified Supabase Auth user,
 * auto-binding auth_user_id if matched by email, and strictly rejecting any user whose
 * account_status is not 'ACTIVE'.
 */
export async function resolveActiveCorporateProfile(
  authUser: User,
  sessionStartedAt?: number
): Promise<{
  profile: VerifiedAuthSession | null;
  reason?: 'NOT_FOUND' | 'LOCKED';
}> {
  let row: RawCorporateUserRow | null = null;

  const { data: byAuthId } = await supabaseAdmin
    .from('corporate_users')
    .select('*')
    .eq('auth_user_id', authUser.id)
    .maybeSingle();

  if (byAuthId) {
    row = byAuthId as RawCorporateUserRow;
  } else if (authUser.email) {
    const cleanEmail = authUser.email.trim().toLowerCase();
    const { data: byEmail } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (byEmail) {
      row = byEmail as RawCorporateUserRow;
      if (!row.auth_user_id) {
        await supabaseAdmin
          .from('corporate_users')
          .update({
            auth_user_id: authUser.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        row.auth_user_id = authUser.id;
      }
    }
  }

  if (!row) {
    return { profile: null, reason: 'NOT_FOUND' };
  }

  const normalizedStatus = (row.account_status || 'ACTIVE').toUpperCase();
  if (normalizedStatus !== 'ACTIVE') {
    return { profile: null, reason: 'LOCKED' };
  }

  const cleanEmail = (row.email || authUser.email || '').trim().toLowerCase();
  const role: RoleTier =
    row.role && ROLE_METADATA[row.role] ? row.role : 'TECH_OFFICE_USER';
  const meta = ROLE_METADATA[role];
  const rawTier =
    row.authority_tier !== undefined && row.authority_tier !== null
      ? Number(row.authority_tier)
      : meta.tier;
  const authorityTier = Math.min(Math.max(rawTier, 0), 4) as AuthorityTier;
  const isProtectedRoot =
    row.is_protected_root === true || cleanEmail === PROTECTED_ROOT_EMAIL;

  return {
    profile: {
      userId: row.id,
      authUserId: authUser.id,
      email: cleanEmail,
      role,
      department: row.department || meta.department,
      departmentId: row.department_id || null,
      departmentRoleId: row.department_role_id || null,
      roleTitle: row.role_title || null,
      modulePermissions: row.module_permissions || null,
      authorityTier,
      fullName: row.full_name || cleanEmail,
      avatarUrl: row.avatar_url || null,
      teamId: row.team_id || null,
      accountStatus: 'ACTIVE',
      isProtectedRoot,
      sessionStartedAt: sessionStartedAt ?? Math.floor(Date.now() / 1000),
    },
  };
}

/**
 * Verifies the incoming request via @supabase/ssr `auth.getUser()`, checks the
 * 48-hour session ceiling, and verifies live `account_status === 'ACTIVE'`.
 */
export async function getSessionFromRequest(
  request: NextRequest
): Promise<VerifiedAuthSession | null> {
  try {
    const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
    if (!supabaseUrl || !supabaseAnonKey) return null;

    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll() {
          // Route Handlers validating session read-only rely on proxy.ts for cookie refresh.
        },
      },
    });

    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    const ceiling = isSessionWithin48Hours(request, user);
    if (!ceiling.valid) {
      return null;
    }

    const { profile } = await resolveActiveCorporateProfile(
      user,
      ceiling.startedAt
    );
    return profile;
  } catch {
    return null;
  }
}

export function extractRequestContext(request: NextRequest): {
  ipAddress: string;
  userAgent: string;
} {
  const forwarded = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');
  const ipAddress =
    forwarded?.split(',')[0]?.trim() || realIp?.trim() || 'unknown';
  const userAgent = request.headers.get('user-agent') || 'unknown';
  return { ipAddress, userAgent };
}

function toIsoTimestamp(val?: Date | string | null): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val.toISOString() : null;
  }
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export async function writeAuthAuditLog(params: {
  actorUserId?: string | null;
  actorEmail: string;
  eventType: AuthAuditEventType;
  authMethod?: AuthAuditMethod;
  targetRef?: string | null;
  request?: NextRequest;
  sessionId?: string | null;
  loginAt?: Date | string | null;
  logoutAt?: Date | string | null;
  sessionDurationSeconds?: number | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const ctx = params.request
      ? extractRequestContext(params.request)
      : { ipAddress: 'server', userAgent: 'server' };
    const parsedDevice = parseUserAgent(ctx.userAgent);

    const loginAtIso = toIsoTimestamp(params.loginAt);
    const logoutAtIso = toIsoTimestamp(params.logoutAt);

    let durationSec: number | null = null;
    if (
      params.sessionDurationSeconds !== undefined &&
      params.sessionDurationSeconds !== null &&
      Number.isFinite(Number(params.sessionDurationSeconds))
    ) {
      durationSec = Math.max(0, Math.round(Number(params.sessionDurationSeconds)));
    } else if (loginAtIso && logoutAtIso) {
      durationSec = computeSessionDurationSeconds(loginAtIso, logoutAtIso);
    }

    const validSessionId =
      params.sessionId && UUID_REGEX.test(params.sessionId)
        ? params.sessionId
        : null;

    await supabaseAdmin.from('auth_audit_logs').insert([
      {
        actor_user_id: params.actorUserId || null,
        actor_email: params.actorEmail.trim().toLowerCase(),
        event_type: params.eventType,
        auth_method: params.authMethod || 'SYSTEM',
        target_ref: params.targetRef || null,
        ip_address: ctx.ipAddress,
        user_agent: ctx.userAgent,
        session_id: validSessionId,
        login_at: loginAtIso,
        logout_at: logoutAtIso,
        session_duration_seconds: durationSec,
        device_type: parsedDevice.device_type,
        browser: parsedDevice.browser,
        os: parsedDevice.os,
        metadata: {
          ...(params.metadata || {}),
          device_label: parsedDevice.device_label,
        },
      },
    ]);
  } catch {
    // Audit write failures must not crash auth flows if schema/transient issues occur
  }
}
