import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import { isProtectedRootUser } from '@/lib/rbac';
import { CorporateUserProfile } from '@/types/requisition';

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

function resolveBaseUrl(request: NextRequest): string {
  if (
    process.env.APP_BASE_URL &&
    !process.env.APP_BASE_URL.includes('supabase.co')
  ) {
    return process.env.APP_BASE_URL.replace(/\/+$/, '');
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return request.nextUrl.origin;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return bilingualError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    if (session.authorityTier > 1) {
      return bilingualError(
        'Forbidden (403): Admin password reset is restricted to Tier 0 and Tier 1.',
        'Yetkisiz işlem (403): Yönetici parola sıfırlama yetkisi yalnızca Kademe 0 ve Kademe 1 yöneticilerine aittir.',
        403
      );
    }

    const body = (await request.json()) as {
      user_id?: string;
      mode?: 'recovery_link' | 'temp_password';
      temporary_password?: string;
    };

    const targetUserId = body.user_id?.trim() || '';
    const mode = body.mode || 'recovery_link';
    const tempPassword =
      typeof body.temporary_password === 'string'
        ? body.temporary_password
        : '';

    if (!targetUserId) {
      return bilingualError(
        'user_id is required.',
        'user_id alanı zorunludur.',
        400
      );
    }

    if (mode !== 'recovery_link' && mode !== 'temp_password') {
      return bilingualError(
        'Invalid reset mode.',
        'Geçersiz parola sıfırlama modu.',
        400
      );
    }

    if (mode === 'temp_password' && tempPassword.length < 8) {
      return bilingualError(
        'Temporary password must be at least 8 characters long.',
        'Geçici parola en az 8 karakter uzunluğunda olmalıdır.',
        400
      );
    }

    const { data: targetRaw, error: fetchErr } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('id', targetUserId)
      .single();

    if (fetchErr || !targetRaw) {
      return bilingualError(
        'Target user not found.',
        'Hedef kullanıcı bulunamadı.',
        404
      );
    }

    const targetUser = targetRaw as CorporateUserProfile;
    const targetIsRoot = isProtectedRootUser(targetUser);
    const targetTier = Number(targetUser.authority_tier ?? 4);

    if (session.authorityTier === 1) {
      if (targetIsRoot || targetTier < 2) {
        return bilingualError(
          'Forbidden (403): Tier 1 Executive can only reset passwords for Tiers 2–4.',
          'Yetkisiz işlem (403): Kademe 1 yönetici yalnızca Kademe 2–4 kullanıcılarının parolasını sıfırlayabilir.',
          403
        );
      }
    }

    if (
      targetIsRoot &&
      (session.authorityTier !== 0 || !session.isProtectedRoot)
    ) {
      return bilingualError(
        'Forbidden (403): Only Protected Tier 0 Root may reset the root account password.',
        'Yetkisiz işlem (403): Root hesabının parolasını yalnızca Korumalı Tier 0 Root sıfırlayabilir.',
        403
      );
    }

    const cleanEmail = targetUser.email.trim().toLowerCase();
    let authUserId = targetUser.auth_user_id
      ? String(targetUser.auth_user_id)
      : '';
    let freshlyCreatedWithTempPassword = false;

    // 1. Verify existing auth_user_id actually exists in auth.users
    if (authUserId) {
      const { data: authLookup, error: lookupErr } =
        await supabaseAdmin.auth.admin.getUserById(authUserId);
      if (lookupErr || !authLookup?.user) {
        authUserId = '';
      }
    }

    // 2. If missing/unlinked, look up by email in auth.users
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

    // 3. If still absent in auth.users, auto-provision it transparently
    if (!authUserId) {
      const initialPassword =
        mode === 'temp_password' && tempPassword
          ? tempPassword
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

      if (createErr || !createdAuth.user) {
        return bilingualError(
          `Failed to auto-provision Auth identity: ${createErr?.message || 'Unknown error'}`,
          `Auth kimliği otomatik oluşturulamadı: ${createErr?.message || 'Bilinmeyen hata'}`,
          500
        );
      }

      authUserId = createdAuth.user.id;
      freshlyCreatedWithTempPassword = mode === 'temp_password';
    }

    // Persist linked auth_user_id back to public.corporate_users if unlinked/changed
    if (targetUser.auth_user_id !== authUserId) {
      await supabaseAdmin
        .from('corporate_users')
        .update({
          auth_user_id: authUserId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetUser.id);
    }

    let actionLink: string | null = null;

    if (mode === 'recovery_link') {
      const baseUrl = resolveBaseUrl(request);
      const { data: linkData, error: linkErr } =
        await supabaseAdmin.auth.admin.generateLink({
          type: 'recovery',
          email: cleanEmail,
          options: {
            redirectTo: `${baseUrl}/auth/accept-invite?type=recovery`,
          },
        });

      if (linkErr) {
        return bilingualError(
          `Failed to generate recovery link: ${linkErr.message}`,
          `Parola sıfırlama bağlantısı oluşturulamadı: ${linkErr.message}`,
          500
        );
      }

      actionLink = linkData?.properties?.action_link || null;
    } else if (!freshlyCreatedWithTempPassword) {
      const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(
        authUserId,
        {
          password: tempPassword,
          email_confirm: true,
        }
      );

      if (pwdErr) {
        return bilingualError(
          `Failed to set temporary password: ${pwdErr.message}`,
          `Geçici parola atanamadı: ${pwdErr.message}`,
          500
        );
      }
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'MFA_RESET',
      authMethod: 'SYSTEM',
      targetRef: cleanEmail,
      request,
      metadata: {
        action: 'ADMIN_PASSWORD_RESET',
        mode,
        target_user_id: targetUser.id,
        target_email: cleanEmail,
        auth_user_id: authUserId,
      },
    });

    return NextResponse.json({
      success: true,
      mode,
      action_link: actionLink,
      auth_user_id: authUserId,
      message:
        mode === 'recovery_link'
          ? 'Recovery link generated. / Parola sıfırlama bağlantısı oluşturuldu.'
          : 'Temporary password applied. / Geçici parola başarıyla atandı.',
      message_en:
        mode === 'recovery_link'
          ? 'Recovery link generated.'
          : 'Temporary password applied.',
      message_tr:
        mode === 'recovery_link'
          ? 'Parola sıfırlama bağlantısı oluşturuldu.'
          : 'Geçici parola başarıyla atandı.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
