import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { areDepartmentsEquivalent, canManageUser } from '@/lib/rbac';
import { RoleTier } from '@/types/requisition';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';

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
    const allowedToRevoke =
      session.authorityTier === 0
        ? true
        : session.authorityTier === 1
        ? invTier >= 2
        : session.authorityTier === 2
        ? invTier >= 3 &&
          ((session.departmentId &&
            invite.department_id &&
            session.departmentId === invite.department_id) ||
            areDepartmentsEquivalent(
              session.department,
              String(invite.target_department || '')
            ))
        : false;

    if (!allowedToRevoke && !canManageUser(session.role, invite.target_role as RoleTier)) {
      return NextResponse.json(
        { error: 'Bu daveti iptal etme yetkiniz bulunmuyor.' },
        { status: 403 }
      );
    }
    if (session.authorityTier >= 3 || (session.authorityTier === 1 && invTier < 2)) {
      return NextResponse.json(
        { error: 'Bu daveti iptal etme yetkiniz bulunmuyor.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const { error: updateErr } = await supabaseAdmin
      .from('user_invitations')
      .update({
        status: 'REVOKED',
        revoked_at: nowIso,
      })
      .eq('invitation_id', invitation_id);

    if (updateErr) {
      return NextResponse.json(
        { error: 'Davet iptal edilemedi: ' + updateErr.message },
        { status: 500 }
      );
    }

    const cleanEmail = String(invite.email).trim().toLowerCase();
    const { data: corpUser } = await supabaseAdmin
      .from('corporate_users')
      .select('id, account_status, auth_user_id')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (corpUser && corpUser.account_status !== 'ACTIVE') {
      await supabaseAdmin
        .from('corporate_users')
        .update({
          account_status: 'SUSPENDED',
          updated_at: nowIso,
        })
        .eq('id', corpUser.id);

      if (corpUser.auth_user_id) {
        try {
          await supabaseAdmin.auth.admin.deleteUser(
            String(corpUser.auth_user_id)
          );
        } catch {
          // Non-fatal if auth user already removed
        }
      }
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'USER_SUSPENDED',
      authMethod: 'INVITE',
      targetRef: cleanEmail,
      request,
      metadata: {
        action: 'INVITE_REVOKED',
        invitation_id,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Davet başarıyla iptal edildi.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
