'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabaseClient';
import {
  DepotTransaction,
  DepotLocation,
  RoleTier,
  PortfolioProject,
} from '@/types/requisition';
import { canConfirmDepotHandover } from '@/lib/rbac';
import { DICTIONARY } from '@/lib/i18n';
import { exportDepotTransactionsCsv } from '@/lib/csvExport';
import { hasMovementDocAlert } from '@/components/DepoManagementWorkspace';
import { compressImageToWebP } from '@/lib/imageCompression';

const TIER_0_TO_2_FINANCIAL_ROLES: RoleTier[] = [
  'SYSTEM_ADMIN',
  'EXECUTIVE',
  'TECH_OFFICE_MANAGER',
  'DEPOT_MANAGER',
];

const CONTROL_CLASS =
  'w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500';

type LogTypeFilter =
  | 'ALL'
  | 'INBOUND_RECEIPT'
  | 'OUTBOUND_HANDOVER'
  | 'OPENING_STOCK'
  | 'STOCK_ADJUSTMENT'
  | 'CATALOG_CREATED'
  | 'CATALOG_UPDATED';

function getSignedMovementDelta(tx: DepotTransaction): number {
  if (tx.movement_type === 'OUTBOUND_HANDOVER') {
    return -Math.abs(Number(tx.quantity || 0));
  }
  if (tx.movement_type === 'STOCK_ADJUSTMENT') {
    const fields = tx.changed_fields?.fields as
      | Record<string, unknown>
      | undefined;
    const rawDelta = Number(fields?.quantity_delta);
    if (Number.isFinite(rawDelta) && rawDelta !== 0) {
      return rawDelta;
    }
  }
  return Math.abs(Number(tx.quantity || 0));
}

type DocStatusFilter = 'ALL' | 'COMPLETE' | 'DOCS_PENDING';

type DatePreset =
  | 'ALL'
  | 'TODAY'
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'THIS_MONTH'
  | 'CUSTOM';

function formatLocalDateIso(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function isCatalogAuditType(movementType: string): boolean {
  return (
    movementType === 'CATALOG_MODIFICATION' ||
    movementType === 'CATALOG_CREATED' ||
    movementType === 'CATALOG_UPDATED'
  );
}

function formatChangedFieldsBadgeList(
  changedFields: Record<string, unknown> | null | undefined
): { action: string; items: string[] } {
  if (!changedFields || typeof changedFields !== 'object') {
    return { action: '', items: [] };
  }
  const action =
    typeof changedFields.action === 'string' ? changedFields.action : '';
  const fieldsObj = changedFields.fields;
  if (fieldsObj && typeof fieldsObj === 'object' && !Array.isArray(fieldsObj)) {
    const items = Object.entries(fieldsObj as Record<string, unknown>).map(
      ([k, v]) => {
        if (
          v &&
          typeof v === 'object' &&
          'from' in (v as Record<string, unknown>) &&
          'to' in (v as Record<string, unknown>)
        ) {
          const pair = v as { from: unknown; to: unknown };
          return `${k}: ${String(pair.from ?? '—')} → ${String(
            pair.to ?? '—'
          )}`;
        }
        return `${k}: ${
          typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—')
        }`;
      }
    );
    return { action, items };
  }
  return { action, items: [] };
}

export interface FocusedMonitoringItem {
  item_id: string;
  legacy_code?: string | null;
  item_name_tr: string;
  item_name_en?: string | null;
}

interface DepotMonitoringWorkspaceProps {
  currentRole: RoleTier;
  lang: 'tr' | 'en';
  portfolioProjects?: PortfolioProject[];
  focusedItem?: FocusedMonitoringItem | null;
  onClearFocusedItem?: () => void;
  onBackToInventory?: () => void;
}

export default function DepotMonitoringWorkspace({
  currentRole,
  lang,
  portfolioProjects = [],
  focusedItem = null,
  onClearFocusedItem,
  onBackToInventory,
}: DepotMonitoringWorkspaceProps) {
  const tm = DICTIONARY[lang].monitoring;
  const td = DICTIONARY[lang].depot;
  const tc = DICTIONARY[lang].common;

  const canViewFinancials = TIER_0_TO_2_FINANCIAL_ROLES.includes(currentRole);
  const canConfirm = canConfirmDepotHandover(currentRole);

  // Core Data State
  const [depotLocations, setDepotLocations] = useState<DepotLocation[]>([]);
  const [transactions, setTransactions] = useState<DepotTransaction[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Filter & Report Builder State
  const [logTypeFilter, setLogTypeFilter] = useState<LogTypeFilter>('ALL');
  const [filterProject, setFilterProject] = useState<string>('ALL');
  const [filterDepot, setFilterDepot] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [datePreset, setDatePreset] = useState<DatePreset>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [docStatusFilter, setDocStatusFilter] = useState<DocStatusFilter>('ALL');
  const [filterText, setFilterText] = useState<string>('');
  const [isFilterPopoverOpen, setIsFilterPopoverOpen] =
    useState<boolean>(false);

  // Missing Docs Drawer State (Tiers 0–2)
  const [isDocDrawerOpen, setIsDocDrawerOpen] = useState<boolean>(false);
  const [selectedTxForDocs, setSelectedTxForDocs] =
    useState<DepotTransaction | null>(null);
  const [docDrawerIrsaliye, setDocDrawerIrsaliye] = useState<string>('');
  const [docDrawerInvoice, setDocDrawerInvoice] = useState<string>('');
  const [docDrawerSupplier, setDocDrawerSupplier] = useState<string>('');
  const [docDrawerReceiptFile, setDocDrawerReceiptFile] = useState<File | null>(
    null
  );
  const [docDrawerSaving, setDocDrawerSaving] = useState<boolean>(false);

  const fetchMonitoringData = useCallback(async () => {
    try {
      const [depotsRes, txRes] = await Promise.all([
        supabase
          .from('depot_locations')
          .select('*')
          .order('depot_id', { ascending: true }),
        supabase
          .from('depot_transactions')
          .select('*, catalog_item:inventory_catalog(*)')
          .order('created_at', { ascending: false }),
      ]);

      if (depotsRes.data && depotsRes.data.length > 0) {
        setDepotLocations(depotsRes.data as DepotLocation[]);
      } else {
        setDepotLocations([
          {
            depot_id: 'DEPOT-PRJ02-MAIN',
            project_id: 'PRJ-02',
            depot_name: 'Caesar Resort & Spa - Main Site Depot',
            depot_category: 'CENTRAL_CONSTRUCTION_DEPOT',
            is_active: true,
          },
        ]);
      }

      if (txRes.data) {
        setTransactions(txRes.data as DepotTransaction[]);
      }
    } catch (err) {
      console.error('[DEPOT MONITORING HYDRATION ERROR]', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleSilentRefresh = () => {
      if (ignore) return;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        if (!ignore) {
          void fetchMonitoringData();
        }
      }, 300);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleSilentRefresh();
      }
    };

    const init = async () => {
      if (!ignore) {
        await fetchMonitoringData();
      }
    };
    void init();

    const channel = supabase
      .channel('depot-monitoring-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'depot_stock_balances' },
        scheduleSilentRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'depot_transactions' },
        scheduleSilentRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'inventory_catalog' },
        scheduleSilentRefresh
      )
      .subscribe();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      ignore = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      void supabase.removeChannel(channel);
    };
  }, [fetchMonitoringData]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach((tx) => {
      if (tx.catalog_item?.category) {
        set.add(tx.catalog_item.category);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
  }, [transactions]);

  const normalizeText = useCallback((val: string) => {
    return val.toLocaleLowerCase('tr-TR').trim();
  }, []);

  const handleDatePresetChange = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset === 'ALL') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'CUSTOM') {
      return;
    }
    const now = new Date();
    const todayStr = formatLocalDateIso(now);
    if (preset === 'TODAY') {
      setDateFrom(todayStr);
      setDateTo(todayStr);
      return;
    }
    if (preset === 'LAST_7_DAYS') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      setDateFrom(formatLocalDateIso(start));
      setDateTo(todayStr);
      return;
    }
    if (preset === 'LAST_30_DAYS') {
      const start = new Date(now);
      start.setDate(now.getDate() - 29);
      setDateFrom(formatLocalDateIso(start));
      setDateTo(todayStr);
      return;
    }
    if (preset === 'THIS_MONTH') {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      setDateFrom(formatLocalDateIso(monthStart));
      setDateTo(todayStr);
    }
  };

  const filteredTransactions = useMemo(() => {
    const query = normalizeText(filterText);
    const allowedDepotIdsForProject =
      filterProject === 'ALL'
        ? null
        : new Set(
            depotLocations
              .filter((d) => d.project_id === filterProject)
              .map((d) => d.depot_id)
          );

    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999`) : null;

    return transactions.filter((tx) => {
      if (focusedItem && tx.catalog_item_id !== focusedItem.item_id) {
        return false;
      }
      if (logTypeFilter !== 'ALL') {
        if (logTypeFilter === 'CATALOG_UPDATED') {
          if (
            tx.movement_type !== 'CATALOG_UPDATED' &&
            tx.movement_type !== 'CATALOG_MODIFICATION'
          ) {
            return false;
          }
        } else if (tx.movement_type !== logTypeFilter) {
          return false;
        }
      }
      if (
        allowedDepotIdsForProject &&
        !allowedDepotIdsForProject.has(tx.depot_id)
      ) {
        return false;
      }
      if (filterDepot !== 'ALL' && tx.depot_id !== filterDepot) {
        return false;
      }
      if (
        filterCategory !== 'ALL' &&
        tx.catalog_item?.category !== filterCategory
      ) {
        return false;
      }
      if (docStatusFilter === 'DOCS_PENDING' && !hasMovementDocAlert(tx)) {
        return false;
      }
      if (docStatusFilter === 'COMPLETE' && hasMovementDocAlert(tx)) {
        return false;
      }

      if (fromMs !== null || toMs !== null) {
        const txMs = tx.created_at ? Date.parse(tx.created_at) : NaN;
        if (!Number.isFinite(txMs)) return false;
        if (fromMs !== null && txMs < fromMs) return false;
        if (toMs !== null && txMs > toMs) return false;
      }

      if (!query) return true;

      const item = tx.catalog_item;
      const changedSummary = formatChangedFieldsBadgeList(tx.changed_fields);
      const haystack = [
        tx.transaction_code || '',
        tx.depot_id || '',
        tx.irsaliye_number || '',
        tx.invoice_number || '',
        tx.supplier_name || '',
        tx.requisition_id || '',
        tx.target_building_id || '',
        tx.target_unit_label || '',
        tx.actor_name || '',
        tx.notes || '',
        item?.item_name_tr || '',
        item?.item_name_en || '',
        item?.legacy_code || '',
        item?.barcode_ean || '',
        item?.category || '',
        changedSummary.action,
        ...changedSummary.items,
      ]
        .join(' ')
        .toLocaleLowerCase('tr-TR');

      return haystack.includes(query);
    });
  }, [
    transactions,
    focusedItem,
    logTypeFilter,
    filterProject,
    filterDepot,
    filterCategory,
    dateFrom,
    dateTo,
    docStatusFilter,
    filterText,
    depotLocations,
    normalizeText,
  ]);

  const stats = useMemo(() => {
    let inbound = 0;
    let outbound = 0;
    let modifications = 0;
    let missingDocs = 0;

    transactions.forEach((tx) => {
      if (tx.movement_type === 'INBOUND_RECEIPT') inbound++;
      else if (tx.movement_type === 'OUTBOUND_HANDOVER') outbound++;
      else if (isCatalogAuditType(tx.movement_type)) modifications++;
      if (hasMovementDocAlert(tx)) missingDocs++;
    });

    return {
      total: transactions.length,
      inbound,
      outbound,
      modifications,
      missingDocs,
    };
  }, [transactions]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (logTypeFilter !== 'ALL') count++;
    if (filterProject !== 'ALL') count++;
    if (filterDepot !== 'ALL') count++;
    if (filterCategory !== 'ALL') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    if (docStatusFilter !== 'ALL') count++;
    return count;
  }, [
    logTypeFilter,
    filterProject,
    filterDepot,
    filterCategory,
    dateFrom,
    dateTo,
    docStatusFilter,
  ]);

  const handleResetFilters = () => {
    setLogTypeFilter('ALL');
    setFilterProject('ALL');
    setFilterDepot('ALL');
    setFilterCategory('ALL');
    setDatePreset('ALL');
    setDateFrom('');
    setDateTo('');
    setDocStatusFilter('ALL');
    setFilterText('');
  };

  const handleExportCsv = () => {
    if (filteredTransactions.length === 0) return;
    const scopeSlug = focusedItem
      ? focusedItem.legacy_code || focusedItem.item_id
      : logTypeFilter !== 'ALL'
      ? logTypeFilter
      : filterProject !== 'ALL'
      ? filterProject
      : filterDepot !== 'ALL'
      ? filterDepot
      : filterCategory !== 'ALL'
      ? filterCategory
      : 'all';

    exportDepotTransactionsCsv(filteredTransactions, {
      lang,
      canViewFinancials,
      depotLocations,
      scopeSlug,
    });
  };

  const handleConfirmDelivery = async (txId: string) => {
    if (!canConfirm) return;
    const confirmedAt = new Date().toISOString();

    setTransactions((prev) =>
      prev.map((tx) =>
        tx.transaction_id === txId
          ? { ...tx, delivery_confirmed: true, confirmed_at: confirmedAt }
          : tx
      )
    );

    try {
      await supabase
        .from('depot_transactions')
        .update({
          delivery_confirmed: true,
          confirmed_at: confirmedAt,
        })
        .eq('transaction_id', txId);
    } catch (err) {
      console.error('[MONITORING CONFIRM DELIVERY ERROR]', err);
    }
  };

  const handleOpenDocDrawer = (tx: DepotTransaction) => {
    if (!canViewFinancials) return;
    setSelectedTxForDocs(tx);
    setDocDrawerIrsaliye(tx.irsaliye_number || '');
    setDocDrawerInvoice(tx.invoice_number || '');
    setDocDrawerSupplier(tx.supplier_name || '');
    setDocDrawerReceiptFile(null);
    setIsDocDrawerOpen(true);
  };

  const handleSaveMissingDocs = async () => {
    if (!selectedTxForDocs || !canViewFinancials) return;
    setDocDrawerSaving(true);
    const cleanIrsaliye = docDrawerIrsaliye.trim();
    const cleanInvoice = docDrawerInvoice.trim();
    const cleanSupplier = docDrawerSupplier.trim();
    let uploadedReceiptUrl = selectedTxForDocs.receipt_document_url || null;

    try {
      if (docDrawerReceiptFile) {
        let uploadBlob: Blob = docDrawerReceiptFile;
        if (docDrawerReceiptFile.type.startsWith('image/')) {
          const compressed = await compressImageToWebP(
            docDrawerReceiptFile,
            1280,
            0.8
          );
          uploadBlob = compressed.file;
        }
        const form = new FormData();
        form.append('purpose', 'OPENING_STOCK_RECEIPT');
        form.append('catalog_item_id', selectedTxForDocs.catalog_item_id);
        form.append('transaction_id', selectedTxForDocs.transaction_id);
        form.append('actor_role', currentRole);
        form.append(
          'file',
          uploadBlob,
          docDrawerReceiptFile.name || 'opening-stock-receipt'
        );

        const uploadRes = await fetch('/api/depot/media', {
          method: 'POST',
          body: form,
        });
        if (uploadRes.ok) {
          const uploadJson = (await uploadRes.json()) as {
            receipt_document_url?: string | null;
          };
          if (uploadJson.receipt_document_url) {
            uploadedReceiptUrl = uploadJson.receipt_document_url;
          }
        }
      }

      const isOpening = selectedTxForDocs.movement_type === 'OPENING_STOCK';
      const isNowMissing = isOpening
        ? !uploadedReceiptUrl && !cleanIrsaliye
        : !cleanIrsaliye || !cleanInvoice;
      const confirmedNow = isOpening
        ? Boolean(uploadedReceiptUrl || cleanIrsaliye)
        : selectedTxForDocs.delivery_confirmed;

      setTransactions((prev) =>
        prev.map((tx) =>
          tx.transaction_id === selectedTxForDocs.transaction_id
            ? {
                ...tx,
                irsaliye_number: cleanIrsaliye || null,
                invoice_number: cleanInvoice || null,
                supplier_name: cleanSupplier || null,
                receipt_document_url: uploadedReceiptUrl,
                delivery_confirmed: confirmedNow,
                has_missing_docs: isNowMissing,
              }
            : tx
        )
      );

      setIsDocDrawerOpen(false);

      // Never pass `has_missing_docs` in UPDATE payloads (PostgreSQL GENERATED ALWAYS column)
      await supabase
        .from('depot_transactions')
        .update({
          irsaliye_number: cleanIrsaliye || null,
          invoice_number: cleanInvoice || null,
          supplier_name: cleanSupplier || null,
          ...(isOpening ? { delivery_confirmed: confirmedNow } : {}),
        })
        .eq('transaction_id', selectedTxForDocs.transaction_id);
    } catch (err) {
      console.error('[MONITORING UPDATE DOCS ERROR]', err);
    } finally {
      setDocDrawerSaving(false);
    }
  };

  const renderMovementBadge = (tx: DepotTransaction) => {
    if (tx.movement_type === 'CATALOG_CREATED') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
          {td.catalogCreatedType}
        </span>
      );
    }
    if (
      tx.movement_type === 'CATALOG_UPDATED' ||
      tx.movement_type === 'CATALOG_MODIFICATION'
    ) {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800/60">
          {td.catalogUpdatedType}
        </span>
      );
    }
    if (tx.movement_type === 'OPENING_STOCK') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800/60">
          {td.openingStockType}
        </span>
      );
    }
    if (tx.movement_type === 'STOCK_ADJUSTMENT') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
          {td.adjustmentType}
        </span>
      );
    }
    if (tx.movement_type === 'INBOUND_RECEIPT') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
          {td.inboundType}
        </span>
      );
    }
    if (tx.movement_type === 'OUTBOUND_HANDOVER') {
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400">
          {td.outboundType}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
        {tx.movement_type}
      </span>
    );
  };

  return (
    <div className="space-y-5 animate-fade-in pb-16 select-none font-sans">
      {/* Top Return Pill Button: ← Inventory & Stock */}
      {onBackToInventory && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToInventory}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-2xs hover:border-blue-400 hover:text-blue-600 transition-colors cursor-pointer"
          >
            <span>{tm.btnBackToInventory}</span>
          </button>
        </div>
      )}

      {/* Executive Hero Banner */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white uppercase">
                {tm.title}
              </h1>
              {!canViewFinancials && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                  {tm.readOnlyNotice}
                </span>
              )}
            </div>
            <p className="text-xs font-light text-slate-500 dark:text-slate-400">
              {tm.subtitle}
            </p>
          </div>

          {/* Telemetry Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 shrink-0">
            <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
              <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block truncate">
                {tm.kpiTotalLogs}
              </span>
              <span className="text-base font-bold text-slate-900 dark:text-white">
                {stats.total}
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50">
              <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-700/80 dark:text-emerald-400 block truncate">
                {tm.kpiInbound}
              </span>
              <span className="text-base font-bold text-emerald-700 dark:text-emerald-400">
                {stats.inbound}
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50">
              <span className="text-[9px] font-bold uppercase tracking-wider text-amber-700/80 dark:text-amber-400 block truncate">
                {tm.kpiOutbound}
              </span>
              <span className="text-base font-bold text-amber-700 dark:text-amber-400">
                {stats.outbound}
              </span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-violet-50/70 dark:bg-violet-950/25 border border-violet-200/80 dark:border-violet-900/50">
              <span className="text-[9px] font-bold uppercase tracking-wider text-violet-700/80 dark:text-violet-300 block truncate">
                {tm.kpiModifications}
              </span>
              <span className="text-base font-bold text-violet-700 dark:text-violet-300">
                {stats.modifications}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                setDocStatusFilter((prev) =>
                  prev === 'DOCS_PENDING' ? 'ALL' : 'DOCS_PENDING'
                )
              }
              className={`col-span-2 sm:col-span-1 text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                docStatusFilter === 'DOCS_PENDING'
                  ? 'bg-red-100/80 dark:bg-red-950/50 border-red-400 dark:border-red-700 ring-1 ring-red-400/50'
                  : 'bg-red-50/75 dark:bg-red-950/25 border-red-200/80 dark:border-red-900/50 hover:border-red-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[9px] font-bold uppercase tracking-wider text-red-700/80 dark:text-red-300 block truncate">
                  {tm.kpiMissingDocs}
                </span>
                {stats.missingDocs > 0 && (
                  <span className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.85)] shrink-0" />
                )}
              </div>
              <span className="text-base font-bold text-red-600 dark:text-red-400">
                {stats.missingDocs}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Track 2: Focused Item Context Bar (SKU • Name + Return to Inventory & Stock + Clear Filter) */}
      {focusedItem && (
        <div className="px-4 py-2.5 rounded-2xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 flex flex-wrap items-center justify-between gap-3 shadow-2xs animate-fade-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-600 text-white shrink-0">
              {tm.focusedItemBadge}
            </span>
            <span className="font-mono text-xs font-bold text-blue-800 dark:text-blue-300 shrink-0">
              {focusedItem.legacy_code || focusedItem.item_id}
            </span>
            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
              •{' '}
              {lang === 'tr'
                ? focusedItem.item_name_tr
                : focusedItem.item_name_en || focusedItem.item_name_tr}
            </span>
          </div>
          <div className="flex items-center flex-wrap gap-2 shrink-0">
            {onBackToInventory && (
              <button
                type="button"
                onClick={onBackToInventory}
                className="h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 transition-colors cursor-pointer"
              >
                {tm.btnReturnToInventoryList}
              </button>
            )}
            {onClearFocusedItem && (
              <button
                type="button"
                onClick={onClearFocusedItem}
                className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                {tm.btnClearItemFilter}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unified Movements & Modifications Ledger Container */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs space-y-4">
        {/* Top Toolbar: Event Type Quick Pills + Export CSV + Unified Filters Popover */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          {/* Quick Log Type Selector Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', label: tm.logTypeAll },
                { key: 'INBOUND_RECEIPT', label: tm.logTypeInbound },
                { key: 'OUTBOUND_HANDOVER', label: tm.logTypeOutbound },
                { key: 'OPENING_STOCK', label: tm.logTypeOpeningStock },
                { key: 'STOCK_ADJUSTMENT', label: tm.logTypeStockAdjustment },
                { key: 'CATALOG_CREATED', label: tm.logTypeCatalogCreated },
                { key: 'CATALOG_UPDATED', label: tm.logTypeCatalogUpdated },
              ] as { key: LogTypeFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setLogTypeFilter(opt.key)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  logTypeFilter === opt.key
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Right Toolbar: Export CSV & Unified Filters Popover */}
          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredTransactions.length === 0}
              title={tm.exportCsvTooltip}
              className={`min-h-[44px] h-11 sm:h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold flex items-center space-x-2 border transition-all ${
                filteredTransactions.length === 0
                  ? 'bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-60'
                  : 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 shadow-2xs cursor-pointer'
              }`}
            >
              <svg
                className="w-3.5 h-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                />
              </svg>
              <span>{td.exportCsv}</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-600/15 dark:bg-emerald-400/15 text-emerald-800 dark:text-emerald-300">
                {filteredTransactions.length}
              </span>
            </button>

            {/* Unified Filters Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsFilterPopoverOpen(!isFilterPopoverOpen)}
                className={`min-h-[44px] h-11 sm:h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold flex items-center space-x-2 border transition-all cursor-pointer ${
                  activeFilterCount > 0
                    ? 'bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/60 dark:text-blue-400 dark:border-blue-800 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <svg
                  className="w-3.5 h-3.5 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                  />
                </svg>
                <span>{td.filtersButton}</span>
                {activeFilterCount > 0 && (
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {isFilterPopoverOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-slate-950/40 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none"
                    onClick={() => setIsFilterPopoverOpen(false)}
                  />
                  <div className="fixed inset-x-0 bottom-0 sm:inset-auto sm:absolute sm:right-0 sm:mt-2 w-full sm:w-80 max-h-[85dvh] overflow-y-auto bg-white dark:bg-[#0f172a] rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4 z-50 space-y-3.5 animate-fade-in">
                    <div className="sm:hidden flex justify-center pb-1">
                      <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
                    </div>

                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                        {td.filtersTitle}
                      </span>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          {td.resetFilters}
                        </button>
                      )}
                    </div>

                    {/* Log Type */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {tm.filterLogType}
                      </label>
                      <select
                        value={logTypeFilter}
                        onChange={(e) =>
                          setLogTypeFilter(e.target.value as LogTypeFilter)
                        }
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{tm.logTypeAll}</option>
                        <option value="INBOUND_RECEIPT">
                          {tm.logTypeInbound}
                        </option>
                        <option value="OUTBOUND_HANDOVER">
                          {tm.logTypeOutbound}
                        </option>
                        <option value="OPENING_STOCK">
                          {tm.logTypeOpeningStock}
                        </option>
                        <option value="STOCK_ADJUSTMENT">
                          {tm.logTypeStockAdjustment}
                        </option>
                        <option value="CATALOG_CREATED">
                          {tm.logTypeCatalogCreated}
                        </option>
                        <option value="CATALOG_UPDATED">
                          {tm.logTypeCatalogUpdated}
                        </option>
                      </select>
                    </div>

                    {/* Project */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {td.filterProject}
                      </label>
                      <select
                        value={filterProject}
                        onChange={(e) => setFilterProject(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{td.allProjects}</option>
                        {portfolioProjects.map((p) => (
                          <option key={p.project_id} value={p.project_id}>
                            {p.project_name} ({p.project_id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Depot */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {td.filterDepot}
                      </label>
                      <select
                        value={filterDepot}
                        onChange={(e) => setFilterDepot(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{td.allDepots}</option>
                        {depotLocations.map((d) => (
                          <option key={d.depot_id} value={d.depot_id}>
                            [{d.depot_id}] {d.depot_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Category */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {td.filterCategory}
                      </label>
                      <select
                        value={filterCategory}
                        onChange={(e) => setFilterCategory(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{td.allCategories}</option>
                        {availableCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Date Range */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          {tm.filterDateFrom}
                        </label>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(e) => {
                            setDatePreset('CUSTOM');
                            setDateFrom(e.target.value);
                          }}
                          className={CONTROL_CLASS}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          {tm.filterDateTo}
                        </label>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(e) => {
                            setDatePreset('CUSTOM');
                            setDateTo(e.target.value);
                          }}
                          className={CONTROL_CLASS}
                        />
                      </div>
                    </div>

                    {/* Document Status */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {tm.filterDocStatus}
                      </label>
                      <select
                        value={docStatusFilter}
                        onChange={(e) =>
                          setDocStatusFilter(e.target.value as DocStatusFilter)
                        }
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{tm.docStatusAll}</option>
                        <option value="COMPLETE">{tm.docStatusComplete}</option>
                        <option value="DOCS_PENDING">
                          {tm.docStatusPending}
                        </option>
                      </select>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setIsFilterPopoverOpen(false)}
                        className="w-full min-h-[44px] py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                      >
                        {lang === 'tr' ? 'Uygula & Kapat' : 'Apply & Close'}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Track 4: Compact Inline CSV Report Builder Filter Bar */}
        <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {tm.reportBuilderTitle}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
              >
                {td.resetFilters}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {/* 1. Date Range Preset */}
            <div>
              <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {tm.reportDateRange}
              </label>
              <select
                value={datePreset}
                onChange={(e) =>
                  handleDatePresetChange(e.target.value as DatePreset)
                }
                className={`${CONTROL_CLASS} cursor-pointer`}
              >
                <option value="ALL">{tm.presetAllDates}</option>
                <option value="TODAY">{tm.presetToday}</option>
                <option value="LAST_7_DAYS">{tm.presetLast7Days}</option>
                <option value="LAST_30_DAYS">{tm.presetLast30Days}</option>
                <option value="THIS_MONTH">{tm.presetThisMonth}</option>
                <option value="CUSTOM">{tm.presetCustom}</option>
              </select>
            </div>

            {/* 2. Location / Depot */}
            <div>
              <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {td.filterDepot}
              </label>
              <select
                value={filterDepot}
                onChange={(e) => setFilterDepot(e.target.value)}
                className={`${CONTROL_CLASS} cursor-pointer`}
              >
                <option value="ALL">{td.allDepots}</option>
                {depotLocations.map((d) => (
                  <option key={d.depot_id} value={d.depot_id}>
                    {d.depot_name}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Project */}
            <div>
              <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {td.filterProject}
              </label>
              <select
                value={filterProject}
                onChange={(e) => setFilterProject(e.target.value)}
                className={`${CONTROL_CLASS} cursor-pointer`}
              >
                <option value="ALL">{td.allProjects}</option>
                {portfolioProjects.map((p) => (
                  <option key={p.project_id} value={p.project_id}>
                    {p.project_name} ({p.project_id})
                  </option>
                ))}
              </select>
            </div>

            {/* 4. Event Type */}
            <div>
              <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {tm.filterLogType}
              </label>
              <select
                value={logTypeFilter}
                onChange={(e) =>
                  setLogTypeFilter(e.target.value as LogTypeFilter)
                }
                className={`${CONTROL_CLASS} cursor-pointer`}
              >
                <option value="ALL">{tm.logTypeAll}</option>
                <option value="INBOUND_RECEIPT">{tm.logTypeInbound}</option>
                <option value="OUTBOUND_HANDOVER">{tm.logTypeOutbound}</option>
                <option value="OPENING_STOCK">{tm.logTypeOpeningStock}</option>
                <option value="STOCK_ADJUSTMENT">
                  {tm.logTypeStockAdjustment}
                </option>
                <option value="CATALOG_CREATED">
                  {tm.logTypeCatalogCreated}
                </option>
                <option value="CATALOG_UPDATED">
                  {tm.logTypeCatalogUpdated}
                </option>
              </select>
            </div>

            {/* 5. Document Status */}
            <div>
              <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {tm.filterDocStatus}
              </label>
              <select
                value={docStatusFilter}
                onChange={(e) =>
                  setDocStatusFilter(e.target.value as DocStatusFilter)
                }
                className={`${CONTROL_CLASS} cursor-pointer`}
              >
                <option value="ALL">{tm.docStatusAll}</option>
                <option value="COMPLETE">{tm.docStatusComplete}</option>
                <option value="DOCS_PENDING">{tm.docStatusPending}</option>
              </select>
            </div>
          </div>

          {datePreset === 'CUSTOM' && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  {tm.filterDateFrom}
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className={CONTROL_CLASS}
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  {tm.filterDateTo}
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className={CONTROL_CLASS}
                />
              </div>
            </div>
          )}
        </div>

        {/* Search Input */}
        <div className="relative">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={tm.searchPlaceholder}
            className="w-full min-h-[44px] h-11 sm:h-10 pl-10 pr-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-sans"
          />
          <svg
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </div>

        {/* Mobile (< md) Summary Cards */}
        <div className="md:hidden space-y-3">
          {loading ? (
            <div className="p-8 text-center text-xs font-light text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
              {tc.loading}
            </div>
          ) : filteredTransactions.length === 0 ? (
            <div className="p-8 text-center text-xs font-light text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
              {tm.emptyLogs}
            </div>
          ) : (
            filteredTransactions.map((tx) => {
              const item = tx.catalog_item;
              const isOpening = tx.movement_type === 'OPENING_STOCK';
              const isAdjustment = tx.movement_type === 'STOCK_ADJUSTMENT';
              const signedDelta = getSignedMovementDelta(tx);
              const isNegative = signedDelta < 0;
              const isMod = isCatalogAuditType(tx.movement_type);
              const modSummary = formatChangedFieldsBadgeList(
                tx.changed_fields
              );

              return (
                <div
                  key={`mob-tx-${tx.transaction_id}`}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {tx.transaction_code}
                      </div>
                      <div className="text-[10px] font-light text-slate-400">
                        {tx.created_at
                          ? new Date(tx.created_at).toLocaleString(
                              lang === 'tr' ? 'tr-TR' : 'en-US'
                            )
                          : '—'}
                      </div>
                    </div>
                    {renderMovementBadge(tx)}
                  </div>

                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {lang === 'tr'
                        ? item?.item_name_tr
                        : item?.item_name_en || item?.item_name_tr || '—'}
                    </div>
                    <div className="text-[10px] font-mono font-light text-slate-400">
                      {item?.legacy_code || tx.catalog_item_id} • {tx.depot_id}
                    </div>
                  </div>

                  {isMod ? (
                    <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px]">
                      <div className="font-bold text-slate-700 dark:text-slate-200">
                        {tx.actor_name || 'System'}
                      </div>
                      <div className="font-light text-slate-500 dark:text-slate-400">
                        {modSummary.items.length > 0
                          ? modSummary.items.join(' • ')
                          : tx.notes || modSummary.action || '—'}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">
                          {tm.thAmount}
                        </span>
                        <span
                          className={`text-sm font-bold ${
                            isNegative
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {isNegative ? '-' : '+'}
                          {Math.abs(signedDelta)} {item?.unit_of_measure}
                        </span>
                        {isAdjustment && tx.notes && (
                          <span className="block text-[10px] font-light text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {tx.notes}
                          </span>
                        )}
                      </div>

                      <div className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">
                          {td.thValuedCost}
                        </span>
                        {canViewFinancials ? (
                          <span className="text-sm font-light text-slate-800 dark:text-slate-200">
                            €
                            {Number(
                              tx.final_valued_cost_eur || 0
                            ).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-400">
                            {tm.financialMasked}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {!isMod && canViewFinancials && hasMovementDocAlert(tx) && (
                    <button
                      type="button"
                      onClick={() => handleOpenDocDrawer(tx)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-xl cursor-pointer"
                    >
                      {lang === 'tr' ? 'Evrak Tamamla' : 'Resolve Docs'}
                    </button>
                  )}
                  {isOpening && tx.receipt_document_url && (
                    <a
                      href={tx.receipt_document_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block w-full text-center min-h-[36px] px-3 py-1.5 text-[11px] font-bold text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/50 border border-cyan-200 dark:border-cyan-800 rounded-xl"
                    >
                      {tm.viewOpeningReceipt}
                    </a>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop (md:+) Unified Movement & Modification Table */}
        <div className="hidden md:block w-full overflow-x-auto touch-scroll-x rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
            <thead className="bg-blue-50/95 dark:bg-blue-950/45 border-b border-blue-200 dark:border-blue-800/60 font-bold uppercase text-[10px] text-blue-950 dark:text-blue-100 tracking-wider">
              <tr>
                <th className="px-4 py-3">{td.thTxCode}</th>
                <th className="px-4 py-3">{td.thMaterial}</th>
                <th className="px-4 py-3">{tm.thDetails}</th>
                <th className="px-4 py-3">{tm.thActor}</th>
                <th className="px-4 py-3 text-right">{tm.thAmount}</th>
                <th className="px-4 py-3 text-right">{td.thValuedCost}</th>
                <th className="px-4 py-3">{td.thDocs}</th>
                <th className="px-4 py-3 text-center">{td.thDeliveryStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300 font-sans">
              {loading ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-slate-400 font-light"
                  >
                    {tc.loading}
                  </td>
                </tr>
              ) : filteredTransactions.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-10 text-center font-light text-slate-400"
                  >
                    {tm.emptyLogs}
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => {
                  const item = tx.catalog_item;
                  const isOutbound = tx.movement_type === 'OUTBOUND_HANDOVER';
                  const isOpening = tx.movement_type === 'OPENING_STOCK';
                  const isAdjustment = tx.movement_type === 'STOCK_ADJUSTMENT';
                  const signedDelta = getSignedMovementDelta(tx);
                  const isNegative = signedDelta < 0;
                  const isMod = isCatalogAuditType(tx.movement_type);
                  const modSummary = formatChangedFieldsBadgeList(
                    tx.changed_fields
                  );

                  return (
                    <tr
                      key={tx.transaction_id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {tx.transaction_code}
                        </div>
                        <div className="text-[10px] font-light text-slate-400">
                          {tx.created_at
                            ? new Date(tx.created_at).toLocaleString(
                                lang === 'tr' ? 'tr-TR' : 'en-US'
                              )
                            : '—'}
                        </div>
                        <div className="mt-1">{renderMovementBadge(tx)}</div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {lang === 'tr'
                            ? item?.item_name_tr
                            : item?.item_name_en || item?.item_name_tr || '—'}
                        </div>
                        <div className="text-[10px] font-mono font-light text-slate-400">
                          {item?.legacy_code || tx.catalog_item_id}
                          {item?.category ? ` • ${item.category}` : ''}
                        </div>
                      </td>

                      <td className="px-4 py-3 max-w-xs">
                        {isMod ? (
                          <div className="space-y-1">
                            {modSummary.action && (
                              <span className="inline-block px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {modSummary.action}
                              </span>
                            )}
                            {modSummary.items.length > 0 ? (
                              <div className="text-[11px] font-light text-slate-600 dark:text-slate-300 break-words">
                                {modSummary.items.slice(0, 3).join(' • ')}
                                {modSummary.items.length > 3
                                  ? ` (+${modSummary.items.length - 3})`
                                  : ''}
                              </div>
                            ) : (
                              <div className="text-[11px] font-light text-slate-500 dark:text-slate-400 break-words">
                                {tx.notes || '—'}
                              </div>
                            )}
                          </div>
                        ) : isAdjustment ? (
                          <div className="space-y-0.5">
                            {modSummary.items.length > 0 && (
                              <div className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300">
                                {modSummary.items[0]}
                              </div>
                            )}
                            <div className="text-[11px] font-light text-slate-500 dark:text-slate-400 break-words">
                              {tx.notes || '—'}
                            </div>
                          </div>
                        ) : isOutbound ? (
                          <div>
                            <div className="font-bold text-slate-800 dark:text-slate-200">
                              {tx.target_building_id || '—'}
                            </div>
                            {tx.target_unit_label && (
                              <div className="text-[11px] font-light text-slate-400">
                                {lang === 'tr'
                                  ? 'Daire / Mahal:'
                                  : 'Unit / Room:'}{' '}
                                {tx.target_unit_label}
                              </div>
                            )}
                            {tx.requisition_id ? (
                              <div className="text-[10px] font-mono font-bold text-blue-600 dark:text-blue-400">
                                {tx.requisition_id}
                              </div>
                            ) : (
                              <div className="text-[10px] font-mono text-rose-500 font-bold">
                                {td.reqMissing}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                            {tx.supplier_name || 'Caesar Central Supply'}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-[11px] font-light text-slate-700 dark:text-slate-300">
                        {tx.actor_name || tx.confirmed_by_uuid || '—'}
                      </td>

                      <td className="px-4 py-3 text-right">
                        {isMod ? (
                          <span className="text-[11px] font-mono font-light text-slate-400">
                            MOD
                          </span>
                        ) : (
                          <>
                            <span
                              className={`text-sm font-light ${
                                isNegative
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {isNegative ? '-' : '+'}
                              {Math.abs(signedDelta)}
                            </span>
                            <span className="text-[11px] font-light text-slate-400 ml-1">
                              {item?.unit_of_measure}
                            </span>
                          </>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right font-light text-slate-800 dark:text-slate-200">
                        {canViewFinancials ? (
                          isMod ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <>
                              €
                              {Number(
                                tx.final_valued_cost_eur || 0
                              ).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                              })}
                            </>
                          )
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                            {tm.financialMasked}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {isMod || isAdjustment ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-light bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                            {lang === 'tr' ? 'Denetim Kaydı' : 'Audit Entry'}
                          </span>
                        ) : isOpening ? (
                          <div className="flex flex-col space-y-1">
                            {tx.receipt_document_url ? (
                              <a
                                href={tx.receipt_document_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-700 dark:text-cyan-300 underline"
                              >
                                {tm.viewOpeningReceipt}
                              </a>
                            ) : tx.irsaliye_number ? (
                              <div className="text-[11px]">
                                <span className="text-[10px] text-slate-400 font-light mr-1">
                                  {lang === 'tr' ? 'İrsaliye:' : 'Dispatch:'}
                                </span>
                                <span className="font-mono text-slate-800 dark:text-slate-200 font-light">
                                  {tx.irsaliye_number}
                                </span>
                              </div>
                            ) : (
                              <span className="text-rose-500 text-[11px] font-bold">
                                {td.docsPendingBadge}
                              </span>
                            )}
                            {canViewFinancials && hasMovementDocAlert(tx) && (
                              <button
                                type="button"
                                onClick={() => handleOpenDocDrawer(tx)}
                                className="mt-1 min-h-[32px] px-2.5 py-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-lg hover:bg-amber-100 transition-colors w-fit cursor-pointer"
                              >
                                {lang === 'tr'
                                  ? 'Evrak Tamamla'
                                  : 'Resolve Docs'}
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col space-y-1">
                            <div className="text-[11px]">
                              <span className="text-[10px] text-slate-400 font-light mr-1">
                                {lang === 'tr' ? 'İrsaliye:' : 'Dispatch:'}
                              </span>
                              {tx.irsaliye_number ? (
                                <span className="font-mono text-slate-800 dark:text-slate-200 font-light">
                                  {tx.irsaliye_number}
                                </span>
                              ) : (
                                <span className="text-rose-500 font-bold">
                                  {td.docMissing}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px]">
                              <span className="text-[10px] text-slate-400 font-light mr-1">
                                {lang === 'tr' ? 'Fatura:' : 'Invoice:'}
                              </span>
                              {tx.invoice_number ? (
                                <span className="font-mono text-slate-800 dark:text-slate-200 font-light">
                                  {tx.invoice_number}
                                </span>
                              ) : (
                                <span className="text-rose-500 font-bold">
                                  {td.docMissing}
                                </span>
                              )}
                            </div>

                            {canViewFinancials && hasMovementDocAlert(tx) && (
                              <button
                                type="button"
                                onClick={() => handleOpenDocDrawer(tx)}
                                className="mt-1 min-h-[32px] px-2.5 py-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-lg hover:bg-amber-100 transition-colors w-fit cursor-pointer"
                              >
                                {lang === 'tr'
                                  ? 'Evrak Tamamla'
                                  : 'Resolve Docs'}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-center">
                        {isMod || isAdjustment ? (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isAdjustment
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                            }`}
                          >
                            ✓ {lang === 'tr' ? 'KAYDEDİLDİ' : 'LOGGED'}
                          </span>
                        ) : isOpening ? (
                          hasMovementDocAlert(tx) ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                              ⏳ {td.docsPendingBadge}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                              ✓ {td.docsOk}
                            </span>
                          )
                        ) : tx.delivery_confirmed ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
                            ✓ {td.delivered}
                          </span>
                        ) : (
                          <div className="flex flex-col items-center space-y-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400">
                              ⏳ {td.pendingDelivery}
                            </span>
                            {canConfirm && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleConfirmDelivery(tx.transaction_id)
                                }
                                className="min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors shadow-xs cursor-pointer"
                              >
                                {td.btnConfirmDelivery}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Missing Documents Resolution Drawer (Tiers 0–2) */}
      {isDocDrawerOpen && selectedTxForDocs && canViewFinancials && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/60 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md h-full max-h-[100dvh] overflow-y-auto bg-white dark:bg-[#0f172a] shadow-2xl p-5 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col justify-between border-l border-slate-200 dark:border-slate-800">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white uppercase">
                    {td.modalMissingDocsTitle}
                  </h3>
                  <p className="text-xs font-mono font-light text-slate-400">
                    {selectedTxForDocs.transaction_code}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDocDrawerOpen(false)}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {td.lblIrsaliyeNo}
                  </label>
                  <input
                    type="text"
                    value={docDrawerIrsaliye}
                    onChange={(e) => setDocDrawerIrsaliye(e.target.value)}
                    placeholder="IRS-2026-XXXX"
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {td.lblInvoiceNo}
                  </label>
                  <input
                    type="text"
                    value={docDrawerInvoice}
                    onChange={(e) => setDocDrawerInvoice(e.target.value)}
                    placeholder="FAT-2026-XXXX"
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {td.lblSupplier}
                  </label>
                  <input
                    type="text"
                    value={docDrawerSupplier}
                    onChange={(e) => setDocDrawerSupplier(e.target.value)}
                    placeholder="Tedarikçi Firma Adı"
                    className={CONTROL_CLASS}
                  />
                </div>

                {selectedTxForDocs.movement_type === 'OPENING_STOCK' && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase">
                      {tm.uploadOpeningReceiptLabel}
                    </label>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={(e) =>
                        setDocDrawerReceiptFile(e.target.files?.[0] || null)
                      }
                      className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 dark:file:bg-blue-950/60 dark:file:text-blue-300 cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsDocDrawerOpen(false)}
                className="min-h-[44px] px-4 py-2 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                {tc.cancel}
              </button>
              <button
                type="button"
                onClick={handleSaveMissingDocs}
                disabled={docDrawerSaving}
                className="min-h-[44px] px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {docDrawerSaving ? tc.saving : td.btnSaveDocs}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
