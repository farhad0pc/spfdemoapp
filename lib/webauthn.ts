import crypto from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const WEBAUTHN_CHALLENGE_COOKIE = 'caesar_webauthn_challenge';
export const PASSKEY_VERIFIED_COOKIE = 'caesar_passkey_verified';
export const WEBAUTHN_CHALLENGE_TTL_SECONDS = 300; // 5 minutes
export const WEBAUTHN_RP_NAME = 'Caesar Central Hub';

export interface WebAuthnConfig {
  rpID: string;
  expectedOrigin: string;
  rpName: string;
}

export interface WebAuthnChallengePayload {
  challenge: string;
  rpID: string;
  mode: 'register' | 'login';
  userId?: string;
  email?: string;
  exp: number;
}

export interface StoredPasskeySummary {
  id: string;
  credential_id: string;
  device_name: string | null;
  transports: string[] | null;
  rp_id: string;
  last_used_at: string | null;
  created_at: string;
}

export interface StoredTotpFactorSummary {
  id: string;
  friendly_name: string | null;
  factor_type: string;
  status: string;
  created_at: string;
}

export interface UserMfaStatus {
  rpId: string;
  passkeys: StoredPasskeySummary[];
  totpFactors: StoredTotpFactorSummary[];
  verifiedTotpFactors: StoredTotpFactorSummary[];
  hasPasskey: boolean;
  hasTotp: boolean;
}

function deriveChallengeSigningKey(): Buffer {
  const keyMaterial =
    process.env.WEBAUTHN_CHALLENGE_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    '';
  return crypto
    .createHash('sha256')
    .update(`caesar-webauthn-v3:${keyMaterial}`)
    .digest();
}

export function getWebAuthnConfig(request: NextRequest): WebAuthnConfig {
  const hostHeader =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    request.nextUrl.hostname ||
    'localhost';
  const hostnameOnly = hostHeader.split(':')[0]?.trim().toLowerCase() || 'localhost';

  const protoHeader = request.headers.get('x-forwarded-proto');
  const originFromHeaders = protoHeader
    ? `${protoHeader.split(',')[0]?.trim() || 'https'}://${hostHeader}`
    : request.nextUrl.origin;

  const rpID = (process.env.WEBAUTHN_RP_ID || hostnameOnly)
    .trim()
    .toLowerCase();
  const expectedOrigin = (process.env.WEBAUTHN_ORIGIN || originFromHeaders)
    .trim()
    .replace(/\/+$/, '');

  return {
    rpID,
    expectedOrigin,
    rpName: WEBAUTHN_RP_NAME,
  };
}

export function setWebAuthnChallengeCookie(
  response: NextResponse,
  payload: Omit<WebAuthnChallengePayload, 'exp'>
): void {
  const fullPayload: WebAuthnChallengePayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + WEBAUTHN_CHALLENGE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveChallengeSigningKey())
    .update(encoded)
    .digest('base64url');

  response.cookies.set(WEBAUTHN_CHALLENGE_COOKIE, `${encoded}.${sig}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: WEBAUTHN_CHALLENGE_TTL_SECONDS,
  });
}

export function readWebAuthnChallengeCookie(
  request: NextRequest,
  expectedMode: 'register' | 'login',
  expectedRpID: string
): WebAuthnChallengePayload | null {
  const raw = request.cookies.get(WEBAUTHN_CHALLENGE_COOKIE)?.value;
  if (!raw) return null;

  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;

  const expectedSig = crypto
    .createHmac('sha256', deriveChallengeSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as WebAuthnChallengePayload;

    if (!parsed.challenge || parsed.mode !== expectedMode) return null;
    if (parsed.rpID !== expectedRpID) return null;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearWebAuthnChallengeCookie(response: NextResponse): void {
  response.cookies.set(WEBAUTHN_CHALLENGE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function setPasskeyVerifiedCookie(
  response: NextResponse,
  userId: string,
  authUserId: string
): void {
  const exp = Math.floor(Date.now() / 1000) + 48 * 3600;
  const encoded = Buffer.from(
    JSON.stringify({ userId, authUserId, exp })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveChallengeSigningKey())
    .update(`pk:${encoded}`)
    .digest('base64url');
  response.cookies.set(PASSKEY_VERIFIED_COOKIE, `${encoded}.${sig}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 48 * 3600,
  });
}

export function isPasskeyVerifiedSession(
  request: NextRequest,
  userId: string,
  authUserId: string
): boolean {
  const raw = request.cookies.get(PASSKEY_VERIFIED_COOKIE)?.value;
  if (!raw) return false;
  const parts = raw.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', deriveChallengeSigningKey())
    .update(`pk:${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return false;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as { userId?: string; authUserId?: string; exp?: number };
    if (parsed.userId !== userId || parsed.authUserId !== authUserId) {
      return false;
    }
    return Boolean(parsed.exp && parsed.exp >= Math.floor(Date.now() / 1000));
  } catch {
    return false;
  }
}

export async function getUserMfaStatus(
  userId: string,
  authUserId: string,
  rpID: string
): Promise<UserMfaStatus> {
  const [{ data: passkeyRows }, factorResult] = await Promise.all([
    supabaseAdmin
      .from('user_passkeys')
      .select(
        'id, credential_id, device_name, transports, rp_id, last_used_at, created_at'
      )
      .eq('user_id', userId)
      .eq('rp_id', rpID)
      .order('created_at', { ascending: false }),
    supabaseAdmin.auth.admin.mfa.listFactors({ userId: authUserId }),
  ]);

  const passkeys = (passkeyRows || []) as StoredPasskeySummary[];
  const rawFactors = factorResult?.data?.factors || [];
  const totpFactors: StoredTotpFactorSummary[] = rawFactors
    .filter((f) => f.factor_type === 'totp')
    .map((f) => ({
      id: f.id,
      friendly_name: f.friendly_name || null,
      factor_type: f.factor_type,
      status: f.status,
      created_at: f.created_at,
    }));

  const verifiedTotpFactors = totpFactors.filter(
    (f) => f.status === 'verified'
  );

  return {
    rpId: rpID,
    passkeys,
    totpFactors,
    verifiedTotpFactors,
    hasPasskey: passkeys.length > 0,
    hasTotp: verifiedTotpFactors.length > 0,
  };
}
