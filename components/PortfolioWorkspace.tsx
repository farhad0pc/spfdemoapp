'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  FolderKanban,
  Layers,
  Lock,
  Pencil,
  Search,
  X,
} from 'lucide-react';
import {
  PortfolioBuilding,
  PortfolioProject,
  RoleTier,
} from '@/types/requisition';
import { DICTIONARY, Language, formatNumber } from '@/lib/i18n';
import { canEditPortfolioBuildings, ROLE_METADATA } from '@/lib/rbac';

type EditableFieldKey =
  | 'category_name'
  | 'building_type'
  | 'total_floors'
  | 'total_units'
  | 'overall_completion_pct'
  | 'details_notes';

interface PortfolioWorkspaceProps {
  initialProjects: PortfolioProject[];
  initialBuildings: PortfolioBuilding[];
  currentRole: RoleTier;
  lang: Language;
  onBuildingUpdated?: (updated: PortfolioBuilding) => void;
  onShowToast?: (message: string, subMessage?: string) => void;
  /** Modular v1 extension hook for future Project Maps / Financial Hero actions */
  heroExtensionSlot?: React.ReactNode;
  /** Modular v1 extension hook for future Stage 4 Project Map & Financial drawers */
  stage4ExtensionSlot?: (
    building: PortfolioBuilding,
    project: PortfolioProject | undefined
  ) => React.ReactNode;
}

const UNCLASSIFIED_CATEGORY = 'Unclassified';
const PENDING_VALIDATION_TYPE = '[TYPE TO VALIDATE]';

function normalizeCategoryLabel(raw: string | null | undefined): string {
  const trimmed = (raw || '').trim();
  return trimmed || UNCLASSIFIED_CATEGORY;
}

function isPendingValidationRecord(b: PortfolioBuilding): boolean {
  return (
    (b.building_type || '').trim() === PENDING_VALIDATION_TYPE ||
    normalizeCategoryLabel(b.category_name) === UNCLASSIFIED_CATEGORY
  );
}

function getCompletionDotClass(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) {
    return 'bg-slate-400 dark:bg-slate-500';
  }
  const num = Number(pct);
  if (num >= 100) return 'bg-emerald-500';
  if (num > 0) return 'bg-blue-500';
  return 'bg-amber-500';
}

function getCompletionBarClass(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) {
    return 'bg-slate-400 dark:bg-slate-600';
  }
  const num = Number(pct);
  if (num >= 100) return 'bg-emerald-500';
  if (num >= 50) return 'bg-blue-500';
  if (num > 0) return 'bg-indigo-500';
  return 'bg-amber-500';
}

function formatCompletionLabel(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) {
    return '—';
  }
  const num = Number(pct);
  return Number.isInteger(num) ? `${num}%` : `${num.toFixed(1)}%`;
}

function parseDetailsSegments(notes: string | null | undefined): string[] {
  if (!notes || !notes.trim()) return [];
  return notes
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);
}

export default function PortfolioWorkspace({
  initialProjects,
  initialBuildings,
  currentRole,
  lang,
  onBuildingUpdated,
  onShowToast,
  heroExtensionSlot,
  stage4ExtensionSlot,
}: PortfolioWorkspaceProps) {
  const tp = DICTIONARY[lang].portfolio;
  const canEdit = canEditPortfolioBuildings(currentRole);
  const roleTier = ROLE_METADATA[currentRole]?.tier ?? 4;

  const [projects, setProjects] = useState<PortfolioProject[]>(initialProjects);
  const [buildings, setBuildings] =
    useState<PortfolioBuilding[]>(initialBuildings);

  // Hero KPI scope toggle: 'ACTIVE' (active project + filters) vs 'FULL' (all 8 projects / 440 assets)
  const [kpiScopeMode, setKpiScopeMode] = useState<'ACTIVE' | 'FULL'>('ACTIVE');

  // Global 440-asset instant search
  const [globalQuery, setGlobalQuery] = useState<string>('');
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Finder 3-Column navigation state
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => initialProjects[0]?.project_id || 'PRJ-01'
  );
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [typeFacetQuery, setTypeFacetQuery] = useState<string>('');
  const [categoryFacetQuery, setCategoryFacetQuery] = useState<string>('');
  const [isTypesAccordionOpen, setIsTypesAccordionOpen] = useState<boolean>(true);
  const [isCategoriesAccordionOpen, setIsCategoriesAccordionOpen] =
    useState<boolean>(true);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(
    () => {
      const firstProj = initialProjects[0]?.project_id || 'PRJ-01';
      return (
        initialBuildings.find((b) => b.project_id === firstProj)?.building_id ||
        initialBuildings[0]?.building_id ||
        null
      );
    }
  );

  // Stage 4 inline card edit state (Tiers 0-3 only)
  const [editingField, setEditingField] = useState<EditableFieldKey | null>(
    null
  );
  const [editDraft, setEditDraft] = useState<string>('');
  const [savingField, setSavingField] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Section refs for smooth mobile jump navigation
  const col1Ref = useRef<HTMLDivElement | null>(null);
  const col2Ref = useRef<HTMLDivElement | null>(null);
  const col3Ref = useRef<HTMLDivElement | null>(null);
  const stage4Ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let ignore = false;
    const loadInitialPortfolio = async () => {
      try {
        const res = await fetch('/api/portfolio', {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok || ignore) return;
        const data = (await res.json()) as {
          projects?: PortfolioProject[];
          buildings?: PortfolioBuilding[];
        };
        if (ignore) return;
        if (Array.isArray(data.projects)) {
          const nextProjects = data.projects;
          setProjects(nextProjects);
          setSelectedProjectId((prev) =>
            prev && nextProjects.some((p) => p.project_id === prev)
              ? prev
              : nextProjects[0]?.project_id || 'PRJ-01'
          );
        }
        if (Array.isArray(data.buildings)) {
          setBuildings(data.buildings);
        }
      } catch {
        // Keep hydrated props if offline/transient error
      }
    };
    void loadInitialPortfolio();
    return () => {
      ignore = true;
    };
  }, []);

  // Close search dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(ev.target as Node)
      ) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activeEditingField = canEdit ? editingField : null;
  const activeEditError = canEdit ? editError : null;

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) =>
      a.project_id.localeCompare(b.project_id, 'en')
    );
  }, [projects]);

  const projectMap = useMemo(() => {
    const map = new Map<string, PortfolioProject>();
    sortedProjects.forEach((p) => map.set(p.project_id, p));
    return map;
  }, [sortedProjects]);

  const projectBuildingCounts = useMemo(() => {
    const counts = new Map<string, number>();
    buildings.forEach((b) => {
      counts.set(b.project_id, (counts.get(b.project_id) || 0) + 1);
    });
    return counts;
  }, [buildings]);

  // All distinct building types and categories across portfolio (used for edit datalists)
  const allDistinctTypes = useMemo(() => {
    const set = new Set<string>();
    buildings.forEach((b) => {
      if (b.building_type?.trim()) set.add(b.building_type.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'en'));
  }, [buildings]);

  const allDistinctCategories = useMemo(() => {
    const set = new Set<string>();
    buildings.forEach((b) => {
      if (b.category_name?.trim()) set.add(b.category_name.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'en'));
  }, [buildings]);

  // Column 1 -> Buildings belonging to selected project
  const projectBuildings = useMemo(() => {
    return buildings
      .filter((b) => b.project_id === selectedProjectId)
      .sort((a, b) => a.building_id.localeCompare(b.building_id, 'en'));
  }, [buildings, selectedProjectId]);

  // Column 2 facets scoped to selected project
  const typeFacets = useMemo(() => {
    const counts = new Map<string, number>();
    projectBuildings.forEach((b) => {
      const key = (b.building_type || '').trim() || PENDING_VALIDATION_TYPE;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  }, [projectBuildings]);

  const categoryFacets = useMemo(() => {
    const counts = new Map<string, number>();
    projectBuildings.forEach((b) => {
      const key = normalizeCategoryLabel(b.category_name);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  }, [projectBuildings]);

  const visibleTypeFacets = useMemo(() => {
    const q = typeFacetQuery.trim().toLowerCase();
    if (!q) return typeFacets;
    return typeFacets.filter((f) => f.label.toLowerCase().includes(q));
  }, [typeFacets, typeFacetQuery]);

  const visibleCategoryFacets = useMemo(() => {
    const q = categoryFacetQuery.trim().toLowerCase();
    if (!q) return categoryFacets;
    return categoryFacets.filter((f) => f.label.toLowerCase().includes(q));
  }, [categoryFacets, categoryFacetQuery]);

  // Column 3: Apply OR within each accordion, AND across both accordions
  const filteredBuildings = useMemo(() => {
    const typeSet = new Set(selectedTypes);
    const catSet = new Set(selectedCategories);

    return projectBuildings.filter((b) => {
      const bType = (b.building_type || '').trim() || PENDING_VALIDATION_TYPE;
      const bCat = normalizeCategoryLabel(b.category_name);
      const matchesType = typeSet.size === 0 || typeSet.has(bType);
      const matchesCat = catSet.size === 0 || catSet.has(bCat);
      return matchesType && matchesCat;
    });
  }, [projectBuildings, selectedTypes, selectedCategories]);

  // Column 3 conditional grouping when >1 Type or >1 Category filter is active
  const groupedBuildings = useMemo(() => {
    if (selectedTypes.length > 1) {
      const groups = new Map<string, PortfolioBuilding[]>();
      filteredBuildings.forEach((b) => {
        const key = (b.building_type || '').trim() || PENDING_VALIDATION_TYPE;
        const list = groups.get(key) || [];
        list.push(b);
        groups.set(key, list);
      });
      return Array.from(groups.entries())
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([label, items]) => ({ label, items }));
    }

    if (selectedCategories.length > 1) {
      const groups = new Map<string, PortfolioBuilding[]>();
      filteredBuildings.forEach((b) => {
        const key = normalizeCategoryLabel(b.category_name);
        const list = groups.get(key) || [];
        list.push(b);
        groups.set(key, list);
      });
      return Array.from(groups.entries())
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([label, items]) => ({ label, items }));
    }

    return null;
  }, [filteredBuildings, selectedTypes.length, selectedCategories.length]);

  // Ensure selectedBuildingId stays valid when filters or project change
  const effectiveSelectedBuilding = useMemo(() => {
    if (selectedBuildingId) {
      const exact = filteredBuildings.find(
        (b) => b.building_id === selectedBuildingId
      );
      if (exact) return exact;
    }
    return filteredBuildings[0] || null;
  }, [filteredBuildings, selectedBuildingId]);

  const effectiveProject = useMemo(() => {
    if (effectiveSelectedBuilding) {
      return projectMap.get(effectiveSelectedBuilding.project_id);
    }
    return projectMap.get(selectedProjectId);
  }, [effectiveSelectedBuilding, projectMap, selectedProjectId]);

  // Global 440-asset search results
  const globalSearchResults = useMemo(() => {
    const raw = globalQuery.trim();
    if (!raw) return [];
    const qLower = raw.toLowerCase();
    const qTr = raw.toLocaleLowerCase('tr-TR');

    return buildings
      .filter((b) => {
        const haystacks = [
          b.building_name,
          b.building_id,
          b.category_name || '',
          b.building_type,
          b.details_notes || '',
          projectMap.get(b.project_id)?.project_name || '',
        ];
        return haystacks.some((val) => {
          const lower = val.toLowerCase();
          const trLower = val.toLocaleLowerCase('tr-TR');
          return lower.includes(qLower) || trLower.includes(qTr);
        });
      })
      .slice(0, 24);
  }, [buildings, globalQuery, projectMap]);

  // Hero KPI computation (dynamically scoped to Active Project/Filter or Full Portfolio)
  const kpiStats = useMemo(() => {
    const scopeBuildings =
      kpiScopeMode === 'FULL' ? buildings : filteredBuildings;
    const scopeProjectsCount =
      kpiScopeMode === 'FULL' ? sortedProjects.length : 1;

    let totalUnits = 0;
    let completionSum = 0;
    let completionCount = 0;

    scopeBuildings.forEach((b) => {
      if (b.total_units !== null && b.total_units !== undefined) {
        const u = Number(b.total_units);
        if (Number.isFinite(u)) totalUnits += u;
      }
      if (
        b.overall_completion_pct !== null &&
        b.overall_completion_pct !== undefined
      ) {
        const pct = Number(b.overall_completion_pct);
        if (Number.isFinite(pct)) {
          completionSum += pct;
          completionCount += 1;
        }
      }
    });

    const avgCompletion =
      completionCount > 0
        ? Number((completionSum / completionCount).toFixed(1))
        : null;

    return {
      scopeBuildings,
      projectsCount: scopeProjectsCount,
      assetsCount: scopeBuildings.length,
      totalUnits,
      avgCompletion,
    };
  }, [kpiScopeMode, buildings, filteredBuildings, sortedProjects.length]);

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setSelectedTypes([]);
    setSelectedCategories([]);
    setTypeFacetQuery('');
    setCategoryFacetQuery('');
    setEditingField(null);
    setEditError(null);
    const firstBuilding = buildings.find((b) => b.project_id === projectId);
    setSelectedBuildingId(firstBuilding?.building_id || null);
  };

  const toggleTypeSelection = (label: string) => {
    setEditingField(null);
    setEditError(null);
    setSelectedTypes((prev) =>
      prev.includes(label) ? prev.filter((t) => t !== label) : [...prev, label]
    );
  };

  const toggleCategorySelection = (label: string) => {
    setEditingField(null);
    setEditError(null);
    setSelectedCategories((prev) =>
      prev.includes(label) ? prev.filter((c) => c !== label) : [...prev, label]
    );
  };

  const handleResetColumn2Filters = () => {
    setSelectedTypes([]);
    setSelectedCategories([]);
    setTypeFacetQuery('');
    setCategoryFacetQuery('');
    setEditingField(null);
    setEditError(null);
  };

  const handleSelectBuilding = (buildingId: string) => {
    setSelectedBuildingId(buildingId);
    setEditingField(null);
    setEditError(null);
  };

  const handleSelectGlobalHit = (hit: PortfolioBuilding) => {
    setSelectedProjectId(hit.project_id);
    setSelectedTypes([]);
    setSelectedCategories([]);
    setTypeFacetQuery('');
    setCategoryFacetQuery('');
    setSelectedBuildingId(hit.building_id);
    setEditingField(null);
    setEditError(null);
    setIsSearchOpen(false);
    setGlobalQuery('');
    setTimeout(() => {
      stage4Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const handleStartInlineEdit = (
    field: EditableFieldKey,
    building: PortfolioBuilding
  ) => {
    if (!canEdit) return;
    setEditError(null);
    setEditingField(field);
    switch (field) {
      case 'category_name':
        setEditDraft(building.category_name ?? '');
        break;
      case 'building_type':
        setEditDraft(building.building_type ?? '');
        break;
      case 'total_floors':
        setEditDraft(
          building.total_floors !== null && building.total_floors !== undefined
            ? String(building.total_floors)
            : ''
        );
        break;
      case 'total_units':
        setEditDraft(
          building.total_units !== null && building.total_units !== undefined
            ? String(building.total_units)
            : ''
        );
        break;
      case 'overall_completion_pct':
        setEditDraft(
          building.overall_completion_pct !== null &&
            building.overall_completion_pct !== undefined
            ? String(building.overall_completion_pct)
            : ''
        );
        break;
      case 'details_notes':
        setEditDraft(building.details_notes ?? '');
        break;
    }
  };

  const handleCancelInlineEdit = () => {
    setEditingField(null);
    setEditDraft('');
    setEditError(null);
  };

  const handleSaveInlineEdit = async (
    field: EditableFieldKey,
    building: PortfolioBuilding
  ) => {
    if (!canEdit || savingField) return;
    setEditError(null);

    const payload: Record<string, unknown> = {
      building_id: building.building_id,
      actor_role: currentRole,
    };

    const trimmed = editDraft.trim();

    if (field === 'category_name') {
      payload.category_name = trimmed ? trimmed : null;
    } else if (field === 'building_type') {
      if (!trimmed) {
        setEditError(
          lang === 'tr'
            ? 'Yapı türü boş bırakılamaz.'
            : 'Building type cannot be empty.'
        );
        return;
      }
      payload.building_type = trimmed;
    } else if (field === 'total_floors' || field === 'total_units') {
      if (trimmed === '') {
        payload[field] = null;
      } else {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
          setEditError(
            lang === 'tr'
              ? '0 veya daha büyük geçerli bir tam sayı giriniz.'
              : 'Enter a valid whole number >= 0.'
          );
          return;
        }
        payload[field] = parsed;
      }
    } else if (field === 'overall_completion_pct') {
      if (trimmed === '') {
        payload.overall_completion_pct = null;
      } else {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          setEditError(
            lang === 'tr'
              ? 'Tamamlanma yüzdesi 0 ile 100 arasında olmalıdır.'
              : 'Completion percentage must be between 0 and 100.'
          );
          return;
        }
        payload.overall_completion_pct = Number(parsed.toFixed(1));
      }
    } else if (field === 'details_notes') {
      payload.details_notes = trimmed ? trimmed : null;
    }

    setSavingField(true);
    try {
      const res = await fetch('/api/portfolio/buildings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        building?: PortfolioBuilding;
        error?: string;
        error_tr?: string;
        error_en?: string;
      };

      if (!res.ok || !data.building) {
        const msg =
          lang === 'tr'
            ? data.error_tr || data.error || tp.updateErrorTitle
            : data.error_en || data.error || tp.updateErrorTitle;
        setEditError(msg);
        setSavingField(false);
        return;
      }

      const updatedBuilding = data.building;
      setBuildings((prev) =>
        prev.map((row) =>
          row.building_id === updatedBuilding.building_id
            ? updatedBuilding
            : row
        )
      );
      onBuildingUpdated?.(updatedBuilding);

      // Keep active Column 2 selection aligned if user renamed the active type/category
      if (field === 'building_type' && selectedTypes.length > 0) {
        const oldType = building.building_type;
        if (
          selectedTypes.includes(oldType) &&
          !selectedTypes.includes(updatedBuilding.building_type)
        ) {
          setSelectedTypes((prev) =>
            prev.map((t) => (t === oldType ? updatedBuilding.building_type : t))
          );
        }
      }
      if (field === 'category_name' && selectedCategories.length > 0) {
        const oldCat = normalizeCategoryLabel(building.category_name);
        const newCat = normalizeCategoryLabel(updatedBuilding.category_name);
        if (
          selectedCategories.includes(oldCat) &&
          !selectedCategories.includes(newCat)
        ) {
          setSelectedCategories((prev) =>
            prev.map((c) => (c === oldCat ? newCat : c))
          );
        }
      }

      setEditingField(null);
      setEditDraft('');
      onShowToast?.(
        tp.updatedSuccess,
        `${updatedBuilding.building_name} (${updatedBuilding.building_id})`
      );
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingField(false);
    }
  };

  const activeCol2FilterCount =
    selectedTypes.length + selectedCategories.length;
  const activeProjectRecord = projectMap.get(selectedProjectId);
  const detailsSegments = parseDetailsSegments(
    effectiveSelectedBuilding?.details_notes
  );

  return (
    <div className="space-y-5 animate-fade-in w-full min-w-0 font-sans">
      {/* ================================================================= */}
      {/* HERO OVERVIEW STRIP + KPI SUMMARY + EXPORT & SCALING SLOT         */}
      {/* ================================================================= */}
      <section className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md p-4 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800">
                {tp.badge}
              </span>
              {canEdit ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                  <Pencil className="w-3 h-3" />
                  {tp.editableBadge}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                  <Lock className="w-3 h-3" />
                  {tp.readOnlyBadge} (T{roleTier})
                </span>
              )}
            </div>
            <h1 className="text-[1.75rem] sm:text-[2.1rem] font-bold text-slate-900 dark:text-white uppercase tracking-wide leading-tight">
              {tp.title}
            </h1>
            <p className="text-xs font-light text-slate-500 dark:text-slate-400">
              {tp.subtitle}
            </p>
          </div>

          {/* Scope Toggle & Modular Future Extension Slot */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800 h-10">
              <button
                type="button"
                onClick={() => setKpiScopeMode('ACTIVE')}
                className={`px-3 h-8 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                  kpiScopeMode === 'ACTIVE'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tp.toggleScopeActive}
              </button>
              <button
                type="button"
                onClick={() => setKpiScopeMode('FULL')}
                className={`px-3 h-8 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                  kpiScopeMode === 'FULL'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tp.toggleScopeFull}
              </button>
            </div>

            {heroExtensionSlot}
          </div>
        </div>

        {/* Dynamic KPI Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-bold uppercase tracking-wider">
              {kpiScopeMode === 'FULL'
                ? tp.scopeFull
                : `${tp.scopeProject} • ${selectedProjectId}${
                    activeProjectRecord
                      ? ` (${activeProjectRecord.project_name})`
                      : ''
                  }`}
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {tp.kpiProjects}
              </span>
              <span className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5 block">
                {formatNumber(kpiStats.projectsCount, lang)}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {tp.kpiAssets}
              </span>
              <span className="text-xl sm:text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-0.5 block">
                {formatNumber(kpiStats.assetsCount, lang)}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {tp.kpiUnits}
              </span>
              <span className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5 block">
                {formatNumber(kpiStats.totalUnits, lang)}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {tp.kpiAvgCompletion}
              </span>
              <div className="flex items-center justify-between gap-2 mt-0.5">
                <span className="text-xl sm:text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCompletionLabel(kpiStats.avgCompletion)}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getCompletionBarClass(
                    kpiStats.avgCompletion
                  )}`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(0, kpiStats.avgCompletion ?? 0)
                    )}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* GLOBAL 440-ASSET INSTANT SEARCH BAR                               */}
      {/* ================================================================= */}
      <section ref={searchContainerRef} className="relative z-20">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={globalQuery}
            onFocus={() => setIsSearchOpen(true)}
            onChange={(e) => {
              setGlobalQuery(e.target.value);
              setIsSearchOpen(true);
            }}
            placeholder={tp.searchPlaceholder}
            className="w-full h-11 pl-10 pr-24 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
          />
          {globalQuery && (
            <button
              type="button"
              onClick={() => {
                setGlobalQuery('');
                setIsSearchOpen(false);
              }}
              aria-label={tp.clearSearch}
              className="absolute right-2.5 h-7 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
              <span className="hidden sm:inline">{tp.clearSelection}</span>
            </button>
          )}
        </div>

        {isSearchOpen && globalQuery.trim().length > 0 && (
          <div className="absolute left-0 right-0 mt-2 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden z-30">
            <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>{tp.searchResultsCount(globalSearchResults.length)}</span>
            </div>
            {globalSearchResults.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs font-light text-slate-500 dark:text-slate-400">
                {tp.noSearchResults}
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                {globalSearchResults.map((hit) => {
                  const proj = projectMap.get(hit.project_id);
                  const pending = isPendingValidationRecord(hit);
                  return (
                    <button
                      key={hit.building_id}
                      type="button"
                      onClick={() => handleSelectGlobalHit(hit)}
                      className="w-full px-4 py-2.5 text-left hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${getCompletionDotClass(
                            hit.overall_completion_pct
                          )}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                              {hit.building_name}
                            </span>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {hit.building_id}
                            </span>
                            {pending && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                                {tp.pendingValidationBadge}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-light text-slate-500 dark:text-slate-400 truncate">
                            {hit.project_id}
                            {proj ? ` (${proj.project_name})` : ''} •{' '}
                            {normalizeCategoryLabel(hit.category_name)} •{' '}
                            {hit.building_type}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                        {formatCompletionLabel(hit.overall_completion_pct)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Mobile Quick Step Breadcrumb Bar (< lg) */}
      <nav
        aria-label="Portfolio mobile steps"
        className="flex lg:hidden items-center gap-1.5 overflow-x-auto touch-scroll-x pb-1"
      >
        {[
          { label: tp.mobileStepProject, ref: col1Ref },
          { label: tp.mobileStepFilters, ref: col2Ref },
          { label: tp.mobileStepBuildings, ref: col3Ref },
          { label: tp.mobileStepInspect, ref: stage4Ref },
        ].map((step, idx) => (
          <button
            key={step.label}
            type="button"
            onClick={() =>
              step.ref.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'start',
              })
            }
            className="h-9 px-3 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer hover:border-indigo-500"
          >
            {idx + 1}. {step.label}
          </button>
        ))}
      </nav>

      {/* ================================================================= */}
      {/* MACOS FINDER 3-COLUMN NAVIGATOR                                   */}
      {/* ================================================================= */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* COLUMN 1: PROJECTS (PRJ-01 .. PRJ-08) */}
        <div
          ref={col1Ref}
          className="lg:col-span-3 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md flex flex-col overflow-hidden min-w-0"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FolderKanban className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white truncate">
                {tp.col1Title}
              </h2>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
              {tp.col1Count(sortedProjects.length)}
            </span>
          </div>

          <div className="p-2.5 space-y-1.5 overflow-y-auto max-h-[340px] lg:overflow-visible lg:max-h-none">
            {sortedProjects.map((project) => {
              const isSelected = project.project_id === selectedProjectId;
              const assetCount =
                projectBuildingCounts.get(project.project_id) || 0;
              return (
                <button
                  key={project.project_id}
                  type="button"
                  onClick={() => handleSelectProject(project.project_id)}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-600 text-indigo-950 dark:text-white shadow-xs'
                      : 'bg-slate-50/60 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="text-xs sm:text-sm font-bold uppercase tracking-wide block truncate">
                      {project.project_name}
                    </span>
                    <span className="text-[10px] font-light text-slate-500 dark:text-slate-400 block truncate">
                      {project.project_id}
                      {project.location ? ` • ${project.location}` : ''}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${
                      isSelected
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {assetCount}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* COLUMN 2: DUAL MULTI-SELECT ACCORDIONS (BUILDING TYPES & CATEGORIES) */}
        <div
          ref={col2Ref}
          className="lg:col-span-4 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md flex flex-col overflow-hidden min-w-0"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white truncate">
                {tp.col2Title}
              </h2>
            </div>
            {activeCol2FilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetColumn2Filters}
                className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
              >
                {tp.col2ClearAll} ({activeCol2FilterCount})
              </button>
            )}
          </div>

          <div className="p-3 space-y-3 overflow-y-auto max-h-[430px] lg:overflow-visible lg:max-h-none">
            {/* Accordion 1: Building Types */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 overflow-hidden">
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsTypesAccordionOpen((v) => !v)}
                  className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
                >
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${
                      isTypesAccordionOpen ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100 truncate">
                    {tp.accBuildingTypes}
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                    {typeFacets.length}
                  </span>
                </button>
                {selectedTypes.length > 0 && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                      {tp.selectedCount(selectedTypes.length)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTypes([])}
                      className="text-[10px] font-bold text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                    >
                      {tp.clearSelection}
                    </button>
                  </div>
                )}
              </div>

              {isTypesAccordionOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                  <input
                    type="text"
                    value={typeFacetQuery}
                    onChange={(e) => setTypeFacetQuery(e.target.value)}
                    placeholder={tp.filterTypesPlaceholder}
                    className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                  />
                  <div className="max-h-40 overflow-y-auto lg:max-h-none lg:overflow-visible space-y-1 pr-1">
                    {visibleTypeFacets.length === 0 ? (
                      <p className="text-[11px] font-light text-slate-400 py-2 text-center">
                        {tp.noFacetMatch}
                      </p>
                    ) : (
                      visibleTypeFacets.map((facet) => {
                        const checked = selectedTypes.includes(facet.label);
                        return (
                          <label
                            key={facet.label}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 font-bold'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-light'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTypeSelection(facet.label)}
                                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500 shrink-0"
                              />
                              <span className="truncate">{facet.label}</span>
                            </span>
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                              {facet.count}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 2: Categories */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 overflow-hidden">
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsCategoriesAccordionOpen((v) => !v)}
                  className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
                >
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${
                      isCategoriesAccordionOpen ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100 truncate">
                    {tp.accCategories}
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                    {categoryFacets.length}
                  </span>
                </button>
                {selectedCategories.length > 0 && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                      {tp.selectedCount(selectedCategories.length)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([])}
                      className="text-[10px] font-bold text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                    >
                      {tp.clearSelection}
                    </button>
                  </div>
                )}
              </div>

              {isCategoriesAccordionOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                  <input
                    type="text"
                    value={categoryFacetQuery}
                    onChange={(e) => setCategoryFacetQuery(e.target.value)}
                    placeholder={tp.filterCategoriesPlaceholder}
                    className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                  />
                  <div className="max-h-40 overflow-y-auto lg:max-h-none lg:overflow-visible space-y-1 pr-1">
                    {visibleCategoryFacets.length === 0 ? (
                      <p className="text-[11px] font-light text-slate-400 py-2 text-center">
                        {tp.noFacetMatch}
                      </p>
                    ) : (
                      visibleCategoryFacets.map((facet) => {
                        const checked = selectedCategories.includes(
                          facet.label
                        );
                        return (
                          <label
                            key={facet.label}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 font-bold'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-light'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  toggleCategorySelection(facet.label)
                                }
                                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500 shrink-0"
                              />
                              <span className="truncate">{facet.label}</span>
                            </span>
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                              {facet.count}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* COLUMN 3: MATCHING BUILDINGS (Sole Desktop Scrollbar Matched to Col 1 & 2 Height) */}
        <div ref={col3Ref} className="lg:col-span-5 lg:relative min-w-0">
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md flex flex-col overflow-hidden max-h-[460px] lg:max-h-none lg:absolute lg:inset-0">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white truncate">
                  {tp.col3Title}
                </h2>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 shrink-0">
                {tp.col3Count(filteredBuildings.length, projectBuildings.length)}
              </span>
            </div>

            <div className="p-2.5 space-y-1.5 flex-1 min-h-0 overflow-y-auto">
              {filteredBuildings.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs font-light text-slate-500 dark:text-slate-400">
                  {tp.col3Empty}
                </div>
              ) : (
                (() => {
                  const renderBuildingRow = (b: PortfolioBuilding) => {
                    const isSelected =
                      effectiveSelectedBuilding?.building_id === b.building_id;
                    const pending = isPendingValidationRecord(b);
                    return (
                      <button
                        key={b.building_id}
                        type="button"
                        onClick={() => handleSelectBuilding(b.building_id)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-3 cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-600 text-indigo-950 dark:text-white shadow-xs'
                            : 'bg-slate-50/50 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${getCompletionDotClass(
                              b.overall_completion_pct
                            )}`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs sm:text-sm font-bold uppercase tracking-wide truncate">
                                {b.building_name}
                              </span>
                              {pending && (
                                <AlertTriangle
                                  className="w-3.5 h-3.5 text-amber-500 shrink-0"
                                  aria-label={tp.pendingValidationBadge}
                                />
                              )}
                            </div>
                            <span className="text-[10px] font-light text-slate-500 dark:text-slate-400 block truncate">
                              {b.building_id} •{' '}
                              {normalizeCategoryLabel(b.category_name)} •{' '}
                              {b.building_type}
                            </span>
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-bold shrink-0 ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatCompletionLabel(b.overall_completion_pct)}
                        </span>
                      </button>
                    );
                  };

                  if (!groupedBuildings) {
                    return filteredBuildings.map(renderBuildingRow);
                  }

                  return groupedBuildings.map((group) => (
                    <div key={group.label} className="space-y-1.5">
                      <div className="sticky top-0 z-10 -mx-2.5 px-4 py-1.5 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xs border-y border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                          {group.label}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 shrink-0">
                          {group.items.length}
                        </span>
                      </div>
                      {group.items.map(renderBuildingRow)}
                    </div>
                  ));
                })()
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* STAGE 4: DEDICATED BOTTOM INSPECTION CONTAINER (COMPACT & VISUAL) */}
      {/* ================================================================= */}
      <section
        ref={stage4Ref}
        className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md p-4 sm:p-6 space-y-5"
      >
        {!effectiveSelectedBuilding ? (
          <div className="py-10 text-center space-y-1.5">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              {tp.stage4EmptyTitle}
            </h3>
            <p className="text-xs font-light text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              {tp.stage4EmptyBody}
            </p>
          </div>
        ) : (
          <>
            {/* Stage 4 Header */}
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-1.5 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 block">
                  {tp.stage4HeaderLabel}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white uppercase tracking-wide break-words">
                    {effectiveSelectedBuilding.building_name}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                    {effectiveSelectedBuilding.building_id}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    {effectiveSelectedBuilding.project_id}
                    {effectiveProject
                      ? ` • ${effectiveProject.project_name}`
                      : ''}
                  </span>
                  {isPendingValidationRecord(effectiveSelectedBuilding) && (
                    <span
                      title={tp.pendingValidationTip}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {tp.pendingValidationBadge}
                    </span>
                  )}
                </div>
              </div>

              {effectiveSelectedBuilding.updated_at && (
                <div className="text-[11px] font-light text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="font-bold uppercase tracking-wider mr-1">
                    {tp.lastUpdated}:
                  </span>
                  {new Date(
                    effectiveSelectedBuilding.updated_at
                  ).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')}
                </div>
              )}
            </div>

            {activeEditError && (
              <div
                role="alert"
                className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center justify-between gap-2"
              >
                <span>{activeEditError}</span>
                <button
                  type="button"
                  onClick={() => setEditError(null)}
                  className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Shared Datalists for Inline Type & Category Autocomplete */}
            <datalist id="portfolio-categories-datalist">
              {allDistinctCategories.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
            <datalist id="portfolio-types-datalist">
              {allDistinctTypes.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>

            {/* Compact Parameter Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {/* Card 1: Category */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardCategory}
                  </span>
                  {canEdit && activeEditingField !== 'category_name' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'category_name',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardCategory}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'category_name' ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      list="portfolio-categories-datalist"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'category_name',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white break-words">
                    {effectiveSelectedBuilding.category_name?.trim() || (
                      <span className="font-light text-slate-400">
                        {UNCLASSIFIED_CATEGORY}
                      </span>
                    )}
                  </p>
                )}
              </div>

              {/* Card 2: Building Type */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardBuildingType}
                  </span>
                  {canEdit && activeEditingField !== 'building_type' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'building_type',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardBuildingType}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'building_type' ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      list="portfolio-types-datalist"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'building_type',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white break-words">
                    {effectiveSelectedBuilding.building_type}
                  </p>
                )}
              </div>

              {/* Card 3: Total Floors */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardTotalFloors}
                  </span>
                  {canEdit && activeEditingField !== 'total_floors' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'total_floors',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardTotalFloors}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'total_floors' ? (
                  <div className="space-y-2">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'total_floors',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    {effectiveSelectedBuilding.total_floors !== null &&
                    effectiveSelectedBuilding.total_floors !== undefined ? (
                      `${formatNumber(
                        effectiveSelectedBuilding.total_floors,
                        lang
                      )} ${tp.floorsUnit}`
                    ) : (
                      <span className="font-light text-slate-400">
                        {tp.notRecorded}
                      </span>
                    )}
                  </p>
                )}
              </div>

              {/* Card 4: Total Units */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardTotalUnits}
                  </span>
                  {canEdit && activeEditingField !== 'total_units' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'total_units',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardTotalUnits}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'total_units' ? (
                  <div className="space-y-2">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'total_units',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    {effectiveSelectedBuilding.total_units !== null &&
                    effectiveSelectedBuilding.total_units !== undefined ? (
                      `${formatNumber(
                        effectiveSelectedBuilding.total_units,
                        lang
                      )} ${tp.unitsUnit}`
                    ) : (
                      <span className="font-light text-slate-400">
                        {tp.notRecorded}
                      </span>
                    )}
                  </p>
                )}
              </div>

              {/* Card 5: Overall Completion % */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2 sm:col-span-2 lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardCompletion}
                  </span>
                  {canEdit && activeEditingField !== 'overall_completion_pct' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'overall_completion_pct',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardCompletion}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'overall_completion_pct' ? (
                  <div className="space-y-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'overall_completion_pct',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                        {formatCompletionLabel(
                          effectiveSelectedBuilding.overall_completion_pct
                        )}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${getCompletionBarClass(
                          effectiveSelectedBuilding.overall_completion_pct
                        )}`}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              0,
                              Number(
                                effectiveSelectedBuilding.overall_completion_pct ??
                                  0
                              )
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Card 6: Details & Notes */}
              <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2 sm:col-span-2 lg:col-span-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {tp.cardDetailsNotes}
                  </span>
                  {canEdit && activeEditingField !== 'details_notes' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleStartInlineEdit(
                          'details_notes',
                          effectiveSelectedBuilding
                        )
                      }
                      title={tp.editField}
                      aria-label={`${tp.editField}: ${tp.cardDetailsNotes}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {activeEditingField === 'details_notes' ? (
                  <div className="space-y-2">
                    <textarea
                      rows={3}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      disabled={savingField}
                      className="w-full p-3 rounded-lg bg-white dark:bg-slate-950 border border-indigo-400 dark:border-indigo-600 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={() =>
                          void handleSaveInlineEdit(
                            'details_notes',
                            effectiveSelectedBuilding
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingField ? tp.savingField : tp.saveField}
                      </button>
                      <button
                        type="button"
                        disabled={savingField}
                        onClick={handleCancelInlineEdit}
                        className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold uppercase text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tp.cancelEdit}
                      </button>
                    </div>
                  </div>
                ) : detailsSegments.length === 0 ? (
                  <p className="text-xs font-light text-slate-400">
                    {tp.noNotes}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {detailsSegments.map((segment, index) => (
                      <span
                        key={`${index}-${segment}`}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs font-light text-slate-700 dark:text-slate-200"
                      >
                        {segment}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Clean Scaling Boundary Slot for Future Project Maps & Financial Drawers */}
            {stage4ExtensionSlot
              ? stage4ExtensionSlot(effectiveSelectedBuilding, effectiveProject)
              : null}
          </>
        )}
      </section>
    </div>
  );
}
