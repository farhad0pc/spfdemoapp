import {
  DepotStockBalance,
  DepotTransaction,
  AssetRegisterItem,
  DepotLocation,
  InventoryCatalogItem,
  PortfolioBuilding,
  PortfolioProject,
  PurchaseRequisition,
} from '@/types/requisition';
import {
  getItemComplianceIssues,
  getComplianceIssueLabel,
} from '@/components/ItemDetailsModal';
import { DICTIONARY } from '@/lib/i18n';
import {
  DisplayCurrency,
  FALLBACK_RATES_FROM_GBP,
  convertCurrencyFromGbp,
  convertCurrencyToGbp,
  resolveItemUnitCostGbp,
  resolveItemValuedPriceGbp,
} from '@/lib/fxRates';

export interface CsvExportOptions {
  lang: 'tr' | 'en';
  canViewFinancials: boolean;
  depotLocations?: DepotLocation[];
  scopeSlug?: string;
  displayCurrency?: DisplayCurrency;
  rates?: Record<DisplayCurrency, number>;
}

/**
 * Safely reads optional extended columns that may be returned by Supabase SELECT *
 * without requiring redundant type assertions at every call site.
 */
function getExtraField(
  record: object | null | undefined,
  key: string
): unknown {
  if (!record || typeof record !== 'object') return undefined;
  return (record as Record<string, unknown>)[key];
}

/**
 * RFC-4180 CSV cell serializer with Excel formula-injection protection.
 * - Preserves pure numeric values (including negative numbers) as unprefixed numbers.
 * - Neutralizes non-numeric strings starting with =, +, -, @, \t, or \r by prefixing `'`.
 * - Escapes embedded quotes (" -> "") and wraps cells containing commas, quotes, or newlines.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  let str: string;
  if (value instanceof Date) {
    str = value.toISOString();
  } else if (typeof value === 'object') {
    try {
      str = JSON.stringify(value);
    } catch {
      str = String(value);
    }
  } else {
    str = String(value);
  }

  // Neutralize Excel CSV formula injection on non-numeric strings
  const trimmed = str.trim();
  const isPureNumber = /^-?\d+(\.\d+)?$/.test(trimmed);
  if (!isPureNumber && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * Builds a clean, descriptive CSV filename incorporating active tab, filter scope, and YYYY-MM-DD date.
 */
export function buildExportFilename(
  tabSlug: 'balances' | 'movements' | 'assets',
  scopeSlug = 'all'
): string {
  const cleanScope =
    scopeSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'all';
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `caesar-depot-${tabSlug}-${cleanScope}-${yyyy}-${mm}-${dd}.csv`;
}

/**
 * Prepends UTF-8 BOM (\uFEFF) so Microsoft Excel renders Turkish diacritics cleanly,
 * triggers an immediate browser file download, and revokes the object URL.
 */
export function triggerCsvDownload(csvContent: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const blob = new Blob(['\uFEFF' + csvContent], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function serializeCsvMatrix(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) =>
    row.map((cell) => escapeCsvCell(cell)).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n');
}

function formatAttributeSummary(
  attrs: Record<string, unknown> | null | undefined
): string {
  if (!attrs || typeof attrs !== 'object') return '';
  return Object.entries(attrs)
    .filter(
      ([, val]) =>
        val !== null && val !== undefined && String(val).trim() !== ''
    )
    .map(
      ([k, val]) =>
        `${k}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`
    )
    .join('; ');
}

function formatChangedFieldsSummary(
  changedFields: Record<string, unknown> | null | undefined
): string {
  if (!changedFields || typeof changedFields !== 'object') return '';
  const action =
    typeof changedFields.action === 'string' ? changedFields.action : '';
  const rawFields = changedFields.fields;
  if (rawFields && typeof rawFields === 'object' && !Array.isArray(rawFields)) {
    const entries = Object.entries(rawFields as Record<string, unknown>).map(
      ([key, val]) => {
        if (
          val &&
          typeof val === 'object' &&
          'from' in (val as Record<string, unknown>) &&
          'to' in (val as Record<string, unknown>)
        ) {
          const pair = val as { from: unknown; to: unknown };
          return `${key}: ${String(pair.from ?? '—')} -> ${String(
            pair.to ?? '—'
          )}`;
        }
        return `${key}: ${
          typeof val === 'object' ? JSON.stringify(val) : String(val ?? '—')
        }`;
      }
    );
    const joined = entries.join('; ');
    return action ? (joined ? `${action} (${joined})` : action) : joined;
  }

  const rawSnapshot = changedFields.item_snapshot;
  if (rawSnapshot && typeof rawSnapshot === 'object') {
    const snap = rawSnapshot as Record<string, unknown>;
    const parts: string[] = [];
    if (snap.legacy_code) parts.push(`SKU: ${String(snap.legacy_code)}`);
    if (snap.item_name_tr) parts.push(`Name: ${String(snap.item_name_tr)}`);
    if (typeof changedFields.purged_on_hand_qty === 'number') {
      parts.push(`purged_qty: ${changedFields.purged_on_hand_qty}`);
    }
    if (typeof changedFields.purged_transaction_count === 'number') {
      parts.push(`purged_tx: ${changedFields.purged_transaction_count}`);
    }
    if (typeof changedFields.reason === 'string' && changedFields.reason) {
      parts.push(`reason: ${changedFields.reason}`);
    }
    const joined = parts.join('; ');
    return action ? (joined ? `${action} (${joined})` : action) : joined;
  }

  return formatAttributeSummary(changedFields);
}

/**
 * Exports Live Stock Balances (Tab 1) with full relational catalog + depot schema,
 * computed compliance status, optional Tier 0-2 financial columns, and dynamic attr_* columns.
 */
export function exportDepotBalancesCsv(
  rows: DepotStockBalance[],
  options: CsvExportOptions
): void {
  const {
    lang,
    canViewFinancials,
    depotLocations = [],
    scopeSlug = 'all',
    displayCurrency = 'GBP',
    rates = FALLBACK_RATES_FROM_GBP,
  } = options;
  const complianceOkLabel = DICTIONARY[lang].depot.complianceOk;

  const depotMap = new Map<string, DepotLocation>();
  depotLocations.forEach((d) => depotMap.set(d.depot_id, d));

  // Collect all unique custom attribute keys across the exported rows
  const dynamicAttrKeySet = new Set<string>();
  rows.forEach((b) => {
    const attrs = b.catalog_item?.attributes;
    if (attrs && typeof attrs === 'object') {
      Object.keys(attrs).forEach((k) => {
        if (k.trim()) dynamicAttrKeySet.add(k);
      });
    }
  });
  const dynamicAttrKeys = Array.from(dynamicAttrKeySet).sort((a, b) =>
    a.localeCompare(b, 'en')
  );

  const headers: string[] = [
    // Identity & Classification
    'item_id',
    'barcode_ean',
    'legacy_code',
    'manufacturer_article',
    'item_name_tr',
    'item_name_en',
    'product_domain',
    'category',
    'subcategory',
    'resource_type_code',
    'parent_item_id',
    'is_trackable_asset',
    // Depot & Live Stock Metrics
    'depot_id',
    'depot_name',
    'project_id',
    'unit_of_measure',
    'packaging_unit_type',
    'set_piece_count',
    'quantity_on_hand',
    'quantity_reserved',
    'quantity_available',
    'min_stock_threshold',
  ];

  if (canViewFinancials) {
    headers.push(
      'base_cost_gbp',
      'valued_unit_price_gbp',
      'total_stock_value_gbp',
      'base_cost_eur',
      'commercial_markup_pct',
      'valued_unit_price_eur',
      'total_stock_value_eur',
      'source_unit_price',
      'source_currency',
      'fx_rate_to_gbp',
      'fx_source',
      'display_currency',
      'display_total_value',
      'price_basis',
      'price_region',
      'price_source',
      'price_as_of_date'
    );
  }

  headers.push(
    // Engineering Consumption Coefficients
    'consumption_rate',
    'consumption_metric',
    'consumption_basis',
    'consumption_source',
    'consumption_as_of_date',
    // Supplier, Media & Lifecycle Governance
    'supplier_name',
    'brand_model',
    'product_url',
    'primary_image_url',
    'record_status',
    'review_status',
    'lifecycle_status',
    'compliance_status',
    'last_scanned_at',
    // Specifications, Notes & Flattened Attributes
    'specification',
    'notes',
    'custom_attributes_summary',
    ...dynamicAttrKeys.map((k) => `attr_${k}`)
  );

  const matrix: unknown[][] = rows.map((b) => {
    const item: InventoryCatalogItem | undefined = b.catalog_item;
    const depot = depotMap.get(b.depot_id);
    const qtyOnHand = Number(b.quantity_on_hand || 0);
    const qtyReserved = Number(b.quantity_reserved || 0);
    const qtyAvailable = Number((qtyOnHand - qtyReserved).toFixed(4));

    const baseCostGbp = resolveItemUnitCostGbp(item, rates);
    const markupPct = Number(item?.commercial_markup_pct ?? 15);
    const valuedUnitPriceGbp = resolveItemValuedPriceGbp(item, rates);
    const totalStockValueGbp = Number((qtyOnHand * valuedUnitPriceGbp).toFixed(2));
    const baseCostEur = Number(
      convertCurrencyFromGbp(baseCostGbp, 'EUR', rates).toFixed(2)
    );
    const valuedUnitPriceEur = Number(
      convertCurrencyFromGbp(valuedUnitPriceGbp, 'EUR', rates).toFixed(2)
    );
    const totalStockValueEur = Number(
      (qtyOnHand * valuedUnitPriceEur).toFixed(2)
    );
    const displayValuedUnit = convertCurrencyFromGbp(
      valuedUnitPriceGbp,
      displayCurrency,
      rates
    );
    const displayTotalValue = Number(
      (qtyOnHand * displayValuedUnit).toFixed(2)
    );
    const itemFxRate =
      item?.fx_rate_to_gbp ??
      rates[
        (item?.source_currency?.toUpperCase() as DisplayCurrency) in rates
          ? (item?.source_currency?.toUpperCase() as DisplayCurrency)
          : 'GBP'
      ] ??
      1;

    const issues = getItemComplianceIssues(item);
    const complianceStatus =
      issues.length === 0
        ? complianceOkLabel
        : issues
            .map((issue) => getComplianceIssueLabel(issue, lang))
            .join(' | ');

    const attrs =
      item?.attributes && typeof item.attributes === 'object'
        ? item.attributes
        : null;

    const rowCells: unknown[] = [
      // Identity & Classification
      item?.item_id || b.catalog_item_id,
      item?.barcode_ean ?? '',
      item?.legacy_code ?? '',
      item?.manufacturer_article ?? '',
      item?.item_name_tr ?? '',
      item?.item_name_en ?? '',
      item?.product_domain ?? '',
      item?.category ?? '',
      item?.subcategory ?? '',
      getExtraField(item, 'resource_type_code') ?? '',
      getExtraField(item, 'parent_item_id') ?? '',
      Boolean(item?.is_trackable_asset),
      // Depot & Live Stock Metrics
      b.depot_id,
      depot?.depot_name ?? '',
      depot?.project_id ?? '',
      item?.unit_of_measure ?? '',
      item?.packaging_unit_type ?? 'SINGLE_ITEM',
      item?.set_piece_count ?? 1,
      qtyOnHand,
      qtyReserved,
      qtyAvailable,
      Number(b.min_stock_threshold ?? 0),
    ];

    if (canViewFinancials) {
      rowCells.push(
        baseCostGbp,
        valuedUnitPriceGbp,
        totalStockValueGbp,
        baseCostEur,
        markupPct,
        valuedUnitPriceEur,
        totalStockValueEur,
        item?.source_unit_price ?? '',
        item?.source_currency ?? 'GBP',
        itemFxRate,
        item?.fx_source ?? 'ECB/Frankfurter',
        displayCurrency,
        displayTotalValue,
        getExtraField(item, 'price_basis') ?? '',
        getExtraField(item, 'price_region') ?? '',
        getExtraField(item, 'price_source') ?? '',
        getExtraField(item, 'price_as_of_date') ?? ''
      );
    }

    rowCells.push(
      // Engineering Consumption Coefficients
      item?.consumption_rate ?? '',
      item?.consumption_metric ?? '',
      getExtraField(item, 'consumption_basis') ?? '',
      getExtraField(item, 'consumption_source') ?? '',
      getExtraField(item, 'consumption_as_of_date') ?? '',
      // Supplier, Media & Lifecycle Governance
      item?.supplier_name ?? '',
      item?.brand_model ?? '',
      item?.product_url ?? '',
      item?.primary_image_url ?? '',
      item?.record_status ?? '',
      item?.review_status ?? '',
      item?.lifecycle_status ?? '',
      complianceStatus,
      b.last_scanned_at ?? '',
      // Specifications, Notes & Flattened Attributes
      item?.specification ?? '',
      getExtraField(item, 'notes') ?? getExtraField(b, 'notes') ?? '',
      formatAttributeSummary(attrs),
      ...dynamicAttrKeys.map((k) => (attrs ? attrs[k] ?? '' : ''))
    );

    return rowCells;
  });

  const csv = serializeCsvMatrix(headers, matrix);
  triggerCsvDownload(csv, buildExportFilename('balances', scopeSlug));
}

/**
 * Exports Monitoring & Reports unified Movement, Modification & Hard-Deletion Ledger
 * with unredacted full-schema fields (resolving CATALOG_DELETED metadata from changed_fields.item_snapshot).
 */
export function exportDepotTransactionsCsv(
  rows: DepotTransaction[],
  options: CsvExportOptions
): void {
  const {
    depotLocations = [],
    scopeSlug = 'all',
    displayCurrency = 'GBP',
    rates = FALLBACK_RATES_FROM_GBP,
  } = options;

  const depotMap = new Map<string, DepotLocation>();
  depotLocations.forEach((d) => depotMap.set(d.depot_id, d));

  const headers: string[] = [
    'transaction_id',
    'transaction_code',
    'created_at',
    'movement_type',
    'depot_id',
    'item_id',
    'legacy_code',
    'barcode_ean',
    'item_name_tr',
    'item_name_en',
    'category',
    'quantity',
    'unit_of_measure',
    'unit_cost_gbp',
    'total_cost_gbp',
    'unit_cost_eur',
    'total_cost_eur',
    'display_currency',
    'display_total_value',
    'supplier_name',
    'irsaliye_number',
    'invoice_number',
    'receipt_document_url',
    'target_project_id',
    'target_building_id',
    'target_unit_id',
    'recipient_name',
    'actor_name',
    'changed_fields',
    'has_missing_docs',
    'notes',
  ];

  const matrix: unknown[][] = rows.map((tx) => {
    const item = tx.catalog_item;
    const rawSnapshot = tx.changed_fields?.item_snapshot;
    const snap =
      rawSnapshot && typeof rawSnapshot === 'object'
        ? (rawSnapshot as Record<string, unknown>)
        : null;
    const depot = depotMap.get(tx.depot_id);
    const isCatalogMod =
      tx.movement_type === 'CATALOG_MODIFICATION' ||
      tx.movement_type === 'CATALOG_CREATED' ||
      tx.movement_type === 'CATALOG_UPDATED' ||
      tx.movement_type === 'CATALOG_DELETED';
    const adjustmentFields =
      tx.movement_type === 'STOCK_ADJUSTMENT'
        ? (tx.changed_fields?.fields as Record<string, unknown> | undefined)
        : undefined;
    const rawDelta = adjustmentFields
      ? Number(adjustmentFields.quantity_delta)
      : NaN;
    const qty =
      Number.isFinite(rawDelta) && rawDelta !== 0
        ? rawDelta
        : Number(tx.quantity || 0);
    const unitCostEur = Number(tx.unit_cost_eur || 0);
    const totalCostEur = isCatalogMod
      ? 0
      : Number(
          (Number(tx.final_valued_cost_eur || unitCostEur) * qty).toFixed(2)
        );
    const unitCostGbp = Number(
      convertCurrencyToGbp(unitCostEur, 'EUR', rates).toFixed(2)
    );
    const totalCostGbp = isCatalogMod
      ? 0
      : Number(convertCurrencyToGbp(totalCostEur, 'EUR', rates).toFixed(2));
    const displayTotalValue = isCatalogMod
      ? 0
      : Number(
          convertCurrencyFromGbp(totalCostGbp, displayCurrency, rates).toFixed(2)
        );

    const resolvedItemId =
      tx.catalog_item_id ||
      item?.item_id ||
      (snap && typeof snap.item_id === 'string' ? snap.item_id : '');
    const resolvedLegacyCode =
      item?.legacy_code ||
      (snap && typeof snap.legacy_code === 'string' ? snap.legacy_code : '');
    const resolvedBarcode =
      item?.barcode_ean ||
      (snap && typeof snap.barcode_ean === 'string' ? snap.barcode_ean : '');
    const resolvedNameTr =
      item?.item_name_tr ||
      (snap && typeof snap.item_name_tr === 'string' ? snap.item_name_tr : '');
    const resolvedNameEn =
      item?.item_name_en ||
      (snap && typeof snap.item_name_en === 'string' ? snap.item_name_en : '');
    const resolvedCategory =
      item?.category ||
      (snap && typeof snap.category === 'string' ? snap.category : '');
    const resolvedUnit =
      item?.unit_of_measure ||
      (snap && typeof snap.unit_of_measure === 'string'
        ? snap.unit_of_measure
        : '');

    const deletionReason =
      tx.movement_type === 'CATALOG_DELETED' &&
      typeof tx.changed_fields?.reason === 'string' &&
      tx.changed_fields.reason
        ? tx.changed_fields.reason
        : '';

    return [
      tx.transaction_id,
      tx.transaction_code,
      tx.created_at ?? '',
      tx.movement_type,
      tx.depot_id,
      resolvedItemId,
      resolvedLegacyCode,
      resolvedBarcode,
      resolvedNameTr,
      resolvedNameEn,
      resolvedCategory,
      qty,
      resolvedUnit,
      unitCostGbp,
      totalCostGbp,
      unitCostEur,
      totalCostEur,
      displayCurrency,
      displayTotalValue,
      tx.supplier_name ?? item?.supplier_name ?? '',
      tx.irsaliye_number ?? '',
      tx.invoice_number ?? '',
      tx.receipt_document_url ?? '',
      getExtraField(tx, 'target_project_id') ?? depot?.project_id ?? '',
      tx.target_building_id ?? '',
      tx.target_unit_label ?? getExtraField(tx, 'target_unit_id') ?? '',
      getExtraField(tx, 'recipient_name') ?? '',
      tx.actor_name ??
        getExtraField(tx, 'performed_by') ??
        tx.confirmed_by_uuid ??
        '',
      formatChangedFieldsSummary(tx.changed_fields),
      isCatalogMod ? false : Boolean(tx.has_missing_docs),
      tx.notes ?? deletionReason,
    ];
  });

  const csv = serializeCsvMatrix(headers, matrix);
  triggerCsvDownload(csv, buildExportFilename('movements', scopeSlug));
}

/**
 * Exports Serialized Asset Register (Tab 3) with full custody + linked catalog schema.
 */
export function exportDepotAssetsCsv(
  rows: AssetRegisterItem[],
  options: CsvExportOptions
): void {
  const { scopeSlug = 'all' } = options;

  const headers: string[] = [
    'asset_id',
    'asset_tag',
    'serial_number',
    'item_id',
    'barcode_ean',
    'item_name_tr',
    'item_name_en',
    'brand_model',
    'supplier_name',
    'current_depot_id',
    'custody_status',
    'assigned_building_id',
    'assigned_unit_id',
    'assigned_to',
    'warranty_expiry',
    'last_updated',
    'notes',
  ];

  const matrix: unknown[][] = rows.map((asset) => {
    const item = asset.catalog_item;
    return [
      asset.asset_id,
      asset.asset_tag,
      asset.serial_number,
      asset.catalog_item_id,
      asset.barcode_ean ?? item?.barcode_ean ?? '',
      item?.item_name_tr ?? '',
      item?.item_name_en ?? '',
      item?.brand_model ?? '',
      item?.supplier_name ?? '',
      asset.current_depot_id ?? '',
      asset.custody_status,
      asset.deployed_building_id ?? '',
      asset.deployed_unit_label ?? '',
      getExtraField(asset, 'assigned_to') ?? '',
      asset.warranty_expiry_date ?? '',
      asset.updated_at ?? asset.created_at ?? '',
      asset.notes ?? '',
    ];
  });

  const csv = serializeCsvMatrix(headers, matrix);
  triggerCsvDownload(csv, buildExportFilename('assets', scopeSlug));
}

export interface PortfolioCsvExportOptions {
  projects?: PortfolioProject[];
  scopeSlug?: string;
}

/**
 * Exports active filtered Portfolio Buildings (Portfolio v1 — strictly non-financial)
 * with UTF-8 BOM and Excel formula-injection protection.
 */
export function exportPortfolioBuildingsCsv(
  rows: PortfolioBuilding[],
  options: PortfolioCsvExportOptions = {}
): void {
  const { projects = [], scopeSlug = 'all' } = options;

  const projectMap = new Map<string, PortfolioProject>();
  projects.forEach((p) => projectMap.set(p.project_id, p));

  const headers: string[] = [
    'building_id',
    'project_id',
    'project_name',
    'project_location',
    'building_name',
    'category_name',
    'building_type',
    'total_floors',
    'total_units',
    'overall_completion_pct',
    'details_notes',
    'updated_at',
  ];

  const matrix: unknown[][] = rows.map((b) => {
    const project = projectMap.get(b.project_id);
    return [
      b.building_id,
      b.project_id,
      project?.project_name ?? '',
      project?.location ?? '',
      b.building_name,
      b.category_name ?? '',
      b.building_type,
      b.total_floors ?? '',
      b.total_units ?? '',
      b.overall_completion_pct ?? '',
      b.details_notes ?? '',
      b.updated_at ?? '',
    ];
  });

  const cleanScope =
    scopeSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'all';
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const filename = `caesar-portfolio-buildings-${cleanScope}-${yyyy}-${mm}-${dd}.csv`;

  const csv = serializeCsvMatrix(headers, matrix);
  triggerCsvDownload(csv, filename);
}

export interface RequisitionCsvExportOptions {
  lang: 'tr' | 'en';
  canViewFinancials: boolean;
  projects?: PortfolioProject[];
  buildings?: PortfolioBuilding[];
  scopeSlug?: string;
}

/**
 * Exports active filtered Purchase Requisitions with RFC-4180 escaping,
 * UTF-8 BOM, Excel formula-injection protection, lineage metadata, and
 * Tier 0-2 financial masking.
 */
export function exportRequisitionsCsv(
  rows: PurchaseRequisition[],
  options: RequisitionCsvExportOptions
): void {
  const {
    lang,
    canViewFinancials,
    projects = [],
    buildings = [],
    scopeSlug = 'all',
  } = options;

  const projectMap = new Map<string, PortfolioProject>();
  projects.forEach((p) => projectMap.set(p.project_id, p));
  const buildingMap = new Map<string, PortfolioBuilding>();
  buildings.forEach((b) => buildingMap.set(b.building_id, b));

  const headers: string[] = [
    'ticket_id',
    'live_status',
    'cloned_from_ticket_id',
    'project_id',
    'project_name',
    'location_block_id',
    'building_name',
    'catalog_item_id',
    'legacy_code',
    'barcode_ean',
    'item_name',
    'product_domain',
    'category',
    'calculated_qty',
    'unit_of_measure',
    'supplier_name',
    'supplier_quote_currency',
    'lead_time_days',
    'urgency_level',
    'requester_department',
    'initiator',
    'approver',
  ];

  if (canViewFinancials) {
    headers.push(
      'tech_approved_budget_eur',
      'purchasing_actual_quota_eur',
      'overrun_eur',
      'advisory_over_15k'
    );
  }

  headers.push('rejection_reason', 'created_at', 'updated_at');

  const matrix: unknown[][] = rows.map((req) => {
    const bld = buildingMap.get(req.location_block_id);
    const prj = bld ? projectMap.get(bld.project_id) : undefined;
    const item = req.catalog_item;
    const specs = (req.custom_technical_specs || {}) as Record<
      string,
      unknown
    >;
    const itemName =
      lang === 'tr'
        ? item?.item_name_tr || ''
        : item?.item_name_en || item?.item_name_tr || '';
    const supplier =
      req.supplier_name ||
      (typeof specs.supplier_name === 'string' ? specs.supplier_name : '') ||
      item?.supplier_name ||
      '';
    const qty =
      specs.calculated_qty ?? specs.target_volume ?? req.requested_quantity ?? '';
    const initiator =
      (typeof specs.initiator_name === 'string' && specs.initiator_name) ||
      (typeof specs.initiator_email === 'string' && specs.initiator_email) ||
      req.handover_recipient_role ||
      '';
    const approver =
      (typeof specs.approver_name === 'string' && specs.approver_name) ||
      (typeof specs.approver_email === 'string' && specs.approver_email) ||
      '';

    const budgetEur = Number(req.tech_approved_budget_eur || 0);
    const quotaEur =
      req.purchasing_actual_quota_eur !== null &&
      req.purchasing_actual_quota_eur !== undefined
        ? Number(req.purchasing_actual_quota_eur)
        : null;
    const effectiveEur = quotaEur ?? budgetEur;
    const overrunEur =
      quotaEur !== null ? Number((quotaEur - budgetEur).toFixed(2)) : 0;

    const cells: unknown[] = [
      req.ticket_id,
      req.live_status,
      req.cloned_from_ticket_id ??
        (typeof specs.cloned_from_ticket_id === 'string'
          ? specs.cloned_from_ticket_id
          : ''),
      bld?.project_id ?? (typeof specs.project_id === 'string' ? specs.project_id : ''),
      prj?.project_name ?? (typeof specs.project_name === 'string' ? specs.project_name : ''),
      req.location_block_id,
      bld?.building_name ?? (typeof specs.building_name === 'string' ? specs.building_name : ''),
      req.catalog_item_id,
      item?.legacy_code ?? '',
      item?.barcode_ean ?? '',
      itemName,
      item?.product_domain ?? '',
      item?.category ?? '',
      qty,
      item?.unit_of_measure ??
        (typeof specs.unit_of_measure === 'string' ? specs.unit_of_measure : ''),
      supplier,
      req.supplier_quote_currency ?? item?.source_currency ?? 'EUR',
      req.lead_time_days ?? '',
      req.urgency_level ?? 'STANDARD',
      req.requester_department ?? '',
      initiator,
      approver,
    ];

    if (canViewFinancials) {
      cells.push(
        budgetEur,
        quotaEur ?? '',
        overrunEur,
        effectiveEur > 15000 ? 'YES (>15K)' : 'NO'
      );
    }

    cells.push(
      req.rejection_reason ?? '',
      req.created_at ?? '',
      req.updated_at ?? ''
    );

    return cells;
  });

  const cleanScope =
    scopeSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'all';
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const filename = `caesar-purchasing-requisitions-${cleanScope}-${yyyy}-${mm}-${dd}.csv`;

  const csv = serializeCsvMatrix(headers, matrix);
  triggerCsvDownload(csv, filename);
}
