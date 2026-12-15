'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabaseClient';
import {
  InventoryCatalogItem,
  DepotStockBalance,
  DepotTransaction,
  AssetRegisterItem,
  DepotLocation,
  RoleTier,
  PortfolioProject,
  PortfolioBuilding,
} from '@/types/requisition';
import { canEditDepotStock, hasViewAccess } from '@/lib/rbac';
import { DICTIONARY } from '@/lib/i18n';
import MobileBarcodeScannerModal from '@/components/MobileBarcodeScannerModal';
import ItemDetailsModal, {
  getItemComplianceIssues,
  getComplianceIssueLabel,
  hasItemReceiptDocument,
} from '@/components/ItemDetailsModal';
import DepotCategoryPieChart from '@/components/DepotCategoryPieChart';
import ConfirmActionModal from '@/components/ConfirmActionModal';
import {
  exportDepotBalancesCsv,
  exportDepotAssetsCsv,
} from '@/lib/csvExport';
import { useCurrency } from '@/lib/currencyContext';
import {
  CURRENCY_SYMBOLS,
  convertCurrencyFromGbp,
  resolveItemUnitCostGbp,
  resolveItemValuedPriceGbp,
} from '@/lib/fxRates';
import { IkeaFilterMode, isIkeaCatalogItem } from '@/lib/catalogTags';

const TIER_0_TO_2_FINANCIAL_ROLES: RoleTier[] = [
  'SYSTEM_ADMIN',
  'EXECUTIVE',
  'TECH_OFFICE_MANAGER',
  'DEPOT_MANAGER',
];

const CONTROL_CLASS =
  'w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500';

export function hasMovementDocAlert(tx: DepotTransaction): boolean {
  if (
    tx.movement_type === 'CATALOG_MODIFICATION' ||
    tx.movement_type === 'CATALOG_CREATED' ||
    tx.movement_type === 'CATALOG_UPDATED' ||
    tx.movement_type === 'CATALOG_DELETED'
  ) {
    return false;
  }
  if (tx.movement_type === 'OPENING_STOCK') {
    return !tx.receipt_document_url?.trim() && !tx.irsaliye_number?.trim();
  }
  if (tx.movement_type === 'INBOUND_RECEIPT') {
    return !tx.irsaliye_number?.trim() || !tx.invoice_number?.trim();
  }
  if (tx.movement_type === 'OUTBOUND_HANDOVER') {
    const recipient = (
      tx as DepotTransaction & { recipient_name?: string | null }
    ).recipient_name;
    return !recipient?.trim() && !tx.target_building_id?.trim();
  }
  return Boolean(tx.has_missing_docs);
}

export interface DepotInventoryFilterState {
  activeTab: 'BALANCES' | 'ASSETS';
  filterProject: string;
  filterDepot: string;
  filterCategory: string;
  filterIkea?: IkeaFilterMode;
  filterText: string;
  sortMode: 'ALPHA_ASC' | 'LAST_MODIFIED';
  missingDocsOnly: boolean;
}

interface DepoManagementWorkspaceProps {
  currentRole: RoleTier;
  lang: 'tr' | 'en';
  portfolioProjects?: PortfolioProject[];
  portfolioBuildings?: PortfolioBuilding[];
  catalogItems?: InventoryCatalogItem[];
  currentUserDisplayName?: string | null;
  pendingInspectItem?: InventoryCatalogItem | null;
  onConsumePendingInspectItem?: () => void;
  initialFilterState?: DepotInventoryFilterState | null;
  onConsumeInitialFilterState?: () => void;
  onBackToRequisitions?: () => void;
  onOpenMonitoring?: () => void;
  onInspectItemMonitoring?: (
    item: InventoryCatalogItem,
    savedState: DepotInventoryFilterState
  ) => void;
  onItemRegistered?: (item: InventoryCatalogItem) => void;
  onCatalogUpdated?: () => Promise<void> | void;
  onShowToast?: (message: string, subMessage?: string) => void;
}

export default function DepoManagementWorkspace({
  currentRole,
  lang,
  portfolioProjects = [],
  portfolioBuildings = [],
  catalogItems = [],
  currentUserDisplayName,
  pendingInspectItem = null,
  onConsumePendingInspectItem,
  initialFilterState = null,
  onConsumeInitialFilterState,
  onBackToRequisitions,
  onOpenMonitoring,
  onInspectItemMonitoring,
  onItemRegistered,
  onCatalogUpdated,
  onShowToast,
}: DepoManagementWorkspaceProps) {
  const t = DICTIONARY[lang].depot;
  const { displayCurrency, rates, formatMoneyFromGbp } = useCurrency();
  const tc = DICTIONARY[lang].common;
  const td = DICTIONARY[lang].itemDetails;
  const tConfirm = DICTIONARY[lang].confirm;
  const canEdit = canEditDepotStock(currentRole);
  const canViewFinancials = TIER_0_TO_2_FINANCIAL_ROLES.includes(currentRole);
  const canOpenMonitoring =
    hasViewAccess(currentRole, 'DEPOT_MONITORING') &&
    (Boolean(onInspectItemMonitoring) || Boolean(onOpenMonitoring));

  // Core Ledger State
  const [depotLocations, setDepotLocations] = useState<DepotLocation[]>([]);
  const [activeDepotId, setActiveDepotId] =
    useState<string>('DEPOT-PRJ02-MAIN');
  const [balances, setBalances] = useState<DepotStockBalance[]>([]);
  const [transactions, setTransactions] = useState<DepotTransaction[]>([]);
  const [assets, setAssets] = useState<AssetRegisterItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // UI Navigation & Dynamic Multi-Dimensional Filters
  const [activeTab, setActiveTab] = useState<'BALANCES' | 'ASSETS'>('BALANCES');
  const [filterProject, setFilterProject] = useState<string>('ALL');
  const [filterDepot, setFilterDepot] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterIkea, setFilterIkea] = useState<IkeaFilterMode>('ALL');
  const [filterText, setFilterText] = useState<string>('');
  const [sortMode, setSortMode] = useState<'ALPHA_ASC' | 'LAST_MODIFIED'>(
    'ALPHA_ASC'
  );
  const [missingDocsOnly, setMissingDocsOnly] = useState<boolean>(false);
  const [isFilterPopoverOpen, setIsFilterPopoverOpen] =
    useState<boolean>(false);

  // Modals & Drawers
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [selectedBalanceForDetails, setSelectedBalanceForDetails] =
    useState<DepotStockBalance | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<{
    item: InventoryCatalogItem;
    balance: DepotStockBalance | null;
    reason: string;
    deadlineMs: number;
    remainingMs: number;
    totalMs: number;
    executing: boolean;
  } | null>(null);
  const pendingDeletionExecRef = useRef<boolean>(false);
  const [pendingMovementConfirm, setPendingMovementConfirm] = useState<
    'INBOUND' | 'OUTBOUND' | null
  >(null);
  const [movementSubmitting, setMovementSubmitting] = useState<boolean>(false);

  const [isInboundModalOpen, setIsInboundModalOpen] = useState<boolean>(false);
  const [isOutboundModalOpen, setIsOutboundModalOpen] =
    useState<boolean>(false);

  // Inbound Form State
  const [inboundCatalogId, setInboundCatalogId] = useState<string>('');
  const [inboundDepotId, setInboundDepotId] =
    useState<string>('DEPOT-PRJ02-MAIN');
  const [inboundQty, setInboundQty] = useState<number>(1);
  const [inboundCostEur, setInboundCostEur] = useState<number>(0);
  const [inboundIrsaliye, setInboundIrsaliye] = useState<string>('');
  const [inboundInvoice, setInboundInvoice] = useState<string>('');
  const [inboundSupplier, setInboundSupplier] = useState<string>('');
  const [inboundSerials, setInboundSerials] = useState<string>('');

  // Outbound Form State
  const [outboundCatalogId, setOutboundCatalogId] = useState<string>('');
  const [outboundDepotId, setOutboundDepotId] =
    useState<string>('DEPOT-PRJ02-MAIN');
  const [outboundBuildingId, setOutboundBuildingId] = useState<string>('');
  const [outboundUnitLabel, setOutboundUnitLabel] = useState<string>('');
  const [outboundReqId, setOutboundReqId] = useState<string>('');
  const [outboundQty, setOutboundQty] = useState<number>(1);
  const [outboundIrsaliye, setOutboundIrsaliye] = useState<string>('');

  // 100% Live Supabase Data Fetching
  const fetchLiveDepotData = useCallback(async () => {
    try {
      // 1. Fetch Depot Locations
      const { data: depots } = await supabase
        .from('depot_locations')
        .select('*')
        .order('depot_id', { ascending: true });

      if (depots && depots.length > 0) {
        setDepotLocations(depots as DepotLocation[]);
        setActiveDepotId((prev) => (prev ? prev : depots[0].depot_id));
      } else {
        const defaultDepot: DepotLocation = {
          depot_id: 'DEPOT-PRJ02-MAIN',
          project_id: 'PRJ-02',
          depot_name: 'Caesar Resort & Spa - Main Site Depot',
          depot_category: 'CENTRAL_CONSTRUCTION_DEPOT',
          is_active: true,
        };
        setDepotLocations([defaultDepot]);
        setActiveDepotId(defaultDepot.depot_id);
      }

      // 2. Fetch Live Stock Balances
      const { data: bData } = await supabase
        .from('depot_stock_balances')
        .select('*, catalog_item:inventory_catalog(*)')
        .order('last_scanned_at', { ascending: false });

      if (bData) {
        setBalances(bData as DepotStockBalance[]);
      }

      // 3. Fetch Live Depot Transactions (movements + CATALOG_MODIFICATION audit rows)
      const { data: tData } = await supabase
        .from('depot_transactions')
        .select('*, catalog_item:inventory_catalog(*)')
        .order('created_at', { ascending: false });

      if (tData) {
        setTransactions(tData as DepotTransaction[]);
      }

      // 4. Fetch Live Asset Register
      const { data: aData } = await supabase
        .from('asset_register')
        .select('*, catalog_item:inventory_catalog(*)')
        .order('created_at', { ascending: false });

      if (aData) {
        setAssets(aData as AssetRegisterItem[]);
      }
    } catch (err) {
      console.error('[DEPOT DATA HYDRATION ERROR]', err);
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
          void fetchLiveDepotData();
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
        await fetchLiveDepotData();
      }
    };
    void init();

    const balanceChannel = supabase
      .channel('depot-balances-live')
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
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'asset_register' },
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
      void supabase.removeChannel(balanceChannel);
    };
  }, [fetchLiveDepotData]);

  // Compute Last Inventory Modification strictly from MAX(created_at) across catalog lifecycle/modification logs
  const lastInventoryModificationFormatted = useMemo(() => {
    let latestMs = 0;
    let latestIso: string | null = null;
    for (const tx of transactions) {
      if (
        (tx.movement_type !== 'CATALOG_MODIFICATION' &&
          tx.movement_type !== 'CATALOG_CREATED' &&
          tx.movement_type !== 'CATALOG_UPDATED') ||
        !tx.created_at
      ) {
        continue;
      }
      const ms = Date.parse(tx.created_at);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestIso = tx.created_at;
      }
    }
    if (!latestIso) {
      return t.heroNoModifications;
    }
    return new Date(latestIso).toLocaleString(
      lang === 'tr' ? 'tr-TR' : 'en-US',
      {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }
    );
  }, [transactions, lang, t.heroNoModifications]);

  // Combine parent catalog items with items linked in balances
  const allCatalogItems = useMemo(() => {
    const map = new Map<string, InventoryCatalogItem>();
    catalogItems.forEach((c) => map.set(c.item_id, c));
    balances.forEach((b) => {
      if (b.catalog_item) {
        map.set(b.catalog_item.item_id, b.catalog_item);
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      a.item_name_tr.localeCompare(b.item_name_tr, 'tr')
    );
  }, [catalogItems, balances]);

  // Extract distinct trade categories across active stock items
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    balances.forEach((b) => {
      if (b.catalog_item?.category) set.add(b.catalog_item.category);
    });
    allCatalogItems.forEach((c) => {
      if (c.category) set.add(c.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
  }, [balances, allCatalogItems]);

  // Target Depot Resolver
  const resolveItemDepot = useCallback(
    (itemId: string): string => {
      if (filterDepot !== 'ALL') return filterDepot;
      const item = allCatalogItems.find((c) => c.item_id === itemId);
      if (item?.product_domain === 'CONSTRUCTION_MATERIALS')
        return 'DEPOT-PRJ02-CONST';
      if (item?.product_domain === 'FURNISHING_AND_EQUIPMENT')
        return 'DEPOT-PRJ02-MAIN';
      if (
        item?.category?.includes('Yapı') ||
        item?.category?.includes('Beton') ||
        item?.category?.includes('Demir')
      ) {
        return 'DEPOT-PRJ02-CONST';
      }
      return depotLocations[0]?.depot_id || 'DEPOT-PRJ02-MAIN';
    },
    [filterDepot, allCatalogItems, depotLocations]
  );

  const openInboundModal = (catalogId?: string) => {
    const targetId = catalogId || (allCatalogItems[0]?.item_id ?? '');
    const resolvedDepot = resolveItemDepot(targetId);
    setInboundCatalogId(targetId);
    setInboundDepotId(resolvedDepot);
    const selected = allCatalogItems.find((c) => c.item_id === targetId);
    const resolvedUnitGbp = resolveItemUnitCostGbp(selected, rates);
    if (resolvedUnitGbp > 0) setInboundCostEur(resolvedUnitGbp);
    setIsInboundModalOpen(true);
  };

  const openOutboundModal = (catalogId?: string) => {
    const targetId = catalogId || (balances[0]?.catalog_item_id ?? '');
    const resolvedDepot = resolveItemDepot(targetId);
    setOutboundCatalogId(targetId);
    setOutboundDepotId(resolvedDepot);
    setIsOutboundModalOpen(true);
  };

  // Restore inventory search/sort/filter snapshot when returning from item-scoped Monitoring
  useEffect(() => {
    if (!initialFilterState) return;
    const timer = setTimeout(() => {
      setActiveTab(initialFilterState.activeTab);
      setFilterProject(initialFilterState.filterProject);
      setFilterDepot(initialFilterState.filterDepot);
      setFilterCategory(initialFilterState.filterCategory);
      setFilterIkea(initialFilterState.filterIkea || 'ALL');
      setFilterText(initialFilterState.filterText);
      setSortMode(initialFilterState.sortMode);
      setMissingDocsOnly(initialFilterState.missingDocsOnly);
      onConsumeInitialFilterState?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [initialFilterState, onConsumeInitialFilterState]);

  const executeFinalCatalogDelete = useCallback(
    async (target: {
      item: InventoryCatalogItem;
      balance: DepotStockBalance | null;
      reason: string;
    }) => {
      setPendingDeletion((prev) =>
        prev ? { ...prev, executing: true, remainingMs: 0 } : null
      );

      try {
        const res = await fetch(
          `/api/depot/catalog?item_id=${encodeURIComponent(
            target.item.item_id
          )}`,
          {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              item_id: target.item.item_id,
              actor_role: currentRole,
              reason: target.reason,
            }),
          }
        );
        const data = (await res.json()) as Record<string, unknown>;

        if (!res.ok) {
          const localizedErr =
            lang === 'tr'
              ? (typeof data.error_tr === 'string' && data.error_tr) ||
                (typeof data.error === 'string' && data.error)
              : (typeof data.error_en === 'string' && data.error_en) ||
                (typeof data.error === 'string' && data.error);
          setPendingDeletion(null);
          pendingDeletionExecRef.current = false;
          setSelectedBalanceForDetails(
            target.balance || {
              balance_id: '',
              depot_id: resolveItemDepot(target.item.item_id),
              catalog_item_id: target.item.item_id,
              quantity_on_hand: 0,
              quantity_reserved: 0,
              min_stock_threshold: 5,
              catalog_item: target.item,
            }
          );
          onShowToast?.(
            tc.error,
            localizedErr ||
              (lang === 'tr'
                ? 'Katalog öğesi silinemedi.'
                : 'Failed to delete catalog item.')
          );
          return;
        }

        setPendingDeletion(null);
        pendingDeletionExecRef.current = false;
        setBalances((prev) =>
          prev.filter((b) => b.catalog_item_id !== target.item.item_id)
        );
        setTransactions((prev) =>
          prev.filter((tx) => tx.catalog_item_id !== target.item.item_id)
        );
        await fetchLiveDepotData();
        await onCatalogUpdated?.();
        onShowToast?.(td.deletedToastTitle, td.deletedToastSub);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setPendingDeletion(null);
        pendingDeletionExecRef.current = false;
        setSelectedBalanceForDetails(
          target.balance || {
            balance_id: '',
            depot_id: resolveItemDepot(target.item.item_id),
            catalog_item_id: target.item.item_id,
            quantity_on_hand: 0,
            quantity_reserved: 0,
            min_stock_threshold: 5,
            catalog_item: target.item,
          }
        );
        onShowToast?.(tc.error, msg);
      }
    },
    [
      currentRole,
      lang,
      resolveItemDepot,
      fetchLiveDepotData,
      onCatalogUpdated,
      onShowToast,
      tc.error,
      td.deletedToastTitle,
      td.deletedToastSub,
    ]
  );

  useEffect(() => {
    if (!pendingDeletion || pendingDeletion.executing) return;
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, pendingDeletion.deadlineMs - Date.now());
      if (remaining <= 0) {
        window.clearInterval(interval);
        if (!pendingDeletionExecRef.current) {
          pendingDeletionExecRef.current = true;
          void executeFinalCatalogDelete({
            item: pendingDeletion.item,
            balance: pendingDeletion.balance,
            reason: pendingDeletion.reason,
          });
        }
        return;
      }
      setPendingDeletion((prev) =>
        prev && !prev.executing ? { ...prev, remainingMs: remaining } : prev
      );
    }, 100);

    return () => window.clearInterval(interval);
  }, [pendingDeletion, executeFinalCatalogDelete]);

  const handleScheduleDeletion = useCallback(
    (payload: {
      item: InventoryCatalogItem;
      balance: DepotStockBalance | null;
      reason: string;
    }) => {
      const totalMs = 5000;
      pendingDeletionExecRef.current = false;
      setPendingDeletion({
        item: payload.item,
        balance: payload.balance,
        reason: payload.reason,
        deadlineMs: Date.now() + totalMs,
        remainingMs: totalMs,
        totalMs,
        executing: false,
      });
    },
    []
  );

  const handleAbortPendingDeletion = useCallback(() => {
    if (!pendingDeletion || pendingDeletion.executing) return;
    const { item, balance } = pendingDeletion;
    pendingDeletionExecRef.current = false;
    setPendingDeletion(null);
    setSelectedBalanceForDetails(
      balance || {
        balance_id: '',
        depot_id: resolveItemDepot(item.item_id),
        catalog_item_id: item.item_id,
        quantity_on_hand: 0,
        quantity_reserved: 0,
        min_stock_threshold: 5,
        catalog_item: item,
      }
    );
    onShowToast?.(t.deleteAbortedTitle, t.deleteAbortedSub);
  }, [
    pendingDeletion,
    resolveItemDepot,
    onShowToast,
    t.deleteAbortedTitle,
    t.deleteAbortedSub,
  ]);

  const handleTriggerItemMonitoring = (item?: InventoryCatalogItem | null) => {
    if (!item || !canOpenMonitoring) return;
    const snapshot: DepotInventoryFilterState = {
      activeTab,
      filterProject,
      filterDepot,
      filterCategory,
      filterIkea,
      filterText,
      sortMode,
      missingDocsOnly,
    };
    if (onInspectItemMonitoring) {
      onInspectItemMonitoring(item, snapshot);
    } else {
      onOpenMonitoring?.();
    }
  };

  // Hand off pending item selected from Global QR FAB scanner into Search + ItemDetailsModal
  useEffect(() => {
    if (!pendingInspectItem) return;
    const timer = setTimeout(() => {
      const searchToken =
        pendingInspectItem.barcode_ean?.trim() ||
        pendingInspectItem.legacy_code?.trim() ||
        pendingInspectItem.item_name_tr?.trim() ||
        '';
      if (searchToken) {
        setFilterText(searchToken);
      }
      setActiveTab('BALANCES');
      const existingBalance = balances.find(
        (b) => b.catalog_item_id === pendingInspectItem.item_id
      );
      setSelectedBalanceForDetails(
        existingBalance || {
          balance_id: '',
          depot_id: resolveItemDepot(pendingInspectItem.item_id),
          catalog_item_id: pendingInspectItem.item_id,
          quantity_on_hand: 0,
          quantity_reserved: 0,
          min_stock_threshold: 5,
          catalog_item: pendingInspectItem,
        }
      );
      onConsumePendingInspectItem?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [
    pendingInspectItem,
    balances,
    resolveItemDepot,
    onConsumePendingInspectItem,
  ]);

  const normalizeText = useCallback((text: string) => {
    return text.toLocaleLowerCase('tr-TR').trim();
  }, []);

  const documentedItemIds = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach((tx) => {
      if (tx.catalog_item_id && hasItemReceiptDocument(tx.catalog_item_id, [tx])) {
        set.add(tx.catalog_item_id);
      }
    });
    return set;
  }, [transactions]);

  // Scope-filtered balances WITHOUT category filter (keeps all slices visible & clickable in pie chart)
  const scopedBalancesWithoutCategory = useMemo(() => {
    const query = normalizeText(filterText);
    const allowedDepotIdsForProject =
      filterProject === 'ALL'
        ? null
        : new Set(
            depotLocations
              .filter((d) => d.project_id === filterProject)
              .map((d) => d.depot_id)
          );

    return balances.filter((b) => {
      if (
        allowedDepotIdsForProject &&
        !allowedDepotIdsForProject.has(b.depot_id)
      ) {
        return false;
      }
      if (filterDepot !== 'ALL' && b.depot_id !== filterDepot) {
        return false;
      }
      if (
        missingDocsOnly &&
        getItemComplianceIssues(
          b.catalog_item,
          documentedItemIds.has(b.catalog_item_id)
        ).length === 0
      ) {
        return false;
      }
      if (filterIkea === 'IKEA_ONLY' && !isIkeaCatalogItem(b.catalog_item)) {
        return false;
      }
      if (filterIkea === 'NON_IKEA' && isIkeaCatalogItem(b.catalog_item)) {
        return false;
      }

      const item = b.catalog_item;
      const nameTr = normalizeText(item?.item_name_tr || '');
      const nameEn = normalizeText(item?.item_name_en || '');
      const code = normalizeText(item?.legacy_code || '');
      const barcode = normalizeText(item?.barcode_ean || '');
      const cat = normalizeText(item?.category || '');
      const brand = normalizeText(item?.brand_model || '');

      return (
        !query ||
        nameTr.includes(query) ||
        nameEn.includes(query) ||
        code.includes(query) ||
        barcode.includes(query) ||
        cat.includes(query) ||
        brand.includes(query)
      );
    });
  }, [
    balances,
    filterText,
    normalizeText,
    filterProject,
    filterDepot,
    filterIkea,
    missingDocsOnly,
    documentedItemIds,
    depotLocations,
  ]);

  const ikeaCatalogCount = useMemo(
    () => balances.filter((b) => isIkeaCatalogItem(b.catalog_item)).length,
    [balances]
  );

  // Filtered Balances (including category slice selection)
  const filteredBalances = useMemo(() => {
    if (filterCategory === 'ALL') {
      return scopedBalancesWithoutCategory;
    }
    return scopedBalancesWithoutCategory.filter((b) => {
      const cat = b.catalog_item?.category?.trim() || t.pieUncategorized;
      return (
        b.catalog_item?.category === filterCategory || cat === filterCategory
      );
    });
  }, [scopedBalancesWithoutCategory, filterCategory, t.pieUncategorized]);

  // Latest modification / movement timestamp per catalog item for deterministic sorting
  const latestActivityMsByItemId = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      if (!tx.catalog_item_id) continue;
      const ts = Date.parse(tx.created_at || '');
      if (!Number.isFinite(ts)) continue;
      const prev = map.get(tx.catalog_item_id) || 0;
      if (ts > prev) {
        map.set(tx.catalog_item_id, ts);
      }
    }
    return map;
  }, [transactions]);

  // Sorted & Filtered Balances (feeds both Live Stock table/cards and CSV export)
  const sortedFilteredBalances = useMemo(() => {
    const list = [...filteredBalances];
    const resolveDisplayName = (b: DepotStockBalance) =>
      (
        (lang === 'tr'
          ? b.catalog_item?.item_name_tr
          : b.catalog_item?.item_name_en || b.catalog_item?.item_name_tr) ||
        b.catalog_item?.legacy_code ||
        b.catalog_item_id ||
        ''
      ).trim();

    if (sortMode === 'LAST_MODIFIED') {
      const resolveModifiedMs = (b: DepotStockBalance) => {
        const candidates = [
          b.catalog_item?.updated_at,
          b.updated_at,
          b.last_scanned_at,
          b.catalog_item?.created_at,
          b.created_at,
        ];
        let best = latestActivityMsByItemId.get(b.catalog_item_id) || 0;
        for (const c of candidates) {
          if (!c) continue;
          const ms = Date.parse(c);
          if (Number.isFinite(ms) && ms > best) {
            best = ms;
          }
        }
        return best;
      };

      return list.sort((a, b) => {
        const diff = resolveModifiedMs(b) - resolveModifiedMs(a);
        if (diff !== 0) return diff;
        const nameCmp = resolveDisplayName(a).localeCompare(
          resolveDisplayName(b),
          'tr',
          { sensitivity: 'base' }
        );
        if (nameCmp !== 0) return nameCmp;
        return a.catalog_item_id.localeCompare(b.catalog_item_id);
      });
    }

    return list.sort((a, b) => {
      const nameCmp = resolveDisplayName(a).localeCompare(
        resolveDisplayName(b),
        'tr',
        { sensitivity: 'base' }
      );
      if (nameCmp !== 0) return nameCmp;
      return a.catalog_item_id.localeCompare(b.catalog_item_id);
    });
  }, [filteredBalances, sortMode, lang, latestActivityMsByItemId]);

  // Filtered Assets
  const filteredAssets = useMemo(() => {
    const query = normalizeText(filterText);
    return assets.filter((a) => {
      if (filterDepot !== 'ALL' && a.current_depot_id !== filterDepot) {
        return false;
      }

      const tag = normalizeText(a.asset_tag || '');
      const sn = normalizeText(a.serial_number || '');
      const item =
        a.catalog_item ||
        balances.find((b) => b.catalog_item_id === a.catalog_item_id)
          ?.catalog_item;
      const name = normalizeText(
        item?.item_name_tr || item?.item_name_en || ''
      );

      return (
        !query ||
        tag.includes(query) ||
        sn.includes(query) ||
        name.includes(query)
      );
    });
  }, [assets, balances, filterText, normalizeText, filterDepot]);

  // Dynamic Category-Aware KPIs & 2-Tier Compliance Telemetry
  const kpis = useMemo(() => {
    const activeSkus = filteredBalances.length;
    const distinctCategories = new Set(
      filteredBalances.map((b) => b.catalog_item?.category).filter(Boolean)
    ).size;

    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let totalValuedGbp = 0;
    let catalogIncompleteCount = 0;

    filteredBalances.forEach((b) => {
      const minThreshold = Number(b.min_stock_threshold ?? 10);
      const qtyOnHand = Number(b.quantity_on_hand || 0);
      if (qtyOnHand > 0) {
        inStockCount++;
        if (qtyOnHand < minThreshold) {
          lowStockCount++;
        }
      } else {
        outOfStockCount++;
      }

      if (
        getItemComplianceIssues(
          b.catalog_item,
          documentedItemIds.has(b.catalog_item_id)
        ).length > 0
      ) {
        catalogIncompleteCount++;
      }

      const item = b.catalog_item;
      const itemValuedGbp = resolveItemValuedPriceGbp(item, rates);
      totalValuedGbp += qtyOnHand * itemValuedGbp;
    });

    const lowOrZeroStockCount = lowStockCount + outOfStockCount;
    const missingMovementDocsCount = transactions.filter((tx) =>
      hasMovementDocAlert(tx)
    ).length;
    const totalComplianceAlerts =
      catalogIncompleteCount + missingMovementDocsCount;
    const assetCount = assets.length;

    return {
      activeSkus,
      distinctCategories,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      lowOrZeroStockCount,
      totalValuedGbp,
      catalogIncompleteCount,
      missingMovementDocsCount,
      totalComplianceAlerts,
      assetCount,
    };
  }, [filteredBalances, transactions, documentedItemIds, assets, rates]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filterProject !== 'ALL') count++;
    if (filterDepot !== 'ALL') count++;
    if (filterCategory !== 'ALL') count++;
    if (filterIkea !== 'ALL') count++;
    if (missingDocsOnly) count++;
    return count;
  }, [filterProject, filterDepot, filterCategory, filterIkea, missingDocsOnly]);

  const handleResetFilters = () => {
    setFilterProject('ALL');
    setFilterDepot('ALL');
    setFilterCategory('ALL');
    setFilterIkea('ALL');
    setMissingDocsOnly(false);
    setFilterText('');
  };

  const activeExportRowCount =
    activeTab === 'BALANCES'
      ? sortedFilteredBalances.length
      : filteredAssets.length;

  const handleExportActiveTabCsv = () => {
    if (activeExportRowCount === 0) return;
    const scopeSlug =
      filterProject !== 'ALL'
        ? filterProject
        : filterDepot !== 'ALL'
        ? filterDepot
        : filterCategory !== 'ALL'
        ? filterCategory
        : 'all';

    const exportOptions = {
      lang,
      canViewFinancials,
      depotLocations,
      scopeSlug,
      displayCurrency,
      rates,
    };

    if (activeTab === 'BALANCES') {
      exportDepotBalancesCsv(sortedFilteredBalances, exportOptions);
    } else {
      exportDepotAssetsCsv(filteredAssets, exportOptions);
    }
  };

  // Dynamic Catalog Item Registration Handler
  const handleItemRegistered = (
    newItem: InventoryCatalogItem,
    newBalance: DepotStockBalance,
    newTx?: DepotTransaction | null,
    newAsset?: AssetRegisterItem | null
  ) => {
    setBalances((prev) => [newBalance, ...prev]);
    if (newTx) {
      setTransactions((prev) => [newTx, ...prev]);
    }
    if (newAsset) {
      setAssets((prev) => [newAsset, ...prev]);
    }
    onItemRegistered?.(newItem);
    void fetchLiveDepotData();
  };

  // Inbound Form Submit
  const handleCreateInbound = async () => {
    if (!canEdit) {
      alert(
        lang === 'tr'
          ? 'Yetkisiz İşlem: Depoya malzeme girişi yapma yetkiniz bulunmamaktadır.'
          : 'Unauthorized: You do not have permission to record inbound stock.'
      );
      return;
    }
    if (!inboundCatalogId || inboundQty <= 0) return;

    const catalogItem = allCatalogItems.find(
      (c) => c.item_id === inboundCatalogId
    );
    if (!catalogItem) return;

    const targetDepot = inboundDepotId || 'DEPOT-PRJ02-MAIN';
    const txCode = `MOV-${new Date().getFullYear()}${String(
      new Date().getMonth() + 1
    ).padStart(2, '0')}-${Math.random()
      .toString(16)
      .substring(2, 6)
      .toUpperCase()}`;
    const costGbp = Number(inboundCostEur) || resolveItemUnitCostGbp(catalogItem, rates);
    const markup = catalogItem.commercial_markup_pct ?? 15;
    const costEur = convertCurrencyFromGbp(costGbp, 'EUR', rates);
    const finalValuedEur = Number((costEur * (1 + markup / 100)).toFixed(2));
    const isMissing = !inboundIrsaliye || !inboundInvoice;
    const nowIso = new Date().toISOString();

    const newTx: DepotTransaction = {
      transaction_id: `tx-${Date.now()}`,
      transaction_code: txCode,
      depot_id: targetDepot,
      catalog_item_id: catalogItem.item_id,
      movement_type: 'INBOUND_RECEIPT',
      quantity: Number(inboundQty),
      irsaliye_number: inboundIrsaliye || null,
      invoice_number: inboundInvoice || null,
      supplier_name: inboundSupplier || null,
      unit_cost_eur: costEur,
      final_valued_cost_eur: finalValuedEur,
      has_missing_docs: isMissing,
      delivery_confirmed: true,
      confirmed_at: nowIso,
      created_at: nowIso,
      actor_name: currentUserDisplayName || null,
      catalog_item: catalogItem,
    };

    setBalances((prev) => {
      const matchIndex = prev.findIndex(
        (b) =>
          b.catalog_item_id === catalogItem.item_id &&
          b.depot_id === targetDepot
      );
      if (matchIndex >= 0) {
        const updated = [...prev];
        updated[matchIndex] = {
          ...updated[matchIndex],
          quantity_on_hand:
            Number(updated[matchIndex].quantity_on_hand) + Number(inboundQty),
          last_scanned_at: nowIso,
        };
        return updated;
      }
      return [
        {
          balance_id: `bal-${Date.now()}`,
          depot_id: targetDepot,
          catalog_item_id: catalogItem.item_id,
          quantity_on_hand: Number(inboundQty),
          quantity_reserved: 0,
          min_stock_threshold: 10,
          last_scanned_at: nowIso,
          catalog_item: catalogItem,
        },
        ...prev,
      ];
    });

    setTransactions((prev) => [newTx, ...prev]);

    if (catalogItem.is_trackable_asset && inboundSerials.trim()) {
      const serialList = inboundSerials
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const newAssetItems: AssetRegisterItem[] = serialList.map((sn, idx) => ({
        asset_id: `ast-${Date.now()}-${idx}`,
        asset_tag: `AST-${new Date().getFullYear()}-${Math.random()
          .toString(16)
          .substring(2, 6)
          .toUpperCase()}`,
        catalog_item_id: catalogItem.item_id,
        barcode_ean: catalogItem.barcode_ean || null,
        serial_number: sn,
        current_depot_id: targetDepot,
        custody_status: 'IN_DEPOT',
        inbound_transaction_id: newTx.transaction_id,
        created_at: nowIso,
        catalog_item: catalogItem,
      }));
      setAssets((prev) => [...newAssetItems, ...prev]);
    }

    setIsInboundModalOpen(false);
    setInboundCatalogId('');
    setInboundQty(1);
    setInboundCostEur(0);
    setInboundIrsaliye('');
    setInboundInvoice('');
    setInboundSupplier('');
    setInboundSerials('');

    try {
      // Never pass `has_missing_docs` in INSERT/UPDATE payloads (PostgreSQL GENERATED ALWAYS column)
      await supabase.from('depot_transactions').insert([
        {
          transaction_code: txCode,
          depot_id: targetDepot,
          catalog_item_id: catalogItem.item_id,
          movement_type: 'INBOUND_RECEIPT',
          quantity: Number(inboundQty),
          irsaliye_number: inboundIrsaliye || null,
          invoice_number: inboundInvoice || null,
          supplier_name: inboundSupplier || null,
          unit_cost_eur: costEur,
          final_valued_cost_eur: finalValuedEur,
          delivery_confirmed: true,
          confirmed_at: nowIso,
          actor_name: currentUserDisplayName || null,
        },
      ]);
    } catch (err) {
      console.error('[INBOUND DB INSERT ERROR]', err);
    }
  };

  // Outbound Form Submit
  const handleCreateOutbound = async () => {
    if (!canEditDepotStock(currentRole)) {
      alert(
        lang === 'tr'
          ? 'Yetkisiz İşlem: Malzeme çıkışı yapma yetkiniz bulunmamaktadır.'
          : 'Unauthorized: You do not have permission to record outbound handovers.'
      );
      return;
    }
    if (!outboundCatalogId || outboundQty <= 0) return;

    const catalogItem =
      allCatalogItems.find((c) => c.item_id === outboundCatalogId) ||
      balances.find((b) => b.catalog_item_id === outboundCatalogId)
        ?.catalog_item;
    if (!catalogItem) return;

    const targetDepot = outboundDepotId || 'DEPOT-PRJ02-MAIN';
    const txCode = `MOV-${new Date().getFullYear()}${String(
      new Date().getMonth() + 1
    ).padStart(2, '0')}-${Math.random()
      .toString(16)
      .substring(2, 6)
      .toUpperCase()}`;
    const costGbp = resolveItemUnitCostGbp(catalogItem, rates);
    const markup = Number(catalogItem.commercial_markup_pct ?? 15);
    const costOutEur = convertCurrencyFromGbp(costGbp, 'EUR', rates);
    const finalValuedOutEur = Number(
      (costOutEur * (1 + markup / 100)).toFixed(2)
    );
    const isMissing = !outboundIrsaliye || !outboundReqId;
    const nowIso = new Date().toISOString();

    const newTx: DepotTransaction = {
      transaction_id: `tx-${Date.now()}`,
      transaction_code: txCode,
      depot_id: targetDepot,
      catalog_item_id: catalogItem.item_id,
      movement_type: 'OUTBOUND_HANDOVER',
      quantity: Number(outboundQty),
      requisition_id: outboundReqId || null,
      target_building_id: outboundBuildingId || null,
      target_unit_label: outboundUnitLabel || null,
      irsaliye_number: outboundIrsaliye || null,
      unit_cost_eur: costOutEur,
      final_valued_cost_eur: finalValuedOutEur,
      has_missing_docs: isMissing,
      delivery_confirmed: false,
      created_at: nowIso,
      actor_name: currentUserDisplayName || null,
      catalog_item: catalogItem,
    };

    setBalances((prev) =>
      prev.map((b) => {
        if (
          b.catalog_item_id === catalogItem.item_id &&
          b.depot_id === targetDepot
        ) {
          return {
            ...b,
            quantity_reserved:
              Number(b.quantity_reserved) + Number(outboundQty),
            last_scanned_at: nowIso,
          };
        }
        return b;
      })
    );

    setTransactions((prev) => [newTx, ...prev]);

    setIsOutboundModalOpen(false);
    setOutboundCatalogId('');
    setOutboundBuildingId('');
    setOutboundUnitLabel('');
    setOutboundReqId('');
    setOutboundQty(1);
    setOutboundIrsaliye('');

    try {
      // Never pass `has_missing_docs` in INSERT/UPDATE payloads (PostgreSQL GENERATED ALWAYS column)
      await supabase.from('depot_transactions').insert([
        {
          transaction_code: txCode,
          depot_id: targetDepot,
          catalog_item_id: catalogItem.item_id,
          movement_type: 'OUTBOUND_HANDOVER',
          quantity: Number(outboundQty),
          requisition_id: outboundReqId || null,
          target_building_id: outboundBuildingId || null,
          target_unit_label: outboundUnitLabel || null,
          irsaliye_number: outboundIrsaliye || null,
          unit_cost_eur: costOutEur,
          final_valued_cost_eur: finalValuedOutEur,
          delivery_confirmed: false,
          actor_name: currentUserDisplayName || null,
        },
      ]);
    } catch (err) {
      console.error('[OUTBOUND DB INSERT ERROR]', err);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in pb-16 select-none font-sans">
      {/* External Top Return Navigation Pill Button */}
      {onBackToRequisitions && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToRequisitions}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-2xs hover:border-blue-400 hover:text-blue-600 transition-colors cursor-pointer"
          >
            <span>
              {t.btnBackToRequisitions ||
                (lang === 'tr' ? '← Talepler' : '← Requisitions')}
            </span>
          </button>
        </div>
      )}

      {/* Clean Master Hero Card — 3-Line Left Stack Balanced to Right Action Block */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-stretch justify-between gap-4">
          {/* Left: Balanced 3-Line Executive Stack */}
          <div className="flex flex-col justify-between gap-1.5 py-0.5 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white uppercase leading-tight">
              {t.heroHeadline}
            </h1>
            <p className="text-xs font-light text-slate-500 dark:text-slate-400">
              {t.heroAccessSubtitle}
            </p>
            <p className="text-xs font-light text-slate-600 dark:text-slate-300">
              <span className="text-slate-400 dark:text-slate-500">
                {t.heroLastModifiedLabel}
              </span>{' '}
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {lastInventoryModificationFormatted}
              </span>
            </p>
          </div>

          {/* Right: 2-Row Stacked Action Container */}
          <div className="flex flex-col justify-between gap-2 w-full lg:w-auto lg:min-w-[320px]">
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="w-full min-h-[44px] flex items-center justify-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-xs transition-all cursor-pointer"
            >
              <svg
                className="w-4 h-4 shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
                />
              </svg>
              <span>{t.btnScanBarcode}</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => openInboundModal()}
                className="min-h-[44px] flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-orange-600 hover:bg-orange-700 text-white transition-colors shadow-xs cursor-pointer"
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
                    d="M19 14l-7 7m0 0l-7-7m7 7V3"
                  />
                </svg>
                <span>{t.btnInbound}</span>
              </button>

              <button
                type="button"
                onClick={() => openOutboundModal()}
                className="min-h-[44px] flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-yellow-400 hover:bg-yellow-500 text-slate-950 transition-colors shadow-xs cursor-pointer"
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
                    d="M5 10l7-7m0 0l7 7m-7-7v18"
                  />
                </svg>
                <span>{t.btnOutbound}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Overview Split: Desktop Pie Chart Left + 2x2 KPI Grid Right | Mobile KPI Grid Top + Pie Chart Bottom */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* 2×2 KPI Grid (Top on mobile order-1, Right on desktop lg:order-2) */}
        <div className="order-1 lg:order-2 lg:col-span-7 grid grid-cols-2 gap-3 sm:gap-4">
          {/* KPI 1: Catalog SKUs & Distinct Categories */}
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs min-w-0 flex flex-col justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              {t.kpiSkus}
            </span>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl sm:text-2xl font-light text-slate-900 dark:text-white">
                {kpis.activeSkus}
              </span>
              <span className="text-xs font-light text-slate-400">
                • {kpis.distinctCategories}{' '}
                {lang === 'tr' ? 'Kategori' : 'Categories'}
              </span>
            </div>
          </div>

          {/* KPI 2: Stock Health */}
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs min-w-0 flex flex-col justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              {t.kpiStockHealth}
            </span>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl sm:text-2xl font-light text-emerald-600 dark:text-emerald-400">
                {kpis.inStockCount}
              </span>
              <span className="text-xs font-light text-slate-400">
                {lang === 'tr' ? 'Stokta' : 'In Stock'} •{' '}
                <span
                  className={
                    kpis.lowStockCount > 0
                      ? 'text-amber-600 dark:text-amber-400 font-bold'
                      : ''
                  }
                >
                  {kpis.lowStockCount}{' '}
                  {lang === 'tr' ? 'Kritik' : 'Low'}
                </span>
                {' • '}
                <span
                  className={
                    kpis.outOfStockCount > 0
                      ? 'text-rose-600 dark:text-rose-400 font-bold'
                      : ''
                  }
                >
                  {kpis.outOfStockCount}{' '}
                  {lang === 'tr' ? 'Sıfır' : 'Zero'}
                </span>
              </span>
            </div>
          </div>

          {/* KPI 3: Live Inventory Valuation (GBP Base + Display Currency) */}
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs min-w-0 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block truncate">
                {t.kpiValuation}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 shrink-0">
                {CURRENCY_SYMBOLS[displayCurrency]} {displayCurrency}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-lg sm:text-2xl font-light text-blue-600 dark:text-blue-400 break-all">
                {formatMoneyFromGbp(kpis.totalValuedGbp)}
              </span>
              <span className="text-xs font-light text-slate-400">
                {displayCurrency === 'GBP'
                  ? t.kpiValuationSub
                  : lang === 'tr'
                    ? `Baz: £ GBP • ${displayCurrency}`
                    : `GBP Base • ${displayCurrency}`}
              </span>
            </div>
          </div>

          {/* KPI 4: Faint-Red Doc & Compliance Alerts Card with Glowing Alert Dot */}
          <div
            onClick={() => {
              if (
                kpis.catalogIncompleteCount === 0 &&
                kpis.missingMovementDocsCount > 0 &&
                canOpenMonitoring &&
                onOpenMonitoring
              ) {
                onOpenMonitoring();
              } else {
                setActiveTab('BALANCES');
                setMissingDocsOnly((prev) => !prev);
              }
            }}
            className={`bg-red-50/75 dark:bg-red-950/25 rounded-2xl border p-3.5 sm:p-4 shadow-xs cursor-pointer transition-colors min-w-0 flex flex-col justify-between ${
              missingDocsOnly
                ? 'border-red-400 dark:border-red-700 ring-1 ring-red-400/50'
                : 'border-red-200/80 dark:border-red-900/50 hover:border-red-300 dark:hover:border-red-800'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-red-700/80 dark:text-red-300/80 block truncate">
                {t.kpiAlerts}
              </span>
              {kpis.totalComplianceAlerts > 0 && (
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.85)]" />
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl sm:text-2xl font-light text-red-600 dark:text-red-400">
                {kpis.totalComplianceAlerts}
              </span>
              <span className="text-xs font-light text-red-700/75 dark:text-red-300/75">
                {kpis.catalogIncompleteCount} {t.incompleteSkusLabel} ·{' '}
                {kpis.missingMovementDocsCount} {t.missingDocsLabel}
              </span>
            </div>
          </div>
        </div>

        {/* Category Pie Chart (Bottom on mobile order-2, Left on desktop lg:order-1) */}
        <div className="order-2 lg:order-1 lg:col-span-5 min-w-0">
          <DepotCategoryPieChart
            balances={scopedBalancesWithoutCategory}
            selectedCategory={filterCategory}
            onSelectCategory={(cat) => {
              setFilterCategory(cat);
              setActiveTab('BALANCES');
            }}
            lang={lang}
          />
        </div>
      </div>

      {/* 2-Tab Ledger Container (Live Stock Balances + Serialized Asset Register + Monitoring Shortcut) */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs space-y-4">
        {/* Tab Headers, Monitoring Shortcut, Export CSV & Unified Filters Popover Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          {/* Sub-Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('BALANCES')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'BALANCES'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.tabBalances} ({balances.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ASSETS')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'ASSETS'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.tabAssets} ({assets.length})
            </button>
          </div>

          {/* Export CSV, Sort & Unified Filters Popover */}
          <div className="flex items-center flex-wrap gap-2">

            {/* Full-Schema Filter-Aware CSV Export Button */}
            <button
              type="button"
              onClick={handleExportActiveTabCsv}
              disabled={activeExportRowCount === 0}
              title={t.exportCsvTooltip}
              className={`min-h-[44px] h-11 sm:h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold flex items-center space-x-2 border transition-all ${
                activeExportRowCount === 0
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
              <span>{t.exportCsv}</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-600/15 dark:bg-emerald-400/15 text-emerald-800 dark:text-emerald-300">
                {activeExportRowCount}
              </span>
            </button>

            {/* Table Re-Ordering Selector (Alphabetical A-Z / Last Modified) */}
            {activeTab === 'BALANCES' && (
              <div className="flex items-center">
                <select
                  aria-label={t.sortLabel}
                  value={sortMode}
                  onChange={(e) =>
                    setSortMode(
                      e.target.value as 'ALPHA_ASC' | 'LAST_MODIFIED'
                    )
                  }
                  className="min-h-[44px] h-11 sm:h-10 px-3.5 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALPHA_ASC">{t.sortAlphaAsc}</option>
                  <option value="LAST_MODIFIED">{t.sortLastModified}</option>
                </select>
              </div>
            )}

            {/* Unified Filters Popover Trigger Button (Bottom-Sheet on Mobile < sm, Popover on sm:+) */}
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
                <span>{t.filtersButton || 'Filtreler'}</span>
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
                    {/* Mobile Bottom-Sheet Drag Handle Pill */}
                    <div className="sm:hidden flex justify-center pb-1">
                      <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
                    </div>

                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                        {t.filtersTitle || 'Filtreler'}
                      </span>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          {t.resetFilters || 'Filtreleri Sıfırla'}
                        </button>
                      )}
                    </div>

                    {/* Dimension 1: Project / Location */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {t.filterProject || 'Proje / Konum'}
                      </label>
                      <select
                        value={filterProject}
                        onChange={(e) => setFilterProject(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">
                          {t.allProjects || 'Tüm Projeler'}
                        </option>
                        {portfolioProjects.map((p) => (
                          <option key={p.project_id} value={p.project_id}>
                            {p.project_name} ({p.project_id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Dimension 2: Depot / Domain */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {t.filterDepot || 'Depo / Ürün Alanı'}
                      </label>
                      <select
                        value={filterDepot}
                        onChange={(e) => setFilterDepot(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">
                          {t.allDepots || 'Tüm Depolar / Alanlar'}
                        </option>
                        {depotLocations.map((d) => (
                          <option key={d.depot_id} value={d.depot_id}>
                            [{d.depot_id}] {d.depot_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Dimension 3: Item Category */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {t.filterCategory || 'Malzeme Kategorisi'}
                      </label>
                      <select
                        value={filterCategory}
                        onChange={(e) => setFilterCategory(e.target.value)}
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">
                          {t.allCategories || 'Tüm Kategoriler'}
                        </option>
                        {availableCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Dimension 4: Orthogonal IKEA Brand Filter */}
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {t.filterIkeaBrand}
                      </label>
                      <select
                        value={filterIkea}
                        onChange={(e) =>
                          setFilterIkea(e.target.value as IkeaFilterMode)
                        }
                        className={`${CONTROL_CLASS} cursor-pointer`}
                      >
                        <option value="ALL">{t.filterIkeaAll}</option>
                        <option value="IKEA_ONLY">
                          {t.filterIkeaOnly} ({ikeaCatalogCount})
                        </option>
                        <option value="NON_IKEA">{t.filterIkeaNonIkea}</option>
                      </select>
                    </div>

                    {/* Dimension 5: Incomplete / Missing Docs Compliance Toggle */}
                    <div className="pt-1">
                      <label className="min-h-[44px] h-11 sm:h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex items-center space-x-2.5 cursor-pointer hover:border-amber-400 transition-colors">
                        <input
                          type="checkbox"
                          checked={missingDocsOnly}
                          onChange={(e) => setMissingDocsOnly(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 text-amber-600 focus:ring-amber-500"
                        />
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                          {t.filterIncompleteOnly}
                        </span>
                      </label>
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

        {/* Global Search Input + Inline Barcode Scan Trigger */}
        <div className="relative">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full min-h-[44px] h-11 sm:h-10 pl-10 pr-12 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-sans"
          />
          <svg
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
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
          <button
            type="button"
            onClick={() => setIsScannerOpen(true)}
            title={t.scanBarcodeTooltip}
            aria-label={t.scanBarcodeTooltip}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 border border-transparent hover:border-blue-200 dark:hover:border-blue-800 transition-colors cursor-pointer"
          >
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M4 7V5a1 1 0 011-1h3m8 0h3a1 1 0 011 1v2M4 17v2a1 1 0 001 1h3m8 0h3a1 1 0 001-1v-2M7 9v6m3-6v6m4-6v6m3-6v6"
              />
            </svg>
          </button>
        </div>

        {/* =============================================================== */}
        {/* TAB 1: LIVE STOCK BALANCES (MOBILE CARDS < md + DESKTOP TABLE)  */}
        {/* =============================================================== */}
        {activeTab === 'BALANCES' && (
          <>
            {/* Mobile (< md) Live Stock Summary Cards */}
            <div className="md:hidden space-y-3">
              {loading ? (
                <div className="p-8 text-center text-xs font-light text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
                  {tc.loading}
                </div>
              ) : sortedFilteredBalances.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-xs font-light text-slate-400">
                    {t.emptyBalances}
                  </p>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openInboundModal()}
                      className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                    >
                      {t.emptyBalancesCta}
                    </button>
                  )}
                </div>
              ) : (
                sortedFilteredBalances.map((b) => {
                  const item = b.catalog_item;
                  const baseCostGbp = resolveItemUnitCostGbp(item, rates);
                  const valuedGbp = resolveItemValuedPriceGbp(item, rates);
                  const isLowStock =
                    b.quantity_on_hand <= 0 ||
                    b.quantity_on_hand < b.min_stock_threshold;
                  const complianceIssues = getItemComplianceIssues(
                    item,
                    documentedItemIds.has(b.catalog_item_id)
                  );
                  const materialTitle =
                    lang === 'tr'
                      ? item?.item_name_tr
                      : item?.item_name_en || item?.item_name_tr;

                  return (
                    <div
                      key={`mob-bal-${b.balance_id}`}
                      onClick={() => setSelectedBalanceForDetails(b)}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 p-3.5 space-y-3 cursor-pointer hover:border-blue-400 transition-colors"
                    >
                      {/* Card Header: Thumbnail + SKU/EAN + Title + Compliance/Packaging */}
                      <div className="flex items-start gap-3">
                        {item?.primary_image_url ? (
                          <img
                            src={item.primary_image_url}
                            alt={materialTitle || ''}
                            loading="lazy"
                            decoding="async"
                            className="w-11 h-11 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-xl shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 flex items-center justify-center text-slate-400 dark:text-slate-600">
                            <svg
                              className="w-5 h-5"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="1.75"
                                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                              />
                            </svg>
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded border border-blue-200/70 dark:border-blue-900/70">
                              {item?.legacy_code ||
                                item?.barcode_ean ||
                                b.catalog_item_id}
                            </span>
                            {isIkeaCatalogItem(item) && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider bg-[#0058A3] text-[#FFDB00] border border-[#004682]">
                                IKEA
                              </span>
                            )}
                            {item?.packaging_unit_type === 'ATOMIC_SET' ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-300 dark:border-purple-800">
                                {t.atomicSet} ({item.set_piece_count || 1})
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-light bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                {t.singleItem}
                              </span>
                            )}
                            {complianceIssues.length > 0 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                {t.incompleteSkuBadge}
                              </span>
                            )}
                          </div>

                          <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                            {materialTitle}
                          </div>

                          <div className="text-[11px] font-light text-slate-400 break-words">
                            {item?.category}
                            {item?.subcategory ? ` • ${item.subcategory}` : ''}
                          </div>
                        </div>
                      </div>

                      {/* Stock & Price Metrics */}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            {t.thOnHand} / {t.thReserved}
                          </span>
                          <div className="flex items-center space-x-1.5 mt-0.5">
                            {isLowStock && (
                              <span
                                className="w-2 h-2 rounded-full bg-rose-500 animate-ping"
                                title={t.lowStock}
                              />
                            )}
                            <span
                              className={`text-sm font-bold ${
                                isLowStock
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {b.quantity_on_hand}
                            </span>
                            <span className="text-[11px] font-light text-slate-400">
                              {item?.unit_of_measure} ({b.quantity_reserved} rez)
                            </span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            {t.thBaseCost} / {t.thValuedCost}
                          </span>
                          <div className="mt-0.5">
                            <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                              {formatMoneyFromGbp(baseCostGbp)}
                            </span>{' '}
                            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                              → {formatMoneyFromGbp(valuedGbp)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Primary Touch Actions */}
                      <div
                        className="flex items-center gap-2 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedBalanceForDetails(b)}
                          className="flex-1 min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                        >
                          {lang === 'tr' ? 'Detay / Düzenle' : 'Details / Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!canEdit) return;
                            setOutboundCatalogId(b.catalog_item_id);
                            setOutboundDepotId(b.depot_id);
                            setIsOutboundModalOpen(true);
                          }}
                          disabled={!canEdit}
                          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                            canEdit
                              ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800 cursor-pointer'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-600 border border-slate-200 dark:border-slate-700 cursor-not-allowed'
                          }`}
                        >
                          {t.btnFastOutbound}
                        </button>
                        {canOpenMonitoring && item && (
                          <button
                            type="button"
                            onClick={() => handleTriggerItemMonitoring(item)}
                            title={t.btnItemMonitoringTooltip}
                            aria-label={t.btnItemMonitoringTooltip}
                            className="min-h-[44px] min-w-[44px] px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-blue-50 dark:bg-slate-800 dark:hover:bg-blue-950/50 text-slate-600 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-800 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                              />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop (md:+) Live Stock Balances Table */}
            <div className="hidden md:block w-full overflow-x-auto touch-scroll-x rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
                <thead className="bg-blue-50/95 dark:bg-blue-950/45 border-b border-blue-200 dark:border-blue-800/60 font-bold uppercase text-[10px] text-blue-950 dark:text-blue-100 tracking-wider">
                  <tr>
                    <th className="px-4 py-3">{t.thBarcode}</th>
                    <th className="px-4 py-3">{t.thMaterial}</th>
                    <th className="px-4 py-3">{t.thPackaging}</th>
                    <th className="px-4 py-3 text-right">{t.thOnHand}</th>
                    <th className="px-4 py-3 text-right">{t.thReserved}</th>
                    <th className="px-4 py-3 text-right">{t.thBaseCost}</th>
                    <th className="px-4 py-3 text-right">{t.thValuedCost}</th>
                    <th className="px-4 py-3 text-center">{t.thAction}</th>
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
                  ) : sortedFilteredBalances.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center">
                        <div className="flex flex-col items-center justify-center space-y-3">
                          <p className="text-xs font-light text-slate-400">
                            {t.emptyBalances}
                          </p>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openInboundModal()}
                              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                            >
                              {t.emptyBalancesCta}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    sortedFilteredBalances.map((b) => {
                      const item = b.catalog_item;
                      const baseCostGbp = resolveItemUnitCostGbp(item, rates);
                      const valuedGbp = resolveItemValuedPriceGbp(item, rates);
                      const isLowStock =
                        b.quantity_on_hand <= 0 ||
                        b.quantity_on_hand < b.min_stock_threshold;
                      const complianceIssues = getItemComplianceIssues(
                    item,
                    documentedItemIds.has(b.catalog_item_id)
                  );

                      return (
                        <tr
                          key={b.balance_id}
                          onClick={() => setSelectedBalanceForDetails(b)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">
                            <div className="flex flex-col">
                              <span>
                                {item?.barcode_ean ||
                                  item?.legacy_code ||
                                  b.catalog_item_id}
                              </span>
                              {item?.legacy_code && item?.barcode_ean && (
                                <span className="text-[10px] text-slate-400 font-mono font-light">
                                  {item.legacy_code}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              {/* 40x40px Lazy-Loaded Row Thumbnail or Muted Icon Fallback */}
                              {item?.primary_image_url ? (
                                <img
                                  src={item.primary_image_url}
                                  alt={
                                    (lang === 'tr'
                                      ? item.item_name_tr
                                      : item.item_name_en ||
                                        item.item_name_tr) || ''
                                  }
                                  loading="lazy"
                                  decoding="async"
                                  className="w-10 h-10 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 flex items-center justify-center text-slate-400 dark:text-slate-600">
                                  <svg
                                    className="w-4 h-4"
                                    fill="none"
                                    stroke="currentColor"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      strokeWidth="1.75"
                                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                                    />
                                  </svg>
                                </div>
                              )}

                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-slate-900 dark:text-slate-100">
                                    {lang === 'tr'
                                      ? item?.item_name_tr
                                      : item?.item_name_en ||
                                        item?.item_name_tr}
                                  </span>
                                  {isIkeaCatalogItem(item) && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider bg-[#0058A3] text-[#FFDB00] border border-[#004682] shrink-0">
                                      IKEA
                                    </span>
                                  )}
                                  {complianceIssues.length > 0 && (
                                    <span
                                      title={complianceIssues
                                        .map((issue) =>
                                          getComplianceIssueLabel(issue, lang)
                                        )
                                        .join(' • ')}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800 shrink-0"
                                    >
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                      {t.incompleteSkuBadge}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-light text-slate-400">
                                  {item?.category}{' '}
                                  {item?.subcategory
                                    ? `• ${item.subcategory}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {item?.packaging_unit_type === 'ATOMIC_SET' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-300 dark:border-purple-800">
                                {t.atomicSet} ({item.set_piece_count || 1}{' '}
                                {lang === 'tr' ? 'parça' : 'pcs'})
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-light bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                {t.singleItem}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end space-x-1.5">
                              {isLowStock && (
                                <span
                                  className="w-2 h-2 rounded-full bg-rose-500 animate-ping"
                                  title={t.lowStock}
                                />
                              )}
                              <span
                                className={`text-sm font-light ${
                                  isLowStock
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {b.quantity_on_hand}
                              </span>
                              <span className="text-[11px] font-light text-slate-400">
                                {item?.unit_of_measure}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-light text-slate-500">
                            {b.quantity_reserved} {item?.unit_of_measure}
                          </td>
                          <td className="px-4 py-3 text-right font-light text-slate-600 dark:text-slate-400">
                            {formatMoneyFromGbp(baseCostGbp)}
                          </td>
                          <td className="px-4 py-3 text-right font-light text-emerald-600 dark:text-emerald-400">
                            {formatMoneyFromGbp(valuedGbp)}
                          </td>
                          <td
                            className="px-4 py-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-center space-x-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!canEdit) return;
                                  setOutboundCatalogId(b.catalog_item_id);
                                  setOutboundDepotId(b.depot_id);
                                  setIsOutboundModalOpen(true);
                                }}
                                disabled={!canEdit}
                                title={
                                  !canEdit
                                    ? lang === 'tr'
                                      ? 'Yetki yetersiz'
                                      : 'Insufficient permission'
                                    : undefined
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                                  canEdit
                                    ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800 cursor-pointer'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-600 border border-slate-200 dark:border-slate-700 cursor-not-allowed'
                                }`}
                              >
                                {t.btnFastOutbound}
                              </button>
                              {canOpenMonitoring && item && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleTriggerItemMonitoring(item);
                                  }}
                                  title={t.btnItemMonitoringTooltip}
                                  aria-label={t.btnItemMonitoringTooltip}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-slate-100 hover:bg-blue-50 dark:bg-slate-800 dark:hover:bg-blue-950/60 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-800 transition-colors cursor-pointer shrink-0"
                                >
                                  <svg
                                    className="w-3.5 h-3.5"
                                    fill="none"
                                    stroke="currentColor"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      strokeWidth="2"
                                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                                    />
                                  </svg>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* TAB 2: SERIALIZED ASSET REGISTER TABLE */}
        {activeTab === 'ASSETS' && (
          <div className="w-full overflow-x-auto touch-scroll-x rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
              <thead className="bg-blue-50/95 dark:bg-blue-950/45 border-b border-blue-200 dark:border-blue-800/60 font-bold uppercase text-[10px] text-blue-950 dark:text-blue-100 tracking-wider">
                <tr>
                  <th className="px-4 py-3">{t.thAssetTag}</th>
                  <th className="px-4 py-3">{t.thSerial}</th>
                  <th className="px-4 py-3">{t.thMaterial}</th>
                  <th className="px-4 py-3">{t.thCustody}</th>
                  <th className="px-4 py-3">{t.thLocation}</th>
                  <th className="px-4 py-3">{t.thWarranty}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300 font-sans">
                {loading ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-slate-400 font-light"
                    >
                      {tc.loading}
                    </td>
                  </tr>
                ) : filteredAssets.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-10 text-center font-light text-slate-400"
                    >
                      {t.emptyAssets}
                    </td>
                  </tr>
                ) : (
                  filteredAssets.map((asset) => {
                    const item =
                      asset.catalog_item ||
                      balances.find(
                        (b) => b.catalog_item_id === asset.catalog_item_id
                      )?.catalog_item;

                    return (
                      <tr
                        key={asset.asset_id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono font-bold text-blue-600 dark:text-blue-400">
                          {asset.asset_tag}
                        </td>
                        <td className="px-4 py-3 font-mono font-light text-slate-900 dark:text-white">
                          {asset.serial_number}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {lang === 'tr'
                              ? item?.item_name_tr
                              : item?.item_name_en ||
                                item?.item_name_tr ||
                                '—'}
                          </div>
                          <div className="text-[10px] font-mono font-light text-slate-400">
                            {item?.legacy_code || asset.catalog_item_id}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold ${
                              asset.custody_status === 'IN_DEPOT'
                                ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-300 dark:border-blue-800'
                                : asset.custody_status ===
                                  'HANDED_OVER_TO_AFTERSALES'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                            }`}
                          >
                            {asset.custody_status === 'IN_DEPOT'
                              ? t.custodyInDepot
                              : asset.custody_status ===
                                'HANDED_OVER_TO_AFTERSALES'
                              ? t.custodyHandedOver
                              : t.custodyInstalled}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-light text-slate-700 dark:text-slate-300">
                          {asset.deployed_building_id ? (
                            <div>
                              <span className="font-bold">
                                {asset.deployed_building_id}
                              </span>
                              {asset.deployed_unit_label && (
                                <span> • {asset.deployed_unit_label}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 font-mono text-[11px]">
                              {asset.current_depot_id}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono font-light text-[11px] text-slate-500">
                          {asset.warranty_expiry_date || '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ================================================= */}
      {/* MODAL 1: UNIVERSAL BARCODE SCANNER & MANUAL REGISTRY */}
      {/* ================================================= */}
      <MobileBarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        lang={lang}
        catalogItems={allCatalogItems}
        stockBalances={balances}
        assetRegister={assets}
        portfolioProjects={portfolioProjects}
        depotLocations={depotLocations}
        currentRole={currentRole}
        activeDepotId={activeDepotId}
        onQuickAction={(
          item: InventoryCatalogItem,
          action: 'INBOUND' | 'OUTBOUND' | 'REGISTER_ASSET'
        ) => {
          setIsScannerOpen(false);
          if (action === 'INBOUND') {
            openInboundModal(item.item_id);
          } else if (action === 'OUTBOUND') {
            openOutboundModal(item.item_id);
          }
        }}
        onViewExistingItem={(matchedItem: InventoryCatalogItem) => {
          setIsScannerOpen(false);
          const searchToken =
            matchedItem.barcode_ean?.trim() ||
            matchedItem.legacy_code?.trim() ||
            matchedItem.item_name_tr?.trim() ||
            '';
          if (searchToken) {
            setFilterText(searchToken);
          }
          setActiveTab('BALANCES');
          const existingBalance = balances.find(
            (b) => b.catalog_item_id === matchedItem.item_id
          );
          setSelectedBalanceForDetails(
            existingBalance || {
              balance_id: '',
              depot_id: resolveItemDepot(matchedItem.item_id),
              catalog_item_id: matchedItem.item_id,
              quantity_on_hand: 0,
              quantity_reserved: 0,
              min_stock_threshold: 5,
              catalog_item: matchedItem,
            }
          );
        }}
        onItemRegistered={handleItemRegistered}
        onCatalogRefresh={async () => {
          await fetchLiveDepotData();
          await onCatalogUpdated?.();
        }}
        onShowToast={onShowToast}
      />

      {/* ================================================= */}
      {/* MODAL 1B: FULL ITEM DETAILS & TIER 0-2 EDIT MODAL */}
      {/* ================================================= */}
      <ItemDetailsModal
        isOpen={Boolean(selectedBalanceForDetails)}
        onClose={() => setSelectedBalanceForDetails(null)}
        balance={selectedBalanceForDetails}
        item={selectedBalanceForDetails?.catalog_item || null}
        transactions={transactions}
        assets={assets}
        depotLocations={depotLocations}
        availableCategories={availableCategories}
        catalogItems={allCatalogItems}
        currentRole={currentRole}
        lang={lang}
        onTransactionsUpdated={(tx, mode) => {
          setTransactions((prev) => {
            if (mode === 'UPDATE') {
              return prev.map((existing) =>
                existing.transaction_id === tx.transaction_id ? tx : existing
              );
            }
            if (prev.some((e) => e.transaction_id === tx.transaction_id)) {
              return prev.map((e) =>
                e.transaction_id === tx.transaction_id ? tx : e
              );
            }
            return [tx, ...prev];
          });
        }}
        onCategoriesMutated={async () => {
          await fetchLiveDepotData();
          await onCatalogUpdated?.();
        }}
        onSaved={async (updatedItem, updatedBalance) => {
          setBalances((prev) => {
            let matched = false;
            const mapped = prev.map((b) => {
              if (b.catalog_item_id === updatedItem.item_id) {
                matched = true;
                const shouldApplyBalance =
                  updatedBalance &&
                  (b.balance_id === updatedBalance.balance_id || !b.balance_id);
                return {
                  ...b,
                  ...(shouldApplyBalance && updatedBalance
                    ? {
                        balance_id: updatedBalance.balance_id,
                        depot_id: updatedBalance.depot_id,
                        quantity_on_hand: updatedBalance.quantity_on_hand,
                        min_stock_threshold: updatedBalance.min_stock_threshold,
                      }
                    : {}),
                  catalog_item: updatedItem,
                };
              }
              return b;
            });
            return matched || !updatedBalance
              ? mapped
              : [{ ...updatedBalance, catalog_item: updatedItem }, ...mapped];
          });
          setSelectedBalanceForDetails((prev) =>
            prev
              ? {
                  ...prev,
                  ...(updatedBalance
                    ? {
                        balance_id: updatedBalance.balance_id,
                        depot_id: updatedBalance.depot_id,
                        quantity_on_hand: updatedBalance.quantity_on_hand,
                        min_stock_threshold: updatedBalance.min_stock_threshold,
                      }
                    : {}),
                  catalog_item: updatedItem,
                }
              : null
          );
          await fetchLiveDepotData();
          await onCatalogUpdated?.();
          onShowToast?.(td.savedToastTitle, td.savedToastSub);
        }}
        onDeleted={async (deletedItemId) => {
          setSelectedBalanceForDetails(null);
          setBalances((prev) =>
            prev.filter((b) => b.catalog_item_id !== deletedItemId)
          );
          setTransactions((prev) =>
            prev.filter((tx) => tx.catalog_item_id !== deletedItemId)
          );
          await fetchLiveDepotData();
          await onCatalogUpdated?.();
          onShowToast?.(td.deletedToastTitle, td.deletedToastSub);
        }}
        onScheduleDelete={handleScheduleDeletion}
      />

      {/* ================================================= */}
      {/* MODAL 3: INBOUND MATERIAL RECEIPT DIALOG          */}
      {/* ================================================= */}
      {isInboundModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/70 backdrop-blur-xs animate-fade-in">
          <div className="w-[calc(100vw-1rem)] sm:w-full max-w-lg bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white uppercase">
                  {t.modalInboundTitle}
                </h3>
                <p className="text-xs font-mono font-light text-slate-400">
                  {inboundDepotId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsInboundModalOpen(false)}
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.modalSelectDepot ||
                    (lang === 'tr' ? 'Hedef Depo *' : 'Target Depot *')}
                </label>
                <select
                  value={inboundDepotId}
                  onChange={(e) => setInboundDepotId(e.target.value)}
                  className={`${CONTROL_CLASS} cursor-pointer`}
                >
                  {depotLocations.map((d) => (
                    <option key={d.depot_id} value={d.depot_id}>
                      [{d.depot_id}] {d.depot_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.lblSelectMaterial}
                </label>
                <select
                  value={inboundCatalogId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setInboundCatalogId(nextId);
                    const autoDepot = resolveItemDepot(nextId);
                    setInboundDepotId(autoDepot);
                    const selected = allCatalogItems.find(
                      (c) => c.item_id === nextId
                    );
                    const nextGbp = resolveItemUnitCostGbp(selected, rates);
                    if (nextGbp > 0) setInboundCostEur(nextGbp);
                  }}
                  className={`${CONTROL_CLASS} cursor-pointer`}
                >
                  <option value="">
                    {lang === 'tr'
                      ? '-- Malzeme Seçiniz --'
                      : '-- Select Material --'}
                  </option>
                  {allCatalogItems.map((c) => (
                    <option key={c.item_id} value={c.item_id}>
                      {c.legacy_code ? `[${c.legacy_code}] ` : ''}
                      {lang === 'tr'
                        ? c.item_name_tr
                        : c.item_name_en || c.item_name_tr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblQuantity}
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={inboundQty}
                    onChange={(e) =>
                      setInboundQty(Math.max(1, Number(e.target.value)))
                    }
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblUnitCost}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={inboundCostEur}
                    onChange={(e) => setInboundCostEur(Number(e.target.value))}
                    className={CONTROL_CLASS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblIrsaliyeNo}
                  </label>
                  <input
                    type="text"
                    required
                    value={inboundIrsaliye}
                    onChange={(e) => setInboundIrsaliye(e.target.value)}
                    placeholder="IRS-2026-XXXX"
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblInvoiceNo}
                  </label>
                  <input
                    type="text"
                    value={inboundInvoice}
                    onChange={(e) => setInboundInvoice(e.target.value)}
                    placeholder="FAT-2026-XXXX"
                    className={CONTROL_CLASS}
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.lblSupplier}
                </label>
                <input
                  type="text"
                  value={inboundSupplier}
                  onChange={(e) => setInboundSupplier(e.target.value)}
                  placeholder="Daikin / Ege Vitrifiye"
                  className={CONTROL_CLASS}
                />
              </div>

              {allCatalogItems.find((c) => c.item_id === inboundCatalogId)
                ?.is_trackable_asset && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblSerialNumbers}
                  </label>
                  <textarea
                    rows={2}
                    value={inboundSerials}
                    onChange={(e) => setInboundSerials(e.target.value)}
                    placeholder="SN-2026-001, SN-2026-002..."
                    className="w-full px-3.5 py-2 text-xs font-light rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsInboundModalOpen(false)}
                className="min-h-[44px] px-4 py-2 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                {tc.cancel}
              </button>
              <button
                type="button"
                onClick={() => setPendingMovementConfirm('INBOUND')}
                disabled={!inboundCatalogId || inboundQty <= 0}
                className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {t.btnSaveInbound}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================= */}
      {/* MODAL 4: OUTBOUND JOBSITE HANDOVER DIALOG         */}
      {/* ================================================= */}
      {isOutboundModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/70 backdrop-blur-xs animate-fade-in">
          <div className="w-[calc(100vw-1rem)] sm:w-full max-w-lg bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white uppercase">
                  {t.modalOutboundTitle}
                </h3>
                <p className="text-xs font-mono font-light text-slate-400">
                  {outboundDepotId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOutboundModalOpen(false)}
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.modalSelectDepot ||
                    (lang === 'tr' ? 'Hedef Depo *' : 'Target Depot *')}
                </label>
                <select
                  value={outboundDepotId}
                  onChange={(e) => setOutboundDepotId(e.target.value)}
                  className={`${CONTROL_CLASS} cursor-pointer`}
                >
                  {depotLocations.map((d) => (
                    <option key={d.depot_id} value={d.depot_id}>
                      [{d.depot_id}] {d.depot_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.lblSelectMaterial}
                </label>
                <select
                  value={outboundCatalogId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setOutboundCatalogId(nextId);
                    const matched = balances.find(
                      (b) => b.catalog_item_id === nextId
                    );
                    if (matched) {
                      setOutboundDepotId(matched.depot_id);
                    } else {
                      setOutboundDepotId(resolveItemDepot(nextId));
                    }
                  }}
                  className={`${CONTROL_CLASS} cursor-pointer`}
                >
                  <option value="">
                    {lang === 'tr'
                      ? '-- Stok Seçiniz --'
                      : '-- Select Stock Balance --'}
                  </option>
                  {balances.map((b) => (
                    <option
                      key={`${b.depot_id}-${b.catalog_item_id}`}
                      value={b.catalog_item_id}
                    >
                      {lang === 'tr'
                        ? b.catalog_item?.item_name_tr
                        : b.catalog_item?.item_name_en ||
                          b.catalog_item?.item_name_tr}{' '}
                      ({b.depot_id} • Mevcut: {b.quantity_on_hand})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblTargetBuilding}
                  </label>
                  <select
                    value={outboundBuildingId}
                    onChange={(e) => setOutboundBuildingId(e.target.value)}
                    className={`${CONTROL_CLASS} cursor-pointer`}
                  >
                    <option value="">
                      {lang === 'tr'
                        ? '-- Blok Seçin --'
                        : '-- Select Building Block --'}
                    </option>
                    {portfolioBuildings.map((bld) => (
                      <option key={bld.building_id} value={bld.building_id}>
                        {bld.building_name} ({bld.building_id})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblTargetUnit}
                  </label>
                  <input
                    type="text"
                    value={outboundUnitLabel}
                    onChange={(e) => setOutboundUnitLabel(e.target.value)}
                    placeholder="Daire 104 / 3. Kat"
                    className={CONTROL_CLASS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblQuantity}
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={outboundQty}
                    onChange={(e) =>
                      setOutboundQty(Math.max(1, Number(e.target.value)))
                    }
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                    {t.lblRequisitionId}
                  </label>
                  <input
                    type="text"
                    value={outboundReqId}
                    onChange={(e) => setOutboundReqId(e.target.value)}
                    placeholder="REQ-2026-XXXX"
                    className={`${CONTROL_CLASS} font-mono`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                  {t.lblIrsaliyeNo}
                </label>
                <input
                  type="text"
                  required
                  value={outboundIrsaliye}
                  onChange={(e) => setOutboundIrsaliye(e.target.value)}
                  placeholder="IRS-2026-XXXX"
                  className={CONTROL_CLASS}
                />
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsOutboundModalOpen(false)}
                className="min-h-[44px] px-4 py-2 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                {tc.cancel}
              </button>
              <button
                type="button"
                onClick={() => setPendingMovementConfirm('OUTBOUND')}
                disabled={!outboundCatalogId || outboundQty <= 0}
                className="min-h-[44px] px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {t.btnSaveOutbound}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Guard for Final Stock Movement Posting */}
      <ConfirmActionModal
        isOpen={Boolean(pendingMovementConfirm)}
        variant="primary"
        title={
          pendingMovementConfirm === 'OUTBOUND'
            ? tConfirm.outboundTitle
            : tConfirm.inboundTitle
        }
        description={
          pendingMovementConfirm === 'OUTBOUND'
            ? tConfirm.outboundDesc
            : tConfirm.inboundDesc
        }
        contextBadge={
          pendingMovementConfirm === 'OUTBOUND'
            ? `${outboundDepotId} • ×${outboundQty}`
            : `${inboundDepotId} • ×${inboundQty}`
        }
        confirmLabel={
          pendingMovementConfirm === 'OUTBOUND'
            ? tConfirm.outboundBtn
            : tConfirm.inboundBtn
        }
        cancelLabel={tc.cancel}
        loading={movementSubmitting}
        onConfirm={async () => {
          const mode = pendingMovementConfirm;
          setMovementSubmitting(true);
          try {
            if (mode === 'OUTBOUND') {
              await handleCreateOutbound();
            } else if (mode === 'INBOUND') {
              await handleCreateInbound();
            }
          } finally {
            setMovementSubmitting(false);
            setPendingMovementConfirm(null);
          }
        }}
        onCancel={() => setPendingMovementConfirm(null)}
      />

      {/* Two-Stage 5-Second Abortable Hard-Deletion Countdown Bar */}
      {pendingDeletion && (
        <div
          role="status"
          aria-live="assertive"
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[85] w-[calc(100vw-1.5rem)] max-w-lg rounded-2xl bg-slate-900 dark:bg-slate-950 text-white border border-rose-500/50 shadow-2xl overflow-hidden animate-fade-in"
        >
          <div className="h-1 w-full bg-slate-800">
            <div
              className="h-full bg-rose-500 transition-[width] duration-100 linear"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(
                    100,
                    (pendingDeletion.remainingMs / pendingDeletion.totalMs) * 100
                  )
                )}%`,
              }}
            />
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                {pendingDeletion.executing
                  ? '…'
                  : `${Math.max(
                      1,
                      Math.ceil(pendingDeletion.remainingMs / 1000)
                    )}s`}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wide text-rose-300 truncate">
                  {pendingDeletion.executing
                    ? tc.loading
                    : t.deletingCountdownTitle(
                        Math.max(
                          1,
                          Math.ceil(pendingDeletion.remainingMs / 1000)
                        )
                      )}
                </div>
                <div className="text-[11px] font-light text-slate-300 truncate">
                  {pendingDeletion.item.legacy_code ||
                    pendingDeletion.item.item_id}{' '}
                  •{' '}
                  {lang === 'tr'
                    ? pendingDeletion.item.item_name_tr
                    : pendingDeletion.item.item_name_en ||
                      pendingDeletion.item.item_name_tr}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={pendingDeletion.executing}
              onClick={handleAbortPendingDeletion}
              className="h-10 px-4 rounded-xl bg-white text-slate-950 hover:bg-rose-50 text-xs font-bold uppercase tracking-wider shrink-0 transition-colors cursor-pointer disabled:opacity-50"
            >
              {t.btnAbortDeletion}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
