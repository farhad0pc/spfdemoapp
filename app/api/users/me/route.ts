import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import { isProtectedRootUser } from '@/lib/rbac';
import {
  getUserMfaStatus,
  getWebAuthnConfig,
  isPasskeyVerifiedSession,
} from '@/lib/webauthn';
import { CorporateUserProfile, OperationalStatus } from '@/types/requisition';

interface ExtendedCorporateRow extends CorporateUserProfile {
  supervisor_id?: string | null;
  mfa_enforced?: boolean | null;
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

    const { data: profileRaw, error } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('email', session.email.trim().toLowerCase())
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: 'Profil bilgileri alınamadı: ' + error.message },
        { status: 500 }
      );
    }

    const profile = profileRaw as ExtendedCorporateRow | null;
    const targetUserId = profile?.id || session.userId;
    const { rpID } = getWebAuthnConfig(request);

    // Hydrate Team(s), Department(s), Supervisor, and MFA Status in parallel
    const [
      membershipsRes,
      departmentsRes,
      teamsRes,
      supervisorRes,
      mfaStatus,
    ] = await Promise.all([
      targetUserId
        ? supabaseAdmin
            .from('user_team_memberships')
            .select('department_id, team_id, is_primary')
            .eq('user_id', targetUserId)
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      supabaseAdmin
        .from('departments')
        .select('id, code, name_en, name_tr')
        .eq('is_active', true),
      supabaseAdmin.from('teams').select('*'),
      profile?.supervisor_id
        ? supabaseAdmin
            .from('corporate_users')
            .select('id, full_name, email, job_title, role, department')
            .eq('id', profile.supervisor_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      targetUserId
        ? getUserMfaStatus(targetUserId, session.authUserId, rpID)
        : Promise.resolve({
            rpId: rpID,
            passkeys: [],
            totpFactors: [],
            verifiedTotpFactors: [],
            hasPasskey: false,
            hasTotp: false,
          }),
    ]);

    const deptRows = (departmentsRes.data || []) as {
      id: string;
      code: string;
      name_en: string;
      name_tr: string;
    }[];
    const deptById = new Map(deptRows.map((d) => [d.id, d]));

    const teamRows = (teamsRes.data || []) as Record<string, unknown>[];
    const teamById = new Map<string, { id: string; name: string; department: string }>();
    for (const row of teamRows) {
      const tid = String(row.id || row.team_id || '');
      if (tid) {
        teamById.set(tid, {
          id: tid,
          name: String(
            row.name || row.name_en || row.team_name || row.code || 'Team'
          ),
          department: String(row.department || profile?.department || 'SYSTEM'),
        });
      }
    }

    const memberships = (membershipsRes.data || []) as {
      department_id?: string | null;
      team_id?: string | null;
      is_primary?: boolean | null;
    }[];

    const deptSet = new Map<
      string,
      { id: string; code: string; name_en: string; name_tr: string }
    >();
    const teamSet = new Map<
      string,
      { id: string; name: string; department: string; is_primary: boolean }
    >();

    for (const m of memberships) {
      if (m.department_id && deptById.has(m.department_id)) {
        const d = deptById.get(m.department_id)!;
        deptSet.set(d.id, d);
      }
      if (m.team_id && teamById.has(m.team_id)) {
        const t = teamById.get(m.team_id)!;
        teamSet.set(t.id, {
          ...t,
          is_primary: Boolean(m.is_primary),
        });
      }
    }

    const primaryDeptCode = profile?.department || session.department;
    const matchedPrimaryDept = deptRows.find(
      (d) => d.code.toUpperCase() === String(primaryDeptCode).toUpperCase()
    );
    if (matchedPrimaryDept) {
      deptSet.set(matchedPrimaryDept.id, matchedPrimaryDept);
    }

    let teamName: string | null = null;
    if (profile?.team_id && teamById.has(profile.team_id)) {
      const primaryTeam = teamById.get(profile.team_id)!;
      teamName = primaryTeam.name;
      if (!teamSet.has(primaryTeam.id)) {
        teamSet.set(primaryTeam.id, { ...primaryTeam, is_primary: true });
      }
    } else if (teamSet.size > 0) {
      const firstTeam = Array.from(teamSet.values())[0];
      teamName = firstTeam.name;
    }

    const isRoot = profile
      ? isProtectedRootUser(profile)
      : session.isProtectedRoot;

    const isDevElevated =
      session.authorityTier === 0 && session.role === 'SYSTEM_ADMIN';

    const resolvedOpStatus: OperationalStatus = isRoot
      ? 'ACTIVE'
      : profile?.account_status === 'SUSPENDED'
      ? 'SUSPENDED'
      : (profile?.operational_status as OperationalStatus | undefined) ||
        'ACTIVE';

    return NextResponse.json({
      user: {
        id: targetUserId,
        email: profile?.email || session.email,
        full_name: profile?.full_name || session.fullName || session.email,
        role: profile?.role || session.role,
        department: primaryDeptCode,
        authority_tier: profile?.authority_tier ?? session.authorityTier,
        account_status: profile?.account_status || 'ACTIVE',
        operational_status: resolvedOpStatus,
        phone_number: profile?.phone_number ?? null,
        job_title: profile?.job_title ?? null,
        team_id: profile?.team_id ?? null,
        team_name: teamName,
        avatar_url: profile?.avatar_url ?? null,
        is_protected_root: isRoot,
        last_login_at: profile?.last_login_at ?? null,
      },
      organization: {
        primary_department: matchedPrimaryDept || {
          id: primaryDeptCode,
          code: primaryDeptCode,
          name_en: primaryDeptCode,
          name_tr: primaryDeptCode,
        },
        departments: Array.from(deptSet.values()),
        teams: Array.from(teamSet.values()),
        supervisor: supervisorRes.data || null,
      },
      security: {
        rp_id: rpID,
        mfa_required: session.authorityTier <= 1,
        mfa_enforced: Boolean(profile?.mfa_enforced),
        passkey_verified: isPasskeyVerifiedSession(
          request,
          targetUserId,
          session.authUserId
        ),
        has_passkey: mfaStatus.hasPasskey,
        has_totp: mfaStatus.hasTotp,
        passkeys: mfaStatus.passkeys,
        totp_factors: mfaStatus.totpFactors,
      },
      isDevElevated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/users/me
 * Self-service personal profile update for ALL tiers (0–4).
 * Strictly permits updating ONLY own `full_name` and `phone_number`.
 * Permanently rejects/ignores any attempt to self-escalate role, tier, status, or root flags.
 */
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Oturum doğrulanamadı. / Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;

    // Reject explicit privilege escalation attempts
    if (
      body.role !== undefined ||
      body.authority_tier !== undefined ||
      body.account_status !== undefined ||
      body.is_protected_root !== undefined
    ) {
      return NextResponse.json(
        {
          error:
            'Yetkisiz işlem (403): Kişisel profil penceresinden rol, yetki kademesi veya hesap durumu değiştirilemez.',
        },
        { status: 403 }
      );
    }

    const { data: existingRaw, error: fetchErr } = await supabaseAdmin
      .from('corporate_users')
      .select('*')
      .eq('email', session.email.trim().toLowerCase())
      .maybeSingle();

    if (fetchErr || !existingRaw) {
      return NextResponse.json(
        { error: 'Kullanıcı profili bulunamadı.' },
        { status: 404 }
      );
    }

    const existing = existingRaw as CorporateUserProfile;
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.full_name === 'string') {
      const cleanName = body.full_name.trim();
      if (!cleanName) {
        return NextResponse.json(
          { error: 'Ad Soyad alanı boş bırakılamaz. / Full name is required.' },
          { status: 400 }
        );
      }
      updates.full_name = cleanName;
    }

    if (body.phone_number !== undefined) {
      const cleanPhone =
        typeof body.phone_number === 'string' && body.phone_number.trim()
          ? body.phone_number.trim()
          : null;
      updates.phone_number = cleanPhone;
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('corporate_users')
      .update(updates)
      .eq('id', existing.id)
      .select()
      .single();

    if (updateErr) {
      return NextResponse.json(
        { error: 'Profil güncellenemedi: ' + updateErr.message },
        { status: 500 }
      );
    }

    // Best-effort audit log entry
    try {
      await supabaseAdmin.from('user_audit_logs').insert([
        {
          actor_user_id: existing.id,
          target_user_id: existing.id,
          action_type: 'SELF_PROFILE_UPDATED',
          changes_payload: {
            actor_email: existing.email,
            full_name: updates.full_name ?? existing.full_name,
            phone_number: updates.phone_number ?? existing.phone_number,
          },
        },
      ]);
    } catch {
      // Ignore audit log failure
    }

    return NextResponse.json({
      success: true,
      user: updated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
