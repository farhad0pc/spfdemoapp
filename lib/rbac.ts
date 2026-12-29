import {
  RoleTier,
  DepartmentCode,
  AuthorityTier,
  CorporateUserProfile,
  DepartmentCatalogRecord,
  PermissionLevel,
  PermissionModuleKey,
  ModulePermissionsMap,
} from '@/types/requisition';
import {
  ActiveModuleKey,
  ModuleId,
  PortalView,
  PERMISSION_MODULE_TREE,
  getAllowedTiersForView,
  getModuleById,
} from '@/lib/moduleRegistry';

export const PROTECTED_ROOT_EMAIL = 'farhadmokhtari22@gmail.com';

export interface RoleMetadata {
  role: RoleTier;
  department: DepartmentCode;
  tier: AuthorityTier;
  titleTr: string;
  titleEn: string;
  descriptionTr: string;
  descriptionEn: string;
}

export const ROLE_METADATA: Record<RoleTier, RoleMetadata> = {
  SYSTEM_ADMIN: {
    role: 'SYSTEM_ADMIN',
    department: 'SYSTEM',
    tier: 0,
    titleTr: 'Sistem Yöneticisi (Root / God-Tier)',
    titleEn: 'System Administrator (Root / God-Tier)',
    descriptionTr: 'Tüm yetkileri atama, acil durum kontrolleri ve rol simülasyonu.',
    descriptionEn: 'Full system oversight, emergency controls, and role simulation.',
  },
  EXECUTIVE: {
    role: 'EXECUTIVE',
    department: 'EXECUTIVE',
    tier: 1,
    titleTr: 'Yönetim Kurulu Direktörü (Executive)',
    titleEn: 'Executive Board Member',
    descriptionTr: 'Mali onay, bütçe aşım onayları ve tüm departman delegasyonu.',
    descriptionEn: 'Fiduciary sign-off, budget overrun ratification, and cross-department delegation.',
  },
  TECH_OFFICE_MANAGER: {
    role: 'TECH_OFFICE_MANAGER',
    department: 'TECH_OFFICE',
    tier: 2,
    titleTr: 'Teknik Ofis Müdürü (Tech Mgr)',
    titleEn: 'Technical Office Manager',
    descriptionTr: 'Metraj & bütçe kilitleme, teknik ofis ekip delegasyonu.',
    descriptionEn: 'Intake calculation locking, technical office delegation.',
  },
  PURCHASING_MANAGER: {
    role: 'PURCHASING_MANAGER',
    department: 'PURCHASING',
    tier: 2,
    titleTr: 'Satın Alma Müdürü (Purchasing Mgr)',
    titleEn: 'Procurement Director / Manager',
    descriptionTr: 'Tedarikçi sözleşmeleri, teklif nihayeti ve satın alma delegasyonu.',
    descriptionEn: 'Vendor contracts, quota finalization, and procurement delegation.',
  },
  DEPOT_MANAGER: {
    role: 'DEPOT_MANAGER',
    department: 'DEPOT',
    tier: 2,
    titleTr: 'Ana Depo & Lojistik Müdürü (Depot Mgr)',
    titleEn: 'Depot & Logistics Manager',
    descriptionTr: 'Şantiye teslimat onayı (Handover sign-off), depo ekip delegasyonu.',
    descriptionEn: 'Site handover sign-off authority and depot team delegation.',
  },
  TECH_OFFICE_USER: {
    role: 'TECH_OFFICE_USER',
    department: 'TECH_OFFICE',
    tier: 3,
    titleTr: 'Saha Mühendisi / Mimar (Tech User)',
    titleEn: 'Site Engineer / Architect',
    descriptionTr: 'Talep oluşturma, hacim/metraj hesaplama ve teknik şartname.',
    descriptionEn: 'Requisition drafting, volume modeling, and technical specs.',
  },
  PURCHASING_AGENT: {
    role: 'PURCHASING_AGENT',
    department: 'PURCHASING',
    tier: 3,
    titleTr: 'Satın Alma Sorumlusu (Purchasing Agent)',
    titleEn: 'Purchasing / Procurement Officer',
    descriptionTr: 'Tedarikçi teklif girişi, sapma kontrolü ve satınalma ekibi daveti.',
    descriptionEn: 'Supplier quota logging, overrun checks, and procurement invitations.',
  },
  DEPOT_SENIOR_STAFF: {
    role: 'DEPOT_SENIOR_STAFF',
    department: 'DEPOT',
    tier: 3,
    titleTr: 'Kıdemli Depo Yetkilisi (Senior Depot)',
    titleEn: 'Senior Depot Logistics Officer',
    descriptionTr: 'İrsaliye mal kabulü, stok bakiye güncelleme, seri no atama.',
    descriptionEn: 'Inbound receipt logging, stock balance updates, serialized asset tagging.',
  },
  TECH_OFFICE_JUNIOR: {
    role: 'TECH_OFFICE_JUNIOR',
    department: 'TECH_OFFICE',
    tier: 4,
    titleTr: 'Teknik Ofis Asistanı (Junior Tech)',
    titleEn: 'Junior Technical Assistant',
    descriptionTr: 'Teknik talepleri inceleme ve arama (Yalnızca okuma).',
    descriptionEn: 'Browse and inspect technical requisitions (Read-only).',
  },
  PURCHASING_JUNIOR: {
    role: 'PURCHASING_JUNIOR',
    department: 'PURCHASING',
    tier: 4,
    titleTr: 'Satın Alma Asistanı (Junior Purchasing)',
    titleEn: 'Junior Procurement Clerk',
    descriptionTr: 'Teklif listelerini inceleme ve tedarikçi arama (Yalnızca okuma).',
    descriptionEn: 'Review quotas and vendor registries (Read-only).',
  },
  DEPOT_JUNIOR_STAFF: {
    role: 'DEPOT_JUNIOR_STAFF',
    department: 'DEPOT',
    tier: 4,
    titleTr: 'Saha Depo Görevlisi (Junior Depot)',
    titleEn: 'Junior Depot Logistics Assistant',
    descriptionTr: 'Barkod tarama, stok sorgulama ve raf kontrolü (Yalnızca okuma).',
    descriptionEn: 'Barcode scanning, stock lookup, and rack auditing (Read-only).',
  },
};

/**
 * Checks whether a user record represents the permanently protected root developer account.
 */
export function isProtectedRootUser(
  user?: Pick<CorporateUserProfile, 'email' | 'is_protected_root'> | null
): boolean {
  if (!user) return false;
  if (user.is_protected_root === true) return true;
  return (user.email || '').trim().toLowerCase() === PROTECTED_ROOT_EMAIL;
}

/**
 * Only Tier 0 (SYSTEM_ADMIN) may see the protected root account in user rosters.
 */
export function canViewProtectedRoot(actorRole: RoleTier): boolean {
  return actorRole === 'SYSTEM_ADMIN';
}

/**
 * Option 1: Account Suspension (ACTIVE <-> SUSPENDED) is strictly reserved for
 * Tier 0 (SYSTEM_ADMIN) and Tier 1 (EXECUTIVE) for Tiers 2-4 targets, and is permanently
 * forbidden on the protected root account or peer Tier 1 executives.
 */
export function canSuspendAccount(
  actorRole: RoleTier,
  targetUser: Pick<
    CorporateUserProfile,
    'role' | 'authority_tier' | 'email' | 'is_protected_root'
  >
): boolean {
  if (isProtectedRootUser(targetUser)) return false;
  if (actorRole === 'SYSTEM_ADMIN') return true;
  if (actorRole === 'EXECUTIVE') {
    const targetTier =
      targetUser.authority_tier ?? ROLE_METADATA[targetUser.role]?.tier ?? 4;
    return targetTier >= 2;
  }
  return false;
}

/**
 * Option 1: Operational Status (ACTIVE <-> ON_LEAVE) can be managed by:
 * - Tier 0 (SYSTEM_ADMIN) for any non-root user
 * - Tier 1 (EXECUTIVE) for Tiers 2–4
 * - Tier 2 Team Leaders / Division Managers for Tier 3 & 4 members within their own department
 * Permanently locked to ACTIVE for the protected root account.
 */
export function canChangeOperationalStatus(
  actorRole: RoleTier,
  targetUser: Pick<
    CorporateUserProfile,
    | 'role'
    | 'authority_tier'
    | 'department'
    | 'department_id'
    | 'team_id'
    | 'email'
    | 'is_protected_root'
  >,
  actorTeamId?: string | null,
  actorDepartmentId?: string | null
): boolean {
  if (isProtectedRootUser(targetUser)) return false;
  if (actorRole === 'SYSTEM_ADMIN') return true;

  const actorMeta = ROLE_METADATA[actorRole];
  const targetMeta = ROLE_METADATA[targetUser.role];
  if (!actorMeta || !targetMeta) return false;
  const targetTier = targetUser.authority_tier ?? targetMeta.tier;

  if (actorMeta.tier === 1) {
    return targetTier >= 2;
  }

  if (actorMeta.tier === 2) {
    if (targetTier !== 3 && targetTier !== 4) return false;
    if (actorDepartmentId && targetUser.department_id) {
      return actorDepartmentId === targetUser.department_id;
    }
    if (actorTeamId && targetUser.team_id) {
      return actorTeamId === targetUser.team_id;
    }
    return areDepartmentsEquivalent(
      actorMeta.department,
      targetUser.department || targetMeta.department
    );
  }

  return false;
}

/**
 * Checks whether the actor can change a target user's RoleTier / Department Role.
 * Protected root account's role is permanently locked at SYSTEM_ADMIN (Tier 0).
 * Tier 1 Executives cannot modify Tier 0 or peer Tier 1 users.
 */
export function canChangeUserRole(
  actorRole: RoleTier,
  targetUser: Pick<
    CorporateUserProfile,
    | 'role'
    | 'authority_tier'
    | 'department'
    | 'department_id'
    | 'email'
    | 'is_protected_root'
  >,
  actorDepartmentId?: string | null
): boolean {
  if (isProtectedRootUser(targetUser)) return false;
  if (actorRole === 'SYSTEM_ADMIN') return true;
  if (targetUser.role === 'SYSTEM_ADMIN') return false;

  const actorMeta = ROLE_METADATA[actorRole];
  const targetMeta = ROLE_METADATA[targetUser.role];
  if (!actorMeta || !targetMeta) return false;
  const targetTier = targetUser.authority_tier ?? targetMeta.tier;

  if (actorMeta.tier === 1) {
    return targetTier >= 2;
  }

  if (actorMeta.tier === 2) {
    if (targetTier !== 3 && targetTier !== 4) return false;
    if (actorDepartmentId && targetUser.department_id) {
      return actorDepartmentId === targetUser.department_id;
    }
    return areDepartmentsEquivalent(
      actorMeta.department,
      targetUser.department || targetMeta.department
    );
  }

  return false;
}

/**
 * Checks whether the actor can edit a user's profile details & permissions
 * in the UserDetailDrawer.
 * Tier 1 cannot edit Tier 0 or Tier 1 peers; Tier 2 is strictly scoped to own department Tiers 3–4.
 */
export function canEditUserDetails(
  actorRole: RoleTier,
  targetUser: Pick<
    CorporateUserProfile,
    | 'role'
    | 'authority_tier'
    | 'department'
    | 'department_id'
    | 'team_id'
    | 'email'
    | 'is_protected_root'
  >,
  actorTeamId?: string | null,
  actorDepartmentId?: string | null
): boolean {
  if (isProtectedRootUser(targetUser)) {
    return actorRole === 'SYSTEM_ADMIN';
  }
  if (actorRole === 'SYSTEM_ADMIN') return true;

  const actorMeta = ROLE_METADATA[actorRole];
  const targetMeta = ROLE_METADATA[targetUser.role];
  if (!actorMeta || !targetMeta) return false;
  const targetTier = targetUser.authority_tier ?? targetMeta.tier;

  if (actorMeta.tier === 1) {
    return targetTier >= 2;
  }

  if (actorMeta.tier === 2) {
    if (targetTier !== 3 && targetTier !== 4) return false;
    if (actorDepartmentId && targetUser.department_id) {
      return actorDepartmentId === targetUser.department_id;
    }
    if (actorTeamId && targetUser.team_id) {
      return actorTeamId === targetUser.team_id;
    }
    return areDepartmentsEquivalent(
      actorMeta.department,
      targetUser.department || targetMeta.department
    );
  }

  return false;
}

/**
 * Returns strictly assignable authority tiers for a caller:
 * - Tier 0: [1, 2, 3, 4]
 * - Tier 1: [2, 3, 4] (strictly below self)
 * - Tier 2: [3, 4] (strictly below self, own department only)
 * - Tiers 3-4: []
 */
export function getAssignableTiersForCaller(
  callerTier: number
): AuthorityTier[] {
  if (callerTier === 0) return [1, 2, 3, 4];
  if (callerTier === 1) return [2, 3, 4];
  if (callerTier === 2) return [3, 4];
  return [];
}

/**
 * Checks if the caller role is authorized to invite/delegate the target role.
 * Strictly forbids inviting or creating additional Tier 0 (SYSTEM_ADMIN) accounts.
 * Enforces strict below-caller hierarchy (callerTier < targetTier):
 * - Tier 0 can invite Tiers 1-4
 * - Tier 1 can invite Tiers 2-4 across all departments
 * - Tier 2 can invite Tiers 3-4 within own department
 * - Tiers 3-4 are completely blocked from inviting.
 */
export function canInviteRole(actorRole: RoleTier, targetRole: RoleTier): boolean {
  if (targetRole === 'SYSTEM_ADMIN') {
    return false;
  }

  if (actorRole === 'SYSTEM_ADMIN') {
    return true; // Protected root can invite any non-Tier-0 role (Tiers 1-4)
  }

  const actor = ROLE_METADATA[actorRole];
  const target = ROLE_METADATA[targetRole];
  if (!actor || !target) return false;

  // Executive Tier 1 can invite across all departments strictly below self (Tiers 2-4)
  if (actor.tier === 1) {
    return target.tier >= 2;
  }

  // Division Managers Tier 2 can invite only within their own department at Tiers 3 & 4
  if (actor.tier === 2) {
    return (
      areDepartmentsEquivalent(actor.department, target.department) &&
      (target.tier === 3 || target.tier === 4)
    );
  }

  // Tiers 3-4 cannot invite
  return false;
}

/**
 * Checks if the caller role can modify or manage a target user.
 * Tier 1 manages Tiers 2–4; Tier 2 manages Tiers 3–4 within own department; Tiers 3–4 are blocked.
 */
export function canManageUser(actorRole: RoleTier, targetUserRole: RoleTier): boolean {
  if (actorRole === 'SYSTEM_ADMIN') return true;
  if (targetUserRole === 'SYSTEM_ADMIN') return false; // Non-root cannot manage root

  const actor = ROLE_METADATA[actorRole];
  const target = ROLE_METADATA[targetUserRole];
  if (!actor || !target) return false;

  if (actor.tier === 1) {
    return target.tier >= 2;
  }

  if (actor.tier === 2) {
    return (
      areDepartmentsEquivalent(actor.department, target.department) &&
      (target.tier === 3 || target.tier === 4)
    );
  }

  return false;
}

/**
 * Returns all roles that the actor is authorized to assign or invite.
 */
export function getAssignableRoles(actorRole: RoleTier): RoleTier[] {
  const allRoles = Object.keys(ROLE_METADATA) as RoleTier[];
  return allRoles.filter((role) => canInviteRole(actorRole, role));
}

/**
 * Config-driven module clearance check backed by lib/moduleRegistry.ts.
 */
export function hasModuleAccess(role: RoleTier, moduleId: ModuleId): boolean {
  const meta = ROLE_METADATA[role];
  const mod = getModuleById(moduleId);
  if (!meta || !mod) return false;
  if (mod.isExternal) return true;
  return mod.allowedTiers.includes(meta.tier);
}

/**
 * Config-driven sub-section / view clearance check backed by lib/moduleRegistry.ts.
 * - Requisition Workspace ('WORKSPACE'): Tiers 0–3
 * - Intake Engine Calculator ('TECHNICAL_INTAKE'): Tiers 0–4
 * - Inventory & Stock ('DEPOT_WORKSPACE'): Tiers 0–4
 * - User Management & RBAC ('USER_MANAGEMENT'): Tiers 0–2
 * - Database & Dev Tools ('DEV_TOOLS'): Tier 0 only
 */
export function hasViewAccess(role: RoleTier, view: PortalView): boolean {
  const meta = ROLE_METADATA[role];
  if (!meta) return false;
  const allowedTiers = getAllowedTiersForView(view);
  return allowedTiers.includes(meta.tier);
}

/**
 * Resolves the default authorized PortalView for a given active module and user role.
 * For example, in 'purchasing', Tiers 0–3 open 'WORKSPACE' while Tier 4 opens 'TECHNICAL_INTAKE'.
 */
export function getDefaultViewForModule(
  role: RoleTier,
  moduleId: ActiveModuleKey
): PortalView | null {
  if (!hasModuleAccess(role, moduleId)) return null;
  const mod = getModuleById(moduleId);
  if (!mod) return null;

  if (mod.defaultView && hasViewAccess(role, mod.defaultView)) {
    return mod.defaultView;
  }

  if (mod.subSections) {
    const firstAllowedSub = mod.subSections.find(
      (sub) => sub.status === 'ACTIVE' && sub.view && hasViewAccess(role, sub.view)
    );
    if (firstAllowedSub?.view) {
      return firstAllowedSub.view;
    }
  }

  return null;
}

/**
 * Returns all active launcher module keys that the role has clearance to enter.
 */
export function getAuthorizedActiveModules(role: RoleTier): ActiveModuleKey[] {
  const allActive: ActiveModuleKey[] = [
    'purchasing',
    'depot',
    'users',
    'portfolio',
    'dossiers',
  ];
  return allActive.filter((mod) => hasModuleAccess(role, mod));
}

/**
 * Determines whether a role has access to User Management & RBAC (Tiers 0–2 per lib/moduleRegistry.ts).
 */
export function canAccessUserManagement(role: RoleTier): boolean {
  return hasModuleAccess(role, 'users');
}

/**
 * Determines whether a role has access to Database & Dev Tools (Strictly Tier 0 / SYSTEM_ADMIN only).
 */
export function canAccessDevTools(role: RoleTier): boolean {
  return hasModuleAccess(role, 'devtools');
}

/**
 * ONLY DEPOT_MANAGER and Tiers 0-1 can sign off and confirm site deliveries.
 */
export function canConfirmDepotHandover(role: RoleTier): boolean {
  return role === 'SYSTEM_ADMIN' || role === 'EXECUTIVE' || role === 'DEPOT_MANAGER';
}

/**
 * Tiers 0-3 across all departments can perform controlled inline edits on Portfolio building parameters.
 * Tier 4 (DEPOT_JUNIOR_STAFF, TECH_OFFICE_JUNIOR, PURCHASING_JUNIOR) remains strictly read-only.
 */
export function canEditPortfolioBuildings(role: RoleTier): boolean {
  const meta = ROLE_METADATA[role];
  if (!meta) return false;
  return meta.tier <= 3;
}

/**
 * Tiers 0-3 in Depot (or Executives/Admins) can record stock entries and dispatches.
 * Tier 4 (DEPOT_JUNIOR_STAFF) remains strictly read-only + barcode scanner.
 */
export function canEditDepotStock(role: RoleTier): boolean {
  if (role === 'SYSTEM_ADMIN' || role === 'EXECUTIVE') return true;
  const meta = ROLE_METADATA[role];
  if (!meta) return false;
  return meta.department === 'DEPOT' && meta.tier <= 3;
}

// =============================================================================
// MILESTONE v3.2.0: DECOUPLED 4-DIMENSION RBAC & GRANULAR SUB-MODULE ENGINE
// =============================================================================

export const EXCLUDED_LEGACY_DEPARTMENT_CODES = new Set([
  'DEPOT_STORAGE',
  'TECH_OFFICE',
  'SYSTEM',
]);

/**
 * Deduplicates and normalizes raw `public.departments` rows:
 * - Maps legacy `DEPOT_STORAGE` -> `DEPOT` and `TECH_OFFICE` -> `TECHNICAL_OFFICE`
 * - Excludes `DEPOT_STORAGE`, `TECH_OFFICE`, and `SYSTEM` from canonical output
 * - Folds all active member counts & lead names (including users whose `department_id`
 *   still pointed at a legacy alias row) into the canonical department records.
 */
export function normalizeCanonicalDepartments(
  rawDepts: DepartmentCatalogRecord[],
  users: Array<{
    id: string;
    email: string;
    full_name: string;
    department: string;
    department_id?: string | null;
    authority_tier: number;
    account_status?: string | null;
    is_protected_root?: boolean | null;
  }>,
  canSeeRoot: boolean
): DepartmentCatalogRecord[] {
  const activeUsers = users.filter((u) => {
    if (!canSeeRoot && isProtectedRootUser(u)) return false;
    return (u.account_status || 'ACTIVE').toUpperCase() !== 'SUSPENDED';
  });

  // Build map from any department UUID (including legacy DEPOT_STORAGE / TECH_OFFICE) -> canonical code
  const deptIdToCanonicalCode = new Map<string, string>();
  rawDepts.forEach((d) => {
    const upper = (d.code || '').trim().toUpperCase();
    const canonical =
      upper === 'DEPOT_STORAGE'
        ? 'DEPOT'
        : upper === 'TECH_OFFICE'
          ? 'TECHNICAL_OFFICE'
          : upper;
    deptIdToCanonicalCode.set(d.id, canonical);
  });

  // Filter out excluded legacy codes & deduplicate by canonical code
  const canonicalDeptsMap = new Map<string, DepartmentCatalogRecord>();
  const legacyAliasHeads = new Map<string, string>();

  rawDepts.forEach((d) => {
    const upper = (d.code || '').trim().toUpperCase();
    if (upper === 'DEPOT_STORAGE' && d.head_user_id) {
      legacyAliasHeads.set('DEPOT', d.head_user_id);
    }
    if (upper === 'TECH_OFFICE' && d.head_user_id) {
      legacyAliasHeads.set('TECHNICAL_OFFICE', d.head_user_id);
    }
    if (EXCLUDED_LEGACY_DEPARTMENT_CODES.has(upper)) {
      return;
    }
    if (!canonicalDeptsMap.has(upper)) {
      canonicalDeptsMap.set(upper, d);
    }
  });

  return Array.from(canonicalDeptsMap.values()).map((dept) => {
    const deptUpper = (dept.code || '').trim().toUpperCase();
    const deptMembers = activeUsers.filter((u) => {
      if (u.department_id && deptIdToCanonicalCode.has(u.department_id)) {
        return deptIdToCanonicalCode.get(u.department_id) === deptUpper;
      }
      if (u.department_id && u.department_id === dept.id) {
        return true;
      }
      return normalizeDepartmentCode(u.department) === deptUpper;
    });

    const headUserId = dept.head_user_id || legacyAliasHeads.get(deptUpper);
    const explicitHead = headUserId
      ? activeUsers.find((m) => m.id === headUserId)
      : null;
    const inferredHead =
      explicitHead ||
      deptMembers.find((m) => Number(m.authority_tier) <= 2) ||
      null;

    return {
      ...dept,
      member_count: deptMembers.length,
      head_name: inferredHead?.full_name || null,
    };
  });
}

export function normalizeDepartmentCode(raw?: string | null): DepartmentCode {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'TECH_OFFICE' || upper === 'TECHNICAL_OFFICE') {
    return 'TECHNICAL_OFFICE';
  }
  if (upper === 'DEPOT' || upper === 'DEPOT_STORAGE') {
    return 'DEPOT';
  }
  if (upper === 'PURCHASING') return 'PURCHASING';
  if (upper === 'AFTERSALES') return 'AFTERSALES';
  if (upper === 'EXECUTIVE') return 'EXECUTIVE';
  if (upper === 'SYSTEM') return 'SYSTEM';
  return 'TECHNICAL_OFFICE';
}

/**
 * Maps any department code to a legacy corporate_users.department string safe for
 * backward-compatible CHECK / ENUM columns while preserving exact department_id UUID.
 */
export function toLegacyDepartmentColumn(raw?: string | null): DepartmentCode {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'TECHNICAL_OFFICE' || upper === 'TECH_OFFICE') {
    return 'TECH_OFFICE';
  }
  if (upper === 'DEPOT' || upper === 'DEPOT_STORAGE') {
    return 'DEPOT';
  }
  if (upper === 'PURCHASING') return 'PURCHASING';
  if (upper === 'EXECUTIVE') return 'EXECUTIVE';
  if (upper === 'SYSTEM') return 'SYSTEM';
  if (upper === 'AFTERSALES') return 'AFTERSALES';
  return 'TECH_OFFICE';
}

export function areDepartmentsEquivalent(
  a?: string | null,
  b?: string | null
): boolean {
  if (!a || !b) return false;
  return normalizeDepartmentCode(a) === normalizeDepartmentCode(b);
}

export function getPrimaryModuleForDepartment(
  deptCode?: string | null,
  explicitPrimaryModuleKey?: string | null
): PermissionModuleKey | null {
  if (
    explicitPrimaryModuleKey === 'purchasing' ||
    explicitPrimaryModuleKey === 'depot' ||
    explicitPrimaryModuleKey === 'portfolio' ||
    explicitPrimaryModuleKey === 'aftersales'
  ) {
    return explicitPrimaryModuleKey;
  }
  const norm = normalizeDepartmentCode(deptCode);
  if (norm === 'PURCHASING') return 'purchasing';
  if (norm === 'DEPOT') return 'depot';
  if (norm === 'AFTERSALES') return 'aftersales';
  return null;
}

export function getLegacyRoleForDepartmentAndTier(
  deptCode: string,
  tier: AuthorityTier
): RoleTier {
  if (tier <= 0) return 'SYSTEM_ADMIN';
  const norm = normalizeDepartmentCode(deptCode);
  if (tier === 1 || norm === 'EXECUTIVE') return 'EXECUTIVE';
  if (norm === 'PURCHASING') {
    if (tier === 2) return 'PURCHASING_MANAGER';
    if (tier === 3) return 'PURCHASING_AGENT';
    return 'PURCHASING_JUNIOR';
  }
  if (norm === 'DEPOT') {
    if (tier === 2) return 'DEPOT_MANAGER';
    if (tier === 3) return 'DEPOT_SENIOR_STAFF';
    return 'DEPOT_JUNIOR_STAFF';
  }
  if (tier === 2) return 'TECH_OFFICE_MANAGER';
  if (tier === 3) return 'TECH_OFFICE_USER';
  return 'TECH_OFFICE_JUNIOR';
}

function buildModuleEntry(
  moduleId: PermissionModuleKey,
  level: PermissionLevel
): { access: PermissionLevel; subModules: Record<string, PermissionLevel> } {
  const node = PERMISSION_MODULE_TREE.find((m) => m.id === moduleId);
  const subModules: Record<string, PermissionLevel> = {};
  (node?.subModules || []).forEach((s) => {
    subModules[s.id] = level;
  });
  return { access: level, subModules };
}

/**
 * Computes safe default granular module & sub-module permissions for a (tier, department) pair.
 * - Tiers 0–1: EDIT across all operational modules.
 * - Tier 2: EDIT on own department's primary module (or purchasing + portfolio for Technical Office), READ_ONLY on shared portfolio.
 * - Tiers 3–4: Strictly defaults to READ_ONLY on own department + shared portfolio, NONE on unrelated modules.
 */
export function getDefaultModulePermissions(
  tier: AuthorityTier,
  deptCode: string,
  explicitPrimaryModuleKey?: string | null
): ModulePermissionsMap {
  if (tier <= 1) {
    return {
      purchasing: buildModuleEntry('purchasing', 'EDIT'),
      depot: buildModuleEntry('depot', 'EDIT'),
      portfolio: buildModuleEntry('portfolio', 'EDIT'),
      aftersales: buildModuleEntry('aftersales', 'EDIT'),
    };
  }

  const normDept = normalizeDepartmentCode(deptCode);
  const primaryMod = getPrimaryModuleForDepartment(
    normDept,
    explicitPrimaryModuleKey
  );

  const result: ModulePermissionsMap = {
    purchasing: buildModuleEntry('purchasing', 'NONE'),
    depot: buildModuleEntry('depot', 'NONE'),
    portfolio: buildModuleEntry('portfolio', 'READ_ONLY'),
    aftersales: buildModuleEntry('aftersales', 'NONE'),
  };

  if (tier === 2) {
    if (primaryMod) {
      result[primaryMod] = buildModuleEntry(primaryMod, 'EDIT');
    } else if (normDept === 'TECHNICAL_OFFICE') {
      result.purchasing = buildModuleEntry('purchasing', 'EDIT');
      result.portfolio = buildModuleEntry('portfolio', 'EDIT');
    }
    return result;
  }

  // Tiers 3–4 default strictly to READ_ONLY on own department & shared portfolio
  if (primaryMod) {
    result[primaryMod] = buildModuleEntry(primaryMod, 'READ_ONLY');
  } else if (normDept === 'TECHNICAL_OFFICE') {
    result.purchasing = buildModuleEntry('purchasing', 'READ_ONLY');
  }

  return result;
}

/**
 * Resolves effective PermissionLevel ('NONE' | 'READ_ONLY' | 'EDIT') for a user,
 * prioritizing explicit JSONB `module_permissions` with automatic legacy `role` fallback.
 */
export function resolveEffectiveModuleAccess(
  user:
    | {
        role: RoleTier;
        authority_tier?: AuthorityTier | number | null;
        department?: string | null;
        module_permissions?: ModulePermissionsMap | null;
      }
    | RoleTier,
  moduleKey: PermissionModuleKey,
  subModuleKey?: string
): PermissionLevel {
  const role: RoleTier = typeof user === 'string' ? user : user.role;
  const meta = ROLE_METADATA[role];
  const tier =
    typeof user === 'string'
      ? meta?.tier ?? 4
      : ((user.authority_tier ?? meta?.tier ?? 4) as AuthorityTier);

  if (tier <= 1 || role === 'SYSTEM_ADMIN' || role === 'EXECUTIVE') {
    return 'EDIT';
  }

  if (typeof user !== 'string' && user.module_permissions) {
    const entry = user.module_permissions[moduleKey];
    if (entry) {
      if (subModuleKey && entry.subModules && entry.subModules[subModuleKey]) {
        return entry.subModules[subModuleKey];
      }
      if (entry.access) {
        return entry.access;
      }
    }
  }

  // Legacy role fallback
  const dept =
    typeof user === 'string'
      ? meta?.department || 'TECH_OFFICE'
      : user.department || meta?.department || 'TECH_OFFICE';
  const fallbackMap = getDefaultModulePermissions(tier, dept);

  // Preserve historical Tier 3 edit rights when no explicit module_permissions exist
  if (tier === 3) {
    if (role === 'PURCHASING_AGENT' && moduleKey === 'purchasing') return 'EDIT';
    if (role === 'DEPOT_SENIOR_STAFF' && moduleKey === 'depot') {
      return subModuleKey === 'monitoring_reports' ? 'READ_ONLY' : 'EDIT';
    }
    if (role === 'TECH_OFFICE_USER' && moduleKey === 'purchasing') return 'EDIT';
  }

  const entry = fallbackMap[moduleKey];
  if (subModuleKey && entry?.subModules?.[subModuleKey]) {
    return entry.subModules[subModuleKey];
  }
  return entry?.access || 'NONE';
}

/**
 * Validates that a Tier 2 manager only grants 'EDIT' privileges within their own
 * department's primary module (or purchasing/portfolio for Technical Office).
 */
export function validateTier2PermissionGrant(
  actorDeptCode: string,
  actorPrimaryModuleKey: string | null | undefined,
  requestedPermissions: ModulePermissionsMap | null | undefined
): { valid: boolean; forbiddenModules: PermissionModuleKey[] } {
  if (!requestedPermissions) {
    return { valid: true, forbiddenModules: [] };
  }
  const normDept = normalizeDepartmentCode(actorDeptCode);
  const allowedEditModules = new Set<PermissionModuleKey>();
  const primary = getPrimaryModuleForDepartment(normDept, actorPrimaryModuleKey);

  if (primary) {
    allowedEditModules.add(primary);
  } else if (normDept === 'TECHNICAL_OFFICE') {
    allowedEditModules.add('purchasing');
    allowedEditModules.add('portfolio');
  }

  const forbidden: PermissionModuleKey[] = [];
  const keys: PermissionModuleKey[] = [
    'purchasing',
    'depot',
    'portfolio',
    'aftersales',
  ];

  for (const modKey of keys) {
    const entry = requestedPermissions[modKey];
    if (!entry) continue;
    const hasEditOnModule = entry.access === 'EDIT';
    const hasEditOnSub = Object.values(entry.subModules || {}).some(
      (lvl) => lvl === 'EDIT'
    );
    if ((hasEditOnModule || hasEditOnSub) && !allowedEditModules.has(modKey)) {
      forbidden.push(modKey);
    }
  }

  return { valid: forbidden.length === 0, forbiddenModules: forbidden };
}

// =============================================================================
// MILESTONE v3.3.0: PURCHASING APPROVAL GOVERNANCE & CATALOG ENTRY GUARDS
// =============================================================================

/**
 * Parameterized internal review advisory threshold (EUR).
 * Purchasing Managers & Tiers 0–1 can approve all requisition amounts while
 * surfacing a non-blocking "> €15,000 Internal Review" badge above this threshold.
 */
export const PURCHASING_HIGH_VALUE_ADVISORY_EUR = 15000;

/**
 * Checks whether a user/session is authorized to create new purchase requisitions.
 * Tiers 0–3 allowed; Tier 4 read-only accounts strictly blocked.
 */
export function canCreatePurchaseRequisition(
  user:
    | {
        role: RoleTier;
        authority_tier?: AuthorityTier | number | null;
      }
    | RoleTier
): boolean {
  const role: RoleTier = typeof user === 'string' ? user : user.role;
  const meta = ROLE_METADATA[role];
  const tier =
    typeof user === 'string'
      ? meta?.tier ?? 4
      : Number(user.authority_tier ?? meta?.tier ?? 4);
  return tier <= 3;
}

/**
 * Checks whether a user/session can grant final approval or reject purchase requisitions
 * across ALL requisition amounts (including > €15,000):
 * - Tier 0 (SYSTEM_ADMIN)
 * - Tier 1 (EXECUTIVE)
 * - Tier 2 Purchasing Manager (PURCHASING_MANAGER or Tier 2 in PURCHASING department)
 */
export function canApprovePurchaseRequisition(
  user:
    | {
        role: RoleTier;
        authority_tier?: AuthorityTier | number | null;
        department?: string | null;
      }
    | RoleTier
): boolean {
  const role: RoleTier = typeof user === 'string' ? user : user.role;
  const meta = ROLE_METADATA[role];
  const tier =
    typeof user === 'string'
      ? meta?.tier ?? 4
      : Number(user.authority_tier ?? meta?.tier ?? 4);

  if (tier <= 1 || role === 'SYSTEM_ADMIN' || role === 'EXECUTIVE') {
    return true;
  }

  if (role === 'PURCHASING_MANAGER') {
    return true;
  }

  if (tier === 2) {
    const dept =
      typeof user === 'string'
        ? meta?.department
        : user.department || meta?.department;
    return normalizeDepartmentCode(dept) === 'PURCHASING';
  }

  return false;
}

/**
 * Checks whether a user/session can introduce net-new items or update commercial/supplier
 * parameters on central catalog items from the Purchasing intake workflow.
 */
export function canManagePurchasingCatalogParams(
  user:
    | {
        role: RoleTier;
        authority_tier?: AuthorityTier | number | null;
        department?: string | null;
      }
    | RoleTier
): boolean {
  const role: RoleTier = typeof user === 'string' ? user : user.role;
  const meta = ROLE_METADATA[role];
  const tier =
    typeof user === 'string'
      ? meta?.tier ?? 4
      : Number(user.authority_tier ?? meta?.tier ?? 4);

  if (tier <= 1 || role === 'SYSTEM_ADMIN' || role === 'EXECUTIVE') {
    return true;
  }
  if (
    role === 'PURCHASING_MANAGER' ||
    role === 'PURCHASING_AGENT' ||
    role === 'TECH_OFFICE_MANAGER' ||
    role === 'DEPOT_MANAGER'
  ) {
    return true;
  }
  if (tier <= 3) {
    const dept =
      typeof user === 'string'
        ? meta?.department
        : user.department || meta?.department;
    return normalizeDepartmentCode(dept) === 'PURCHASING';
  }
  return false;
}
