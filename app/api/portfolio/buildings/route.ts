import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import { canEditPortfolioBuildings, ROLE_METADATA } from '@/lib/rbac';
import { PortfolioBuilding, RoleTier } from '@/types/requisition';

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

function resolveEffectiveCallerRole(
  sessionRole: RoleTier,
  actorRoleOverride?: RoleTier
): RoleTier {
  // Only Tier 0 (SYSTEM_ADMIN) may simulate lower-tier views via actor_role
  if (
    sessionRole === 'SYSTEM_ADMIN' &&
    actorRoleOverride &&
    ROLE_METADATA[actorRoleOverride]
  ) {
    return actorRoleOverride;
  }
  return sessionRole;
}

const PORTFOLIO_SELECT_COLUMNS =
  'building_id, project_id, building_name, category_name, building_type, total_floors, total_units, overall_completion_pct, details_notes, updated_at';

function parseNullableNonNegativeInt(
  raw: unknown,
  fieldLabelEn: string,
  fieldLabelTr: string
): { ok: true; value: number | null } | { ok: false; response: NextResponse } {
  if (raw === null || raw === '') {
    return { ok: true, value: null };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    return {
      ok: false,
      response: apiError(
        `Invalid ${fieldLabelEn}: must be a whole number >= 0 or empty.`,
        `Geçersiz ${fieldLabelTr}: 0 veya daha büyük bir tam sayı ya da boş olmalıdır.`,
        400
      ),
    };
  }
  return { ok: true, value: num };
}

function parseNullableCompletionPct(
  raw: unknown
): { ok: true; value: number | null } | { ok: false; response: NextResponse } {
  if (raw === null || raw === '') {
    return { ok: true, value: null };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return {
      ok: false,
      response: apiError(
        'Invalid overall_completion_pct: must be between 0 and 100 or empty.',
        'Geçersiz tamamlanma yüzdesi: 0 ile 100 arasında bir değer ya da boş olmalıdır.',
        400
      ),
    };
  }
  return { ok: true, value: Number(num.toFixed(1)) };
}

async function recordPortfolioAuditLog(params: {
  actorUserId: string;
  actorEmail: string;
  actorRole: RoleTier;
  buildingId: string;
  projectId: string;
  buildingName: string;
  changedFields: Record<string, { from: unknown; to: unknown }>;
}): Promise<void> {
  const payload = {
    actor_email: params.actorEmail,
    actor_role: params.actorRole,
    target_resource: params.buildingId,
    project_id: params.projectId,
    building_id: params.buildingId,
    building_name: params.buildingName,
    fields: params.changedFields,
  };

  try {
    const { error } = await supabaseAdmin.from('user_audit_logs').insert([
      {
        actor_user_id: params.actorUserId,
        target_user_id: params.actorUserId,
        action_type: 'PORTFOLIO_BUILDING_UPDATED',
        changes_payload: payload,
      },
    ]);

    if (error) {
      await supabaseAdmin.from('user_audit_logs').insert([
        {
          actor_id: params.actorUserId,
          target_id: params.actorUserId,
          action: 'PORTFOLIO_BUILDING_UPDATED',
          details: payload,
        },
      ]);
    }
  } catch {
    // Audit logging is non-blocking if audit schema columns differ
  }
}

/**
 * PATCH /api/portfolio/buildings
 * Controlled inline edits of portfolio_buildings restricted strictly to Tiers 0-3.
 * Tier 4 callers receive 403 Forbidden.
 */
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Unauthorized: Active authentication session required.',
        'Yetkisiz erişim: Aktif kullanıcı oturumu gereklidir.',
        401
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return apiError(
        'Invalid JSON request payload.',
        'Geçersiz JSON istek gövdesi.',
        400
      );
    }

    const requestedActorRole =
      typeof body.actor_role === 'string'
        ? (body.actor_role as RoleTier)
        : undefined;
    const effectiveRole = resolveEffectiveCallerRole(
      session.role,
      requestedActorRole
    );

    if (session.authorityTier > 3 || !canEditPortfolioBuildings(effectiveRole)) {
      return apiError(
        'Forbidden: Portfolio asset editing is restricted to Authority Tiers 0–3.',
        'Yetki reddedildi: Portföy yapı düzenleme işlemi yalnızca Kademe 0–3 yetkili rollere açıktır.',
        403
      );
    }

    const buildingId =
      typeof body.building_id === 'string' ? body.building_id.trim() : '';
    if (!buildingId) {
      return apiError(
        'building_id is required.',
        'building_id alanı zorunludur.',
        400
      );
    }

    const { data: existingRow, error: lookupError } = await supabaseAdmin
      .from('portfolio_buildings')
      .select(PORTFOLIO_SELECT_COLUMNS)
      .eq('building_id', buildingId)
      .maybeSingle();

    if (lookupError) {
      return apiError(
        `Failed to load building record: ${lookupError.message}`,
        `Yapı kaydı okunamadı: ${lookupError.message}`,
        500
      );
    }

    if (!existingRow) {
      return apiError(
        `Portfolio building not found: ${buildingId}`,
        `Portföy yapısı bulunamadı: ${buildingId}`,
        404
      );
    }

    const existing = existingRow as PortfolioBuilding;
    const updateFields: Record<string, unknown> = {};
    const changedFields: Record<string, { from: unknown; to: unknown }> = {};

    if ('category_name' in body) {
      if (body.category_name !== null && typeof body.category_name !== 'string') {
        return apiError(
          'Invalid category_name: must be text or null.',
          'Geçersiz kategori adı: metin veya boş olmalıdır.',
          400
        );
      }
      const nextVal =
        typeof body.category_name === 'string'
          ? body.category_name.trim() || null
          : null;
      if (nextVal !== (existing.category_name ?? null)) {
        updateFields.category_name = nextVal;
        changedFields.category_name = {
          from: existing.category_name ?? null,
          to: nextVal,
        };
      }
    }

    if ('building_type' in body) {
      if (typeof body.building_type !== 'string' || !body.building_type.trim()) {
        return apiError(
          'Invalid building_type: a non-empty building type is required.',
          'Geçersiz yapı türü: boş olmayan bir yapı türü girilmelidir.',
          400
        );
      }
      const nextVal = body.building_type.trim();
      if (nextVal !== existing.building_type) {
        updateFields.building_type = nextVal;
        changedFields.building_type = {
          from: existing.building_type,
          to: nextVal,
        };
      }
    }

    if ('total_floors' in body) {
      const parsed = parseNullableNonNegativeInt(
        body.total_floors,
        'total_floors',
        'toplam kat sayısı'
      );
      if (!parsed.ok) return parsed.response;
      if (parsed.value !== (existing.total_floors ?? null)) {
        updateFields.total_floors = parsed.value;
        changedFields.total_floors = {
          from: existing.total_floors ?? null,
          to: parsed.value,
        };
      }
    }

    if ('total_units' in body) {
      const parsed = parseNullableNonNegativeInt(
        body.total_units,
        'total_units',
        'toplam ünite sayısı'
      );
      if (!parsed.ok) return parsed.response;
      if (parsed.value !== (existing.total_units ?? null)) {
        updateFields.total_units = parsed.value;
        changedFields.total_units = {
          from: existing.total_units ?? null,
          to: parsed.value,
        };
      }
    }

    if ('overall_completion_pct' in body) {
      const parsed = parseNullableCompletionPct(body.overall_completion_pct);
      if (!parsed.ok) return parsed.response;
      const prevPct =
        existing.overall_completion_pct !== null &&
        existing.overall_completion_pct !== undefined
          ? Number(existing.overall_completion_pct)
          : null;
      if (parsed.value !== prevPct) {
        updateFields.overall_completion_pct = parsed.value;
        changedFields.overall_completion_pct = {
          from: prevPct,
          to: parsed.value,
        };
      }
    }

    if ('details_notes' in body) {
      if (body.details_notes !== null && typeof body.details_notes !== 'string') {
        return apiError(
          'Invalid details_notes: must be text or null.',
          'Geçersiz detay/not alanı: metin veya boş olmalıdır.',
          400
        );
      }
      const nextVal =
        typeof body.details_notes === 'string'
          ? body.details_notes.trim() || null
          : null;
      if (nextVal !== (existing.details_notes ?? null)) {
        updateFields.details_notes = nextVal;
        changedFields.details_notes = {
          from: existing.details_notes ?? null,
          to: nextVal,
        };
      }
    }

    if (Object.keys(updateFields).length === 0) {
      return NextResponse.json({ building: existing, unchanged: true });
    }

    updateFields.updated_at = new Date().toISOString();

    const { data: updatedRow, error: updateError } = await supabaseAdmin
      .from('portfolio_buildings')
      .update(updateFields)
      .eq('building_id', buildingId)
      .select(PORTFOLIO_SELECT_COLUMNS)
      .single();

    if (updateError || !updatedRow) {
      return apiError(
        `Failed to update building: ${updateError?.message || 'Unknown error'}`,
        `Yapı güncellenemedi: ${updateError?.message || 'Bilinmeyen hata'}`,
        500
      );
    }

    await recordPortfolioAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      actorRole: effectiveRole,
      buildingId: existing.building_id,
      projectId: existing.project_id,
      buildingName: existing.building_name,
      changedFields,
    });

    return NextResponse.json({
      building: updatedRow as PortfolioBuilding,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return apiError(
      `Portfolio building update failed: ${message}`,
      `Portföy yapı güncellemesi başarısız: ${message}`,
      500
    );
  }
}
