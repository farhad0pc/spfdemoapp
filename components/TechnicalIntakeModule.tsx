'use client';

import React, { useState, useMemo } from 'react';
import {
  CatalogDuplicateMatch,
  InventoryCatalogItem,
  PurchaseRequisition,
  RoleTier,
  PortfolioProject,
  PortfolioBuilding,
} from '@/types/requisition';
import { DICTIONARY } from '@/lib/i18n';
import CatalogMaterialPicker from '@/components/CatalogMaterialPicker';
import { useCurrency } from '@/lib/currencyContext';
import {
  convertCurrencyFromGbp,
  resolveItemUnitCostGbp,
} from '@/lib/fxRates';
import { canManagePurchasingCatalogParams } from '@/lib/rbac';

interface TechnicalIntakeModuleProps {
  onBack: () => void;
  onOpenDepot?: () => void;
  onSubmitTicket: (payload: {
    location_block_id: string;
    catalog_item_id: string;
    target_volume: number;
    calculated_qty: number;
    tech_approved_budget_eur: number;
    supplier_name?: string;
    supplier_quote_currency?: string;
    lead_time_days?: number | null;
    urgency_level?: string;
    requester_department?: string;
    cloned_from_ticket_id?: string | null;
    custom_technical_specs: Record<string, unknown>;
  }) => Promise<void>;
  onCatalogItemUpserted?: (item: InventoryCatalogItem) => void;
  resubmitFrom?: PurchaseRequisition | null;
  onClearResubmit?: () => void;
  catalogItems: InventoryCatalogItem[];
  portfolioProjects: PortfolioProject[];
  portfolioBuildings: PortfolioBuilding[];
  userRole: RoleTier;
  lang: 'tr' | 'en';
}

export default function TechnicalIntakeModule({
  onBack,
  onOpenDepot,
  onSubmitTicket,
  onCatalogItemUpserted,
  resubmitFrom = null,
  onClearResubmit,
  catalogItems,
  portfolioProjects,
  portfolioBuildings,
  userRole,
  lang,
}: TechnicalIntakeModuleProps) {
  const d = DICTIONARY[lang].intake;
  const tc = DICTIONARY[lang].catalogPicker;

  const initialLocation = useMemo(() => {
    if (!resubmitFrom) {
      return { projectId: '', buildingType: '', buildingId: '' };
    }
    const bld = portfolioBuildings.find(
      (b) => b.building_id === resubmitFrom.location_block_id
    );
    const specs = (resubmitFrom.custom_technical_specs || {}) as Record<
      string,
      unknown
    >;
    return {
      projectId:
        bld?.project_id ||
        (typeof specs.project_id === 'string' ? specs.project_id : ''),
      buildingType:
        bld?.building_type ||
        (typeof specs.building_type === 'string' ? specs.building_type : ''),
      buildingId: resubmitFrom.location_block_id || '',
    };
  }, [resubmitFrom, portfolioBuildings]);

  const initialSpecs = (resubmitFrom?.custom_technical_specs || {}) as Record<
    string,
    unknown
  >;

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialLocation.projectId
  );
  const [selectedBuildingType, setSelectedBuildingType] = useState<string>(
    initialLocation.buildingType
  );
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>(
    initialLocation.buildingId
  );
  const [selectedItemId, setSelectedItemId] = useState<string>(
    resubmitFrom?.catalog_item_id || ''
  );

  // Preserve v3.2.3 string-backed volume input so Backspace clears cleanly without snapping to 0
  const [targetVolumeInput, setTargetVolumeInput] = useState<string>(() => {
    if (!resubmitFrom) return '';
    const v =
      initialSpecs.target_volume ??
      initialSpecs.calculated_qty ??
      resubmitFrom.requested_quantity;
    return v !== undefined && v !== null && Number(v) > 0 ? String(v) : '';
  });

  const [brandPreference, setBrandPreference] = useState<string>(
    typeof initialSpecs.brand_preference === 'string'
      ? initialSpecs.brand_preference
      : ''
  );
  const [specialNotes, setSpecialNotes] = useState<string>(
    typeof initialSpecs.special_notes === 'string'
      ? initialSpecs.special_notes
      : ''
  );

  // Milestone v3.3.0 Purchasing commercial fields
  const [supplierName, setSupplierName] = useState<string>(
    resubmitFrom?.supplier_name ||
      (typeof initialSpecs.supplier_name === 'string'
        ? initialSpecs.supplier_name
        : '')
  );
  const [quoteCurrency, setQuoteCurrency] = useState<string>(
    resubmitFrom?.supplier_quote_currency || 'EUR'
  );
  const [leadTimeDaysInput, setLeadTimeDaysInput] = useState<string>(
    resubmitFrom?.lead_time_days !== null &&
      resubmitFrom?.lead_time_days !== undefined
      ? String(resubmitFrom.lead_time_days)
      : ''
  );
  const [urgencyLevel, setUrgencyLevel] = useState<string>(
    resubmitFrom?.urgency_level || 'STANDARD'
  );
  const [requesterDepartment, setRequesterDepartment] = useState<string>(
    resubmitFrom?.requester_department || 'TECH_OFFICE'
  );

  const [submitting, setSubmitting] = useState<boolean>(false);

  // Track 2: Central Catalog New Item + Duplicate Guard Drawer State
  const canIntroduceCatalogItem = canManagePurchasingCatalogParams(userRole);
  const [isNewItemDrawerOpen, setIsNewItemDrawerOpen] = useState<boolean>(false);
  const [newItemNameTr, setNewItemNameTr] = useState<string>('');
  const [newItemNameEn, setNewItemNameEn] = useState<string>('');
  const [newItemDomain, setNewItemDomain] = useState<
    'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT'
  >('CONSTRUCTION_MATERIALS');
  const [newItemCategory, setNewItemCategory] = useState<string>('');
  const [newItemUnit, setNewItemUnit] = useState<string>('adet');
  const [newItemBarcode, setNewItemBarcode] = useState<string>('');
  const [newItemArticle, setNewItemArticle] = useState<string>('');
  const [newItemLegacyCode, setNewItemLegacyCode] = useState<string>('');
  const [newItemBrand, setNewItemBrand] = useState<string>('');
  const [newItemSupplier, setNewItemSupplier] = useState<string>('');
  const [newItemPrice, setNewItemPrice] = useState<string>('');
  const [newItemCurrency, setNewItemCurrency] = useState<string>('GBP');
  const [newItemSpec, setNewItemSpec] = useState<string>('');
  const [dupChecking, setDupChecking] = useState<boolean>(false);
  const [dupMatches, setDupMatches] = useState<CatalogDuplicateMatch[]>([]);
  const [dupError, setDupError] = useState<string | null>(null);
  const [dupSuccessMsg, setDupSuccessMsg] = useState<string | null>(null);

  // Tier 2: Extract distinct building types for selected project
  const availableBuildingTypes = useMemo(() => {
    if (!selectedProjectId) return [];
    const types = portfolioBuildings
      .filter((b) => b.project_id === selectedProjectId)
      .map((b) => b.building_type)
      .filter((t): t is string => Boolean(t));
    return Array.from(new Set(types)).sort();
  }, [selectedProjectId, portfolioBuildings]);

  // Tier 3: Extract matching buildings under project + building type
  const availableBuildings = useMemo(() => {
    if (!selectedProjectId || !selectedBuildingType) return [];
    return portfolioBuildings
      .filter(
        (b) =>
          b.project_id === selectedProjectId &&
          b.building_type === selectedBuildingType
      )
      .sort((a, b) => a.building_name.localeCompare(b.building_name));
  }, [selectedProjectId, selectedBuildingType, portfolioBuildings]);

  const distinctCategories = useMemo(() => {
    const set = new Set<string>();
    catalogItems.forEach((item) => {
      if (item.category && item.category.trim()) {
        set.add(item.category.trim());
      }
    });
    return Array.from(set).sort();
  }, [catalogItems]);

  const handleProjectChange = (projectId: string) => {
    setSelectedProjectId(projectId);
    setSelectedBuildingType('');
    setSelectedBuildingId('');
  };

  const handleBuildingTypeChange = (buildingType: string) => {
    setSelectedBuildingType(buildingType);
    setSelectedBuildingId('');
  };

  const selectedProject = portfolioProjects.find(
    (p) => p.project_id === selectedProjectId
  );
  const selectedBuilding = portfolioBuildings.find(
    (b) => b.building_id === selectedBuildingId
  );
  const selectedItem = catalogItems.find((i) => i.item_id === selectedItemId);

  const parsedTargetVolume = useMemo(() => {
    const normalized = targetVolumeInput.replace(',', '.').trim();
    if (!normalized) return 0;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [targetVolumeInput]);

  const { rates, formatMoneyFromGbp } = useCurrency();
  const consumptionRate = selectedItem?.consumption_rate
    ? Number(selectedItem.consumption_rate)
    : 1;
  const calculatedQty = Number((parsedTargetVolume * consumptionRate).toFixed(2));
  const baseCostGbp = selectedItem
    ? resolveItemUnitCostGbp(selectedItem, rates)
    : 0;
  const baseCostEur = convertCurrencyFromGbp(baseCostGbp, 'EUR', rates);
  const calculatedBudget = Number((calculatedQty * baseCostEur).toFixed(2));
  const calculatedBudgetGbp = Number((calculatedQty * baseCostGbp).toFixed(2));

  const resetNewItemDrawer = () => {
    setNewItemNameTr('');
    setNewItemNameEn('');
    setNewItemCategory('');
    setNewItemUnit('adet');
    setNewItemBarcode('');
    setNewItemArticle('');
    setNewItemLegacyCode('');
    setNewItemBrand('');
    setNewItemSupplier('');
    setNewItemPrice('');
    setNewItemSpec('');
    setDupMatches([]);
    setDupError(null);
  };

  const createNetNewCatalogItem = async () => {
    setDupChecking(true);
    setDupError(null);
    try {
      const res = await fetch('/api/depot/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_name_tr: newItemNameTr.trim(),
          item_name_en: (newItemNameEn || newItemNameTr).trim(),
          product_domain: newItemDomain,
          category: newItemCategory.trim() || 'General',
          unit_of_measure: newItemUnit.trim() || 'adet',
          barcode_ean: newItemBarcode.trim() || undefined,
          manufacturer_article: newItemArticle.trim() || undefined,
          legacy_code: newItemLegacyCode.trim() || undefined,
          brand_model: newItemBrand.trim() || undefined,
          supplier_name: newItemSupplier.trim() || undefined,
          source_unit_price: newItemPrice ? Number(newItemPrice) : 0,
          source_currency: newItemCurrency,
          specification: newItemSpec.trim() || undefined,
          initial_qty: 0,
        }),
      });
      const payload = (await res.json()) as {
        success?: boolean;
        item?: InventoryCatalogItem;
        error?: string;
      };
      if (!res.ok || !payload.item) {
        setDupError(payload.error || 'Failed to register catalog item.');
        return;
      }
      onCatalogItemUpserted?.(payload.item);
      setSelectedItemId(payload.item.item_id);
      if (payload.item.supplier_name && !supplierName) {
        setSupplierName(payload.item.supplier_name);
      }
      if (payload.item.brand_model && !brandPreference) {
        setBrandPreference(payload.item.brand_model);
      }
      setDupSuccessMsg(
        lang === 'tr'
          ? `Yeni katalog kalemi eklendi: ${payload.item.legacy_code || payload.item.item_name_tr}`
          : `New catalog item registered: ${payload.item.legacy_code || payload.item.item_name_en}`
      );
      resetNewItemDrawer();
      setIsNewItemDrawerOpen(false);
    } catch (err: unknown) {
      setDupError(err instanceof Error ? err.message : String(err));
    } finally {
      setDupChecking(false);
    }
  };

  const handleCheckDuplicateAndRegister = async () => {
    setDupError(null);
    setDupSuccessMsg(null);
    if (!newItemNameTr.trim() || !newItemCategory.trim()) {
      setDupError(
        lang === 'tr'
          ? 'Malzeme adı ve kategori alanları zorunludur.'
          : 'Item name and category are required.'
      );
      return;
    }

    setDupChecking(true);
    try {
      const qs = new URLSearchParams({
        action: 'check_duplicate',
        name: newItemNameTr.trim(),
      });
      if (newItemBarcode.trim()) qs.set('barcode', newItemBarcode.trim());
      if (newItemArticle.trim()) qs.set('article', newItemArticle.trim());
      if (newItemLegacyCode.trim())
        qs.set('legacy_code', newItemLegacyCode.trim());
      if (newItemBrand.trim()) qs.set('brand', newItemBrand.trim());

      const checkRes = await fetch(`/api/depot/catalog?${qs.toString()}`, {
        method: 'GET',
        credentials: 'include',
      });
      const checkData = (await checkRes.json()) as {
        duplicateFound?: boolean;
        matches?: CatalogDuplicateMatch[];
        error?: string;
      };
      if (!checkRes.ok) {
        setDupError(checkData.error || 'Duplicate check failed.');
        setDupChecking(false);
        return;
      }

      if (
        checkData.duplicateFound &&
        Array.isArray(checkData.matches) &&
        checkData.matches.length > 0
      ) {
        setDupMatches(checkData.matches);
        setDupChecking(false);
        return;
      }

      await createNetNewCatalogItem();
    } catch (err: unknown) {
      setDupError(err instanceof Error ? err.message : String(err));
      setDupChecking(false);
    }
  };

  const handleUpdateExistingSupplierParams = async (
    targetItem: InventoryCatalogItem
  ) => {
    setDupChecking(true);
    setDupError(null);
    try {
      const res = await fetch('/api/depot/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_SUPPLIER_PARAMS',
          item_id: targetItem.item_id,
          supplier_name: newItemSupplier.trim() || undefined,
          brand_model: newItemBrand.trim() || undefined,
          manufacturer_article: newItemArticle.trim() || undefined,
          source_unit_price: newItemPrice ? Number(newItemPrice) : undefined,
          source_currency: newItemCurrency,
          specification: newItemSpec.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        item?: InventoryCatalogItem;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setDupError(data.error || 'Failed to update supplier parameters.');
        return;
      }
      onCatalogItemUpserted?.(data.item);
      setSelectedItemId(data.item.item_id);
      if (data.item.supplier_name) {
        setSupplierName(data.item.supplier_name);
      }
      if (data.item.brand_model && !brandPreference) {
        setBrandPreference(data.item.brand_model);
      }
      setDupSuccessMsg(
        lang === 'tr'
          ? `Mevcut katalog ürünü (${data.item.legacy_code || data.item.item_id.slice(0, 8)}) güncellendi; Depo stok bakiyesi & barkodlar korundu.`
          : `Existing catalog item (${data.item.legacy_code || data.item.item_id.slice(0, 8)}) supplier params updated; Depot balances & barcodes preserved.`
      );
      resetNewItemDrawer();
      setIsNewItemDrawerOpen(false);
    } catch (err: unknown) {
      setDupError(err instanceof Error ? err.message : String(err));
    } finally {
      setDupChecking(false);
    }
  };

  const handleGenerateTicket = async () => {
    if (!selectedBuildingId || !selectedItemId) {
      alert(
        lang === 'tr'
          ? 'Lütfen proje, yapı türü, blok ve malzeme seçimini eksiksiz tamamlayınız.'
          : 'Please select project, building type, building/block, and catalog material.'
      );
      return;
    }
    if (parsedTargetVolume <= 0) {
      alert(
        lang === 'tr'
          ? 'Lütfen 0’dan büyük geçerli bir hedef metraj / alan değeri giriniz.'
          : 'Please enter a valid target execution volume / area greater than 0.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const parsedLeadDays = leadTimeDaysInput.trim()
        ? Math.max(0, Math.round(Number(leadTimeDaysInput) || 0))
        : null;
      await onSubmitTicket({
        location_block_id: selectedBuildingId,
        catalog_item_id: selectedItemId,
        target_volume: parsedTargetVolume,
        calculated_qty: calculatedQty,
        tech_approved_budget_eur: calculatedBudget,
        supplier_name: supplierName.trim() || selectedItem?.supplier_name || undefined,
        supplier_quote_currency: quoteCurrency,
        lead_time_days: parsedLeadDays,
        urgency_level: urgencyLevel,
        requester_department: requesterDepartment,
        cloned_from_ticket_id: resubmitFrom?.ticket_id || null,
        custom_technical_specs: {
          brand_preference: brandPreference,
          special_notes: specialNotes,
          supplier_name: supplierName.trim() || selectedItem?.supplier_name || '',
          consumption_metric: selectedItem?.consumption_metric || 'std_unit',
          unit_of_measure: selectedItem?.unit_of_measure || 'units',
          project_id: selectedProjectId,
          project_name: selectedProject?.project_name,
          building_id: selectedBuildingId,
          building_name: selectedBuilding?.building_name,
          building_type: selectedBuildingType,
        },
      });
      onClearResubmit?.();
      onBack();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error';
      alert('Error: ' + message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-full overflow-x-hidden bg-slate-50 dark:bg-[#090d16] text-slate-800 dark:text-slate-100 p-2 sm:p-6 font-sans transition-colors pb-16">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 sm:gap-4 pb-5 mb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between md:justify-start gap-2.5 sm:gap-4 min-w-0 w-full md:w-auto">
          <button
            type="button"
            onClick={() => {
              onClearResubmit?.();
              onBack();
            }}
            className="min-h-[44px] h-11 sm:h-10 shrink-0 flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:text-blue-600 bg-white dark:bg-slate-900 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs transition-colors cursor-pointer"
          >
            <span>{d.btnBack}</span>
          </button>
          <div className="hidden md:block h-4 w-px bg-slate-300 dark:bg-slate-700 shrink-0" />
          <div className="md:hidden flex items-center gap-1.5 text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 px-2.5 py-1.5 rounded-full border border-blue-200 dark:border-blue-800 shrink-0">
            <span>{lang === 'tr' ? 'Yetki:' : 'Tier:'}</span>
            <span className="font-mono">{userRole}</span>
          </div>
          <h1 className="hidden md:block text-lg font-bold tracking-tight text-slate-900 dark:text-white uppercase leading-snug">
            {d.title}
          </h1>
        </div>
        <h1 className="md:hidden w-full text-base font-bold tracking-tight text-slate-900 dark:text-white uppercase leading-snug">
          {d.title}
        </h1>
        <div className="hidden md:flex items-center space-x-2 text-xs font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 px-3 py-1.5 rounded-full border border-blue-200 dark:border-blue-800 shrink-0">
          <span>{lang === 'tr' ? 'Yetki Seviyesi:' : 'Authority Tier:'}</span>
          <span className="font-mono">{userRole}</span>
        </div>
      </div>

      {/* Resubmission Lineage Banner */}
      {resubmitFrom && (
        <div className="max-w-7xl mx-auto mb-5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-300 uppercase tracking-wider">
              <span>{d.resubmitBannerTitle}:</span>
              <span className="font-mono px-2 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/70">
                {resubmitFrom.ticket_id}
              </span>
            </div>
            <p className="text-xs font-light text-amber-800 dark:text-amber-200 mt-1">
              {d.resubmitBannerDesc}
            </p>
          </div>
          {onClearResubmit && (
            <button
              type="button"
              onClick={onClearResubmit}
              className="h-9 px-3 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 cursor-pointer shrink-0"
            >
              ✕
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 max-w-7xl mx-auto">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-6 min-w-0">
          {/* Section 1: 3-Tier Cascading Location Hierarchy */}
          <div className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-2">
              {d.step1Title}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Tier 1: Project Selection */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblProject}
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => handleProjectChange(e.target.value)}
                    className="w-full min-h-[44px] h-11 sm:h-10 text-xs font-bold px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">
                      {lang === 'tr' ? 'Proje Seçiniz...' : 'Select Project...'}
                    </option>
                    {portfolioProjects.map((prj) => (
                      <option key={prj.project_id} value={prj.project_id}>
                        {prj.project_id} — {prj.project_name}
                      </option>
                    ))}
                  </select>
                  {selectedProjectId && (
                    <button
                      type="button"
                      onClick={() => handleProjectChange('')}
                      title={tc.clearSelection}
                      aria-label={tc.clearSelection}
                      className="min-h-[44px] min-w-[44px] h-11 w-11 sm:h-10 sm:w-10 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Tier 2: Building Type */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblBuildingType}
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedBuildingType}
                    onChange={(e) => handleBuildingTypeChange(e.target.value)}
                    disabled={!selectedProjectId}
                    className="w-full min-h-[44px] h-11 sm:h-10 text-xs font-bold px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {selectedProjectId
                        ? lang === 'tr'
                          ? 'Yapı Türü Seçiniz...'
                          : 'Select Type...'
                        : lang === 'tr'
                        ? 'Önce Proje Seçiniz...'
                        : 'Select Project First...'}
                    </option>
                    {availableBuildingTypes.map((bType) => (
                      <option key={bType} value={bType}>
                        {bType}
                      </option>
                    ))}
                  </select>
                  {selectedBuildingType && (
                    <button
                      type="button"
                      onClick={() => handleBuildingTypeChange('')}
                      title={tc.clearSelection}
                      aria-label={tc.clearSelection}
                      className="min-h-[44px] min-w-[44px] h-11 w-11 sm:h-10 sm:w-10 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Tier 3: Building / Block Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblBuilding}
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedBuildingId}
                    onChange={(e) => setSelectedBuildingId(e.target.value)}
                    disabled={!selectedBuildingType}
                    className="w-full min-h-[44px] h-11 sm:h-10 text-xs font-bold px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {selectedBuildingType
                        ? lang === 'tr'
                          ? 'Blok / Yapı Seçiniz...'
                          : 'Select Building...'
                        : lang === 'tr'
                        ? 'Önce Yapı Türü Seçiniz...'
                        : 'Select Type First...'}
                    </option>
                    {availableBuildings.map((bld) => (
                      <option key={bld.building_id} value={bld.building_id}>
                        {bld.building_name}
                        {bld.category_name ? ` (${bld.category_name})` : ''}
                        {bld.overall_completion_pct !== null &&
                        bld.overall_completion_pct !== undefined
                          ? ` [${bld.overall_completion_pct}%]`
                          : ''}
                      </option>
                    ))}
                  </select>
                  {selectedBuildingId && (
                    <button
                      type="button"
                      onClick={() => setSelectedBuildingId('')}
                      title={tc.clearSelection}
                      aria-label={tc.clearSelection}
                      className="min-h-[44px] min-w-[44px] h-11 w-11 sm:h-10 sm:w-10 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            {selectedBuilding && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] p-2.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900/60">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-bold text-blue-700 dark:text-blue-400 break-words">
                    {selectedProject?.project_name} •{' '}
                    {selectedBuilding.building_name}
                  </span>
                  <span className="text-slate-400 font-light">•</span>
                  <span className="text-slate-600 dark:text-slate-400 font-light break-words">
                    {selectedBuilding.building_type}
                    {selectedBuilding.category_name
                      ? ` (${selectedBuilding.category_name})`
                      : ''}
                  </span>
                </div>
                <span className="font-mono text-[10px] bg-blue-100 dark:bg-blue-900/80 text-blue-800 dark:text-blue-300 px-2 py-0.5 rounded font-bold shrink-0">
                  {selectedBuilding.building_id}
                </span>
              </div>
            )}
          </div>

          {/* Section 2: Categorized & Searchable Material Picker + Central Catalog Duplicate Guard */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {d.step2Title}
              </h2>
              {canIntroduceCatalogItem && (
                <button
                  type="button"
                  onClick={() => {
                    setIsNewItemDrawerOpen((prev) => !prev);
                    setDupMatches([]);
                    setDupError(null);
                  }}
                  className="h-8 px-3 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors cursor-pointer"
                >
                  {isNewItemDrawerOpen
                    ? d.btnCloseCatalogDrawer
                    : d.btnAddNewCatalogItem}
                </button>
              )}
            </div>

            {dupSuccessMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                {dupSuccessMsg}
              </div>
            )}

            {/* Central Catalog New Item & 2-Path Duplicate Guard Panel */}
            {isNewItemDrawerOpen && canIntroduceCatalogItem && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-indigo-200 dark:border-indigo-800/70 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Ürün Adı (TR) *' : 'Item Name (TR) *'}
                    </label>
                    <input
                      type="text"
                      value={newItemNameTr}
                      onChange={(e) => setNewItemNameTr(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Ürün Adı (EN)' : 'Item Name (EN)'}
                    </label>
                    <input
                      type="text"
                      value={newItemNameEn}
                      onChange={(e) => setNewItemNameEn(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Alan *' : 'Domain *'}
                    </label>
                    <select
                      value={newItemDomain}
                      onChange={(e) =>
                        setNewItemDomain(
                          e.target.value as
                            | 'CONSTRUCTION_MATERIALS'
                            | 'FURNISHING_AND_EQUIPMENT'
                        )
                      }
                      className="w-full h-10 px-3 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      <option value="CONSTRUCTION_MATERIALS">
                        {tc.domainConstruction}
                      </option>
                      <option value="FURNISHING_AND_EQUIPMENT">
                        {tc.domainFurnishing}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Kategori *' : 'Category *'}
                    </label>
                    <input
                      type="text"
                      list="purchasing-catalog-categories"
                      value={newItemCategory}
                      onChange={(e) => setNewItemCategory(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <datalist id="purchasing-catalog-categories">
                      {distinctCategories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Barkod / EAN' : 'Barcode / EAN'}
                    </label>
                    <input
                      type="text"
                      value={newItemBarcode}
                      onChange={(e) => setNewItemBarcode(e.target.value)}
                      placeholder="869... / EAN-13"
                      className="w-full h-10 px-3 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr'
                        ? 'Üretici Kodu / SKU'
                        : 'Manufacturer Article / SKU'}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newItemArticle}
                        onChange={(e) => setNewItemArticle(e.target.value)}
                        placeholder="Article"
                        className="w-full h-10 px-2.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                      <input
                        type="text"
                        value={newItemLegacyCode}
                        onChange={(e) => setNewItemLegacyCode(e.target.value)}
                        placeholder="MAT-..."
                        className="w-full h-10 px-2.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Marka / Model' : 'Brand / Model'}
                    </label>
                    <input
                      type="text"
                      value={newItemBrand}
                      onChange={(e) => setNewItemBrand(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {d.lblSupplierName}
                    </label>
                    <input
                      type="text"
                      value={newItemSupplier}
                      onChange={(e) => setNewItemSupplier(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr'
                        ? 'Birim Fiyat & Döviz'
                        : 'Unit Price & Currency'}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="0.01"
                        value={newItemPrice}
                        onChange={(e) => setNewItemPrice(e.target.value)}
                        placeholder="0.00"
                        className="flex-1 h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                      <select
                        value={newItemCurrency}
                        onChange={(e) => setNewItemCurrency(e.target.value)}
                        className="w-24 h-10 px-2 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        <option value="GBP">GBP</option>
                        <option value="EUR">EUR</option>
                        <option value="USD">USD</option>
                        <option value="TRY">TRY</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      {lang === 'tr' ? 'Ölçü Birimi' : 'Unit of Measure'}
                    </label>
                    <input
                      type="text"
                      value={newItemUnit}
                      onChange={(e) => setNewItemUnit(e.target.value)}
                      className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    {lang === 'tr' ? 'Teknik Özellikler' : 'Specification'}
                  </label>
                  <input
                    type="text"
                    value={newItemSpec}
                    onChange={(e) => setNewItemSpec(e.target.value)}
                    className="w-full h-10 px-3 text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>

                {dupError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
                    {dupError}
                  </div>
                )}

                {dupMatches.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-3">
                    <div>
                      <div className="text-xs font-bold text-amber-900 dark:text-amber-300 uppercase">
                        {d.dupAlertTitle}
                      </div>
                      <p className="text-[11px] font-light text-amber-800 dark:text-amber-200 mt-1">
                        {d.dupAlertDesc}
                      </p>
                    </div>
                    <div className="space-y-2">
                      {dupMatches.map((m) => (
                        <div
                          key={m.item.item_id}
                          className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/70 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div>
                              <span className="font-mono font-bold text-blue-600 dark:text-blue-400 mr-2">
                                {m.item.legacy_code || m.item.item_id.slice(0, 8)}
                              </span>
                              <span className="font-bold text-slate-900 dark:text-white">
                                {lang === 'tr'
                                  ? m.item.item_name_tr
                                  : m.item.item_name_en || m.item.item_name_tr}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded">
                              {m.matchReasons.join(', ')}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={dupChecking}
                            onClick={() =>
                              void handleUpdateExistingSupplierParams(m.item)
                            }
                            className="w-full h-9 px-3 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                          >
                            {d.dupPathAButton}
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={dupChecking}
                      onClick={() => void createNetNewCatalogItem()}
                      className="w-full h-9 px-3 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white transition-colors cursor-pointer"
                    >
                      {d.dupPathBButton}
                    </button>
                  </div>
                )}

                {dupMatches.length === 0 && (
                  <button
                    type="button"
                    disabled={dupChecking}
                    onClick={() => void handleCheckDuplicateAndRegister()}
                    className="w-full h-10 px-4 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {dupChecking ? d.dupChecking : d.dupCheckBtn}
                  </button>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                {d.lblMaterial}
              </label>
              <CatalogMaterialPicker
                items={catalogItems}
                selectedItemId={selectedItemId}
                onSelect={(item) => {
                  setSelectedItemId(item.item_id);
                  if (item.supplier_name && !supplierName) {
                    setSupplierName(item.supplier_name);
                  }
                }}
                onClearSelection={() => setSelectedItemId('')}
                onOpenDepot={onOpenDepot}
                lang={lang}
                defaultDomain="CONSTRUCTION_MATERIALS"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblVolume}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0"
                  value={targetVolumeInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (nextVal === '' || /^\d*([.,]\d*)?$/.test(nextVal)) {
                      setTargetVolumeInput(nextVal);
                    }
                  }}
                  className="w-full min-h-[44px] h-11 sm:h-10 text-xs font-light px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
                <span className="text-[10px] text-slate-400 font-light mt-1 block">
                  {lang === 'tr'
                    ? 'Hesaplama katsayı metriği:'
                    : 'Consumption calculation metric:'}{' '}
                  <span className="font-mono">
                    {selectedItem?.consumption_metric || 'Standard'}
                  </span>
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblBrand}
                </label>
                <input
                  type="text"
                  placeholder={
                    lang === 'tr'
                      ? 'Örn: Sika, Knauf veya muadili'
                      : 'e.g. Sika, Knauf or equivalent'
                  }
                  value={brandPreference}
                  onChange={(e) => setBrandPreference(e.target.value)}
                  className="w-full min-h-[44px] h-11 sm:h-10 text-xs font-light px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Purchasing Commercial & Logistics Metadata (v3.3.0) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblSupplierName}
                </label>
                <input
                  type="text"
                  placeholder="e.g. Sika Akdeniz Ltd."
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  className="w-full h-10 text-xs font-light px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblQuoteCurrency}
                </label>
                <select
                  value={quoteCurrency}
                  onChange={(e) => setQuoteCurrency(e.target.value)}
                  className="w-full h-10 text-xs font-bold px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                >
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="USD">USD ($)</option>
                  <option value="TRY">TRY (₺)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblLeadTimeDays}
                </label>
                <input
                  type="number"
                  min={0}
                  placeholder="7"
                  value={leadTimeDaysInput}
                  onChange={(e) => setLeadTimeDaysInput(e.target.value)}
                  className="w-full h-10 text-xs font-light px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {d.lblUrgency}
                </label>
                <select
                  value={urgencyLevel}
                  onChange={(e) => setUrgencyLevel(e.target.value)}
                  className="w-full h-10 text-xs font-bold px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                >
                  <option value="STANDARD">STANDARD</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                {d.lblRequesterDept}
              </label>
              <select
                value={requesterDepartment}
                onChange={(e) => setRequesterDepartment(e.target.value)}
                className="w-full sm:w-72 h-10 text-xs font-bold px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              >
                <option value="TECH_OFFICE">TECH_OFFICE</option>
                <option value="PURCHASING">PURCHASING</option>
                <option value="DEPOT">DEPOT</option>
                <option value="EXECUTIVE">EXECUTIVE</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                {d.lblNotes}
              </label>
              <textarea
                rows={3}
                placeholder={
                  lang === 'tr'
                    ? 'Tolerans oranları, saha koşulları ve özel lojistik gereksinimler...'
                    : 'Tolerance thresholds, site constraints, delivery notes...'
                }
                value={specialNotes}
                onChange={(e) => setSpecialNotes(e.target.value)}
                className="w-full text-xs font-light px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Summary & Algorithmic Lock Card */}
        <div className="lg:col-span-5 flex flex-col space-y-6 min-w-0">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-2">
              {d.step3Title}
            </h2>

            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-start gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                  {lang === 'tr' ? 'Seçilen Lokasyon:' : 'Selected Location:'}
                </span>
                <span className="text-xs font-bold text-slate-900 dark:text-white text-right break-words">
                  {selectedBuilding ? (
                    <>
                      <span>
                        {selectedProject?.project_name} •{' '}
                        {selectedBuilding.building_name}
                      </span>
                      <span className="block text-[10px] font-mono text-blue-600 dark:text-blue-400 font-bold">
                        {selectedBuilding.building_id}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                  {lang === 'tr' ? 'Seçilen Malzeme:' : 'Selected Material:'}
                </span>
                <span className="text-xs font-bold text-slate-900 dark:text-white text-right break-words">
                  {selectedItem ? (
                    <>
                      <span>
                        {lang === 'tr'
                          ? selectedItem.item_name_tr
                          : selectedItem.item_name_en ||
                            selectedItem.item_name_tr}
                      </span>
                      <span className="block text-[10px] font-mono text-slate-400">
                        {selectedItem.legacy_code || selectedItem.item_id}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                  {lang === 'tr'
                    ? 'Standart Tüketim Katsayısı:'
                    : 'Consumption Rate:'}
                </span>
                <span className="text-xs font-light text-slate-900 dark:text-white">
                  {selectedItem?.consumption_rate
                    ? `${selectedItem.consumption_rate} (${selectedItem.consumption_metric})`
                    : '1.00'}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                  {d.calculatedQty}
                </span>
                <span className="text-sm font-light text-blue-600 dark:text-blue-400">
                  <span className="font-bold">
                    {calculatedQty.toLocaleString('en-US')}
                  </span>{' '}
                  {selectedItem?.unit_of_measure || 'units'}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-light text-slate-500 dark:text-slate-400">
                  {d.refUnitPrice}
                </span>
                <span className="text-xs font-light text-slate-900 dark:text-white">
                  {formatMoneyFromGbp(baseCostGbp)} /{' '}
                  {selectedItem?.unit_of_measure || 'unit'}
                </span>
              </div>

              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-4 flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="block text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wide">
                    {d.lockedCeiling}
                  </span>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-light">
                    {d.lockedCeilingDesc}
                  </span>
                </div>
                <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
                  {formatMoneyFromGbp(calculatedBudgetGbp)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGenerateTicket}
              disabled={
                submitting ||
                !selectedItemId ||
                !selectedBuildingId ||
                parsedTargetVolume <= 0
              }
              className="w-full min-h-[44px] h-11 sm:h-10 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 text-white font-bold text-xs rounded-xl transition-colors shadow-xs cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting ? d.submitting : d.submitBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
