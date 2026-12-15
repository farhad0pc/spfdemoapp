'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { InventoryCatalogItem, RoleTier } from '@/types/requisition';
import { DICTIONARY } from '@/lib/i18n';
import {
  DEPOT_CATEGORY_REGISTRY,
  getCategoryDisplayLabel,
} from '@/lib/depotCategories';

const TIER_0_TO_2_ROLES: RoleTier[] = [
  'SYSTEM_ADMIN',
  'EXECUTIVE',
  'TECH_OFFICE_MANAGER',
  'DEPOT_MANAGER',
];

interface CategoryComboboxProps {
  category: string;
  subcategory: string;
  onCategoryChange: (nextCategory: string) => void;
  onSubcategoryChange: (nextSubcategory: string) => void;
  catalogItems: InventoryCatalogItem[];
  availableCategories?: string[];
  currentRole: RoleTier;
  lang: 'tr' | 'en';
  onCategoriesMutated?: () => Promise<void> | void;
  categoryLabel?: string;
  subcategoryLabel?: string;
  subcategoryPlaceholder?: string;
  className?: string;
}

export default function CategoryCombobox({
  category,
  subcategory,
  onCategoryChange,
  onSubcategoryChange,
  catalogItems,
  availableCategories = [],
  currentRole,
  lang,
  onCategoriesMutated,
  categoryLabel,
  subcategoryLabel,
  subcategoryPlaceholder,
  className = '',
}: CategoryComboboxProps) {
  const t = DICTIONARY[lang].itemDetails;
  const canManageCategories = TIER_0_TO_2_ROLES.includes(currentRole);

  const [catOpen, setCatOpen] = useState(false);
  const [catSearch, setCatSearch] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [localAddedCategories, setLocalAddedCategories] = useState<string[]>(
    []
  );
  const [hiddenCategories, setHiddenCategories] = useState<string[]>([]);

  // Category Manager states (Tier 0-2)
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renameTarget, setRenameTarget] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [reassignSource, setReassignSource] = useState('');
  const [reassignTarget, setReassignTarget] = useState('');
  const [manageBusy, setManageBusy] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);

  // Subcategory Combobox states
  const [subOpen, setSubOpen] = useState(false);

  const catContainerRef = useRef<HTMLDivElement | null>(null);
  const subContainerRef = useRef<HTMLDivElement | null>(null);

  // Close popovers on outside click or Escape key
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        catContainerRef.current &&
        !catContainerRef.current.contains(e.target as Node)
      ) {
        setCatOpen(false);
      }
      if (
        subContainerRef.current &&
        !subContainerRef.current.contains(e.target as Node)
      ) {
        setSubOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCatOpen(false);
        setSubOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const categoryOptions = useMemo(() => {
    const countMap = new Map<string, number>();
    catalogItems.forEach((item) => {
      const cat = (item.category || '').trim();
      if (cat) {
        countMap.set(cat, (countMap.get(cat) || 0) + 1);
      }
    });

    const allSet = new Set<string>();
    DEPOT_CATEGORY_REGISTRY.forEach((def) => {
      if (!def.aliasOf) allSet.add(def.key);
    });
    availableCategories.forEach((c) => {
      const trimmed = c.trim();
      if (trimmed) allSet.add(trimmed);
    });
    countMap.forEach((_, key) => allSet.add(key));
    localAddedCategories.forEach((c) => {
      if (c.trim()) allSet.add(c.trim());
    });
    if (category.trim()) {
      allSet.add(category.trim());
    }

    const hiddenSet = new Set(hiddenCategories);
    return Array.from(allSet)
      .filter((c) => !hiddenSet.has(c) || (countMap.get(c) || 0) > 0)
      .sort((a, b) => a.localeCompare(b, lang === 'tr' ? 'tr' : 'en'))
      .map((key) => ({
        key,
        displayLabel: getCategoryDisplayLabel(key, lang),
        count: countMap.get(key) || 0,
      }));
  }, [
    catalogItems,
    availableCategories,
    localAddedCategories,
    hiddenCategories,
    category,
    lang,
  ]);

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLocaleLowerCase(lang === 'tr' ? 'tr-TR' : 'en-US');
    if (!q) return categoryOptions;
    return categoryOptions.filter(
      (opt) =>
        opt.key.toLocaleLowerCase('tr-TR').includes(q) ||
        opt.displayLabel.toLocaleLowerCase('en-US').includes(q)
    );
  }, [categoryOptions, catSearch, lang]);

  // Cascading Subcategories for the currently selected Category
  const subcategoryOptions = useMemo(() => {
    const activeCat = category.trim();
    const subMap = new Map<string, number>();
    catalogItems.forEach((item) => {
      const itemCat = (item.category || '').trim();
      const itemSub = (item.subcategory || '').trim();
      if (!itemSub) return;
      if (!activeCat || itemCat === activeCat) {
        subMap.set(itemSub, (subMap.get(itemSub) || 0) + 1);
      }
    });
    return Array.from(subMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0], lang === 'tr' ? 'tr' : 'en'))
      .map(([name, count]) => ({ name, count }));
  }, [catalogItems, category, lang]);

  const filteredSubcategories = useMemo(() => {
    const q = subcategory.trim().toLocaleLowerCase(lang === 'tr' ? 'tr-TR' : 'en-US');
    if (!q) return subcategoryOptions;
    return subcategoryOptions.filter((opt) =>
      opt.name.toLocaleLowerCase('tr-TR').includes(q)
    );
  }, [subcategoryOptions, subcategory, lang]);

  const handleAddCategory = () => {
    const clean = newCategoryName.trim();
    if (!clean || !canManageCategories) return;
    setHiddenCategories((prev) => prev.filter((c) => c !== clean));
    setLocalAddedCategories((prev) =>
      prev.includes(clean) ? prev : [...prev, clean]
    );
    onCategoryChange(clean);
    setNewCategoryName('');
    setManageError(null);
  };

  const handleRenameCategory = async () => {
    const source = renameTarget.trim();
    const target = renameValue.trim();
    if (!source || !target || !canManageCategories || manageBusy) return;
    setManageBusy(true);
    setManageError(null);
    try {
      const res = await fetch('/api/depot/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RENAME_CATEGORY',
          old_category: source,
          new_category: target,
          actor_role: currentRole,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setManageError(data.error || 'Failed to rename category.');
        return;
      }
      if (category.trim() === source) {
        onCategoryChange(target);
      }
      setLocalAddedCategories((prev) =>
        prev.map((c) => (c === source ? target : c))
      );
      setRenameTarget('');
      setRenameValue('');
      await onCategoriesMutated?.();
    } catch (err: unknown) {
      setManageError(err instanceof Error ? err.message : String(err));
    } finally {
      setManageBusy(false);
    }
  };

  const handleReassignCategory = async () => {
    const source = reassignSource.trim();
    if (!source || !canManageCategories || manageBusy) return;

    const sourceCount =
      categoryOptions.find((o) => o.key === source)?.count || 0;
    const target = reassignTarget.trim();

    if (sourceCount === 0 && !target) {
      setLocalAddedCategories((prev) => prev.filter((c) => c !== source));
      setHiddenCategories((prev) =>
        prev.includes(source) ? prev : [...prev, source]
      );
      if (category.trim() === source) {
        const fallback =
          categoryOptions.find((o) => o.key !== source)?.key || '';
        onCategoryChange(fallback);
      }
      setReassignSource('');
      return;
    }

    if (!target || target === source) return;
    setManageBusy(true);
    setManageError(null);
    try {
      const res = await fetch('/api/depot/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REASSIGN_CATEGORY',
          source_category: source,
          target_category: target,
          actor_role: currentRole,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setManageError(data.error || 'Failed to reassign category.');
        return;
      }
      if (category.trim() === source) {
        onCategoryChange(target);
      }
      setHiddenCategories((prev) =>
        prev.includes(source) ? prev : [...prev, source]
      );
      setReassignSource('');
      setReassignTarget('');
      await onCategoriesMutated?.();
    } catch (err: unknown) {
      setManageError(err instanceof Error ? err.message : String(err));
    } finally {
      setManageBusy(false);
    }
  };

  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${className}`}>
      {/* 1. Searchable Category Combobox + Tier 0-2 Category Manager */}
      <div ref={catContainerRef} className="relative">
        <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
          {categoryLabel || t.lblCategory}
        </label>
        <button
          type="button"
          onClick={() => {
            setCatOpen((prev) => !prev);
            setSubOpen(false);
          }}
          className="w-full min-h-[40px] h-10 px-3.5 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 hover:border-blue-400 dark:hover:border-blue-500 focus:outline-hidden focus:ring-2 focus:ring-blue-500 cursor-pointer"
        >
          <span className="truncate text-left font-bold">
            {category.trim() ? category : '—'}
          </span>
          <svg
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
              catOpen ? 'rotate-180' : ''
            }`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M19 9l-7 7-7-7"
            />
          </svg>
        </button>

        {catOpen && (
          <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden min-w-[260px]">
            {/* Search Filter */}
            <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
              <input
                type="text"
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder={t.catSearchPlaceholder}
                autoFocus
                className="w-full h-9 px-3 rounded-lg text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Category Options List */}
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredCategories.length === 0 ? (
                <div className="px-3.5 py-3 text-xs font-light text-slate-400 text-center">
                  {t.catNoMatch}
                </div>
              ) : (
                filteredCategories.map((opt) => {
                  const isSelected = category.trim() === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        onCategoryChange(opt.key);
                        setCatOpen(false);
                        setCatSearch('');
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold'
                          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-light'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.key}</div>
                        {opt.displayLabel !== opt.key && (
                          <div className="text-[10px] text-slate-400 truncate">
                            {opt.displayLabel}
                          </div>
                        )}
                      </div>
                      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                        {opt.count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Tier 0-2 Manage Categories Footer & Drawer */}
            {canManageCategories && (
              <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-2.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setManageOpen((prev) => !prev)}
                  className="w-full h-8 px-2.5 rounded-lg text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center justify-between cursor-pointer"
                >
                  <span>{t.catManageBtn}</span>
                  <span>{manageOpen ? '▲' : '▼'}</span>
                </button>

                {manageOpen && (
                  <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t.catManageTitle}
                    </div>

                    {manageError && (
                      <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold">
                        {manageError}
                      </div>
                    )}

                    {/* Add New Category */}
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        placeholder={t.catAddPlaceholder}
                        className="flex-1 h-8 px-2.5 rounded-lg text-xs font-light bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={!newCategoryName.trim() || manageBusy}
                        onClick={handleAddCategory}
                        className="h-8 px-2.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {t.catAddBtn}
                      </button>
                    </div>

                    {/* Rename Existing Category */}
                    <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={renameTarget}
                          onChange={(e) => {
                            setRenameTarget(e.target.value);
                            setRenameValue(e.target.value);
                          }}
                          className="h-8 px-2 rounded-lg text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                        >
                          <option value="">—</option>
                          {categoryOptions.map((o) => (
                            <option key={`ren-${o.key}`} value={o.key}>
                              {o.key} ({o.count})
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          placeholder={t.catAddPlaceholder}
                          className="h-8 px-2 rounded-lg text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={
                          !renameTarget ||
                          !renameValue.trim() ||
                          renameTarget === renameValue.trim() ||
                          manageBusy
                        }
                        onClick={() => void handleRenameCategory()}
                        className="w-full h-8 px-2.5 rounded-lg text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
                      >
                        {t.catRenameBtn}
                      </button>
                    </div>

                    {/* Reassign / Remove Category */}
                    <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={reassignSource}
                          onChange={(e) => setReassignSource(e.target.value)}
                          className="h-8 px-2 rounded-lg text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                        >
                          <option value="">—</option>
                          {categoryOptions.map((o) => (
                            <option key={`src-${o.key}`} value={o.key}>
                              {o.key} ({o.count})
                            </option>
                          ))}
                        </select>
                        <select
                          value={reassignTarget}
                          onChange={(e) => setReassignTarget(e.target.value)}
                          className="h-8 px-2 rounded-lg text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                        >
                          <option value="">
                            {t.catReassignTargetPlaceholder}
                          </option>
                          {categoryOptions
                            .filter((o) => o.key !== reassignSource)
                            .map((o) => (
                              <option key={`tgt-${o.key}`} value={o.key}>
                                {o.key}
                              </option>
                            ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={!reassignSource || manageBusy}
                        onClick={() => void handleReassignCategory()}
                        className="w-full h-8 px-2.5 rounded-lg text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 cursor-pointer"
                      >
                        {t.catReassignBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Cascading Subcategory Combobox */}
      <div ref={subContainerRef} className="relative">
        <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
          {subcategoryLabel || t.lblSubcategory}
        </label>
        <div className="relative">
          <input
            type="text"
            value={subcategory}
            onFocus={() => {
              setSubOpen(true);
              setCatOpen(false);
            }}
            onChange={(e) => {
              onSubcategoryChange(e.target.value);
              setSubOpen(true);
            }}
            placeholder={subcategoryPlaceholder || t.catSubSearchPlaceholder}
            className="w-full min-h-[40px] h-10 pl-3.5 pr-8 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            tabIndex={-1}
            onClick={() => {
              setSubOpen((prev) => !prev);
              setCatOpen(false);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <svg
              className={`w-3.5 h-3.5 transition-transform ${
                subOpen ? 'rotate-180' : ''
              }`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M19 9l-7 7-7-7"
              />
            </svg>
          </button>
        </div>

        {subOpen && (filteredSubcategories.length > 0 || subcategory.trim()) && (
          <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {filteredSubcategories.map((sub) => (
              <button
                key={sub.name}
                type="button"
                onClick={() => {
                  onSubcategoryChange(sub.name);
                  setSubOpen(false);
                }}
                className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  subcategory.trim() === sub.name
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold'
                    : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-light'
                }`}
              >
                <span className="truncate">{sub.name}</span>
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  {sub.count}
                </span>
              </button>
            ))}
            {subcategory.trim() &&
              !filteredSubcategories.some(
                (s) => s.name.toLowerCase() === subcategory.trim().toLowerCase()
              ) && (
                <button
                  type="button"
                  onClick={() => setSubOpen(false)}
                  className="w-full px-3.5 py-2 text-left text-xs bg-slate-50 dark:bg-slate-950/70 text-blue-600 dark:text-blue-400 font-bold hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                >
                  {t.catCustomSubHint} &ldquo;{subcategory.trim()}&rdquo;
                </button>
              )}
          </div>
        )}
      </div>
    </div>
  );
}
