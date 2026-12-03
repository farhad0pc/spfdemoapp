import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/authSession';

const SCAN_BRIDGE_TTL_SECONDS = 900; // 15 minutes

interface ScanBridgeTokenPayload {
  c: string; // channelId
  u: string; // userId
  e: string; // host email
  p: string; // 6-char pairing code
  x: number; // exp unix seconds
}

function getScanBridgeSigningSecret(): string {
  const secret =
    process.env.APPROVAL_TOKEN_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) {
    throw new Error(
      'Server configuration error: APPROVAL_TOKEN_SECRET or SUPABASE_SERVICE_ROLE_KEY must be set.'
    );
  }
  return secret;
}

function resolvePublicOrigin(request: NextRequest): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.WEBAUTHN_ORIGIN?.trim() ||
    request.nextUrl.origin;
  return configured.replace(/\/+$/, '');
}

function signPayload(payload: ScanBridgeTokenPayload): string {
  const secret = getScanBridgeSigningSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyPayload(token: string): ScanBridgeTokenPayload | null {
  const secret = getScanBridgeSigningSecret();
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, signature] = parts;
    if (!encoded || !signature) return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as ScanBridgeTokenPayload;

    if (!parsed.c || !parsed.u || !parsed.e || !parsed.x) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.x <= nowSec) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Oturum doğrulanamadı. / Authentication required.' },
        { status: 401 }
      );
    }

    const channelId = crypto.randomBytes(16).toString('hex');
    const pairingCode = crypto.randomBytes(3).toString('hex').toUpperCase();
    const exp = Math.floor(Date.now() / 1000) + SCAN_BRIDGE_TTL_SECONDS;

    const token = signPayload({
      c: channelId,
      u: session.userId,
      e: session.email,
      p: pairingCode,
      x: exp,
    });

    const origin = resolvePublicOrigin(request);
    const pairUrl = `${origin}/?module=depot&scan_bridge=${encodeURIComponent(
      token
    )}`;

    return NextResponse.json({
      token,
      channelId,
      pairingCode,
      pairUrl,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Oturum doğrulanamadı. / Authentication required.' },
        { status: 401 }
      );
    }

    const token = request.nextUrl.searchParams.get('token')?.trim() || '';
    if (!token) {
      return NextResponse.json(
        {
          valid: false,
          error: 'Eşleştirme belirteci eksik. / Pairing token is required.',
        },
        { status: 400 }
      );
    }

    const payload = verifyPayload(token);
    if (!payload) {
      return NextResponse.json(
        {
          valid: false,
          error:
            'Eşleştirme bağlantısı geçersiz veya süresi dolmuş. / Pairing token is invalid or expired.',
        },
        { status: 401 }
      );
    }

    return NextResponse.json({
      valid: true,
      channelId: payload.c,
      pairingCode: payload.p,
      hostEmail: payload.e,
      expiresAt: new Date(payload.x * 1000).toISOString(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
