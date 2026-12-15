'use client';

import React, { useState } from 'react';
import {
  AuthorityTier,
  ModulePermissionsMap,
  PermissionLevel,
  PermissionModuleKey,
} from '@/types/requisition';
import { PERMISSION_MODULE_TREE } from '@/lib/moduleRegistry';
import { DICTIONARY } from '@/lib/i18n';
import {
  getPrimaryModuleForDepartment,
  normalizeDepartmentCode,
} from '@/lib/rbac';

interface ModulePermissionsMatrixProps {
  value: ModulePermissionsMap;
  onChange: (next: ModulePermissionsMap) => void;
  actorTier: AuthorityTier;
  actorDepartmentCode?: string | null;
  actorPrimaryModuleKey?: string | null;
  disabled?: boolean;
  lang: 'tr' | 'en';
}

const LEVELS: PermissionLevel[] = ['NONE', 'READ_ONLY', 'EDIT'];

export default function ModulePermissionsMatrix({
  value,
  onChange,
  actorTier,
  actorDepartmentCode,
  actorPrimaryModuleKey,
  disabled = false,
  lang,
}: ModulePermissionsMatrixProps) {
  const d = DICTIONARY[lang].personnel;
  const [expandedModules, setExpandedModules] = useState<
    Record<string, boolean>
  >({
    purchasing: true,
    depot: true,
  });

  const allowedTier2EditModules = (() => {
    if (actorTier < 2) return null; // Unrestricted for Tiers 0-1
    const norm = normalizeDepartmentCode(actorDepartmentCode);
    const primary = getPrimaryModuleForDepartment(norm, actorPrimaryModuleKey);
    const set = new Set<PermissionModuleKey>();
    if (primary) {
      set.add(primary);
    } else if (norm === 'TECHNICAL_OFFICE') {
      set.add('purchasing');
      set.add('portfolio');
    }
    return set;
  })();

  const isEditAllowedForModule = (modId: PermissionModuleKey): boolean => {
    if (!allowedTier2EditModules) return true;
    return allowedTier2EditModules.has(modId);
  };

  const setModuleLevel = (
    modId: PermissionModuleKey,
    level: PermissionLevel
  ) => {
    if (disabled) return;
    if (level === 'EDIT' && !isEditAllowedForModule(modId)) return;

    const node = PERMISSION_MODULE_TREE.find((m) => m.id === modId);
    const nextSubs: Record<string, PermissionLevel> = {};
    (node?.subModules || []).forEach((s) => {
      nextSubs[s.id] = level;
    });

    onChange({
      ...value,
      [modId]: {
        access: level,
        subModules: nextSubs,
      },
    });
  };

  const setSubModuleLevel = (
    modId: PermissionModuleKey,
    subId: string,
    level: PermissionLevel
  ) => {
    if (disabled) return;
    if (level === 'EDIT' && !isEditAllowedForModule(modId)) return;

    const currentEntry = value[modId] || { access: 'NONE', subModules: {} };
    const nextSubs = {
      ...(currentEntry.subModules || {}),
      [subId]: level,
    };

    const subValues = Object.values(nextSubs);
    const highestAccess: PermissionLevel = subValues.includes('EDIT')
      ? 'EDIT'
      : subValues.includes('READ_ONLY')
        ? 'READ_ONLY'
        : currentEntry.access;

    onChange({
      ...value,
      [modId]: {
        access: highestAccess,
        subModules: nextSubs,
      },
    });
  };

  const getLevelLabel = (lvl: PermissionLevel) => {
    if (lvl === 'EDIT') return d.permEdit;
    if (lvl === 'READ_ONLY') return d.permReadOnly;
    return d.permNone;
  };

  const getSegmentStyle = (lvl: PermissionLevel, active: boolean) => {
    if (!active) {
      return 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700';
    }
    if (lvl === 'EDIT') {
      return 'bg-emerald-600 text-white border-emerald-600 shadow-2xs';
    }
    if (lvl === 'READ_ONLY') {
      return 'bg-blue-600 text-white border-blue-600 shadow-2xs';
    }
    return 'bg-slate-600 text-white border-slate-600 shadow-2xs';
  };

  return (
    <div className="space-y-2.5">
      {actorTier === 2 && (
        <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 text-[11px] font-light text-amber-800 dark:text-amber-200">
          {d.permTier2CapHint}
        </div>
      )}

      {PERMISSION_MODULE_TREE.map((mod) => {
        const entry = value[mod.id] || { access: 'NONE', subModules: {} };
        const isExpanded = Boolean(expandedModules[mod.id]);
        const canGrantEdit = isEditAllowedForModule(mod.id);

        return (
          <div
            key={mod.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 overflow-hidden"
          >
            {/* Module Header */}
            <div className="p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  setExpandedModules((prev) => ({
                    ...prev,
                    [mod.id]: !prev[mod.id],
                  }))
                }
                className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
              >
                <span className="text-[10px] text-slate-400">
                  {isExpanded ? '▼' : '▶'}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {lang === 'tr' ? mod.titleTr : mod.titleEn}
                  </div>
                  <div className="text-[10px] font-light text-slate-400">
                    {mod.subModules.length} {d.permSubModulesCount}
                    {mod.status === 'COMING_SOON' ? ' • SOON' : ''}
                  </div>
                </div>
              </button>

              <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0">
                {LEVELS.map((lvl) => {
                  const isActive = entry.access === lvl;
                  const isBlockedEdit = lvl === 'EDIT' && !canGrantEdit;
                  return (
                    <button
                      key={`${mod.id}-${lvl}`}
                      type="button"
                      disabled={disabled || isBlockedEdit}
                      onClick={() => setModuleLevel(mod.id, lvl)}
                      className={`px-2.5 py-1.5 text-[10px] font-bold transition-colors border-r last:border-r-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${getSegmentStyle(
                        lvl,
                        isActive
                      )}`}
                    >
                      {getLevelLabel(lvl)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sub-Module Accordion Body */}
            {isExpanded && (
              <div className="border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 divide-y divide-slate-100 dark:divide-slate-800/70">
                {mod.subModules.map((sub) => {
                  const subLvl =
                    entry.subModules?.[sub.id] || entry.access || 'NONE';
                  return (
                    <div
                      key={sub.id}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <span className="text-[11px] font-light text-slate-700 dark:text-slate-300 pl-3">
                        • {lang === 'tr' ? sub.titleTr : sub.titleEn}
                      </span>
                      <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 self-end sm:self-auto">
                        {LEVELS.map((lvl) => {
                          const isActive = subLvl === lvl;
                          const isBlockedEdit =
                            lvl === 'EDIT' && !canGrantEdit;
                          return (
                            <button
                              key={`${sub.id}-${lvl}`}
                              type="button"
                              disabled={disabled || isBlockedEdit}
                              onClick={() =>
                                setSubModuleLevel(mod.id, sub.id, lvl)
                              }
                              className={`px-2 py-1 text-[10px] font-bold transition-colors border-r last:border-r-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${getSegmentStyle(
                                lvl,
                                isActive
                              )}`}
                            >
                              {getLevelLabel(lvl)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
