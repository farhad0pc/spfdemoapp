import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import { ROLE_METADATA, isProtectedRootUser } from '@/lib/rbac';
import {
  AuthorityTier,
  DepartmentCode,
  RoleTier,
} from '@/types/requisition';

interface AdminInviteRow {
  invitation_id: string;
  email: string;
  full_name: string;
  target_role: RoleTier;
  target_department: DepartmentCode;
  target_tier: AuthorityTier;
}

interface AdminCorpRow {
  id: string;
  auth_user_id?: string | null;
  email: string;
  full_name: string;
  role: RoleTier;
  department: DepartmentCode;
  authority_tier: number;
  is_protected_root?: boolean | null;
}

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

    if (session.authorityTier > 1) {
      return bilingualError(
        'Forbidden (403): Only Tier 0 (System Admin) and Tier 1 (Executive) can activate accounts on behalf of users.',
        'Yetkisiz işlem (403): Kullanıcı adına hesap aktifleştirme yetkisi yalnızca Kademe 0 ve Kademe 1 yöneticilerine aittir.',
        403
      );
    }

    const body = (await request.json()) as {
      invitation_id?: string;
      user_id?: string;
      email?: string;
    };

    const invitationId = body.invitation_id?.trim() || '';
    const userId = body.user_id?.trim() || '';
    let cleanEmail = body.email?.trim().toLowerCase() || '';

    let inviteRow: AdminInviteRow | null = null;

    if (invitationId) {
      const { data } = await supabaseAdmin
        .from('user_invitations')
        .select('*')
        .eq('invitation_id', invitationId)
        .maybeSingle();
      if (data) {
        inviteRow = data as AdminInviteRow;
        cleanEmail = String(data.email).trim().toLowerCase();
      }
    }

    let corpRow: AdminCorpRow | null = null;

    if (userId) {
      const { data } = await supabaseAdmin
        .from('corporate_users')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      if (data) {
        corpRow = data as AdminCorpRow;
        cleanEmail = String(data.email).trim().toLowerCase();
      }
    } else if (cleanEmail) {
      const { data } = await supabaseAdmin
        .from('corporate_users')
        .select('*')
        .ilike('email', cleanEmail)
        .maybeSingle();
      if (data) {
        corpRow = data as AdminCorpRow;
      }
    }

    if (!cleanEmail) {
      return bilingualError(
        'Target user_id, invitation_id, or email is required.',
        'Hedef user_id, invitation_id veya e-posta adresi zorunludur.',
        400
      );
    }

    if (
      corpRow &&
      (isProtectedRootUser(corpRow) || corpRow.role === 'SYSTEM_ADMIN')
    ) {
      return bilingualError(
        'Forbidden (403): Protected Tier 0 root account cannot be modified via invitation activation.',
        'Yetkisiz işlem (403): Korumalı Tier 0 root hesabı davet aktivasyonu ile değiştirilemez.',
        403
      );
    }

    const targetRole: RoleTier =
      inviteRow?.target_role || corpRow?.role || 'TECH_OFFICE_USER';
    if (targetRole === 'SYSTEM_ADMIN') {
      return bilingualError(
        'Forbidden (403): Tier 0 accounts cannot be activated via invitation.',
        'Yetkisiz işlem (403): Tier 0 hesabı davet yoluyla aktifleştirilemez.',
        403
      );
    }

    const roleMeta = ROLE_METADATA[targetRole];
    const targetDepartment =
      inviteRow?.target_department || corpRow?.department || roleMeta.department;
    const targetTier = Number(
      inviteRow?.target_tier ?? corpRow?.authority_tier ?? roleMeta.tier
    ) as AuthorityTier;
    const fullName =
      inviteRow?.full_name || corpRow?.full_name || cleanEmail;

    const userMetadata = {
      full_name: fullName,
      role: targetRole,
      department: targetDepartment,
      authority_tier: targetTier,
    };

    let authUserId = corpRow?.auth_user_id || '';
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

    if (authUserId) {
      const { error: updateAuthErr } =
        await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          email_confirm: true,
          user_metadata: userMetadata,
        });
      if (updateAuthErr) {
        return bilingualError(
          `Failed to confirm auth account: ${updateAuthErr.message}`,
          `Auth hesabı onaylanamadı: ${updateAuthErr.message}`,
          500
        );
      }
    } else {
      const { data: createdAuth, error: createAuthErr } =
        await supabaseAdmin.auth.admin.createUser({
          email: cleanEmail,
          password: `${crypto.randomUUID()}Aa1!`,
          email_confirm: true,
          user_metadata: userMetadata,
        });
      if (createAuthErr || !createdAuth.user) {
        return bilingualError(
          `Failed to create auth account: ${createAuthErr?.message || 'Unknown error'}`,
          `Auth hesabı oluşturulamadı: ${createAuthErr?.message || 'Bilinmeyen hata'}`,
          500
        );
      }
      authUserId = createdAuth.user.id;
    }

    const nowIso = new Date().toISOString();

    const { data: activatedRow, error: upsertErr } = await supabaseAdmin
      .from('corporate_users')
      .upsert(
        [
          {
            email: cleanEmail,
            full_name: fullName,
            role: targetRole,
            department: targetDepartment,
            authority_tier: targetTier,
            auth_user_id: authUserId,
            account_status: 'ACTIVE',
            operational_status: 'ACTIVE',
            updated_at: nowIso,
          },
        ],
        { onConflict: 'email' }
      )
      .select('id')
      .maybeSingle();

    if (upsertErr) {
      return bilingualError(
        `Failed to activate corporate profile: ${upsertErr.message}`,
        `Kurumsal profil aktifleştirilemedi: ${upsertErr.message}`,
        500
      );
    }

    await supabaseAdmin
      .from('user_invitations')
      .update({ status: 'ACCEPTED', accepted_at: nowIso })
      .ilike('email', cleanEmail)
      .eq('status', 'PENDING');

    if (invitationId) {
      await supabaseAdmin
        .from('user_invitations')
        .update({ status: 'ACCEPTED', accepted_at: nowIso })
        .eq('invitation_id', invitationId);
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'INVITE_ACCEPTED',
      authMethod: 'SYSTEM',
      targetRef: cleanEmail,
      request,
      metadata: {
        activated_by_admin: true,
        admin_user_id: session.userId,
        admin_email: session.email,
        invitation_id: invitationId || null,
        target_user_id: (activatedRow?.id as string | undefined) || userId || null,
        auth_user_id: authUserId,
      },
    });

    return NextResponse.json({
      success: true,
      email: cleanEmail,
      account_status: 'ACTIVE',
      message:
        'User account activated on behalf of personnel. / Kullanıcı hesabı yönetici tarafından aktifleştirildi.',
      message_en: 'User account activated on behalf of personnel.',
      message_tr: 'Kullanıcı hesabı yönetici tarafından aktifleştirildi.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
