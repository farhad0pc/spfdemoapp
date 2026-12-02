import { NextRequest, NextResponse } from 'next/server';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  getWebAuthnConfig,
  setWebAuthnChallengeCookie,
} from '@/lib/webauthn';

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
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
    };
    const cleanEmail =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    const { rpID } = getWebAuthnConfig(request);
    let allowCredentials:
      | { id: string; transports?: string[] }[]
      | undefined = undefined;

    if (cleanEmail) {
      const { data: corpUser } = await supabaseAdmin
        .from('corporate_users')
        .select('id, account_status')
        .ilike('email', cleanEmail)
        .maybeSingle();

      if (!corpUser) {
        return bilingualError(
          'No active corporate account found for this email.',
          'Bu e-posta adresi için aktif kurumsal hesap bulunamadı.',
          404
        );
      }

      if (corpUser.account_status !== 'ACTIVE') {
        return bilingualError(
          'Account is inactive or suspended. Contact your administrator.',
          'Hesabınız aktif değil veya askıya alınmıştır. Yöneticinizle iletişime geçiniz.',
          403
        );
      }

      const { data: passkeys } = await supabaseAdmin
        .from('user_passkeys')
        .select('credential_id, transports')
        .eq('user_id', corpUser.id)
        .eq('rp_id', rpID);

      if (!passkeys || passkeys.length === 0) {
        return bilingualError(
          'No Passkey registered for this account on this domain.',
          'Bu hesap için mevcut alan adında kayıtlı Passkey bulunamadı.',
          404
        );
      }

      allowCredentials = passkeys.map((pk) => ({
        id: String(pk.credential_id),
        transports: Array.isArray(pk.transports)
          ? (pk.transports as string[])
          : undefined,
      }));
    }

    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials,
      userVerification: 'preferred',
    });

    const response = NextResponse.json({
      options,
      rpId: rpID,
    });

    setWebAuthnChallengeCookie(response, {
      challenge: options.challenge,
      rpID,
      mode: 'login',
      email: cleanEmail || undefined,
    });

    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
