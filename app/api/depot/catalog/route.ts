import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import {
  canEditDepotStock,
  canManagePurchasingCatalogParams,
  ROLE_METADATA,
} from '@/lib/rbac';
import {
  CatalogDuplicateMatch,
  InventoryCatalogItem,
  PackagingUnitType,
  RoleTier,
} from '@/types/requisition';
import {
  convertCurrencyFromGbp,
  convertCurrencyToGbp,
  FALLBACK_RATES_FROM_GBP,
} from '@/lib/fxRates';
import { computeNextIkeaSku } from '@/lib/catalogTags';
import {
  isUrlOrNonBarcodeNoise,
  normalizeBarcode,
  unwrapGtin14ToEan13,
} from '@/lib/gs1TurkeyBrands';

const TIER_0_TO_2_CATALOG_EDIT_ROLES: RoleTier[] = [
  'SYSTEM_ADMIN',
  'EXECUTIVE',
  'TECH_OFFICE_MANAGER',
  'DEPOT_MANAGER',
];

const CAN_ADJUST_OR_DELETE_CATALOG_ROLES: RoleTier[] = [
  'SYSTEM_ADMIN',
  'EXECUTIVE',
  'DEPOT_MANAGER',
];

const MEDIA_STORAGE_BUCKET = 'inventory-media';

function resolveEffectiveCallerRole(
  sessionRole: RoleTier,
  actorRoleOverride?: RoleTier
): RoleTier {
  // Only Tier 0 (SYSTEM_ADMIN) may preview lower-tier permissions via actor_role
  if (
    sessionRole === 'SYSTEM_ADMIN' &&
    actorRoleOverride &&
    ROLE_METADATA[actorRoleOverride]
  ) {
    return actorRoleOverride;
  }
  return sessionRole;
}

function generateDeterministicLegacyCode(domain?: string | null): string {
  const prefix =
    domain === 'CONSTRUCTION_MATERIALS'
      ? 'MAT'
      : domain === 'FURNISHING_AND_EQUIPMENT'
      ? 'WH'
      : 'DEP';
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${suffix}`;
}

function generateInternalBarcode(): string {
  const ts = Date.now().toString().slice(-9);
  const rand = Math.floor(100 + Math.random() * 900).toString();
  return `299${ts}${rand}`;
}

function generateTransactionCode(prefix: 'MOV' | 'MOD' | 'DEL'): string {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}`;
  const hex = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${ym}-${hex}`;
}

function deriveTargetDepotId(
  explicitDepotId?: string | null,
  projectId?: string | null,
  domain?: string | null
): string {
  if (explicitDepotId && explicitDepotId !== 'ALL') {
    return explicitDepotId;
  }
  const cleanPrj = (projectId && projectId !== 'ALL' ? projectId : 'PRJ-02')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  if (domain === 'CONSTRUCTION_MATERIALS') {
    return `DEPOT-${cleanPrj}-CONST`;
  }
  return `DEPOT-${cleanPrj}-MAIN`;
}

async function resolveAuditDepotId(
  catalogItemId: string,
  explicitDepotId?: string | null,
  domain?: string | null
): Promise<string> {
  if (explicitDepotId && explicitDepotId !== 'ALL') {
    return explicitDepotId;
  }
  const { data: balRow } = await supabaseAdmin
    .from('depot_stock_balances')
    .select('depot_id')
    .eq('catalog_item_id', catalogItemId)
    .limit(1)
    .maybeSingle();

  if (balRow?.depot_id) {
    return String(balRow.depot_id);
  }

  return deriveTargetDepotId(null, 'PRJ-02', domain);
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) {
    return true;
  }
  if (typeof a === 'number' || typeof b === 'number') {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return na === nb;
    }
  }
  if (typeof a === 'object' || typeof b === 'object') {
    try {
      return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    } catch {
      return false;
    }
  }
  return String(a ?? '') === String(b ?? '');
}

async function writeCatalogModificationAudit(params: {
  depotId: string;
  catalogItemId: string;
  actorName: string;
  unitCostEur: number;
  markupPct: number;
  changedFields: Record<string, unknown>;
  notes: string;
  movementType?: 'CATALOG_CREATED' | 'CATALOG_UPDATED' | 'CATALOG_MODIFICATION';
  createdAt?: string;
}): Promise<void> {
  const nowIso = params.createdAt || new Date().toISOString();
  const baseCost = Math.max(0, Number(params.unitCostEur || 0));
  const markup = Number(params.markupPct ?? 15);
  const valuedCost = Number((baseCost * (1 + markup / 100)).toFixed(2));

  // IMPORTANT: Never pass `has_missing_docs` in INSERT/UPDATE payloads (PostgreSQL GENERATED ALWAYS column).
  const { error } = await supabaseAdmin.from('depot_transactions').insert([
    {
      transaction_id: crypto.randomUUID(),
      transaction_code: generateTransactionCode('MOD'),
      depot_id: params.depotId,
      catalog_item_id: params.catalogItemId,
      movement_type: params.movementType || 'CATALOG_UPDATED',
      quantity: 0,
      unit_cost_eur: baseCost,
      final_valued_cost_eur: valuedCost,
      delivery_confirmed: true,
      confirmed_at: nowIso,
      created_at: nowIso,
      actor_name: params.actorName,
      changed_fields: params.changedFields,
      notes: params.notes,
    },
  ]);

  if (error) {
    console.error('[CATALOG MODIFICATION AUDIT ERROR]', error.message);
  }
}

function normalizeComparableText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ');
}

function normalizeComparableCode(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().replace(/[\s.\-]+/g, '').toUpperCase();
}

function normalizeBarcodeCandidates(raw?: string | null): string[] {
  if (!raw || isUrlOrNonBarcodeNoise(raw)) return [];
  const norm = normalizeBarcode(raw);
  if (!norm) return [];
  const unwrapped = unwrapGtin14ToEan13(norm);
  return Array.from(new Set([norm, ...(unwrapped ? [unwrapped] : [])]));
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

    const action = (request.nextUrl.searchParams.get('action') || '').trim();
    if (action !== 'check_duplicate') {
      return NextResponse.json(
        { error: 'Unsupported GET action on /api/depot/catalog' },
        { status: 400 }
      );
    }

    const rawBarcode = (request.nextUrl.searchParams.get('barcode') || '').trim();
    const rawArticle = (request.nextUrl.searchParams.get('article') || '').trim();
    const rawLegacyCode = (request.nextUrl.searchParams.get('legacy_code') || '').trim();
    const rawName = (request.nextUrl.searchParams.get('name') || '').trim();
    const rawBrand = (request.nextUrl.searchParams.get('brand') || '').trim();

    const barcodeCandidates = normalizeBarcodeCandidates(rawBarcode);
    const articleNorm = normalizeComparableCode(rawArticle);
    const legacyNorm = normalizeComparableCode(rawLegacyCode);
    const nameNorm = normalizeComparableText(rawName);
    const brandNorm = normalizeComparableText(rawBrand);

    if (
      barcodeCandidates.length === 0 &&
      !articleNorm &&
      !legacyNorm &&
      !nameNorm
    ) {
      return NextResponse.json({
        success: true,
        duplicateFound: false,
        matches: [],
      });
    }

    const { data: catalogRows, error: catErr } = await supabaseAdmin
      .from('inventory_catalog')
      .select('*')
      .order('updated_at', { ascending: false });

    if (catErr) {
      return NextResponse.json(
        { error: 'Katalog taraması başarısız: ' + catErr.message },
        { status: 500 }
      );
    }

    const items = (catalogRows || []) as InventoryCatalogItem[];
    const matches: CatalogDuplicateMatch[] = [];

    for (const item of items) {
      const reasons: string[] = [];

      // 1. Barcode & alternate_barcodes check
      if (barcodeCandidates.length > 0) {
        const itemBarcodes = new Set<string>();
        normalizeBarcodeCandidates(item.barcode_ean).forEach((c) =>
          itemBarcodes.add(c)
        );
        const rawAlternates =
          item.attributes &&
          typeof item.attributes === 'object' &&
          Array.isArray(item.attributes.alternate_barcodes)
            ? item.attributes.alternate_barcodes
            : [];
        for (const alt of rawAlternates) {
          normalizeBarcodeCandidates(String(alt || '')).forEach((c) =>
            itemBarcodes.add(c)
          );
        }
        if (barcodeCandidates.some((c) => itemBarcodes.has(c))) {
          reasons.push('BARCODE_EAN_MATCH');
        }
      }

      // 2. Manufacturer article check
      if (articleNorm) {
        const itemArticleNorm = normalizeComparableCode(
          item.manufacturer_article
        );
        if (itemArticleNorm && itemArticleNorm === articleNorm) {
          reasons.push('MANUFACTURER_ARTICLE_MATCH');
        }
      }

      // 3. Legacy SKU code check
      if (legacyNorm) {
        const itemLegacyNorm = normalizeComparableCode(item.legacy_code);
        if (itemLegacyNorm && itemLegacyNorm === legacyNorm) {
          reasons.push('LEGACY_CODE_MATCH');
        }
      }

      // 4. Normalized Name + Brand check (or exact name when brand is omitted on both)
      if (nameNorm) {
        const itemNameTrNorm = normalizeComparableText(item.item_name_tr);
        const itemNameEnNorm = normalizeComparableText(item.item_name_en);
        const itemBrandNorm = normalizeComparableText(item.brand_model);

        const nameMatches =
          (itemNameTrNorm && itemNameTrNorm === nameNorm) ||
          (itemNameEnNorm && itemNameEnNorm === nameNorm);

        if (nameMatches) {
          if (brandNorm && itemBrandNorm) {
            if (itemBrandNorm === brandNorm) {
              reasons.push('NAME_AND_BRAND_MATCH');
            }
          } else if (!brandNorm || !itemBrandNorm) {
            reasons.push('NORMALIZED_NAME_MATCH');
          }
        }
      }

      if (reasons.length > 0) {
        matches.push({ item, matchReasons: reasons });
      }
    }

    return NextResponse.json({
      success: true,
      duplicateFound: matches.length > 0,
      matches: matches.slice(0, 10),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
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

    const body = await request.json();
    const effectiveRole = resolveEffectiveCallerRole(
      session.role,
      body.actor_role as RoleTier | undefined
    );

    const canWriteDepot =
      canEditDepotStock(effectiveRole) ||
      TIER_0_TO_2_CATALOG_EDIT_ROLES.includes(effectiveRole) ||
      canManagePurchasingCatalogParams(effectiveRole);

    if (!canWriteDepot) {
      return NextResponse.json(
        {
          error:
            'Yetkisiz işlem: Depo katalog kaydı oluşturma yetkiniz bulunmamaktadır. / Forbidden.',
        },
        { status: 403 }
      );
    }

    const itemNameTr = String(body.item_name_tr || body.name || '').trim();
    const itemNameEn = String(body.item_name_en || itemNameTr).trim();
    const unitOfMeasure = String(body.unit_of_measure || 'adet').trim();
    const category = String(body.category || '').trim();
    const productDomain = String(
      body.product_domain || 'CONSTRUCTION_MATERIALS'
    ).trim();

    if (!itemNameTr || !unitOfMeasure || !category) {
      return NextResponse.json(
        {
          error:
            'Malzeme adı, birim ve kategori alanları zorunludur. / Item name, unit, and category are required.',
        },
        { status: 400 }
      );
    }

    const itemId = crypto.randomUUID();
    const rawBarcode = String(body.barcode_ean || '').trim();
    const barcodeEan = rawBarcode || generateInternalBarcode();
    const rawLegacyCode = String(body.legacy_code || '').trim();
    const isIkeaFlag = Boolean(body.is_ikea);
    let legacyCode =
      rawLegacyCode || generateDeterministicLegacyCode(productDomain);

    if (isIkeaFlag) {
      const { data: existingIkeaRows } = await supabaseAdmin
        .from('inventory_catalog')
        .select('legacy_code')
        .ilike('legacy_code', 'IKEA-%');
      const existingSet = new Set(
        (existingIkeaRows || [])
          .map((r) => String(r.legacy_code || '').trim().toUpperCase())
          .filter(Boolean)
      );
      if (!rawLegacyCode || existingSet.has(rawLegacyCode.toUpperCase())) {
        legacyCode = computeNextIkeaSku(
          (existingIkeaRows || []) as Array<{ legacy_code?: string | null }>
        );
      } else {
        legacyCode = rawLegacyCode;
      }
    }

    const targetDepotId = deriveTargetDepotId(
      body.depot_id,
      body.project_id,
      productDomain
    );

    const rawSourceCurrency = String(body.source_currency || 'GBP')
      .trim()
      .toUpperCase();
    const rawBaseCostGbp =
      body.base_cost_gbp !== undefined &&
      body.base_cost_gbp !== null &&
      body.base_cost_gbp !== ''
        ? Math.max(0, Number(body.base_cost_gbp) || 0)
        : null;
    const rawBaseCostEur =
      body.base_cost_eur !== undefined &&
      body.base_cost_eur !== null &&
      body.base_cost_eur !== ''
        ? Math.max(0, Number(body.base_cost_eur) || 0)
        : null;
    const sourceUnitPrice =
      body.source_unit_price !== undefined &&
      body.source_unit_price !== null &&
      body.source_unit_price !== ''
        ? Math.max(0, Number(body.source_unit_price))
        : rawBaseCostGbp ?? rawBaseCostEur ?? 0;

    const baseCostGbp =
      rawBaseCostGbp !== null
        ? rawBaseCostGbp
        : sourceUnitPrice > 0
        ? convertCurrencyToGbp(
            sourceUnitPrice,
            rawSourceCurrency,
            FALLBACK_RATES_FROM_GBP
          )
        : rawBaseCostEur !== null
        ? convertCurrencyToGbp(rawBaseCostEur, 'EUR', FALLBACK_RATES_FROM_GBP)
        : 0;

    const baseCostEur =
      rawBaseCostEur !== null && rawBaseCostGbp === null
        ? rawBaseCostEur
        : Number(
            convertCurrencyFromGbp(
              baseCostGbp,
              'EUR',
              FALLBACK_RATES_FROM_GBP
            ).toFixed(4)
          );

    const sourceCurrency = rawSourceCurrency || 'GBP';
    const markupPct =
      body.commercial_markup_pct !== undefined &&
      body.commercial_markup_pct !== null
        ? Number(body.commercial_markup_pct)
        : 30;
    const valuedUnitPriceGbp = Number(
      (baseCostGbp * (1 + markupPct / 100)).toFixed(4)
    );
    const fxRateToGbp =
      sourceUnitPrice > 0 && baseCostGbp > 0
        ? Number((baseCostGbp / sourceUnitPrice).toFixed(6))
        : 1;
    const fxSource =
      typeof body.fx_source === 'string' && body.fx_source.trim()
        ? body.fx_source.trim()
        : 'ECB / Frankfurter Official Reference (v3.0.9)';
    const packagingType: PackagingUnitType =
      body.packaging_unit_type === 'ATOMIC_SET' ? 'ATOMIC_SET' : 'SINGLE_ITEM';
    const setPieceCount =
      packagingType === 'ATOMIC_SET'
        ? Math.max(2, Number(body.set_piece_count) || 2)
        : 1;
    const isTrackableAsset = Boolean(body.is_trackable_asset);

    const newCatalogRecord: InventoryCatalogItem = {
      item_id: itemId,
      legacy_code: legacyCode,
      item_name_tr: itemNameTr,
      item_name_en: itemNameEn,
      specification: body.specification
        ? String(body.specification).trim()
        : null,
      category,
      subcategory: body.subcategory ? String(body.subcategory).trim() : null,
      unit_of_measure: unitOfMeasure,
      base_cost_eur: baseCostEur,
      base_cost_gbp: baseCostGbp,
      valued_unit_price_gbp: valuedUnitPriceGbp,
      fx_rate_to_gbp: fxRateToGbp,
      fx_source: fxSource,
      consumption_rate: 1.0,
      consumption_metric: 'pcs_per_building',
      record_status: 'active',
      review_status: 'approved',
      barcode_ean: barcodeEan,
      is_trackable_asset: isTrackableAsset,
      packaging_unit_type: packagingType,
      set_piece_count: setPieceCount,
      commercial_markup_pct: markupPct,
      product_domain: productDomain,
      supplier_name: body.supplier_name
        ? String(body.supplier_name).trim()
        : null,
      brand_model: body.brand_model ? String(body.brand_model).trim() : null,
      manufacturer_article: body.manufacturer_article
        ? String(body.manufacturer_article).trim()
        : null,
      source_currency: sourceCurrency,
      source_unit_price: sourceUnitPrice,
      product_url: body.product_url ? String(body.product_url).trim() : null,
      lifecycle_status: body.lifecycle_status
        ? String(body.lifecycle_status).trim()
        : 'ACTIVE',
      attributes:
        body.attributes && typeof body.attributes === 'object'
          ? (body.attributes as Record<string, unknown>)
          : null,
    };

    let { data: insertedItem, error: catalogError } = await supabaseAdmin
      .from('inventory_catalog')
      .insert([newCatalogRecord])
      .select('*')
      .single();

    // Graceful fallback if remote DB has not yet applied 20261208_depot_gbp_baseline_currency.sql
    if (catalogError && catalogError.message.includes('base_cost_gbp')) {
      const legacyRecord = { ...newCatalogRecord };
      delete legacyRecord.base_cost_gbp;
      delete legacyRecord.valued_unit_price_gbp;
      delete legacyRecord.fx_rate_to_gbp;
      delete legacyRecord.fx_source;
      const retry = await supabaseAdmin
        .from('inventory_catalog')
        .insert([legacyRecord])
        .select('*')
        .single();
      insertedItem = retry.data;
      catalogError = retry.error;
    }

    if (catalogError) {
      return NextResponse.json(
        { error: 'Katalog kaydı oluşturulamadı: ' + catalogError.message },
        { status: 500 }
      );
    }

    const initialQty = Math.max(0, Number(body.initial_qty ?? 0));
    const minStockThreshold = Math.max(0, Number(body.min_stock_threshold ?? 5));
    const nowIso = new Date().toISOString();
    const actorDisplay = session.fullName || session.email;

    const balancePayload = {
      balance_id: crypto.randomUUID(),
      depot_id: targetDepotId,
      catalog_item_id: itemId,
      quantity_on_hand: initialQty,
      quantity_reserved: 0,
      min_stock_threshold: minStockThreshold,
      last_scanned_at: nowIso,
    };

    const { data: insertedBalance, error: balanceError } = await supabaseAdmin
      .from('depot_stock_balances')
      .upsert([balancePayload])
      .select('*')
      .single();

    if (balanceError) {
      return NextResponse.json(
        { error: 'Depo bakiye kaydı oluşturulamadı: ' + balanceError.message },
        { status: 500 }
      );
    }

    let createdTx = null;
    let createdAsset = null;

    if (initialQty > 0) {
      const txCode = generateTransactionCode('MOV');
      const valuedCost = Number(
        (baseCostEur * (1 + markupPct / 100)).toFixed(2)
      );
      const irsaliye = body.irsaliye_number
        ? String(body.irsaliye_number).trim()
        : null;
      const receiptDocUrl = body.receipt_document_url
        ? String(body.receipt_document_url).trim()
        : null;
      const hasOpeningDocs = Boolean(receiptDocUrl || irsaliye);

      const txInsertPayload = {
        transaction_id: crypto.randomUUID(),
        transaction_code: txCode,
        depot_id: targetDepotId,
        catalog_item_id: itemId,
        movement_type: 'OPENING_STOCK',
        quantity: initialQty,
        irsaliye_number: irsaliye,
        receipt_document_url: receiptDocUrl,
        supplier_name: newCatalogRecord.supplier_name,
        unit_cost_eur: baseCostEur,
        final_valued_cost_eur: valuedCost,
        delivery_confirmed: hasOpeningDocs,
        confirmed_at: hasOpeningDocs ? nowIso : null,
        created_at: nowIso,
        actor_name: actorDisplay,
        notes: `Opening Stock Initialization (${itemNameTr})`,
      };

      const { data: txData } = await supabaseAdmin
        .from('depot_transactions')
        .insert([txInsertPayload])
        .select('*')
        .single();

      createdTx = txData
        ? { ...txData, catalog_item: insertedItem }
        : {
            ...txInsertPayload,
            has_missing_docs: !hasOpeningDocs,
            catalog_item: insertedItem,
          };

      const serialNo = body.serial_number
        ? String(body.serial_number).trim()
        : '';
      if (isTrackableAsset && serialNo) {
        const assetPayload = {
          asset_id: crypto.randomUUID(),
          asset_tag: `AST-${new Date().getFullYear()}-${crypto
            .randomBytes(2)
            .toString('hex')
            .toUpperCase()}`,
          catalog_item_id: itemId,
          barcode_ean: barcodeEan,
          serial_number: serialNo,
          current_depot_id: targetDepotId,
          custody_status: 'IN_DEPOT',
          inbound_transaction_id: txInsertPayload.transaction_id,
          warranty_expiry_date: body.warranty_expiry_date || null,
          created_at: nowIso,
        };

        const { data: assetData } = await supabaseAdmin
          .from('asset_register')
          .insert([assetPayload])
          .select('*')
          .single();

        createdAsset = assetData
          ? { ...assetData, catalog_item: insertedItem }
          : { ...assetPayload, catalog_item: insertedItem };
      }
    }

    await writeCatalogModificationAudit({
      depotId: targetDepotId,
      catalogItemId: itemId,
      actorName: actorDisplay,
      unitCostEur: baseCostEur,
      markupPct,
      movementType: 'CATALOG_CREATED',
      changedFields: {
        action: 'CATALOG_CREATED',
        fields: {
          legacy_code: legacyCode,
          item_name_tr: itemNameTr,
          category,
          unit_of_measure: unitOfMeasure,
          base_cost_eur: baseCostEur,
          initial_qty: initialQty,
        },
      },
      notes: `Catalog SKU created (${legacyCode}: ${itemNameTr})`,
      createdAt: nowIso,
    });

    return NextResponse.json({
      success: true,
      item: insertedItem,
      balance: { ...insertedBalance, catalog_item: insertedItem },
      transaction: createdTx,
      asset: createdAsset,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Oturum doğrulanamadı. / Authentication required.' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const effectiveRole = resolveEffectiveCallerRole(
      session.role,
      body.actor_role as RoleTier | undefined
    );

    const requestedAction =
      typeof body.action === 'string' ? body.action.trim() : '';

    // Milestone v3.2.4: Zero-SQL secondary/carton barcode linking (Tiers 0-3 allowed, Tier 4 strictly 403)
    if (requestedAction === 'LINK_BARCODE') {
      const canWriteDepot =
        canEditDepotStock(effectiveRole) ||
        TIER_0_TO_2_CATALOG_EDIT_ROLES.includes(effectiveRole);

      if (!canWriteDepot) {
        return NextResponse.json(
          {
            error:
              'Yetkisiz işlem (403): Barkod eşleştirme yetkisi yalnızca Kademe 0–3 depo düzenleme rollerine aittir. / Forbidden (403): Linking barcodes is restricted to Tiers 0–3.',
            error_tr:
              'Yetkisiz işlem (403): Barkod eşleştirme yetkisi yalnızca Kademe 0–3 depo düzenleme rollerine aittir.',
            error_en:
              'Forbidden (403): Linking barcodes is restricted to Tiers 0–3.',
          },
          { status: 403 }
        );
      }

      const targetItemId = String(body.item_id || '').trim();
      const rawBarcode = String(body.barcode || '').trim();
      if (!targetItemId || !rawBarcode || isUrlOrNonBarcodeNoise(rawBarcode)) {
        return NextResponse.json(
          {
            error:
              'Geçerli bir item_id ve barkod değeri zorunludur. / A valid item_id and barcode are required.',
            error_tr: 'Geçerli bir item_id ve barkod değeri zorunludur.',
            error_en: 'A valid item_id and barcode are required.',
          },
          { status: 400 }
        );
      }

      const normalized = normalizeBarcode(rawBarcode);
      if (!normalized) {
        return NextResponse.json(
          {
            error:
              'Geçersiz barkod formatı (URL veya metin desteklenmez). / Invalid barcode format.',
            error_tr: 'Geçersiz barkod formatı (URL veya metin desteklenmez).',
            error_en: 'Invalid barcode format.',
          },
          { status: 400 }
        );
      }

      const canonicalBarcode = unwrapGtin14ToEan13(normalized) || normalized;

      const { data: existingItem, error: fetchItemErr } = await supabaseAdmin
        .from('inventory_catalog')
        .select('*')
        .eq('item_id', targetItemId)
        .maybeSingle();

      if (fetchItemErr) {
        return NextResponse.json(
          { error: 'Katalog kaydı okunamadı: ' + fetchItemErr.message },
          { status: 500 }
        );
      }
      if (!existingItem) {
        return NextResponse.json(
          { error: 'Katalog kalemi bulunamadı. / Catalog item not found.' },
          { status: 404 }
        );
      }

      const existingBarcodeEan = existingItem.barcode_ean
        ? String(existingItem.barcode_ean).trim()
        : '';

      if (existingBarcodeEan === canonicalBarcode) {
        return NextResponse.json({
          success: true,
          action: 'LINK_BARCODE',
          alreadyLinked: true,
          linkTarget: 'barcode_ean',
          linkedBarcode: canonicalBarcode,
          item: existingItem,
        });
      }

      let linkTarget: 'barcode_ean' | 'alternate_barcodes' = 'barcode_ean';
      const updatePayload: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (!existingBarcodeEan) {
        updatePayload.barcode_ean = canonicalBarcode;
        linkTarget = 'barcode_ean';
      } else {
        const existingAttrs =
          existingItem.attributes &&
          typeof existingItem.attributes === 'object' &&
          !Array.isArray(existingItem.attributes)
            ? ({ ...existingItem.attributes } as Record<string, unknown>)
            : {};
        const prevAlternates = Array.isArray(existingAttrs.alternate_barcodes)
          ? existingAttrs.alternate_barcodes
              .map((v) => String(v || '').trim())
              .filter(Boolean)
          : [];
        const dedupedAlternates = Array.from(
          new Set([...prevAlternates, canonicalBarcode])
        );
        existingAttrs.alternate_barcodes = dedupedAlternates;
        updatePayload.attributes = existingAttrs;
        linkTarget = 'alternate_barcodes';
      }

      const { data: updatedItem, error: updateLinkErr } = await supabaseAdmin
        .from('inventory_catalog')
        .update(updatePayload)
        .eq('item_id', targetItemId)
        .select('*')
        .single();

      if (updateLinkErr) {
        return NextResponse.json(
          { error: 'Barkod eşleştirilemedi: ' + updateLinkErr.message },
          { status: 500 }
        );
      }

      try {
        await supabaseAdmin.from('user_audit_logs').insert([
          {
            actor_user_id: session.userId,
            target_user_id: session.userId,
            action_type: 'CATALOG_BARCODE_LINKED',
            changes_payload: {
              actor_email: session.email,
              actor_role: effectiveRole,
              item_id: targetItemId,
              link_target: linkTarget,
              linked_barcode: canonicalBarcode,
            },
          },
        ]);
      } catch {
        // Non-fatal audit log
      }

      return NextResponse.json({
        success: true,
        action: 'LINK_BARCODE',
        alreadyLinked: false,
        linkTarget,
        linkedBarcode: canonicalBarcode,
        item: updatedItem,
      });
    }

    // Milestone v3.3.0: Non-destructive supplier/commercial parameter update from Purchasing
    // Preserves item_id, barcode_ean, attributes.alternate_barcodes, depot_stock_balances, and media.
    if (requestedAction === 'UPDATE_SUPPLIER_PARAMS') {
      const canUpdateSupplierParams =
        canManagePurchasingCatalogParams(effectiveRole) ||
        TIER_0_TO_2_CATALOG_EDIT_ROLES.includes(effectiveRole);

      if (!canUpdateSupplierParams) {
        return NextResponse.json(
          {
            error:
              'Yetkisiz işlem (403): Tedarikçi/ticari parametre güncelleme yetkiniz bulunmamaktadır. / Forbidden (403).',
            error_tr:
              'Yetkisiz işlem (403): Tedarikçi/ticari parametre güncelleme yetkiniz bulunmamaktadır.',
            error_en:
              'Forbidden (403): Not authorized to update supplier/commercial parameters.',
          },
          { status: 403 }
        );
      }

      const targetItemId = String(body.item_id || '').trim();
      if (!targetItemId) {
        return NextResponse.json(
          { error: 'item_id alanı zorunludur. / item_id is required.' },
          { status: 400 }
        );
      }

      const { data: existingItem, error: fetchErr } = await supabaseAdmin
        .from('inventory_catalog')
        .select('*')
        .eq('item_id', targetItemId)
        .maybeSingle();

      if (fetchErr) {
        return NextResponse.json(
          { error: 'Katalog kaydı okunamadı: ' + fetchErr.message },
          { status: 500 }
        );
      }
      if (!existingItem) {
        return NextResponse.json(
          { error: 'Katalog kalemi bulunamadı. / Catalog item not found.' },
          { status: 404 }
        );
      }

      const existingTyped = existingItem as InventoryCatalogItem;
      const supplierUpdates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      const allowedSupplierStrings = [
        'supplier_name',
        'brand_model',
        'manufacturer_article',
        'product_url',
        'specification',
        'source_currency',
      ] as const;

      for (const field of allowedSupplierStrings) {
        if (field in body) {
          const val = body[field];
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            supplierUpdates[field] = String(val).trim();
          }
        }
      }

      const rawCurrency = String(
        supplierUpdates.source_currency ||
          existingTyped.source_currency ||
          'GBP'
      )
        .trim()
        .toUpperCase();
      supplierUpdates.source_currency = rawCurrency;

      const hasSourcePrice =
        body.source_unit_price !== undefined &&
        body.source_unit_price !== null &&
        String(body.source_unit_price).trim() !== '';
      const hasGbpPrice =
        body.base_cost_gbp !== undefined &&
        body.base_cost_gbp !== null &&
        String(body.base_cost_gbp).trim() !== '';
      const hasEurPrice =
        body.base_cost_eur !== undefined &&
        body.base_cost_eur !== null &&
        String(body.base_cost_eur).trim() !== '';

      if (hasSourcePrice || hasGbpPrice || hasEurPrice) {
        const sourcePrice = hasSourcePrice
          ? Math.max(0, Number(body.source_unit_price) || 0)
          : hasGbpPrice
            ? Math.max(0, Number(body.base_cost_gbp) || 0)
            : Math.max(0, Number(body.base_cost_eur) || 0);
        const nextGbp = hasGbpPrice
          ? Math.max(0, Number(body.base_cost_gbp) || 0)
          : hasSourcePrice
            ? convertCurrencyToGbp(
                sourcePrice,
                rawCurrency,
                FALLBACK_RATES_FROM_GBP
              )
            : convertCurrencyToGbp(
                Number(body.base_cost_eur) || 0,
                'EUR',
                FALLBACK_RATES_FROM_GBP
              );
        const nextEur = hasEurPrice && !hasGbpPrice && !hasSourcePrice
          ? Math.max(0, Number(body.base_cost_eur) || 0)
          : Number(
              convertCurrencyFromGbp(
                nextGbp,
                'EUR',
                FALLBACK_RATES_FROM_GBP
              ).toFixed(4)
            );
        const markup = Number(existingTyped.commercial_markup_pct ?? 15);
        supplierUpdates.source_unit_price = sourcePrice;
        supplierUpdates.base_cost_gbp = nextGbp;
        supplierUpdates.base_cost_eur = nextEur;
        supplierUpdates.valued_unit_price_gbp = Number(
          (nextGbp * (1 + markup / 100)).toFixed(4)
        );
        supplierUpdates.fx_rate_to_gbp =
          sourcePrice > 0 && nextGbp > 0
            ? Number((nextGbp / sourcePrice).toFixed(6))
            : 1;
        supplierUpdates.fx_source = 'ECB / Frankfurter Official Reference (v3.3.0)';
      }

      const { data: updatedItem, error: updErr } = await supabaseAdmin
        .from('inventory_catalog')
        .update(supplierUpdates)
        .eq('item_id', targetItemId)
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json(
          { error: 'Tedarikçi parametreleri güncellenemedi: ' + updErr.message },
          { status: 500 }
        );
      }

      const diffFields: Record<string, { from: unknown; to: unknown }> = {};
      const prevRec = existingItem as Record<string, unknown>;
      for (const [k, v] of Object.entries(supplierUpdates)) {
        if (k === 'updated_at') continue;
        if (!areValuesEqual(prevRec[k], v)) {
          diffFields[k] = { from: prevRec[k] ?? null, to: v ?? null };
        }
      }

      const auditDepotId = await resolveAuditDepotId(
        targetItemId,
        null,
        existingTyped.product_domain
      );
      await writeCatalogModificationAudit({
        depotId: auditDepotId,
        catalogItemId: targetItemId,
        actorName: session.fullName || session.email,
        unitCostEur: Number(
          (updatedItem as InventoryCatalogItem).base_cost_eur || 0
        ),
        markupPct: Number(existingTyped.commercial_markup_pct ?? 15),
        movementType: 'CATALOG_UPDATED',
        changedFields: {
          action: 'UPDATE_SUPPLIER_PARAMS',
          fields: diffFields,
        },
        notes: `Purchasing supplier parameters updated (${existingTyped.legacy_code || targetItemId})`,
      });

      return NextResponse.json({
        success: true,
        action: 'UPDATE_SUPPLIER_PARAMS',
        item: updatedItem,
      });
    }

    // Strictly enforce Tier 0, 1, or 2 authority (SYSTEM_ADMIN, EXECUTIVE, TECH_OFFICE_MANAGER, DEPOT_MANAGER)
    if (!TIER_0_TO_2_CATALOG_EDIT_ROLES.includes(effectiveRole)) {
      return NextResponse.json(
        {
          error:
            'Yetkisiz işlem (403): Katalog düzenleme yetkisi yalnızca Kademe 0–2 (Sistem Yöneticisi, Yönetim Kurulu, Teknik Ofis Müdürü, Depo Müdürü) rollerine aittir.',
        },
        { status: 403 }
      );
    }

    // Bulk Category Rename / Reassignment (Strictly Tier 0–2)
    const bulkAction = typeof body.action === 'string' ? body.action.trim() : '';
    if (
      bulkAction === 'RENAME_CATEGORY' ||
      bulkAction === 'REASSIGN_CATEGORY'
    ) {
      const sourceCategory = String(
        body.old_category || body.source_category || ''
      ).trim();
      const targetCategory = String(
        body.new_category || body.target_category || ''
      ).trim();

      if (!sourceCategory || !targetCategory) {
        return NextResponse.json(
          {
            error:
              'Kaynak ve hedef kategori adları zorunludur. / Source and target category names are required.',
          },
          { status: 400 }
        );
      }

      if (sourceCategory === targetCategory) {
        return NextResponse.json({
          success: true,
          action: bulkAction,
          source_category: sourceCategory,
          target_category: targetCategory,
          updated_count: 0,
        });
      }

      const { data: updatedRows, error: catErr } = await supabaseAdmin
        .from('inventory_catalog')
        .update({ category: targetCategory })
        .eq('category', sourceCategory)
        .select('item_id');

      if (catErr) {
        return NextResponse.json(
          {
            error: 'Kategori güncellenemedi: ' + catErr.message,
          },
          { status: 500 }
        );
      }

      const updatedCount = Array.isArray(updatedRows) ? updatedRows.length : 0;

      try {
        await supabaseAdmin.from('user_audit_logs').insert([
          {
            actor_user_id: session.userId,
            target_user_id: session.userId,
            action_type: bulkAction,
            changes_payload: {
              actor_email: session.email,
              actor_role: effectiveRole,
              source_category: sourceCategory,
              target_category: targetCategory,
              updated_count: updatedCount,
            },
          },
        ]);
      } catch {
        // Non-fatal audit fallback
      }

      return NextResponse.json({
        success: true,
        action: bulkAction,
        source_category: sourceCategory,
        target_category: targetCategory,
        updated_count: updatedCount,
      });
    }

    // Check direct stock-on-hand adjustment authorization strictly against CAN_ADJUST_OR_DELETE_CATALOG_ROLES
    const hasStockAdjustmentParam =
      body.new_quantity_on_hand !== undefined &&
      body.new_quantity_on_hand !== null &&
      String(body.new_quantity_on_hand).trim() !== '';

    let parsedNewQtyOnHand: number | null = null;
    if (hasStockAdjustmentParam) {
      if (!CAN_ADJUST_OR_DELETE_CATALOG_ROLES.includes(effectiveRole)) {
        return NextResponse.json(
          {
            error:
              'Yetkisiz işlem (403): Doğrudan stok miktarı düzeltme yetkisi yalnızca Sistem Yöneticisi, Üst Yönetim ve Depo Müdürü rollerine aittir. / Forbidden (403): Only System Admin, Executive, and Depot Manager can adjust stock on hand.',
            error_tr:
              'Yetkisiz işlem (403): Doğrudan stok miktarı düzeltme yetkisi yalnızca Sistem Yöneticisi, Üst Yönetim ve Depo Müdürü rollerine aittir.',
            error_en:
              'Forbidden (403): Only System Admin, Executive, and Depot Manager can adjust stock on hand.',
          },
          { status: 403 }
        );
      }

      const candidateQty = Number(body.new_quantity_on_hand);
      if (!Number.isFinite(candidateQty) || candidateQty < 0) {
        return NextResponse.json(
          {
            error:
              'Geçersiz stok miktarı: Mevcut stok 0 veya pozitif geçerli bir sayı olmalıdır. / Invalid quantity_on_hand: must be a finite number >= 0.',
            error_tr:
              'Geçersiz stok miktarı: Mevcut stok 0 veya pozitif geçerli bir sayı olmalıdır.',
            error_en:
              'Invalid quantity_on_hand: must be a finite number >= 0.',
          },
          { status: 400 }
        );
      }
      parsedNewQtyOnHand = candidateQty;
    }

    const itemId = String(body.item_id || '').trim();
    if (!itemId) {
      return NextResponse.json(
        { error: 'item_id alanı zorunludur.' },
        { status: 400 }
      );
    }

    const { data: existingItem } = await supabaseAdmin
      .from('inventory_catalog')
      .select('*')
      .eq('item_id', itemId)
      .maybeSingle();

    const catalogUpdates: Record<string, unknown> = {};
    const stringFields = [
      'legacy_code',
      'item_name_tr',
      'item_name_en',
      'specification',
      'category',
      'subcategory',
      'unit_of_measure',
      'barcode_ean',
      'packaging_unit_type',
      'product_domain',
      'supplier_name',
      'brand_model',
      'manufacturer_article',
      'source_currency',
      'product_url',
      'lifecycle_status',
      'record_status',
      'review_status',
    ] as const;

    for (const field of stringFields) {
      if (field in body) {
        const val = body[field];
        catalogUpdates[field] =
          val === null || val === undefined || String(val).trim() === ''
            ? null
            : String(val).trim();
      }
    }

    // Ensure required non-null strings stay valid if provided
    if ('item_name_tr' in catalogUpdates && !catalogUpdates.item_name_tr) {
      return NextResponse.json(
        { error: 'Malzeme adı (TR) boş bırakılamaz.' },
        { status: 400 }
      );
    }

    const numericFields = [
      'base_cost_eur',
      'base_cost_gbp',
      'valued_unit_price_gbp',
      'fx_rate_to_gbp',
      'source_unit_price',
      'commercial_markup_pct',
      'set_piece_count',
      'consumption_rate',
    ] as const;

    for (const field of numericFields) {
      if (field in body) {
        const val = body[field];
        catalogUpdates[field] =
          val === null || val === undefined || val === ''
            ? null
            : Number(val);
      }
    }

    if (typeof body.fx_source === 'string' && body.fx_source.trim()) {
      catalogUpdates.fx_source = body.fx_source.trim();
    }

    // Keep base_cost_gbp, valued_unit_price_gbp, and legacy base_cost_eur synchronized on PATCH
    const existingRec = existingItem as Record<string, unknown> | null;
    const effectiveMarkup = Number(
      catalogUpdates.commercial_markup_pct ??
        existingRec?.commercial_markup_pct ??
        30
    );
    if (
      'base_cost_gbp' in catalogUpdates &&
      catalogUpdates.base_cost_gbp !== null
    ) {
      const nextGbp = Math.max(0, Number(catalogUpdates.base_cost_gbp) || 0);
      catalogUpdates.base_cost_gbp = nextGbp;
      catalogUpdates.valued_unit_price_gbp = Number(
        (nextGbp * (1 + effectiveMarkup / 100)).toFixed(4)
      );
      if (!('base_cost_eur' in catalogUpdates)) {
        catalogUpdates.base_cost_eur = Number(
          convertCurrencyFromGbp(
            nextGbp,
            'EUR',
            FALLBACK_RATES_FROM_GBP
          ).toFixed(4)
        );
      }
    } else if (
      'base_cost_eur' in catalogUpdates &&
      catalogUpdates.base_cost_eur !== null
    ) {
      const nextEur = Math.max(0, Number(catalogUpdates.base_cost_eur) || 0);
      const derivedGbp = convertCurrencyToGbp(
        nextEur,
        'EUR',
        FALLBACK_RATES_FROM_GBP
      );
      catalogUpdates.base_cost_gbp = derivedGbp;
      catalogUpdates.valued_unit_price_gbp = Number(
        (derivedGbp * (1 + effectiveMarkup / 100)).toFixed(4)
      );
    } else if (
      'commercial_markup_pct' in catalogUpdates &&
      existingRec?.base_cost_gbp !== null &&
      existingRec?.base_cost_gbp !== undefined
    ) {
      const currentGbp = Math.max(0, Number(existingRec.base_cost_gbp) || 0);
      catalogUpdates.valued_unit_price_gbp = Number(
        (currentGbp * (1 + effectiveMarkup / 100)).toFixed(4)
      );
    }

    if ('is_trackable_asset' in body) {
      catalogUpdates.is_trackable_asset = Boolean(body.is_trackable_asset);
    }

    if (
      'attributes' in body &&
      (body.attributes === null || typeof body.attributes === 'object')
    ) {
      catalogUpdates.attributes = body.attributes;
    }

    let { data: updatedItem, error: updateError } = await supabaseAdmin
      .from('inventory_catalog')
      .update(catalogUpdates)
      .eq('item_id', itemId)
      .select('*')
      .single();

    if (updateError && updateError.message.includes('base_cost_gbp')) {
      const legacyUpdates = { ...catalogUpdates };
      delete legacyUpdates.base_cost_gbp;
      delete legacyUpdates.valued_unit_price_gbp;
      delete legacyUpdates.fx_rate_to_gbp;
      delete legacyUpdates.fx_source;
      const retry = await supabaseAdmin
        .from('inventory_catalog')
        .update(legacyUpdates)
        .eq('item_id', itemId)
        .select('*')
        .single();
      updatedItem = retry.data;
      updateError = retry.error;
    }

    if (updateError) {
      return NextResponse.json(
        { error: 'Katalog güncellenemedi: ' + updateError.message },
        { status: 500 }
      );
    }

    const diffFields: Record<string, { from: unknown; to: unknown }> = {};
    if (existingItem && typeof existingItem === 'object') {
      const prevRecord = existingItem as Record<string, unknown>;
      for (const [key, nextVal] of Object.entries(catalogUpdates)) {
        const prevVal = prevRecord[key];
        if (!areValuesEqual(prevVal, nextVal)) {
          diffFields[key] = { from: prevVal ?? null, to: nextVal ?? null };
        }
      }
    }

    const typedUpdated = updatedItem as InventoryCatalogItem;
    const actorDisplay = session.fullName || session.email;
    const nowIso = new Date().toISOString();

    let updatedBalance = null;
    let existingBalanceRow: Record<string, unknown> | null = null;

    if (body.balance_id) {
      const { data: balById } = await supabaseAdmin
        .from('depot_stock_balances')
        .select('*')
        .eq('balance_id', String(body.balance_id))
        .maybeSingle();
      existingBalanceRow = (balById as Record<string, unknown> | null) || null;
    } else if (parsedNewQtyOnHand !== null) {
      const fallbackDepotId = deriveTargetDepotId(
        body.depot_id,
        null,
        typedUpdated.product_domain
      );
      const { data: balByItem } = await supabaseAdmin
        .from('depot_stock_balances')
        .select('*')
        .eq('catalog_item_id', itemId)
        .eq('depot_id', fallbackDepotId)
        .maybeSingle();
      existingBalanceRow =
        (balByItem as Record<string, unknown> | null) || null;
    }

    const balanceUpdates: Record<string, unknown> = {};
    if (body.min_stock_threshold !== undefined) {
      balanceUpdates.min_stock_threshold = Math.max(
        0,
        Number(body.min_stock_threshold) || 0
      );
    }
    if (body.depot_id && String(body.depot_id).trim()) {
      balanceUpdates.depot_id = String(body.depot_id).trim();
    }

    let stockAdjustmentDelta = 0;
    let stockAdjustmentOldQty = Number(
      existingBalanceRow?.quantity_on_hand ?? 0
    );
    const adjustmentReason = body.adjustment_reason
      ? String(body.adjustment_reason).trim()
      : '';

    if (parsedNewQtyOnHand !== null) {
      stockAdjustmentOldQty = Number(existingBalanceRow?.quantity_on_hand ?? 0);
      stockAdjustmentDelta = Number(
        (parsedNewQtyOnHand - stockAdjustmentOldQty).toFixed(4)
      );
      if (stockAdjustmentDelta !== 0) {
        balanceUpdates.quantity_on_hand = parsedNewQtyOnHand;
        balanceUpdates.last_scanned_at = nowIso;
      }
    }

    if (Object.keys(balanceUpdates).length > 0) {
      if (existingBalanceRow?.balance_id) {
        const { data: bData, error: bUpdateErr } = await supabaseAdmin
          .from('depot_stock_balances')
          .update(balanceUpdates)
          .eq('balance_id', String(existingBalanceRow.balance_id))
          .select('*')
          .single();

        if (bUpdateErr) {
          return NextResponse.json(
            { error: 'Stok bakiyesi güncellenemedi: ' + bUpdateErr.message },
            { status: 500 }
          );
        }

        if (bData) {
          updatedBalance = { ...bData, catalog_item: updatedItem };
          for (const [key, nextVal] of Object.entries(balanceUpdates)) {
            if (key === 'last_scanned_at') continue;
            const prevVal = existingBalanceRow[key];
            if (!areValuesEqual(prevVal, nextVal)) {
              diffFields[key] = { from: prevVal ?? null, to: nextVal ?? null };
            }
          }
        }
      } else if (parsedNewQtyOnHand !== null && stockAdjustmentDelta !== 0) {
        const insertDepotId = deriveTargetDepotId(
          body.depot_id,
          null,
          typedUpdated.product_domain
        );
        const { data: bInserted, error: bInsertErr } = await supabaseAdmin
          .from('depot_stock_balances')
          .insert([
            {
              balance_id: crypto.randomUUID(),
              depot_id: insertDepotId,
              catalog_item_id: itemId,
              quantity_on_hand: parsedNewQtyOnHand,
              quantity_reserved: 0,
              min_stock_threshold: Math.max(
                0,
                Number(body.min_stock_threshold ?? 5)
              ),
              last_scanned_at: nowIso,
            },
          ])
          .select('*')
          .single();

        if (bInsertErr) {
          return NextResponse.json(
            { error: 'Stok bakiyesi oluşturulamadı: ' + bInsertErr.message },
            { status: 500 }
          );
        }
        if (bInserted) {
          updatedBalance = { ...bInserted, catalog_item: updatedItem };
          diffFields.quantity_on_hand = {
            from: stockAdjustmentOldQty,
            to: parsedNewQtyOnHand,
          };
        }
      }
    }

    const auditDepotId = await resolveAuditDepotId(
      itemId,
      (updatedBalance?.depot_id as string | undefined) ||
        (body.depot_id as string | undefined),
      typedUpdated.product_domain
    );

    if (parsedNewQtyOnHand !== null && stockAdjustmentDelta !== 0) {
      const baseCost = Math.max(0, Number(typedUpdated.base_cost_eur || 0));
      const markup = Number(typedUpdated.commercial_markup_pct ?? 15);
      const valuedCost = Number((baseCost * (1 + markup / 100)).toFixed(2));
      const adjustmentNote =
        adjustmentReason || 'Migration / Cycle-count stock adjustment';

      // IMPORTANT: quantity >= 0 satisfies depot_transactions_quantity_check; signed delta stored in changed_fields.
      const { error: adjErr } = await supabaseAdmin
        .from('depot_transactions')
        .insert([
          {
            transaction_id: crypto.randomUUID(),
            transaction_code: generateTransactionCode('MOV'),
            depot_id: auditDepotId,
            catalog_item_id: itemId,
            movement_type: 'STOCK_ADJUSTMENT',
            quantity: Math.abs(stockAdjustmentDelta),
            unit_cost_eur: baseCost,
            final_valued_cost_eur: valuedCost,
            delivery_confirmed: true,
            confirmed_at: nowIso,
            created_at: nowIso,
            actor_name: actorDisplay,
            changed_fields: {
              action: 'STOCK_ADJUSTMENT',
              fields: {
                quantity_on_hand: {
                  from: stockAdjustmentOldQty,
                  to: parsedNewQtyOnHand,
                },
                quantity_delta: stockAdjustmentDelta,
                ...(adjustmentReason ? { reason: adjustmentReason } : {}),
              },
            },
            notes: adjustmentNote,
          },
        ]);

      if (adjErr) {
        console.error('[STOCK ADJUSTMENT AUDIT ERROR]', adjErr.message);
      }
    }

    const nonStockChangedKeys = Object.keys(diffFields).filter(
      (k) => k !== 'quantity_on_hand'
    );
    if (nonStockChangedKeys.length > 0 || stockAdjustmentDelta === 0) {
      await writeCatalogModificationAudit({
        depotId: auditDepotId,
        catalogItemId: itemId,
        actorName: actorDisplay,
        unitCostEur: Number(typedUpdated.base_cost_eur || 0),
        markupPct: Number(typedUpdated.commercial_markup_pct ?? 15),
        movementType: 'CATALOG_UPDATED',
        changedFields: {
          action:
            nonStockChangedKeys.length > 0
              ? 'CATALOG_UPDATED'
              : 'CATALOG_VERIFIED',
          fields: diffFields,
        },
        notes:
          nonStockChangedKeys.length > 0
            ? `Updated catalog fields: ${nonStockChangedKeys.join(', ')}`
            : `Catalog record saved (${typedUpdated.legacy_code || itemId})`,
        createdAt: nowIso,
      });
    }

    return NextResponse.json({
      success: true,
      item: updatedItem,
      balance: updatedBalance,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          error: 'Oturum doğrulanamadı. / Authentication required.',
          error_en: 'Authentication required.',
          error_tr: 'Oturum doğrulanamadı.',
        },
        { status: 401 }
      );
    }

    let bodyData: { item_id?: string; actor_role?: RoleTier; reason?: string } =
      {};
    try {
      const text = await request.text();
      if (text.trim()) {
        bodyData = JSON.parse(text) as {
          item_id?: string;
          actor_role?: RoleTier;
          reason?: string;
        };
      }
    } catch {
      bodyData = {};
    }

    const effectiveRole = resolveEffectiveCallerRole(
      session.role,
      bodyData.actor_role
    );

    if (!CAN_ADJUST_OR_DELETE_CATALOG_ROLES.includes(effectiveRole)) {
      return NextResponse.json(
        {
          error:
            'Yetkisiz işlem (403): Katalog öğesi silme yetkisi yalnızca Sistem Yöneticisi, Üst Yönetim ve Depo Müdürü rollerine aittir. / Forbidden (403): Only System Admin, Executive, and Depot Manager can delete catalog items.',
          error_tr:
            'Yetkisiz işlem (403): Katalog öğesi silme yetkisi yalnızca Sistem Yöneticisi, Üst Yönetim ve Depo Müdürü rollerine aittir.',
          error_en:
            'Forbidden (403): Only System Admin, Executive, and Depot Manager can delete catalog items.',
        },
        { status: 403 }
      );
    }

    const itemId = (
      request.nextUrl.searchParams.get('item_id') ||
      bodyData.item_id ||
      ''
    ).trim();

    if (!itemId) {
      return NextResponse.json(
        {
          error: 'item_id zorunludur. / item_id is required.',
          error_tr: 'item_id alanı zorunludur.',
          error_en: 'item_id is required.',
        },
        { status: 400 }
      );
    }

    const reason = (
      (typeof bodyData.reason === 'string' ? bodyData.reason : '') ||
      request.nextUrl.searchParams.get('reason') ||
      ''
    ).trim();

    if (reason.length < 3) {
      return NextResponse.json(
        {
          error:
            'Kalıcı silme işlemi için en az 3 karakterlik bir silme nedeni girilmelidir. / A deletion reason (at least 3 characters) is required.',
          error_tr:
            'Kalıcı silme işlemi için en az 3 karakterlik bir silme nedeni girilmelidir.',
          error_en:
            'A deletion reason (at least 3 characters) is required.',
        },
        { status: 400 }
      );
    }

    const { data: existingItem, error: fetchErr } = await supabaseAdmin
      .from('inventory_catalog')
      .select(
        'item_id, legacy_code, barcode_ean, item_name_tr, item_name_en, category, unit_of_measure, product_domain, base_cost_eur, commercial_markup_pct'
      )
      .eq('item_id', itemId)
      .maybeSingle();

    if (fetchErr || !existingItem) {
      return NextResponse.json(
        {
          error: 'Katalog öğesi bulunamadı. / Catalog item not found.',
          error_tr: 'Katalog öğesi bulunamadı.',
          error_en: 'Catalog item not found.',
        },
        { status: 404 }
      );
    }

    const [balancesRes, txRes, reqRes, assetRes, mediaRes] = await Promise.all([
      supabaseAdmin
        .from('depot_stock_balances')
        .select('balance_id, depot_id, quantity_on_hand, quantity_reserved')
        .eq('catalog_item_id', itemId),
      supabaseAdmin
        .from('depot_transactions')
        .select('transaction_id, depot_id, receipt_document_url')
        .eq('catalog_item_id', itemId),
      supabaseAdmin
        .from('purchase_requisitions')
        .select('id', { count: 'exact', head: true })
        .eq('catalog_item_id', itemId),
      supabaseAdmin
        .from('asset_register')
        .select('asset_id', { count: 'exact', head: true })
        .eq('catalog_item_id', itemId),
      supabaseAdmin
        .from('inventory_item_media')
        .select('storage_path')
        .eq('catalog_item_id', itemId),
    ]);

    const activeBalances = (balancesRes.data || []) as {
      balance_id: string;
      depot_id?: string | null;
      quantity_on_hand: number | null;
      quantity_reserved: number | null;
    }[];

    const hasReservedStock = activeBalances.some(
      (b) => Number(b.quantity_reserved || 0) > 0
    );
    const reqCount = reqRes.count ?? 0;
    const assetCount = assetRes.count ?? 0;

    // Active Order Protection: block hard-delete if reserved stock, requisitions, or serialized assets exist
    if (hasReservedStock || reqCount > 0 || assetCount > 0) {
      return NextResponse.json(
        {
          error:
            'Rezerve stoğu, satın alma talebi veya demirbaş kaydı bulunan öğeler ilişkisel bütünlüğü korumak için silinemez. / Items with reserved stock, linked purchase requisitions, or serialized assets cannot be deleted.',
          error_tr:
            'Rezerve stoğu, satın alma talebi veya demirbaş kaydı bulunan öğeler ilişkisel bütünlüğü korumak için silinemez.',
          error_en:
            'Items with reserved stock, linked purchase requisitions, or serialized assets cannot be deleted.',
        },
        { status: 409 }
      );
    }

    const txRows = (txRes.data || []) as {
      transaction_id: string;
      depot_id?: string | null;
      receipt_document_url?: string | null;
    }[];
    const mediaRows = (mediaRes.data || []) as { storage_path?: string | null }[];
    const primaryDepotId =
      activeBalances.find((b) => b.depot_id)?.depot_id ||
      txRows.find((t) => t.depot_id)?.depot_id ||
      deriveTargetDepotId(null, 'PRJ-02', existingItem.product_domain);

    const purgedOnHandQty = Number(
      activeBalances
        .reduce((sum, b) => sum + Number(b.quantity_on_hand || 0), 0)
        .toFixed(4)
    );
    const purgedTransactionCount = txRows.length;
    const purgedMediaCount = mediaRows.length;

    // 1. Preserve independent audit snapshot in public.user_audit_logs BEFORE purging child records
    const auditPayload = {
      actor_email: session.email,
      actor_role: effectiveRole,
      target_resource: itemId,
      item_id: itemId,
      legacy_code: existingItem.legacy_code,
      barcode_ean: existingItem.barcode_ean,
      item_name_tr: existingItem.item_name_tr,
      item_name_en: existingItem.item_name_en,
      category: existingItem.category,
      purged_on_hand_qty: purgedOnHandQty,
      purged_transaction_count: purgedTransactionCount,
      purged_media_count: purgedMediaCount,
      reason,
    };

    try {
      const { error: primaryAuditErr } = await supabaseAdmin
        .from('user_audit_logs')
        .insert([
          {
            actor_user_id: session.userId,
            target_user_id: session.userId,
            action_type: 'CATALOG_ITEM_HARD_DELETED',
            changes_payload: auditPayload,
          },
        ]);

      if (primaryAuditErr) {
        const { error: fallbackAuditErr } = await supabaseAdmin
          .from('user_audit_logs')
          .insert([
            {
              actor_id: session.userId,
              target_id: session.userId,
              action: 'CATALOG_ITEM_HARD_DELETED',
              details: auditPayload,
            },
          ]);

        if (fallbackAuditErr) {
          console.error('[CATALOG_DELETE_AUDIT_FALLBACK]', {
            primaryError: primaryAuditErr.message,
            fallbackError: fallbackAuditErr.message,
            snapshot: auditPayload,
          });
        }
      }
    } catch (auditException: unknown) {
      console.error('[CATALOG_DELETE_AUDIT_FALLBACK]', {
        exception:
          auditException instanceof Error
            ? auditException.message
            : String(auditException),
        snapshot: auditPayload,
      });
    }

    // 2. Remove associated Storage files (SKU media + opening stock receipt files) & media metadata rows
    const storagePaths = new Set<string>();
    mediaRows.forEach((m) => {
      const p = typeof m.storage_path === 'string' ? m.storage_path.trim() : '';
      if (p && !p.startsWith('http://') && !p.startsWith('https://')) {
        storagePaths.add(p);
      }
    });
    txRows.forEach((tx) => {
      const rawUrl =
        typeof tx.receipt_document_url === 'string'
          ? tx.receipt_document_url.trim()
          : '';
      const marker = `/object/public/${MEDIA_STORAGE_BUCKET}/`;
      const idx = rawUrl.indexOf(marker);
      if (idx !== -1) {
        const extracted = decodeURIComponent(
          rawUrl.slice(idx + marker.length).split('?')[0]
        );
        if (extracted) storagePaths.add(extracted);
      }
    });

    if (storagePaths.size > 0) {
      await supabaseAdmin.storage
        .from(MEDIA_STORAGE_BUCKET)
        .remove(Array.from(storagePaths));
    }

    await supabaseAdmin
      .from('inventory_item_media')
      .delete()
      .eq('catalog_item_id', itemId);

    // 3. Delete all stock balances for this catalog item
    await supabaseAdmin
      .from('depot_stock_balances')
      .delete()
      .eq('catalog_item_id', itemId);

    // 4. Delete all depot transactions for this catalog item (audit snapshot already preserved above)
    await supabaseAdmin
      .from('depot_transactions')
      .delete()
      .eq('catalog_item_id', itemId);

    // 5. Delete the catalog record itself
    const { error: deleteCatalogErr } = await supabaseAdmin
      .from('inventory_catalog')
      .delete()
      .eq('item_id', itemId);

    if (deleteCatalogErr) {
      return NextResponse.json(
        {
          error:
            'Katalog öğesi silinemedi: ' + deleteCatalogErr.message,
          error_tr: 'Katalog öğesi silinemedi: ' + deleteCatalogErr.message,
          error_en: 'Failed to delete catalog item: ' + deleteCatalogErr.message,
        },
        { status: 500 }
      );
    }

    // 6. Insert standalone ledger-visible CATALOG_DELETED entry in public.depot_transactions (catalog_item_id: null)
    const nowIso = new Date().toISOString();
    const actorDisplay = session.fullName || session.email;
    const baseCost = Math.max(0, Number(existingItem.base_cost_eur || 0));
    const markup = Number(existingItem.commercial_markup_pct ?? 15);
    const valuedCost = Number((baseCost * (1 + markup / 100)).toFixed(2));

    const deletedLedgerPayload = {
      transaction_id: crypto.randomUUID(),
      transaction_code: generateTransactionCode('DEL'),
      depot_id: primaryDepotId,
      catalog_item_id: null,
      movement_type: 'CATALOG_DELETED',
      quantity: 0,
      unit_cost_eur: baseCost,
      final_valued_cost_eur: valuedCost,
      delivery_confirmed: true,
      confirmed_at: nowIso,
      created_at: nowIso,
      actor_name: actorDisplay,
      notes: reason,
      changed_fields: {
        action: 'CATALOG_DELETED',
        item_snapshot: {
          item_id: existingItem.item_id,
          legacy_code: existingItem.legacy_code,
          barcode_ean: existingItem.barcode_ean,
          item_name_tr: existingItem.item_name_tr,
          item_name_en: existingItem.item_name_en,
          category: existingItem.category,
          unit_of_measure: existingItem.unit_of_measure,
        },
        purged_on_hand_qty: purgedOnHandQty,
        purged_transaction_count: purgedTransactionCount,
        purged_media_count: purgedMediaCount,
        reason,
      },
    };

    const { data: deletedLedgerRow, error: delLedgerErr } = await supabaseAdmin
      .from('depot_transactions')
      .insert([deletedLedgerPayload])
      .select('*')
      .maybeSingle();

    if (delLedgerErr) {
      console.error('[CATALOG_DELETED_LEDGER_INSERT_ERROR]', {
        error: delLedgerErr.message,
        payload: deletedLedgerPayload,
      });
    }

    return NextResponse.json({
      success: true,
      item_id: itemId,
      purged_transactions: purgedTransactionCount,
      purged_stock: purgedOnHandQty,
      ledger_recorded: !delLedgerErr,
      transaction: deletedLedgerRow || null,
      message:
        'Katalog öğesi, stok bakiyesi ve hareket geçmişi silinerek İzleme Defterine CATALOG_DELETED kaydı işlendi. / Catalog item, stock balances, and prior movements purged and logged as CATALOG_DELETED in Monitoring.',
      message_tr:
        'Katalog öğesi kalıcı olarak silindi ve İzleme Defterine CATALOG_DELETED kaydı işlendi.',
      message_en:
        'Catalog item permanently deleted and logged as CATALOG_DELETED in Monitoring.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
