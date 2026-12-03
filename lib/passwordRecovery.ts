import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CorporateUserProfile } from '@/types/requisition';

export function bilingualAuthError(en: string, tr: string, status: number) {
  return NextResponse.json(
    {
      error: `${en} / ${tr}`,
      error_en: en,
      error_tr: tr,
    },
    { status }
  );
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function resolvePortalBaseUrl(request: NextRequest): string {
  const configured =
    process.env.APP_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.WEBAUTHN_ORIGIN?.trim();

  if (configured && !configured.includes('supabase.co')) {
    return configured.replace(/\/+$/, '');
  }

  return request.nextUrl.origin.replace(/\/+$/, '');
}

/**
 * Resolves a valid Supabase Auth user ID for a corporate user row, checking
 * linked `auth_user_id`, falling back to email lookup, and optionally
 * auto-provisioning the Auth identity if absent. Syncs `corporate_users.auth_user_id`.
 */
export async function resolveOrProvisionAuthUserId(
  targetUser: Pick<
    CorporateUserProfile,
    'id' | 'email' | 'full_name' | 'role' | 'department' | 'authority_tier' | 'auth_user_id'
  >,
  options: {
    autoProvision: boolean;
    initialPassword?: string;
  }
): Promise<{
  authUserId: string;
  freshlyCreatedWithInitialPassword: boolean;
  error?: string;
}> {
  const cleanEmail = targetUser.email.trim().toLowerCase();
  const targetTier = Number(targetUser.authority_tier ?? 4);
  let authUserId = targetUser.auth_user_id ? String(targetUser.auth_user_id) : '';
  let freshlyCreatedWithInitialPassword = false;

  if (authUserId) {
    const { data: authLookup, error: lookupErr } =
      await supabaseAdmin.auth.admin.getUserById(authUserId);
    if (lookupErr || !authLookup?.user) {
      authUserId = '';
    }
  }

  if (!authUserId) {
    const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    const existingAuth = listData?.users.find(
      (u) => u.email?.trim().toLowerCase() === cleanEmail
    );
    if (existingAuth) {
      authUserId = existingAuth.id;
    }
  }

  if (!authUserId && options.autoProvision) {
    const initialPassword =
      options.initialPassword && options.initialPassword.length >= 8
        ? options.initialPassword
        : `${crypto.randomUUID()}Aa1!`;

    const { data: createdAuth, error: createErr } =
      await supabaseAdmin.auth.admin.createUser({
        email: cleanEmail,
        password: initialPassword,
        email_confirm: true,
        user_metadata: {
          full_name: targetUser.full_name,
          role: targetUser.role,
          department: targetUser.department,
          authority_tier: targetTier,
        },
      });

    if (createErr || !createdAuth?.user) {
      return {
        authUserId: '',
        freshlyCreatedWithInitialPassword: false,
        error: createErr?.message || 'Failed to provision Auth user',
      };
    }

    authUserId = createdAuth.user.id;
    freshlyCreatedWithInitialPassword = Boolean(options.initialPassword);
  }

  if (authUserId && targetUser.auth_user_id !== authUserId) {
    await supabaseAdmin
      .from('corporate_users')
      .update({
        auth_user_id: authUserId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetUser.id);
  }

  return {
    authUserId,
    freshlyCreatedWithInitialPassword,
  };
}
