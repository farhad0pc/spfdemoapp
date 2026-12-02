import { NextRequest, NextResponse } from 'next/server';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import {
  getWebAuthnConfig,
  setWebAuthnChallengeCookie,
} from '@/lib/webauthn';

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          error: 'Authentication required. / Oturum doğrulanamadı.',
          error_en: 'Authentication required.',
          error_tr: 'Oturum doğrulanamadı.',
        },
        { status: 401 }
      );
    }

    const { rpID, rpName } = getWebAuthnConfig(request);

    const { data: existingKeys } = await supabaseAdmin
      .from('user_passkeys')
      .select('credential_id, transports')
      .eq('user_id', session.userId)
      .eq('rp_id', rpID);

    const excludeCredentials = (existingKeys || []).map((k) => ({
      id: String(k.credential_id),
      transports: Array.isArray(k.transports)
        ? (k.transports as string[])
        : undefined,
    }));

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: session.email,
      userID: new TextEncoder().encode(session.userId),
      userDisplayName: session.fullName || session.email,
      attestationType: 'none',
      excludeCredentials,
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const response = NextResponse.json({
      options,
      rpId: rpID,
    });

    setWebAuthnChallengeCookie(response, {
      challenge: options.challenge,
      rpID,
      mode: 'register',
      userId: session.userId,
      email: session.email,
    });

    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
