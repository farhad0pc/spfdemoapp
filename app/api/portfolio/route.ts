import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import { PortfolioBuilding, PortfolioProject } from '@/types/requisition';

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
 * GET /api/portfolio
 * Returns all portfolio_projects (PRJ-01..PRJ-08) and portfolio_buildings (440 assets)
 * for any authenticated active corporate user (Tiers 0-4).
 * Financial/budget fields are intentionally excluded in Portfolio v1.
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

    const [projectsRes, buildingsRes] = await Promise.all([
      supabaseAdmin
        .from('portfolio_projects')
        .select('project_id, project_name, location')
        .order('project_id', { ascending: true }),
      supabaseAdmin
        .from('portfolio_buildings')
        .select(
          'building_id, project_id, building_name, category_name, building_type, total_floors, total_units, overall_completion_pct, details_notes, updated_at'
        )
        .order('project_id', { ascending: true })
        .order('building_id', { ascending: true }),
    ]);

    if (projectsRes.error) {
      return apiError(
        `Failed to fetch portfolio projects: ${projectsRes.error.message}`,
        `Portföy projeleri alınamadı: ${projectsRes.error.message}`,
        500
      );
    }

    if (buildingsRes.error) {
      return apiError(
        `Failed to fetch portfolio buildings: ${buildingsRes.error.message}`,
        `Portföy yapıları alınamadı: ${buildingsRes.error.message}`,
        500
      );
    }

    return NextResponse.json({
      projects: (projectsRes.data || []) as PortfolioProject[],
      buildings: (buildingsRes.data || []) as PortfolioBuilding[],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return apiError(
      `Portfolio fetch failed: ${message}`,
      `Portföy verileri yüklenemedi: ${message}`,
      500
    );
  }
}
