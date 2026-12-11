import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';
import { PROTECTED_ROOT_EMAIL } from '@/lib/rbac';
import {
  DEFAULT_EXTERNAL_PORTAL_CONFIG,
  ExternalPortalConfig,
  validateHttpsExternalUrl,
} from '@/lib/externalPortal';

const APP_METADATA_KEY = 'caesar_external_portal_v1';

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

/**
 * Resolves the protected root SYSTEM_ADMIN auth_user_id from public.corporate_users
 * for storing/reading service-role-only app_metadata without requiring SQL DDL.
 */
async function resolveRootAuthUserId(
  fallbackAuthUserId?: string | null
): Promise<string | null> {
  try {
    const { data: rootRow } = await supabaseAdmin
      .from('corporate_users')
      .select('auth_user_id')
      .or(`is_protected_root.eq.true,email.eq.${PROTECTED_ROOT_EMAIL}`)
      .not('auth_user_id', 'is', null)
      .limit(1)
      .maybeSingle();

    if (rootRow?.auth_user_id) {
      return String(rootRow.auth_user_id);
    }

    const { data: adminRow } = await supabaseAdmin
      .from('corporate_users')
      .select('auth_user_id')
      .eq('role', 'SYSTEM_ADMIN')
      .not('auth_user_id', 'is', null)
      .limit(1)
      .maybeSingle();

    if (adminRow?.auth_user_id) {
      return String(adminRow.auth_user_id);
    }
  } catch {
    // Fall back cleanly
  }
  return fallbackAuthUserId || null;
}

function parseStoredConfig(raw: unknown): ExternalPortalConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_EXTERNAL_PORTAL_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const rawUrl = typeof obj.url === 'string' ? obj.url : '';
  const urlCheck = validateHttpsExternalUrl(rawUrl);
  if (!urlCheck.valid) {
    return { ...DEFAULT_EXTERNAL_PORTAL_CONFIG };
  }

  const titleEn =
    typeof obj.titleEn === 'string' && obj.titleEn.trim()
      ? obj.titleEn.trim()
      : DEFAULT_EXTERNAL_PORTAL_CONFIG.titleEn;
  const titleTr =
    typeof obj.titleTr === 'string' && obj.titleTr.trim()
      ? obj.titleTr.trim()
      : DEFAULT_EXTERNAL_PORTAL_CONFIG.titleTr;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt
      : null;

  return {
    titleEn,
    titleTr,
    url: urlCheck.normalizedUrl,
    updatedAt,
    isCustom: true,
  };
}

/**
 * GET /api/system/external-portal
 * Readable by all authenticated active corporate users (Tiers 0-4).
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return apiError(
        'Unauthorized: Active authentication session required.',
        'Yetkisiz erişim: Aktif kullanıcı oturumu gereklidir.',
        401
      );
    }

    const rootAuthUserId = await resolveRootAuthUserId(
      session.authorityTier === 0 ? session.authUserId : null
    );

    if (!rootAuthUserId) {
      return NextResponse.json({
        config: { ...DEFAULT_EXTERNAL_PORTAL_CONFIG },
      });
    }

    const { data, error } =
      await supabaseAdmin.auth.admin.getUserById(rootAuthUserId);
    if (error || !data?.user) {
      return NextResponse.json({
        config: { ...DEFAULT_EXTERNAL_PORTAL_CONFIG },
      });
    }

    const stored = (data.user.app_metadata as Record<string, unknown> | undefined)?.[
      APP_METADATA_KEY
    ];

    return NextResponse.json({
      config: parseStoredConfig(stored),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return apiError(
      `Failed to load external portal configuration: ${message}`,
      `Harici uygulama yapılandırması yüklenemedi: ${message}`,
      500
    );
  }
}

/**
 * PATCH /api/system/external-portal
 * Strictly restricted to Tier 0 (SYSTEM_ADMIN).
 * Validates https:// URL and persists override in root auth app_metadata with audit logging.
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

    if (session.authorityTier !== 0 || session.role !== 'SYSTEM_ADMIN') {
      return apiError(
        'Forbidden: External portal configuration is strictly restricted to Tier 0 (SYSTEM_ADMIN).',
        'Yetki reddedildi: Harici uygulama yapılandırması yalnızca Kademe 0 (SYSTEM_ADMIN) yetkisine açıktır.',
        403
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return apiError(
        'Invalid JSON request body.',
        'Geçersiz JSON istek gövdesi.',
        400
      );
    }

    const rootAuthUserId = await resolveRootAuthUserId(session.authUserId);
    if (!rootAuthUserId) {
      return apiError(
        'Root auth record could not be resolved.',
        'Root kimlik doğrulama kaydı çözümlenemedi.',
        500
      );
    }

    const { data: userLookup, error: lookupError } =
      await supabaseAdmin.auth.admin.getUserById(rootAuthUserId);
    if (lookupError || !userLookup?.user) {
      return apiError(
        `Failed to read root configuration store: ${
          lookupError?.message || 'Unknown error'
        }`,
        `Root yapılandırma deposu okunamadı: ${
          lookupError?.message || 'Bilinmeyen hata'
        }`,
        500
      );
    }

    const existingMeta = {
      ...((userLookup.user.app_metadata as Record<string, unknown>) || {}),
    };
    const previousConfig = parseStoredConfig(existingMeta[APP_METADATA_KEY]);

    const isReset = body.reset === true;
    let nextConfig: ExternalPortalConfig;

    if (isReset) {
      existingMeta[APP_METADATA_KEY] = null;
      nextConfig = { ...DEFAULT_EXTERNAL_PORTAL_CONFIG };
    } else {
      const titleEn =
        typeof body.titleEn === 'string' ? body.titleEn.trim() : '';
      const titleTr =
        typeof body.titleTr === 'string' ? body.titleTr.trim() : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';

      if (!titleEn || titleEn.length > 100) {
        return apiError(
          'English title is required (max 100 characters).',
          'İngilizce başlık zorunludur (en fazla 100 karakter).',
          400
        );
      }

      if (!titleTr || titleTr.length > 100) {
        return apiError(
          'Turkish title is required (max 100 characters).',
          'Türkçe başlık zorunludur (en fazla 100 karakter).',
          400
        );
      }

      const urlCheck = validateHttpsExternalUrl(rawUrl);
      if (!urlCheck.valid) {
        return apiError(urlCheck.reasonEn, urlCheck.reasonTr, 400);
      }

      const nowIso = new Date().toISOString();
      nextConfig = {
        titleEn,
        titleTr,
        url: urlCheck.normalizedUrl,
        updatedAt: nowIso,
        isCustom: true,
      };
      existingMeta[APP_METADATA_KEY] = nextConfig;
    }

    const { error: updateError } =
      await supabaseAdmin.auth.admin.updateUserById(rootAuthUserId, {
        app_metadata: existingMeta,
      });

    if (updateError) {
      return apiError(
        `Failed to persist external portal configuration: ${updateError.message}`,
        `Harici uygulama yapılandırması kaydedilemedi: ${updateError.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'EXTERNAL_PORTAL_UPDATED',
      authMethod: 'SYSTEM',
      targetRef: 'dossiers',
      request,
      metadata: {
        reset: isReset,
        previous: previousConfig,
        next: nextConfig,
      },
    });

    return NextResponse.json({
      config: nextConfig,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return apiError(
      `External portal update failed: ${message}`,
      `Harici uygulama güncellemesi başarısız: ${message}`,
      500
    );
  }
}
