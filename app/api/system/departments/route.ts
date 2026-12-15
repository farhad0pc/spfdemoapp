import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import {
  areDepartmentsEquivalent,
  isProtectedRootUser,
} from '@/lib/rbac';
import {
  AuthorityTier,
  DepartmentCatalogRecord,
  DepartmentRoleRecord,
} from '@/types/requisition';

function apiError(en: string, tr: string, status: number) {
  return NextResponse.json(
    {
      error: `${en} / ${tr}`,
      error_en: en,
      error_tr: tr,
    },
    { status }
  );
}

function isTier0Root(session: { role: string; authorityTier: number }): boolean {
  return session.role === 'SYSTEM_ADMIN' && session.authorityTier === 0;
}

/**
 * GET /api/system/departments
 * Authenticated Tiers 0-4: Returns active departments, department roles,
 * and live per-department headcount & head summary.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    const includeInactive =
      request.nextUrl.searchParams.get('include_inactive') === '1' &&
      isTier0Root(session);

    let deptQuery = supabaseAdmin
      .from('departments')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true });

    let roleQuery = supabaseAdmin
      .from('department_roles')
      .select('*')
      .order('default_tier', { ascending: true })
      .order('sort_order', { ascending: true });

    if (!includeInactive) {
      deptQuery = deptQuery.eq('is_active', true);
      roleQuery = roleQuery.eq('is_active', true);
    }

    const [deptsRes, rolesRes, usersRes] = await Promise.all([
      deptQuery,
      roleQuery,
      supabaseAdmin
        .from('corporate_users')
        .select(
          'id, email, full_name, department, department_id, authority_tier, account_status, is_protected_root'
        ),
    ]);

    if (deptsRes.error) {
      return apiError(
        `Failed to load departments: ${deptsRes.error.message}`,
        `Departmanlar yüklenemedi: ${deptsRes.error.message}`,
        500
      );
    }

    const rawRoles =
      rolesRes.error && rolesRes.error.code === '42P01'
        ? []
        : (rolesRes.data || []);

    const canSeeRoot = isTier0Root(session);
    const activeUsers = (
      (usersRes.data || []) as Array<{
        id: string;
        email: string;
        full_name: string;
        department: string;
        department_id?: string | null;
        authority_tier: number;
        account_status: string;
        is_protected_root?: boolean | null;
      }>
    ).filter((u) => {
      if (!canSeeRoot && isProtectedRootUser(u)) return false;
      return u.account_status !== 'SUSPENDED';
    });

    const rawDepts = (deptsRes.data || []) as DepartmentCatalogRecord[];
    const enrichedDepts: DepartmentCatalogRecord[] = rawDepts.map((dept) => {
      const deptMembers = activeUsers.filter(
        (u) =>
          (u.department_id && u.department_id === dept.id) ||
          (!u.department_id && areDepartmentsEquivalent(u.department, dept.code))
      );
      const explicitHead = dept.head_user_id
        ? activeUsers.find((u) => u.id === dept.head_user_id)
        : null;
      const inferredHead =
        explicitHead ||
        deptMembers.find((u) => Number(u.authority_tier) <= 2) ||
        null;

      return {
        ...dept,
        member_count: deptMembers.length,
        head_name: inferredHead?.full_name || null,
      };
    });

    return NextResponse.json({
      departments: enrichedDepts,
      departmentRoles: rawRoles as DepartmentRoleRecord[],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/system/departments
 * Strictly Tier 0 (SYSTEM_ADMIN) ONLY: Creates a department or department role.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    if (!isTier0Root(session)) {
      return apiError(
        'Forbidden (403): Department and role catalog mutations are strictly restricted to Tier 0 (System Admin).',
        'Yetkisiz işlem (403): Departman ve rol kataloğu düzenlemeleri yalnızca Kademe 0 (Sistem Yöneticisi) tarafından yapılabilir.',
        403
      );
    }

    const body = (await request.json()) as {
      entity?: 'department' | 'department_role';
      code?: string;
      name_en?: string;
      name_tr?: string;
      primary_module_key?: string | null;
      sort_order?: number;
      department_id?: string;
      default_tier?: AuthorityTier;
    };

    const entity = body.entity === 'department_role' ? 'department_role' : 'department';

    if (entity === 'department') {
      const rawCode = (body.code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, '_');
      const nameEn = (body.name_en || '').trim();
      const nameTr = (body.name_tr || nameEn).trim();
      const primaryMod =
        typeof body.primary_module_key === 'string' &&
        body.primary_module_key.trim()
          ? body.primary_module_key.trim()
          : null;

      if (!rawCode || !nameEn || !nameTr) {
        return apiError(
          'Department code, English name, and Turkish name are required.',
          'Departman kodu, İngilizce ad ve Türkçe ad zorunludur.',
          400
        );
      }

      const { data, error } = await supabaseAdmin
        .from('departments')
        .insert([
          {
            code: rawCode,
            name_en: nameEn,
            name_tr: nameTr,
            primary_module_key: primaryMod,
            is_active: true,
            sort_order: Number(body.sort_order) || 100,
          },
        ])
        .select('*')
        .single();

      if (error) {
        return apiError(
          `Failed to create department: ${error.message}`,
          `Departman oluşturulamadı: ${error.message}`,
          500
        );
      }

      await writeAuthAuditLog({
        actorUserId: session.userId,
        actorEmail: session.email,
        eventType: 'DEPARTMENT_CREATED',
        authMethod: 'SYSTEM',
        targetRef: rawCode,
        request,
        metadata: { entity: 'department', department: data },
      });

      return NextResponse.json({ success: true, department: data });
    }

    // Create department_role
    const departmentId = (body.department_id || '').trim();
    const roleCode = (body.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_');
    const nameEn = (body.name_en || '').trim();
    const nameTr = (body.name_tr || nameEn).trim();
    const defaultTier = Math.min(
      Math.max(Number(body.default_tier ?? 3), 1),
      4
    ) as AuthorityTier;

    if (!departmentId || !roleCode || !nameEn || !nameTr) {
      return apiError(
        'department_id, role code, English name, and Turkish name are required.',
        'department_id, rol kodu, İngilizce ad ve Türkçe ad zorunludur.',
        400
      );
    }

    const { data, error } = await supabaseAdmin
      .from('department_roles')
      .insert([
        {
          department_id: departmentId,
          code: roleCode,
          name_en: nameEn,
          name_tr: nameTr,
          default_tier: defaultTier,
          is_active: true,
          sort_order: Number(body.sort_order) || 100,
        },
      ])
      .select('*')
      .single();

    if (error) {
      return apiError(
        `Failed to create department role: ${error.message}`,
        `Departman rolü oluşturulamadı: ${error.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'DEPARTMENT_ROLE_UPDATED',
      authMethod: 'SYSTEM',
      targetRef: roleCode,
      request,
      metadata: { action: 'CREATED', departmentRole: data },
    });

    return NextResponse.json({ success: true, departmentRole: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/system/departments
 * Strictly Tier 0 (SYSTEM_ADMIN) ONLY: Updates or activates/archives a department or role.
 */
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    if (!isTier0Root(session)) {
      return apiError(
        'Forbidden (403): Only Tier 0 (System Admin) can modify departments or roles.',
        'Yetkisiz işlem (403): Departman ve rol düzenlemeleri yalnızca Kademe 0 (Sistem Yöneticisi) içindir.',
        403
      );
    }

    const body = (await request.json()) as {
      entity?: 'department' | 'department_role';
      id?: string;
      name_en?: string;
      name_tr?: string;
      primary_module_key?: string | null;
      is_active?: boolean;
      sort_order?: number;
      default_tier?: AuthorityTier;
    };

    const id = (body.id || '').trim();
    if (!id) {
      return apiError('id is required.', 'id alanı zorunludur.', 400);
    }

    const entity = body.entity === 'department_role' ? 'department_role' : 'department';
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.name_en === 'string' && body.name_en.trim()) {
      updates.name_en = body.name_en.trim();
    }
    if (typeof body.name_tr === 'string' && body.name_tr.trim()) {
      updates.name_tr = body.name_tr.trim();
    }
    if (typeof body.is_active === 'boolean') {
      updates.is_active = body.is_active;
    }
    if (body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))) {
      updates.sort_order = Number(body.sort_order);
    }

    if (entity === 'department') {
      if ('primary_module_key' in body) {
        updates.primary_module_key =
          typeof body.primary_module_key === 'string' &&
          body.primary_module_key.trim()
            ? body.primary_module_key.trim()
            : null;
      }

      const { data, error } = await supabaseAdmin
        .from('departments')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        return apiError(
          `Failed to update department: ${error.message}`,
          `Departman güncellenemedi: ${error.message}`,
          500
        );
      }

      await writeAuthAuditLog({
        actorUserId: session.userId,
        actorEmail: session.email,
        eventType: 'DEPARTMENT_UPDATED',
        authMethod: 'SYSTEM',
        targetRef: id,
        request,
        metadata: { updates },
      });

      return NextResponse.json({ success: true, department: data });
    }

    if (body.default_tier !== undefined) {
      updates.default_tier = Math.min(
        Math.max(Number(body.default_tier), 1),
        4
      ) as AuthorityTier;
    }

    const { data, error } = await supabaseAdmin
      .from('department_roles')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return apiError(
        `Failed to update department role: ${error.message}`,
        `Departman rolü güncellenemedi: ${error.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'DEPARTMENT_ROLE_UPDATED',
      authMethod: 'SYSTEM',
      targetRef: id,
      request,
      metadata: { action: 'UPDATED', updates },
    });

    return NextResponse.json({ success: true, departmentRole: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/system/departments
 * Strictly Tier 0 (SYSTEM_ADMIN) ONLY: Soft-archives (is_active=false) a department or role.
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    if (!isTier0Root(session)) {
      return apiError(
        'Forbidden (403): Only Tier 0 (System Admin) can archive departments or roles.',
        'Yetkisiz işlem (403): Departman ve rol arşivleme yetkisi yalnızca Kademe 0 (Sistem Yöneticisi) içindir.',
        403
      );
    }

    const body = (await request.json()) as {
      entity?: 'department' | 'department_role';
      id?: string;
    };
    const id = (body.id || '').trim();
    if (!id) {
      return apiError('id is required.', 'id alanı zorunludur.', 400);
    }

    const table =
      body.entity === 'department_role' ? 'department_roles' : 'departments';

    const { data, error } = await supabaseAdmin
      .from(table)
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return apiError(
        `Failed to archive record: ${error.message}`,
        `Kayıt arşivlenemedi: ${error.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType:
        table === 'departments'
          ? 'DEPARTMENT_UPDATED'
          : 'DEPARTMENT_ROLE_UPDATED',
      authMethod: 'SYSTEM',
      targetRef: id,
      request,
      metadata: { action: 'ARCHIVED', table },
    });

    return NextResponse.json({ success: true, archived: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
