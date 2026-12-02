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

    if (session.authorityTier !== 0 || session.role !== 'SYSTEM_ADMIN') {
      return bilingualError(
        'Forbidden (403): Only Tier 0 System Administrator may reset user MFA enrollments.',
        'Yetkisiz işlem (403): Kullanıcı MFA kayıtlarını yalnızca Kademe 0 Sistem Yöneticisi sıfırlayabilir.',
        403
      );
    }

    const body = (await request.json()) as { user_id?: string };
    const targetUserId = (body.user_id || '').trim();

    if (!targetUserId) {
      return bilingualError(
        'user_id is required.',
        'user_id alanı zorunludur.',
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
    if (isProtectedRootUser(targetUser)) {
      return bilingualError(
        'Forbidden (403): Protected Root MFA cannot be wiped remotely.',
        'Yetkisiz işlem (403): Korumalı Root hesabının MFA kayıtları uzaktan sıfırlanamaz.',
        403
      );
    }

    // 1. Delete all WebAuthn passkeys for target user
    const { data: deletedPasskeys } = await supabaseAdmin
      .from('user_passkeys')
      .delete()
      .eq('user_id', targetUser.id)
      .select('id');

    // 2. Delete all Supabase Auth MFA factors (TOTP, etc.)
    let deletedTotpCount = 0;
    if (targetUser.auth_user_id) {
      const { data: factorList } =
        await supabaseAdmin.auth.admin.mfa.listFactors({
          userId: String(targetUser.auth_user_id),
        });

      const factors = factorList?.factors || [];
      for (const factor of factors) {
        const { error: delErr } =
          await supabaseAdmin.auth.admin.mfa.deleteFactor({
            id: factor.id,
            userId: String(targetUser.auth_user_id),
          });
        if (!delErr) {
          deletedTotpCount += 1;
        }
      }
    }

    // 3. Reset mfa_enforced flag so Tier 1 user re-enrolls via Mandatory MFA Gate
    await supabaseAdmin
      .from('corporate_users')
      .update({
        mfa_enforced: false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetUser.id);

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'MFA_RESET',
      authMethod: 'SYSTEM',
      targetRef: targetUser.email,
      request,
      metadata: {
        target_user_id: targetUser.id,
        target_tier: targetUser.authority_tier,
        removed_passkeys: deletedPasskeys?.length || 0,
        removed_totp_factors: deletedTotpCount,
      },
    });

    return NextResponse.json({
      success: true,
      removed_passkeys: deletedPasskeys?.length || 0,
      removed_totp_factors: deletedTotpCount,
      message_en: 'All Passkey and Authenticator App MFA factors reset.',
      message_tr:
        'Tüm Passkey ve Doğrulayıcı Uygulama MFA kayıtları sıfırlandı.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
