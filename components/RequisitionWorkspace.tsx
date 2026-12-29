'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabaseClient';
import {
  PurchaseRequisition,
  RoleTier,
  RequisitionApprovalLog,
  PortfolioProject,
  PortfolioBuilding,
  ItemLifecycleEvent,
  ItemLifecycleHistoryResponse,
} from '@/types/requisition';
import ExecutiveTelemetryStrip from '@/components/ExecutiveTelemetryStrip';
import ConfirmActionModal from '@/components/ConfirmActionModal';
import { DICTIONARY } from '@/lib/i18n';
import { useCurrency } from '@/lib/currencyContext';
import {
  canApprovePurchaseRequisition,
  canCreatePurchaseRequisition,
  PURCHASING_HIGH_VALUE_ADVISORY_EUR,
  ROLE_METADATA,
} from '@/lib/rbac';
import { exportRequisitionsCsv } from '@/lib/csvExport';

interface RequisitionWorkspaceProps {
  requisitions: PurchaseRequisition[];
  portfolioProjects?: PortfolioProject[];
  portfolioBuildings?: PortfolioBuilding[];
  currentRole: RoleTier;
  lang: 'tr' | 'en';
  onOpenIntakeEngine: () => void;
  onResubmitRequisition?: (ticket: PurchaseRequisition) => void;
  onUpdateQuota: (
    ticketId: string,
    quotaEur: number,
    supplierName: string,
    purchasingNotes: string,
    escalateToExec?: boolean
  ) => Promise<void>;
  onApproveByTechManager: (ticketId: string) => Promise<void>;
  onExecutiveAction?: (
    ticketId: string,
    action: 'APPROVED' | 'REJECTED',
    rejectionReason?: string
  ) => Promise<void>;
  onBatchAction?: (
    ticketIds: string[],
    action: 'APPROVED' | 'REJECTED'
  ) => Promise<void>;
}

function getTicketSupplier(req: PurchaseRequisition): string {
  const specs = (req.custom_technical_specs || {}) as Record<string, unknown>;
  return (
    req.supplier_name ||
    (typeof specs.supplier_name === 'string' ? specs.supplier_name : '') ||
    req.catalog_item?.supplier_name ||
    ''
  ).trim();
}

function getTicketActorLabels(req: PurchaseRequisition): string[] {
  const specs = (req.custom_technical_specs || {}) as Record<string, unknown>;
  const labels: string[] = [];
  if (typeof specs.initiator_name === 'string' && specs.initiator_name.trim()) {
    labels.push(specs.initiator_name.trim());
  }
  if (typeof specs.approver_name === 'string' && specs.approver_name.trim()) {
    labels.push(specs.approver_name.trim());
  }
  if (req.handover_recipient_role) {
    labels.push(req.handover_recipient_role);
  }
  return Array.from(new Set(labels));
}

export default function RequisitionWorkspace({
  requisitions,
  portfolioProjects = [],
  portfolioBuildings = [],
  currentRole,
  lang,
  onOpenIntakeEngine,
  onResubmitRequisition,
  onUpdateQuota,
  onApproveByTechManager,
  onExecutiveAction,
  onBatchAction,
}: RequisitionWorkspaceProps) {
  const d = DICTIONARY[lang].requisitions;
  const common = DICTIONARY[lang].common;
  const tConfirm = DICTIONARY[lang].confirm;
  const { formatMoneyFromEurLegacy } = useCurrency();

  const canApprove = canApprovePurchaseRequisition(currentRole);
  const canCreate = canCreatePurchaseRequisition(currentRole);
  const canViewFinancials = (ROLE_METADATA[currentRole]?.tier ?? 4) <= 2;

  const [selectedTicket, setSelectedTicket] =
    useState<PurchaseRequisition | null>(null);
  const [quotaInput, setQuotaInput] = useState<string>('');
  const [supplierInput, setSupplierInput] = useState<string>('');
  const [purchasingNotesInput, setPurchasingNotesInput] = useState<string>('');
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('');

  // Multi-Filter Executive Purchasing Ledger State
  const [filterText, setFilterText] = useState<string>('');
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [domainFilter, setDomainFilter] = useState<string>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [actorFilter, setActorFilter] = useState<string>('ALL');
  const [dateFromFilter, setDateFromFilter] = useState<string>('');
  const [dateToFilter, setDateToFilter] = useState<string>('');

  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingReqConfirm, setPendingReqConfirm] = useState<{
    mode: 'BATCH' | 'SINGLE';
    action: 'APPROVED' | 'REJECTED';
    ticketId?: string;
    label?: string;
    rejectionReason?: string;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<RequisitionApprovalLog[]>([]);
  const [logsLoading, setLogsLoading] = useState<boolean>(false);

  // Item Lifecycle History Drawer State
  const [lifecycleModalItem, setLifecycleModalItem] = useState<{
    itemId: string;
    title: string;
    legacyCode?: string | null;
  } | null>(null);
  const [lifecycleEvents, setLifecycleEvents] = useState<ItemLifecycleEvent[]>(
    []
  );
  const [lifecycleCounts, setLifecycleCounts] = useState<{
    total: number;
    catalog: number;
    requisitions: number;
    approvals: number;
    depot: number;
  } | null>(null);
  const [lifecycleFilter, setLifecycleFilter] = useState<
    'ALL' | 'CATALOG' | 'REQUISITION' | 'APPROVAL' | 'DEPOT'
  >('ALL');
  const [lifecycleLoading, setLifecycleLoading] = useState<boolean>(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);

  // Build O(1) Portfolio Lookup Map
  const buildingLookup = useMemo(() => {
    const bMap = new Map<
      string,
      { building: PortfolioBuilding; project?: PortfolioProject }
    >();
    const pMap = new Map<string, PortfolioProject>();
    portfolioProjects.forEach((p) => pMap.set(p.project_id, p));
    portfolioBuildings.forEach((b) => {
      bMap.set(b.building_id, {
        building: b,
        project: pMap.get(b.project_id),
      });
    });
    return bMap;
  }, [portfolioProjects, portfolioBuildings]);

  // Distinct facet options for multi-filter bar
  const distinctSuppliers = useMemo(() => {
    const s = new Set<string>();
    requisitions.forEach((r) => {
      const sup = getTicketSupplier(r);
      if (sup) s.add(sup);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [requisitions]);

  const distinctCategories = useMemo(() => {
    const s = new Set<string>();
    requisitions.forEach((r) => {
      if (r.catalog_item?.category) s.add(r.catalog_item.category);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [requisitions]);

  const distinctActors = useMemo(() => {
    const s = new Set<string>();
    requisitions.forEach((r) => {
      getTicketActorLabels(r).forEach((lbl) => s.add(lbl));
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [requisitions]);

  const normalizeLocaleText = (
    text: string,
    currentLang: 'tr' | 'en'
  ): string => {
    if (!text) return '';
    return currentLang === 'tr'
      ? text.toLocaleLowerCase('tr-TR')
      : text.toLowerCase();
  };

  const normalizedFilter = normalizeLocaleText(filterText, lang);

  const filteredTickets = useMemo(() => {
    return requisitions.filter((req) => {
      const rawItemName =
        lang === 'tr'
          ? req.catalog_item?.item_name_tr || ''
          : req.catalog_item?.item_name_en ||
            req.catalog_item?.item_name_tr ||
            '';

      const resolved = buildingLookup.get(req.location_block_id);
      const specs = (req.custom_technical_specs || {}) as Record<
        string,
        unknown
      >;
      const reqProjectId =
        resolved?.project?.project_id ||
        (typeof specs.project_id === 'string' ? specs.project_id : '');
      const projectName = resolved?.project?.project_name || '';
      const buildingName = resolved?.building?.building_name || '';
      const supplier = getTicketSupplier(req);
      const sku = req.catalog_item?.legacy_code || '';
      const barcode = req.catalog_item?.barcode_ean || '';

      if (normalizedFilter) {
        const haystack = [
          req.ticket_id,
          req.location_block_id,
          rawItemName,
          projectName,
          buildingName,
          supplier,
          sku,
          barcode,
          req.cloned_from_ticket_id || '',
        ]
          .map((f) => normalizeLocaleText(f, lang))
          .join(' ');
        if (!haystack.includes(normalizedFilter)) return false;
      }

      if (projectFilter !== 'ALL' && reqProjectId !== projectFilter) {
        return false;
      }

      if (domainFilter !== 'ALL') {
        const matchesDomain = req.catalog_item?.product_domain === domainFilter;
        const matchesCat = req.catalog_item?.category === domainFilter;
        if (!matchesDomain && !matchesCat) return false;
      }

      if (supplierFilter !== 'ALL' && supplier !== supplierFilter) {
        return false;
      }

      if (statusFilter !== 'ALL' && req.live_status !== statusFilter) {
        return false;
      }

      if (actorFilter !== 'ALL') {
        const actors = getTicketActorLabels(req);
        if (!actors.includes(actorFilter)) return false;
      }

      if (dateFromFilter) {
        const fromMs = new Date(`${dateFromFilter}T00:00:00.000Z`).getTime();
        const createdMs = new Date(req.created_at).getTime();
        if (Number.isFinite(fromMs) && createdMs < fromMs) return false;
      }

      if (dateToFilter) {
        const toMs = new Date(`${dateToFilter}T23:59:59.999Z`).getTime();
        const createdMs = new Date(req.created_at).getTime();
        if (Number.isFinite(toMs) && createdMs > toMs) return false;
      }

      return true;
    });
  }, [
    requisitions,
    lang,
    buildingLookup,
    normalizedFilter,
    projectFilter,
    domainFilter,
    supplierFilter,
    statusFilter,
    actorFilter,
    dateFromFilter,
    dateToFilter,
  ]);

  const hasActiveFilters =
    Boolean(filterText) ||
    projectFilter !== 'ALL' ||
    domainFilter !== 'ALL' ||
    supplierFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    actorFilter !== 'ALL' ||
    Boolean(dateFromFilter) ||
    Boolean(dateToFilter);

  const resetAllFilters = () => {
    setFilterText('');
    setProjectFilter('ALL');
    setDomainFilter('ALL');
    setSupplierFilter('ALL');
    setStatusFilter('ALL');
    setActorFilter('ALL');
    setDateFromFilter('');
    setDateToFilter('');
  };

  const fetchAuditLogs = useCallback(async (requisitionId: string) => {
    setLogsLoading(true);
    const { data } = await supabase
      .from('requisition_approvals')
      .select('*')
      .eq('requisition_id', requisitionId)
      .order('created_at', { ascending: false });

    if (data) {
      setAuditLogs(data as RequisitionApprovalLog[]);
    }
    setLogsLoading(false);
  }, []);

  const openItemLifecycleHistory = useCallback(
    async (
      itemId: string,
      title: string,
      legacyCode?: string | null,
      filter: 'ALL' | 'CATALOG' | 'REQUISITION' | 'APPROVAL' | 'DEPOT' = 'ALL'
    ) => {
      setLifecycleModalItem({ itemId, title, legacyCode });
      setLifecycleFilter(filter);
      setLifecycleLoading(true);
      setLifecycleError(null);
      try {
        const res = await fetch(
          `/api/depot/item-history?item_id=${encodeURIComponent(itemId)}`,
          { method: 'GET', credentials: 'include' }
        );
        const data = (await res.json()) as ItemLifecycleHistoryResponse & {
          error?: string;
        };
        if (!res.ok || !data.success) {
          setLifecycleError(
            data.error || 'Failed to load item lifecycle history.'
          );
          setLifecycleEvents([]);
        } else {
          setLifecycleEvents(data.events || []);
          setLifecycleCounts(data.counts || null);
        }
      } catch (err: unknown) {
        setLifecycleError(err instanceof Error ? err.message : String(err));
        setLifecycleEvents([]);
      } finally {
        setLifecycleLoading(false);
      }
    },
    []
  );

  const filteredLifecycleEvents = useMemo(() => {
    if (lifecycleFilter === 'ALL') return lifecycleEvents;
    return lifecycleEvents.filter(
      (ev) => ev.category_group === lifecycleFilter
    );
  }, [lifecycleEvents, lifecycleFilter]);

  const handleSelectTicket = (ticket: PurchaseRequisition) => {
    setSelectedTicket(ticket);
    setQuotaInput(ticket.purchasing_actual_quota_eur?.toString() || '');
    setSupplierInput(getTicketSupplier(ticket));
    setPurchasingNotesInput(
      (ticket.custom_technical_specs?.purchasing_notes as string) || ''
    );
    setRejectionReasonInput(ticket.rejection_reason || '');
    void fetchAuditLogs(ticket.id);
  };

  const selectableTickets = useMemo(
    () => filteredTickets.filter((t) => t.live_status !== 'REJECTED'),
    [filteredTickets]
  );

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    if (
      selectableTickets.length > 0 &&
      selectedIds.length === selectableTickets.length
    ) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableTickets.map((t) => t.id));
    }
  };

  const handleExecuteBatch = async (action: 'APPROVED' | 'REJECTED') => {
    if (!onBatchAction || selectedIds.length === 0) return;
    setActionLoading(true);
    try {
      await onBatchAction(selectedIds, action);
      setSelectedIds([]);
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveQuota = async (escalateToExec: boolean = false) => {
    if (!selectedTicket || !quotaInput || selectedTicket.live_status === 'REJECTED') {
      return;
    }
    setActionLoading(true);
    try {
      await onUpdateQuota(
        selectedTicket.id,
        Number(quotaInput),
        supplierInput,
        purchasingNotesInput,
        escalateToExec
      );
      setSelectedTicket(null);
      setQuotaInput('');
      setSupplierInput('');
      setPurchasingNotesInput('');
    } finally {
      setActionLoading(false);
    }
  };

  const handleTechApproval = async (ticketId: string) => {
    setActionLoading(true);
    try {
      await onApproveByTechManager(ticketId);
      if (selectedTicket?.id === ticketId) {
        setSelectedTicket(null);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleExportCsv = () => {
    const scopeParts = [
      projectFilter !== 'ALL' ? projectFilter : '',
      statusFilter !== 'ALL' ? statusFilter : '',
      supplierFilter !== 'ALL' ? supplierFilter : '',
    ].filter(Boolean);
    exportRequisitionsCsv(filteredTickets, {
      lang,
      canViewFinancials,
      projects: portfolioProjects,
      buildings: portfolioBuildings,
      scopeSlug: scopeParts.join('-') || 'all',
    });
  };

  return (
    <div className="font-sans text-slate-800 dark:text-slate-100 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-5 mb-5 border-b border-slate-200 dark:border-slate-800 gap-3.5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white uppercase">
            {d.title}
          </h1>
          <p className="text-xs font-light text-slate-500 dark:text-slate-400 mt-1">
            {d.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredTickets.length === 0}
            className="min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            {d.exportCsv}
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={onOpenIntakeEngine}
              className="w-full sm:w-auto min-h-[44px] h-11 sm:h-10 flex items-center justify-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2 rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              <span>{d.btnNewReq}</span>
            </button>
          )}
        </div>
      </div>

      {(currentRole === 'EXECUTIVE' ||
        currentRole === 'PURCHASING_MANAGER' ||
        currentRole === 'SYSTEM_ADMIN') && (
        <ExecutiveTelemetryStrip requisitions={requisitions} lang={lang} />
      )}

      {/* Batch Controls Bar (Authorized for Purchasing Manager + Tiers 0–1) */}
      {selectedIds.length > 0 && (
        <div className="bg-slate-900 text-white p-3 rounded-xl mb-4 flex flex-wrap items-center justify-between gap-2 shadow-lg">
          <div className="flex items-center space-x-2.5 text-xs font-light">
            <span className="font-bold bg-blue-600 px-2 py-0.5 rounded-md font-mono">
              {selectedIds.length}
            </span>
            <span>{d.batchSelected}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canApprove && onBatchAction && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setPendingReqConfirm({
                      mode: 'BATCH',
                      action: 'APPROVED',
                      label: `${selectedIds.length} ${d.batchSelected}`,
                    })
                  }
                  disabled={actionLoading}
                  className="min-h-[38px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  {d.batchApprove}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPendingReqConfirm({
                      mode: 'BATCH',
                      action: 'REJECTED',
                      label: `${selectedIds.length} ${d.batchSelected}`,
                    })
                  }
                  disabled={actionLoading}
                  className="min-h-[38px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  {d.batchReject}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="min-h-[38px] text-slate-400 hover:text-white text-xs font-light px-2 cursor-pointer"
            >
              {d.batchClear}
            </button>
          </div>
        </div>
      )}

      {/* Executive Multi-Filter Purchasing Ledger Bar */}
      <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs mb-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            type="text"
            placeholder={d.searchPlaceholder}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            className="h-10 text-xs font-light px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          />

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label={d.filterProject}
            className="h-10 px-3 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white cursor-pointer"
          >
            <option value="ALL">{d.allProjects}</option>
            {portfolioProjects.map((p) => (
              <option key={p.project_id} value={p.project_id}>
                {p.project_id} — {p.project_name}
              </option>
            ))}
          </select>

          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            aria-label={d.filterDomain}
            className="h-10 px-3 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white cursor-pointer"
          >
            <option value="ALL">{d.allDomains}</option>
            <option value="CONSTRUCTION_MATERIALS">
              {DICTIONARY[lang].catalogPicker.domainConstruction}
            </option>
            <option value="FURNISHING_AND_EQUIPMENT">
              {DICTIONARY[lang].catalogPicker.domainFurnishing}
            </option>
            {distinctCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={d.filterStatus}
            className="h-10 px-3 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white cursor-pointer"
          >
            <option value="ALL">{d.allStatuses}</option>
            <option value="DRAFTING">DRAFTING</option>
            <option value="TECH_REVIEW">TECH_REVIEW</option>
            <option value="PURCHASING_SOURCING">PURCHASING_SOURCING</option>
            <option value="EXECUTIVE_RATIFICATION">
              EXECUTIVE_RATIFICATION
            </option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-center">
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            aria-label={d.filterSupplier}
            className="h-10 px-3 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white cursor-pointer"
          >
            <option value="ALL">{d.allSuppliers}</option>
            {distinctSuppliers.map((sup) => (
              <option key={sup} value={sup}>
                {sup}
              </option>
            ))}
          </select>

          <select
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            aria-label={d.filterActor}
            className="h-10 px-3 text-xs font-bold bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white cursor-pointer"
          >
            <option value="ALL">{d.allActors}</option>
            {distinctActors.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={dateFromFilter}
            onChange={(e) => setDateFromFilter(e.target.value)}
            title={d.filterDateFrom}
            aria-label={d.filterDateFrom}
            className="h-10 px-3 text-xs font-light bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
          />

          <input
            type="date"
            value={dateToFilter}
            onChange={(e) => setDateToFilter(e.target.value)}
            title={d.filterDateTo}
            aria-label={d.filterDateTo}
            className="h-10 px-3 text-xs font-light bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
          />

          <div className="flex items-center justify-between gap-2">
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetAllFilters}
                className="h-10 px-3 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 transition-colors cursor-pointer"
              >
                {d.resetFilters}
              </button>
            ) : (
              <span />
            )}
            <div className="text-xs font-light text-slate-500 dark:text-slate-400">
              <span className="font-bold text-slate-900 dark:text-white">
                {filteredTickets.length}
              </span>{' '}
              {lang === 'tr' ? 'kayıt' : 'records'}
            </div>
          </div>
        </div>
      </div>

      {/* MOBILE (< md): REQUISITION SUMMARY CARDS */}
      <div className="md:hidden space-y-3">
        {filteredTickets.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs font-light text-slate-400 dark:text-slate-500">
            {d.noRecords}
          </div>
        ) : (
          filteredTickets.map((ticket) => {
            const effectiveEur = Number(
              ticket.purchasing_actual_quota_eur ??
                ticket.tech_approved_budget_eur ??
                0
            );
            const isHighValue = effectiveEur > PURCHASING_HIGH_VALUE_ADVISORY_EUR;
            const isRejected = ticket.live_status === 'REJECTED';
            const isOverrun =
              ticket.purchasing_actual_quota_eur !== null &&
              ticket.purchasing_actual_quota_eur >
                ticket.tech_approved_budget_eur;
            const resolved = buildingLookup.get(ticket.location_block_id);
            const materialTitle =
              lang === 'tr'
                ? ticket.catalog_item?.item_name_tr || '—'
                : ticket.catalog_item?.item_name_en ||
                  ticket.catalog_item?.item_name_tr ||
                  '—';
            const supplier = getTicketSupplier(ticket);
            const clonedFrom =
              ticket.cloned_from_ticket_id ||
              (typeof ticket.custom_technical_specs?.cloned_from_ticket_id ===
              'string'
                ? ticket.custom_technical_specs.cloned_from_ticket_id
                : null);

            return (
              <div
                key={`mob-${ticket.id}`}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center space-x-2.5 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      disabled={isRejected}
                      checked={selectedIds.includes(ticket.id)}
                      onChange={() => handleToggleSelect(ticket.id)}
                      className="w-4 h-4 rounded-sm border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                    />
                    <span className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                      {ticket.ticket_id}
                    </span>
                  </label>
                  <span
                    className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 ${
                      isRejected
                        ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                        : ticket.live_status === 'APPROVED'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {ticket.live_status}
                  </span>
                </div>

                {clonedFrom && (
                  <div className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-mono font-bold">
                    {d.clonedFromBadge} {clonedFrom}
                  </div>
                )}

                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">
                    {materialTitle}
                  </div>
                  <div className="text-[11px] font-light text-slate-400 flex flex-wrap gap-2">
                    {ticket.catalog_item?.legacy_code && (
                      <span className="font-mono text-blue-600 dark:text-blue-400 font-bold">
                        {ticket.catalog_item.legacy_code}
                      </span>
                    )}
                    {ticket.catalog_item?.category && (
                      <span>{ticket.catalog_item.category}</span>
                    )}
                    {supplier && <span>• {supplier}</span>}
                  </div>
                </div>

                {isHighValue && (
                  <div className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    {d.highValueAdvisoryBadge}
                  </div>
                )}

                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 text-xs">
                  {resolved ? (
                    <div className="space-y-1">
                      <span className="font-bold text-slate-900 dark:text-white block break-words">
                        {resolved.project?.project_name
                          ? `${resolved.project.project_name} • `
                          : ''}
                        {resolved.building.building_name}
                      </span>
                      <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400 font-bold">
                        {ticket.location_block_id}
                      </span>
                    </div>
                  ) : (
                    <span className="font-bold text-slate-900 dark:text-white block">
                      {ticket.location_block_id}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      {d.thBudget}
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {formatMoneyFromEurLegacy(
                        Number(ticket.tech_approved_budget_eur)
                      )}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      {d.thQuote}
                    </span>
                    {ticket.purchasing_actual_quota_eur !== null ? (
                      <span
                        className={`text-sm font-bold ${
                          isOverrun
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {formatMoneyFromEurLegacy(
                          Number(ticket.purchasing_actual_quota_eur)
                        )}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400 italic font-light">
                        {d.awaitingQuote}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {isRejected && canCreate && onResubmitRequisition && (
                    <button
                      type="button"
                      onClick={() => onResubmitRequisition(ticket)}
                      className="flex-1 min-h-[44px] px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 rounded-xl transition-colors border border-amber-300 dark:border-amber-800 cursor-pointer"
                    >
                      {d.btnResubmitNew}
                    </button>
                  )}
                  {ticket.catalog_item_id && (
                    <button
                      type="button"
                      onClick={() =>
                        void openItemLifecycleHistory(
                          ticket.catalog_item_id,
                          materialTitle,
                          ticket.catalog_item?.legacy_code
                        )
                      }
                      className="min-h-[44px] px-3 py-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 rounded-xl transition-colors border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                    >
                      {d.btnItemLifecycle}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSelectTicket(ticket)}
                    className="flex-1 min-h-[44px] px-3.5 py-2 text-xs font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 rounded-xl transition-colors border border-blue-200 dark:border-blue-900 cursor-pointer"
                  >
                    {d.btnInspect}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* DESKTOP (md:+): REQUISITION SUB-LEDGER TABLE */}
      <div className="hidden md:block bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="w-full overflow-x-auto touch-scroll-x">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/75 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-bold uppercase tracking-wider">
                <th className="py-3 px-4 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={
                      selectableTickets.length > 0 &&
                      selectedIds.length === selectableTickets.length
                    }
                    onChange={handleSelectAll}
                    className="rounded-sm border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </th>
                <th className="py-3 px-4">{d.thTicketId}</th>
                <th className="py-3 px-4">{d.thLocation}</th>
                <th className="py-3 px-4">{d.thMaterial}</th>
                <th className="py-3 px-4 text-right">{d.thBudget}</th>
                <th className="py-3 px-4 text-right">{d.thQuote}</th>
                <th className="py-3 px-4">{d.thStatus}</th>
                <th className="py-3 px-4 text-center">{d.thActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-light text-slate-700 dark:text-slate-300">
              {filteredTickets.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="text-center py-12 text-slate-400 dark:text-slate-500 font-light"
                  >
                    {d.noRecords}
                  </td>
                </tr>
              ) : (
                filteredTickets.map((ticket) => {
                  const effectiveEur = Number(
                    ticket.purchasing_actual_quota_eur ??
                      ticket.tech_approved_budget_eur ??
                      0
                  );
                  const isHighValue =
                    effectiveEur > PURCHASING_HIGH_VALUE_ADVISORY_EUR;
                  const isRejected = ticket.live_status === 'REJECTED';
                  const isOverrun =
                    ticket.purchasing_actual_quota_eur !== null &&
                    ticket.purchasing_actual_quota_eur >
                      ticket.tech_approved_budget_eur;

                  const resolved = buildingLookup.get(ticket.location_block_id);
                  const materialTitle =
                    lang === 'tr'
                      ? ticket.catalog_item?.item_name_tr || '—'
                      : ticket.catalog_item?.item_name_en ||
                        ticket.catalog_item?.item_name_tr ||
                        '—';
                  const supplier = getTicketSupplier(ticket);
                  const clonedFrom =
                    ticket.cloned_from_ticket_id ||
                    (typeof ticket.custom_technical_specs
                      ?.cloned_from_ticket_id === 'string'
                      ? ticket.custom_technical_specs.cloned_from_ticket_id
                      : null);

                  return (
                    <tr
                      key={ticket.id}
                      className="hover:bg-slate-50/75 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4 text-center">
                        <input
                          type="checkbox"
                          disabled={isRejected}
                          checked={selectedIds.includes(ticket.id)}
                          onChange={() => handleToggleSelect(ticket.id)}
                          className="rounded-sm border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-bold text-slate-900 dark:text-white font-mono block">
                          {ticket.ticket_id}
                        </span>
                        {clonedFrom && (
                          <span className="mt-1 inline-block px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[9px] font-mono font-bold">
                            {d.clonedFromBadge} {clonedFrom}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {resolved ? (
                          <div>
                            <span className="font-bold text-slate-900 dark:text-white block">
                              {resolved.project?.project_name
                                ? `${resolved.project.project_name} • `
                                : ''}
                              {resolved.building.building_name}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 rounded border border-blue-200/60 dark:border-blue-900/60 font-bold">
                                {ticket.location_block_id}
                              </span>
                              {resolved.building.building_type && (
                                <span className="text-[10px] text-slate-400 font-light truncate max-w-[140px]">
                                  {resolved.building.building_type}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="font-bold text-slate-900 dark:text-white block">
                            {ticket.location_block_id}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-bold text-slate-900 dark:text-white block">
                          {materialTitle}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-slate-400">
                          {ticket.catalog_item?.legacy_code && (
                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                              {ticket.catalog_item.legacy_code}
                            </span>
                          )}
                          <span>{ticket.catalog_item?.category}</span>
                          {supplier && (
                            <span className="text-slate-600 dark:text-slate-300 font-bold">
                              • {supplier}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-light text-slate-900 dark:text-white">
                        {formatMoneyFromEurLegacy(
                          Number(ticket.tech_approved_budget_eur)
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {ticket.purchasing_actual_quota_eur !== null ? (
                          <span
                            className={`font-light ${
                              isOverrun
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {formatMoneyFromEurLegacy(
                              Number(ticket.purchasing_actual_quota_eur)
                            )}
                            {isOverrun && (
                              <span className="block text-[10px] text-red-500 font-light">
                                {d.overrunBadge}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic font-light">
                            {d.awaitingQuote}
                          </span>
                        )}
                        {isHighValue && (
                          <span className="mt-1 inline-block px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            {d.highValueAdvisoryBadge}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                            isRejected
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                              : ticket.live_status === 'APPROVED'
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {ticket.live_status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {isRejected && canCreate && onResubmitRequisition && (
                            <button
                              type="button"
                              onClick={() => onResubmitRequisition(ticket)}
                              className="px-2.5 py-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 rounded-md transition-colors border border-amber-300 dark:border-amber-800 cursor-pointer"
                            >
                              {d.btnResubmitNew}
                            </button>
                          )}
                          {ticket.catalog_item_id && (
                            <button
                              type="button"
                              onClick={() =>
                                void openItemLifecycleHistory(
                                  ticket.catalog_item_id,
                                  materialTitle,
                                  ticket.catalog_item?.legacy_code
                                )
                              }
                              className="px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 rounded-md transition-colors border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                            >
                              {d.btnItemLifecycle}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSelectTicket(ticket)}
                            className="px-3 py-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 rounded-md transition-colors border border-blue-200 dark:border-blue-900 cursor-pointer"
                          >
                            {d.btnInspect}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sliding Inspection & Governance Drawer */}
      {selectedTicket && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex justify-end z-50">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full max-h-[100dvh] shadow-2xl p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto flex flex-col justify-between border-l border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex justify-between items-center pb-4 mb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white font-mono">
                    {selectedTicket.ticket_id}
                  </h3>
                  <p className="text-xs font-light text-slate-500 dark:text-slate-400">
                    {lang === 'tr'
                      ? 'Talep Detay ve Süreç Günlüğü'
                      : 'Requisition Dossier & Process History'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 text-xl font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-4 text-xs font-light">
                {/* One-Way Rejection Lock Banner */}
                {selectedTicket.live_status === 'REJECTED' && (
                  <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 space-y-2.5">
                    <div className="text-xs font-bold text-rose-800 dark:text-rose-300">
                      {d.rejectedImmutableBanner}
                    </div>
                    {selectedTicket.rejection_reason && (
                      <div className="text-[11px] text-rose-700 dark:text-rose-200">
                        <b>{d.rejectionReasonLabel}:</b>{' '}
                        {selectedTicket.rejection_reason}
                      </div>
                    )}
                    {canCreate && onResubmitRequisition && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedTicket;
                          setSelectedTicket(null);
                          onResubmitRequisition(target);
                        }}
                        className="w-full h-10 px-4 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer"
                      >
                        {d.btnResubmitNew}
                      </button>
                    )}
                  </div>
                )}

                {/* > €15,000 Internal Review Advisory */}
                {Number(
                  selectedTicket.purchasing_actual_quota_eur ??
                    selectedTicket.tech_approved_budget_eur ??
                    0
                ) > PURCHASING_HIGH_VALUE_ADVISORY_EUR && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-bold">
                    {d.highValueAdvisoryBadge}
                  </div>
                )}

                {/* Location dossier card */}
                {(() => {
                  const resolved = buildingLookup.get(
                    selectedTicket.location_block_id
                  );
                  return (
                    <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {lang === 'tr'
                            ? 'Lokasyon / Proje & Blok:'
                            : 'Location / Project & Block:'}
                        </span>
                        <span className="font-mono text-[10px] bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded border border-blue-200/60 dark:border-blue-900/60 font-bold">
                          {selectedTicket.location_block_id}
                        </span>
                      </div>
                      {resolved ? (
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {resolved.project?.project_name} •{' '}
                            {resolved.building.building_name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-light mt-0.5 flex flex-wrap gap-2">
                            <span>
                              <b>{lang === 'tr' ? 'Yapı Tipi:' : 'Type:'}</b>{' '}
                              {resolved.building.building_type}
                            </span>
                            {resolved.building.category_name && (
                              <span>
                                <b>
                                  {lang === 'tr' ? 'Kategori:' : 'Category:'}
                                </b>{' '}
                                {resolved.building.category_name}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {selectedTicket.location_block_id}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Technical & Catalog specs card */}
                <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      {lang === 'tr'
                        ? 'Teknik Şartname & Katalog:'
                        : 'Technical Specifications & Catalog:'}
                    </span>
                    {selectedTicket.catalog_item_id && (
                      <button
                        type="button"
                        onClick={() =>
                          void openItemLifecycleHistory(
                            selectedTicket.catalog_item_id,
                            lang === 'tr'
                              ? selectedTicket.catalog_item?.item_name_tr ||
                                  selectedTicket.catalog_item_id
                              : selectedTicket.catalog_item?.item_name_en ||
                                  selectedTicket.catalog_item?.item_name_tr ||
                                  selectedTicket.catalog_item_id,
                            selectedTicket.catalog_item?.legacy_code
                          )
                        }
                        className="px-2 py-1 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                      >
                        {d.btnItemLifecycle} →
                      </button>
                    )}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {(selectedTicket.custom_technical_specs
                      ?.special_notes as string) ||
                      (lang === 'tr'
                        ? 'Özel not girilmemiş.'
                        : 'No notes recorded.')}
                  </p>
                  <div className="text-slate-500 dark:text-slate-400">
                    <b>{lang === 'tr' ? 'Marka:' : 'Brand:'}</b>{' '}
                    {(selectedTicket.custom_technical_specs
                      ?.brand_preference as string) || 'Standard'}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    <b>
                      {lang === 'tr'
                        ? 'Onaylı Bütçe Limiti:'
                        : 'Approved Budget Ceiling:'}
                    </b>{' '}
                    {formatMoneyFromEurLegacy(
                      Number(selectedTicket.tech_approved_budget_eur)
                    )}
                  </div>
                </div>

                {/* Tech Manager Lock (Disabled when REJECTED) */}
                {selectedTicket.live_status !== 'REJECTED' &&
                  currentRole === 'TECH_OFFICE_MANAGER' &&
                  (selectedTicket.live_status === 'DRAFTING' ||
                    selectedTicket.live_status === 'TECH_REVIEW') && (
                    <div className="bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 space-y-3">
                      <h4 className="text-xs font-bold text-emerald-900 dark:text-emerald-300 uppercase">
                        {lang === 'tr'
                          ? 'Teknik Ofis Bütçe Kilidi ve Devir Onayı'
                          : 'Technical Office Budget Lock & Handover'}
                      </h4>
                      <button
                        type="button"
                        onClick={() => handleTechApproval(selectedTicket.id)}
                        disabled={actionLoading}
                        className="w-full min-h-[44px] bg-emerald-600 text-white font-bold px-4 py-2 rounded-xl text-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                      >
                        {actionLoading
                          ? '...'
                          : lang === 'tr'
                            ? 'Bütçeyi Kilitle ve Devret →'
                            : 'Lock Budget & Handover →'}
                      </button>
                    </div>
                  )}

                {/* Purchasing Sourcing Quota Form (Disabled when REJECTED) */}
                {selectedTicket.live_status !== 'REJECTED' &&
                  (currentRole === 'PURCHASING_AGENT' ||
                    currentRole === 'PURCHASING_MANAGER' ||
                    currentRole === 'SYSTEM_ADMIN') && (
                    <div className="bg-blue-50/50 dark:bg-blue-950/40 p-4 rounded-xl border border-blue-200 dark:border-blue-800 space-y-3">
                      <h4 className="text-xs font-bold text-blue-900 dark:text-blue-300 uppercase">
                        {lang === 'tr'
                          ? 'Satın Alma Kotası & Tedarikçi Yönetimi'
                          : 'Supplier Sourcing & Quota Entry'}
                      </h4>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                          {lang === 'tr'
                            ? 'Tedarikçi Firma Adı:'
                            : 'Supplier Vendor Name:'}
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Sika Akdeniz Ltd."
                          value={supplierInput}
                          onChange={(e) => setSupplierInput(e.target.value)}
                          className="w-full h-10 text-xs font-light px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                          {lang === 'tr'
                            ? 'Tedarikçi Teklifi (Toplam EUR):'
                            : 'Supplier Quota (Total EUR):'}
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 2450.00"
                          value={quotaInput}
                          onChange={(e) => setQuotaInput(e.target.value)}
                          className="w-full h-10 text-xs font-light px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                          {lang === 'tr'
                            ? 'Satın Alma Notu & Gerekçe:'
                            : 'Purchasing Variance Justification:'}
                        </label>
                        <textarea
                          rows={2}
                          value={purchasingNotesInput}
                          onChange={(e) =>
                            setPurchasingNotesInput(e.target.value)
                          }
                          className="w-full text-xs font-light px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSaveQuota(false)}
                        disabled={actionLoading || !quotaInput}
                        className="w-full h-10 bg-blue-600 text-white font-bold px-4 py-2 rounded-xl text-xs hover:bg-blue-700 transition-colors disabled:bg-slate-300 dark:disabled:bg-slate-800 cursor-pointer"
                      >
                        {actionLoading
                          ? '...'
                          : lang === 'tr'
                            ? 'Kotayı Kaydet'
                            : 'Save Supplier Quota'}
                      </button>
                    </div>
                  )}

                {/* Unified Approval Desk: Purchasing Manager (Tier 2) + Tiers 0–1 across ALL amounts */}
                {selectedTicket.live_status !== 'REJECTED' &&
                  selectedTicket.live_status !== 'APPROVED' &&
                  canApprove &&
                  onExecutiveAction && (
                    <div className="bg-emerald-50/70 dark:bg-emerald-950/30 p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 space-y-3">
                      <h4 className="text-xs font-bold text-emerald-900 dark:text-emerald-300 uppercase">
                        {lang === 'tr'
                          ? 'Satın Alma & Yönetim Nihai Onay Masası'
                          : 'Purchasing Manager & Executive Approval Desk'}
                      </h4>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                          {d.rejectionReasonLabel}
                        </label>
                        <input
                          type="text"
                          value={rejectionReasonInput}
                          onChange={(e) =>
                            setRejectionReasonInput(e.target.value)
                          }
                          placeholder={d.rejectionReasonPlaceholder}
                          className="w-full h-10 text-xs font-light px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="flex space-x-2">
                        <button
                          type="button"
                          onClick={() =>
                            setPendingReqConfirm({
                              mode: 'SINGLE',
                              action: 'APPROVED',
                              ticketId: selectedTicket.id,
                              label: selectedTicket.ticket_id,
                            })
                          }
                          disabled={actionLoading}
                          className="flex-1 min-h-[44px] bg-emerald-600 text-white font-bold px-3 py-2 rounded-xl text-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                        >
                          {d.btnApproveReq}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingReqConfirm({
                              mode: 'SINGLE',
                              action: 'REJECTED',
                              ticketId: selectedTicket.id,
                              label: selectedTicket.ticket_id,
                              rejectionReason: rejectionReasonInput.trim(),
                            })
                          }
                          disabled={actionLoading}
                          className="flex-1 min-h-[44px] bg-red-600 text-white font-bold px-3 py-2 rounded-xl text-xs hover:bg-red-700 transition-colors cursor-pointer"
                        >
                          {d.btnRejectReq}
                        </button>
                      </div>
                    </div>
                  )}

                {/* Audit History */}
                <div className="mt-6 border-t border-slate-200 dark:border-slate-800 pt-4">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                    {lang === 'tr'
                      ? 'Tarihçe ve Denetim Kayıtları'
                      : 'Immutable Audit History'}
                  </h4>
                  {logsLoading ? (
                    <div className="text-[11px] text-slate-400 py-2 font-light">
                      {common.loading}
                    </div>
                  ) : auditLogs.length === 0 ? (
                    <div className="text-[11px] text-slate-400 py-2 font-light">
                      {lang === 'tr'
                        ? 'Henüz denetim kaydı bulunmuyor.'
                        : 'No audit entries recorded yet.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="bg-slate-50 dark:bg-slate-800/40 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px]"
                        >
                          <div className="flex justify-between text-slate-500 dark:text-slate-400 mb-1">
                            <span className="font-bold text-slate-800 dark:text-slate-200">
                              {log.action}
                            </span>
                            <span className="font-mono font-light">
                              {new Date(log.created_at).toLocaleString(
                                lang === 'tr' ? 'tr-TR' : 'en-US'
                              )}
                            </span>
                          </div>
                          <div className="text-slate-400 font-light truncate">
                            Actor: {log.actor_uuid}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-center">
              <span className="text-[11px] text-slate-400 font-light font-mono">
                {new Date(selectedTicket.created_at).toLocaleString(
                  lang === 'tr' ? 'tr-TR' : 'en-US'
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Item Lifecycle History Drawer (Keyed on item_id) */}
      {lifecycleModalItem && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex justify-end z-[60]">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full max-h-[100dvh] shadow-2xl p-4 sm:p-6 overflow-y-auto border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                    {lifecycleModalItem.legacyCode ||
                      lifecycleModalItem.itemId.slice(0, 8)}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {d.lifecycleDrawerTitle}
                  </h3>
                </div>
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200 mt-1 truncate">
                  {lifecycleModalItem.title}
                </p>
                <p className="text-[11px] font-light text-slate-400">
                  {d.lifecycleDrawerSub} •{' '}
                  <span className="font-mono">{lifecycleModalItem.itemId}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLifecycleModalItem(null)}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 text-lg font-bold cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap gap-2 py-3 border-b border-slate-100 dark:border-slate-800">
              {(
                [
                  { key: 'ALL' as const, label: d.lifecycleFilterAll, count: lifecycleCounts?.total },
                  { key: 'CATALOG' as const, label: d.lifecycleFilterCatalog, count: lifecycleCounts?.catalog },
                  { key: 'REQUISITION' as const, label: d.lifecycleFilterRequisition, count: lifecycleCounts?.requisitions },
                  { key: 'APPROVAL' as const, label: d.lifecycleFilterApproval, count: lifecycleCounts?.approvals },
                  { key: 'DEPOT' as const, label: d.lifecycleFilterDepot, count: lifecycleCounts?.depot },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setLifecycleFilter(tab.key)}
                  className={`h-8 px-3 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    lifecycleFilter === tab.key
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {tab.label}
                  {tab.count !== undefined ? ` (${tab.count})` : ''}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-3">
              {lifecycleLoading ? (
                <div className="py-12 text-center text-xs font-light text-slate-400">
                  {common.loading}
                </div>
              ) : lifecycleError ? (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
                  {lifecycleError}
                </div>
              ) : filteredLifecycleEvents.length === 0 ? (
                <div className="py-12 text-center text-xs font-light text-slate-400">
                  {d.lifecycleEmpty}
                </div>
              ) : (
                filteredLifecycleEvents.map((ev) => (
                  <div
                    key={ev.event_id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                          {ev.category_group}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {ev.title}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-light text-slate-400">
                        {new Date(ev.timestamp).toLocaleString(
                          lang === 'tr' ? 'tr-TR' : 'en-US'
                        )}
                      </span>
                    </div>
                    <div className="text-xs font-light text-slate-600 dark:text-slate-300">
                      {ev.subtitle} • <b>{ev.actor_label}</b>
                      {ev.supplier_name ? ` • ${ev.supplier_name}` : ''}
                      {ev.location_label ? ` • ${ev.location_label}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                      {ev.status_badge && (
                        <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold">
                          {ev.status_badge}
                        </span>
                      )}
                      {ev.quantity !== null && ev.quantity !== undefined && (
                        <span className="font-bold text-blue-600 dark:text-blue-400">
                          {ev.quantity > 0 ? `+${ev.quantity}` : ev.quantity}{' '}
                          {ev.unit_of_measure || ''}
                        </span>
                      )}
                      {canViewFinancials &&
                        ev.amount_eur !== null &&
                        ev.amount_eur !== undefined && (
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {formatMoneyFromEurLegacy(Number(ev.amount_eur))}
                          </span>
                        )}
                      {ev.document_url && (
                        <a
                          href={ev.document_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-cyan-600 dark:text-cyan-400 underline font-sans font-bold"
                        >
                          {ev.document_ref || 'Receipt / PDF'} →
                        </a>
                      )}
                    </div>
                    {ev.notes && (
                      <div className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                        {ev.notes}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal
        isOpen={Boolean(pendingReqConfirm)}
        variant={pendingReqConfirm?.action === 'REJECTED' ? 'danger' : 'primary'}
        title={
          pendingReqConfirm?.action === 'REJECTED'
            ? tConfirm.reqRejectTitle
            : tConfirm.reqApproveTitle
        }
        description={
          pendingReqConfirm?.action === 'REJECTED'
            ? tConfirm.reqRejectDesc
            : tConfirm.reqApproveDesc
        }
        contextBadge={pendingReqConfirm?.label || null}
        confirmLabel={
          actionLoading
            ? common.loading
            : pendingReqConfirm?.action === 'REJECTED'
              ? tConfirm.reqRejectBtn
              : tConfirm.reqApproveBtn
        }
        cancelLabel={common.cancel}
        loading={actionLoading}
        onConfirm={async () => {
          if (!pendingReqConfirm) return;
          const reqAction = pendingReqConfirm;
          setPendingReqConfirm(null);
          if (reqAction.mode === 'BATCH') {
            await handleExecuteBatch(reqAction.action);
          } else if (
            reqAction.mode === 'SINGLE' &&
            reqAction.ticketId &&
            onExecutiveAction
          ) {
            setActionLoading(true);
            try {
              await onExecutiveAction(
                reqAction.ticketId,
                reqAction.action,
                reqAction.rejectionReason
              );
              setSelectedTicket(null);
            } finally {
              setActionLoading(false);
            }
          }
        }}
        onCancel={() => setPendingReqConfirm(null)}
      />
    </div>
  );
}
