'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  AuthorityTier,
  DepartmentCatalogRecord,
  DepartmentRoleRecord,
} from '@/types/requisition';
import { DICTIONARY } from '@/lib/i18n';

interface DevDepartmentManagerCardProps {
  lang: 'tr' | 'en';
  onShowToast?: (message: string, subMessage?: string) => void;
}

const INPUT_CLASS =
  'w-full h-10 px-3 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-purple-500';

export default function DevDepartmentManagerCard({
  lang,
  onShowToast,
}: DevDepartmentManagerCardProps) {
  const d = DICTIONARY[lang].personnel;
  const common = DICTIONARY[lang].common;

  const [departments, setDepartments] = useState<DepartmentCatalogRecord[]>([]);
  const [roles, setRoles] = useState<DepartmentRoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create Department Form
  const [newDeptCode, setNewDeptCode] = useState('');
  const [newDeptEn, setNewDeptEn] = useState('');
  const [newDeptTr, setNewDeptTr] = useState('');
  const [newDeptPrimaryMod, setNewDeptPrimaryMod] = useState('');

  // Create Role Form
  const [roleDeptId, setRoleDeptId] = useState('');
  const [newRoleCode, setNewRoleCode] = useState('');
  const [newRoleEn, setNewRoleEn] = useState('');
  const [newRoleTr, setNewRoleTr] = useState('');
  const [newRoleTier, setNewRoleTier] = useState<AuthorityTier>(3);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/system/departments?include_inactive=1');
      if (res.ok) {
        const data = (await res.json()) as {
          departments?: DepartmentCatalogRecord[];
          departmentRoles?: DepartmentRoleRecord[];
        };
        const fetchedDepts = data.departments || [];
        setDepartments(fetchedDepts);
        setRoles(data.departmentRoles || []);
        setRoleDeptId((prev) => prev || fetchedDepts[0]?.id || '');
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    const initLoad = async () => {
      try {
        const res = await fetch('/api/system/departments?include_inactive=1');
        if (!ignore && res.ok) {
          const data = (await res.json()) as {
            departments?: DepartmentCatalogRecord[];
            departmentRoles?: DepartmentRoleRecord[];
          };
          const fetchedDepts = data.departments || [];
          setDepartments(fetchedDepts);
          setRoles(data.departmentRoles || []);
          setRoleDeptId((prev) => prev || fetchedDepts[0]?.id || '');
        }
      } catch {
        // ignore
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    };
    void initLoad();
    return () => {
      ignore = true;
    };
  }, []);

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptCode.trim() || !newDeptEn.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/system/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'department',
          code: newDeptCode.trim(),
          name_en: newDeptEn.trim(),
          name_tr: newDeptTr.trim() || newDeptEn.trim(),
          primary_module_key: newDeptPrimaryMod || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to create department.');
        return;
      }
      setNewDeptCode('');
      setNewDeptEn('');
      setNewDeptTr('');
      setNewDeptPrimaryMod('');
      onShowToast?.(
        lang === 'tr' ? 'Departman Oluşturuldu' : 'Department Created'
      );
      await loadCatalog();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleDeptId || !newRoleCode.trim() || !newRoleEn.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/system/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'department_role',
          department_id: roleDeptId,
          code: newRoleCode.trim(),
          name_en: newRoleEn.trim(),
          name_tr: newRoleTr.trim() || newRoleEn.trim(),
          default_tier: newRoleTier,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to create role.');
        return;
      }
      setNewRoleCode('');
      setNewRoleEn('');
      setNewRoleTr('');
      onShowToast?.(
        lang === 'tr' ? 'Departman Rolü Oluşturuldu' : 'Department Role Created'
      );
      await loadCatalog();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (
    entity: 'department' | 'department_role',
    id: string,
    currentActive: boolean
  ) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/system/departments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity,
          id,
          is_active: !currentActive,
        }),
      });
      if (res.ok) {
        await loadCatalog();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-purple-500/30 shadow-md overflow-hidden">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-purple-50/40 dark:bg-purple-950/20">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">
            {d.devDeptTitle}
          </h2>
          <p className="text-xs font-light text-slate-500 dark:text-slate-400 mt-0.5">
            {d.devDeptSub}
          </p>
        </div>
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-300 dark:border-purple-800">
          {departments.length} Dept • {roles.length} Roles
        </span>
      </div>

      <div className="p-5 sm:p-6 space-y-6 text-xs">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold">
            {errorMsg}
          </div>
        )}

        {/* Creation Forms Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Create Department */}
          <form
            onSubmit={handleCreateDepartment}
            className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-3"
          >
            <div className="text-xs font-bold uppercase text-purple-600 dark:text-purple-400">
              {d.devAddDeptBtn}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={newDeptCode}
                onChange={(e) => setNewDeptCode(e.target.value.toUpperCase())}
                placeholder={`${d.devDeptCode} (E.g. FINANCE)`}
                className={`${INPUT_CLASS} font-mono`}
              />
              <select
                value={newDeptPrimaryMod}
                onChange={(e) => setNewDeptPrimaryMod(e.target.value)}
                className={`${INPUT_CLASS} cursor-pointer`}
              >
                <option value="">
                  {d.devPrimaryModule}: — ({common.all})
                </option>
                <option value="purchasing">purchasing</option>
                <option value="depot">depot</option>
                <option value="portfolio">portfolio</option>
                <option value="aftersales">aftersales</option>
              </select>
              <input
                type="text"
                required
                value={newDeptEn}
                onChange={(e) => setNewDeptEn(e.target.value)}
                placeholder="Name (EN)"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                required
                value={newDeptTr}
                onChange={(e) => setNewDeptTr(e.target.value)}
                placeholder="Ad (TR)"
                className={INPUT_CLASS}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-4 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50 cursor-pointer"
            >
              {d.devAddDeptBtn}
            </button>
          </form>

          {/* Create Department Role */}
          <form
            onSubmit={handleCreateRole}
            className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-3"
          >
            <div className="text-xs font-bold uppercase text-blue-600 dark:text-blue-400">
              {d.devAddRoleBtn}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={roleDeptId}
                onChange={(e) => setRoleDeptId(e.target.value)}
                className={`${INPUT_CLASS} cursor-pointer`}
              >
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {lang === 'tr' ? dept.name_tr : dept.name_en} ({dept.code})
                  </option>
                ))}
              </select>
              <select
                value={newRoleTier}
                onChange={(e) =>
                  setNewRoleTier(Number(e.target.value) as AuthorityTier)
                }
                className={`${INPUT_CLASS} cursor-pointer`}
              >
                <option value={1}>Tier 1</option>
                <option value={2}>Tier 2</option>
                <option value={3}>Tier 3</option>
                <option value={4}>Tier 4</option>
              </select>
              <input
                type="text"
                required
                value={newRoleCode}
                onChange={(e) => setNewRoleCode(e.target.value.toUpperCase())}
                placeholder={`${d.devRoleCode} (E.g. QA_LEAD)`}
                className={`${INPUT_CLASS} font-mono`}
              />
              <input
                type="text"
                required
                value={newRoleEn}
                onChange={(e) => setNewRoleEn(e.target.value)}
                placeholder="Role Title (EN)"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                required
                value={newRoleTr}
                onChange={(e) => setNewRoleTr(e.target.value)}
                placeholder="Rol Unvanı (TR)"
                className={`${INPUT_CLASS} sm:col-span-2`}
              />
            </div>
            <button
              type="submit"
              disabled={busy || !roleDeptId}
              className="h-10 px-4 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
            >
              {d.devAddRoleBtn}
            </button>
          </form>
        </div>

        {/* Live Catalog Table */}
        {loading ? (
          <div className="text-xs font-light text-slate-400">
            {common.loading}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {departments.map((dept) => {
              const deptRoles = roles.filter((r) => r.department_id === dept.id);
              return (
                <div
                  key={dept.id}
                  className={`p-3.5 rounded-2xl border space-y-2.5 ${
                    dept.is_active
                      ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70'
                      : 'border-slate-200/60 dark:border-slate-800/60 bg-slate-100/60 dark:bg-slate-900/30 opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {lang === 'tr' ? dept.name_tr : dept.name_en}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {dept.code}
                        {dept.primary_module_key
                          ? ` • ${dept.primary_module_key}`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleToggleActive(
                          'department',
                          dept.id,
                          dept.is_active
                        )
                      }
                      className="px-2 py-1 rounded-lg text-[10px] font-bold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      {dept.is_active ? d.devArchive : d.devRestore}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {deptRoles.map((dr) => (
                      <div
                        key={dr.id}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[10px] text-blue-600 dark:text-blue-400 mr-1.5">
                            T{dr.default_tier}
                          </span>
                          <span
                            className={`truncate ${
                              dr.is_active
                                ? 'text-slate-800 dark:text-slate-200'
                                : 'line-through text-slate-400'
                            }`}
                          >
                            {lang === 'tr' ? dr.name_tr : dr.name_en}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleToggleActive(
                              'department_role',
                              dr.id,
                              dr.is_active
                            )
                          }
                          className="text-[10px] font-bold text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                        >
                          {dr.is_active ? d.devArchive : d.devRestore}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
