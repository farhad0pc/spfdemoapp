import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { areDepartmentsEquivalent, canInviteRole } from '@/lib/rbac';
import { DepartmentCode, RoleTier } from '@/types/requisition';
import { sendUserInvitationEmail } from '@/lib/emailService';
import {
  SESSION_MAX_AGE_SECONDS,
  getSessionFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';

function resolveBaseUrl(request: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.WEBAUTHN_ORIGIN?.trim() ||
    request.nextUrl.origin
  ).replace(/\/+$/, '');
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

    const { invitation_id } = (await request.json()) as {
      invitation_id?: string;
    };

    if (!invitation_id) {
      return NextResponse.json(
        { error: 'invitation_id alanı zorunludur.' },
        { status: 400 }
      );
    }

    const { data: invite, error: fetchErr } = await supabaseAdmin
      .from('user_invitations')
      .select('*')
      .eq('invitation_id', invitation_id)
      .single();

    if (fetchErr || !invite) {
      return NextResponse.json(
        { error: 'Davet kaydı bulunamadı.' },
        { status: 404 }
      );
    }

    const invTier = Number(invite.target_tier ?? 4);
    const sameDeptForTier2 =
      session.authorityTier === 2
        ? invTier >= 3 &&
          ((session.departmentId &&
            invite.department_id &&
            session.departmentId === invite.department_id) ||
            areDepartmentsEquivalent(
              session.department,
              String(invite.target_department || '')
            ))
        : canInviteRole(session.role, invite.target_role as RoleTier);

    if (session.authorityTier >= 3 || !sameDeptForTier2) {
      return NextResponse.json(
        { error: 'Bu daveti yenileme yetkiniz bulunmuyor.' },
        { status: 403 }
      );
    }

    const cleanEmail = String(invite.email).trim().toLowerCase();
    const baseUrl = resolveBaseUrl(request);
    const redirectTo = `${baseUrl}/auth/accept-invite`;
    const userMetadata = {
      full_name: invite.full_name,
      role: invite.target_role,
      department: invite.target_department,
      authority_tier: invite.target_tier,
    };

    // Generate single-use Supabase cryptographic link WITHOUT sending a duplicate default email
    let authUserId: string | null = null;
    let actionLink: string | null = null;
    const { data: linkData, error: linkError } =
      await supabaseAdmin.auth.admin.generateLink({
        type: 'invite',
        email: cleanEmail,
        options: {
          data: userMetadata,
          redirectTo,
        },
      });

    if (!linkError && linkData?.user) {
      authUserId = linkData.user.id;
      actionLink = linkData.properties?.action_link || null;
    } else {
      const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      const existingAuth = listData?.users.find(
        (u) => u.email?.trim().toLowerCase() === cleanEmail
      );
      if (existingAuth) {
        authUserId = existingAuth.id;
        await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          user_metadata: userMetadata,
        });
        const { data: retryData } =
          await supabaseAdmin.auth.admin.generateLink({
            type: 'invite',
            email: cleanEmail,
            options: {
              data: userMetadata,
              redirectTo,
            },
          });
        actionLink = retryData?.properties?.action_link || null;
      }
    }

    // Rotate 48-hour token & expiry
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const expiresAt = new Date(
      Date.now() + SESSION_MAX_AGE_SECONDS * 1000
    ).toISOString();

    const { error: updateErr } = await supabaseAdmin
      .from('user_invitations')
      .update({
        token_hash: tokenHash,
        expires_at: expiresAt,
        status: 'PENDING',
        revoked_at: null,
      })
      .eq('invitation_id', invitation_id);

    if (updateErr) {
      return NextResponse.json(
        { error: 'Davet güncellenemedi: ' + updateErr.message },
        { status: 500 }
      );
    }

    // Ensure corporate_users pending profile remains bound to auth_user_id
    const nowIso = new Date().toISOString();
    const { error: corpErr } = await supabaseAdmin
      .from('corporate_users')
      .upsert(
        [
          {
            email: cleanEmail,
            full_name: invite.full_name,
            role: invite.target_role,
            department: invite.target_department,
            authority_tier: invite.target_tier,
            department_id: invite.department_id || null,
            department_role_id: invite.department_role_id || null,
            role_title: invite.role_title || null,
            job_title: invite.role_title || null,
            module_permissions: invite.module_permissions || null,
            auth_user_id: authUserId,
            account_status: 'PENDING_INVITE',
            updated_at: nowIso,
          },
        ],
        { onConflict: 'email' }
      );

    if (corpErr && (corpErr.code === '23514' || corpErr.code === '22P02')) {
      await supabaseAdmin
        .from('corporate_users')
        .upsert(
          [
            {
              email: cleanEmail,
              full_name: invite.full_name,
              role: invite.target_role,
              department: invite.target_department,
              authority_tier: invite.target_tier,
              department_id: invite.department_id || null,
              department_role_id: invite.department_role_id || null,
              role_title: invite.role_title || null,
              job_title: invite.role_title || null,
              module_permissions: invite.module_permissions || null,
              auth_user_id: authUserId,
              account_status: 'INVITED',
              updated_at: nowIso,
            },
          ],
          { onConflict: 'email' }
        );
    }

    const inviteUrl = `${baseUrl}/auth/accept-invite?token=${rawToken}`;
    const emailInviteUrl = actionLink || inviteUrl;

    await sendUserInvitationEmail({
      recipientEmail: cleanEmail,
      recipientName: invite.full_name,
      targetRole: invite.target_role as RoleTier,
      targetDepartment: invite.target_department as DepartmentCode,
      roleTitle: invite.role_title || null,
      targetTier: invTier,
      inviterName: session.fullName || session.email,
      inviterRole: session.role,
      inviteUrl: emailInviteUrl,
      expiresAt,
    });

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'INVITE_SENT',
      authMethod: 'INVITE',
      targetRef: cleanEmail,
      request,
      metadata: {
        action: 'INVITE_RESENT',
        invitation_id,
        target_role: invite.target_role,
        auth_user_id: authUserId,
      },
    });

    return NextResponse.json({
      success: true,
      invite_url: inviteUrl,
      expires_at: expiresAt,
      message: 'Davet başarıyla yenilendi (48 saatlik yeni sayaç başlatıldı).',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
