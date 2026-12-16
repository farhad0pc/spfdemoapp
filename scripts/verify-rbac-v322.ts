import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type {
  AuthorityTier,
  CorporateUserProfile,
  DepartmentCatalogRecord,
  DepartmentCode,
  DepartmentRoleRecord,
  ModulePermissionsMap,
  PermissionLevel,
  RoleTier,
  TeamRecord,
} from '@/types/requisition';

const TEST_PREFIX = '__rbac_test_v322_';
const TEST_CODE_PREFIX = '__RBAC_TEST_V322_';

interface SuiteResult {
  suite: string;
  name: string;
  passed: boolean;
  checks: number;
  durationMs: number;
  details: string;
}

interface CookieRecord {
  name: string;
  value: string;
  options?: CookieOptions;
}

interface SyntheticPersona {
  label: string;
  email: string;
  password: string;
  authUserId: string;
  corporateUserId: string;
  role: RoleTier;
  department: DepartmentCode;
  departmentId: string | null;
  authorityTier: AuthorityTier;
  cookies: Map<string, string>;
}

interface DepartmentsGetResponse {
  departments: DepartmentCatalogRecord[];
  departmentRoles: DepartmentRoleRecord[];
}

interface DepartmentsPostResponse {
  success?: boolean;
  error?: string;
  department?: DepartmentCatalogRecord;
  departmentRole?: DepartmentRoleRecord;
  team?: TeamRecord;
}

interface UsersGetResponse {
  users: CorporateUserProfile[];
  departments: DepartmentCatalogRecord[];
  departmentRoles: DepartmentRoleRecord[];
  teams: TeamRecord[];
  error?: string;
}

interface UsersPatchResponse {
  success?: boolean;
  code?: string;
  error?: string;
  user?: CorporateUserProfile;
}

interface InvitePostResponse {
  success?: boolean;
  invitation_id?: string;
  auth_user_id?: string;
  invite_url?: string;
  error?: string;
}

interface AcceptInvitePostResponse {
  success?: boolean;
  authenticated?: boolean;
  email?: string;
  role?: RoleTier;
  error?: string;
}

function loadEnvLocalAndDisableSmtp(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceKey: string;
} {
  const envPath = path.join(process.cwd(), '.env.local');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }

  // Strictly guarantee ZERO real outbound SMTP emails during testing
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/+$/, '');
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY in environment.'
    );
  }

  return { supabaseUrl, supabaseAnonKey, supabaseServiceKey };
}

function makeMatrix(levels: {
  purchasing: PermissionLevel;
  depot: PermissionLevel;
  portfolio: PermissionLevel;
  aftersales: PermissionLevel;
}): ModulePermissionsMap {
  return {
    purchasing: {
      access: levels.purchasing,
      subModules: {
        requisitions: levels.purchasing,
        procurement_orders: levels.purchasing,
        technical_intake: levels.purchasing,
      },
    },
    depot: {
      access: levels.depot,
      subModules: {
        catalog_management: levels.depot,
        stock_movements: levels.depot,
        site_handover: levels.depot,
        monitoring_reports: levels.depot,
      },
    },
    portfolio: {
      access: levels.portfolio,
      subModules: {
        portfolio_explorer: levels.portfolio,
        building_metadata: levels.portfolio,
        project_analytics: levels.portfolio,
      },
    },
    aftersales: {
      access: levels.aftersales,
      subModules: {
        warranty_claims: levels.aftersales,
        handover_punchlist: levels.aftersales,
        service_tickets: levels.aftersales,
      },
    },
  };
}

function buildAuthedNextRequest(
  pathWithQuery: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  cookiesMap?: Map<string, string>,
  body?: unknown
): NextRequest {
  const url = new URL(pathWithQuery, 'http://localhost:3000');
  const headers = new Headers();
  if (cookiesMap && cookiesMap.size > 0) {
    const cookieHeader = Array.from(cookiesMap.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    headers.set('cookie', cookieHeader);
  }
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const { supabaseUrl, supabaseAnonKey } = loadEnvLocalAndDisableSmtp();

  // Dynamic imports AFTER env load & SMTP key removal
  const [
    { supabaseAdmin },
    rbacMod,
    departmentsRoute,
    usersRoute,
    inviteRoute,
    acceptInviteRoute,
    depotCatalogRoute,
    depotMediaRoute,
    portfolioRoute,
    portfolioBuildingsRoute,
    requisitionRoute,
  ] = await Promise.all([
    import('@/lib/supabaseAdmin'),
    import('@/lib/rbac'),
    import('@/app/api/system/departments/route'),
    import('@/app/api/users/route'),
    import('@/app/api/auth/invite/route'),
    import('@/app/api/auth/accept-invite/route'),
    import('@/app/api/depot/catalog/route'),
    import('@/app/api/depot/media/route'),
    import('@/app/api/portfolio/route'),
    import('@/app/api/portfolio/buildings/route'),
    import('@/app/api/requisition/route'),
  ]);

  const runId = crypto.randomBytes(4).toString('hex');
  const trackedAuthUserIds = new Set<string>();
  const trackedCorpUserIds = new Set<string>();
  const trackedDeptIds = new Set<string>();
  const trackedDeptCodes = new Set<string>();
  const trackedDeptRoleIds = new Set<string>();
  const trackedTeamIds = new Set<string>();
  const trackedRequisitionTicketIds = new Set<string>();
  const suiteResults: SuiteResult[] = [];

  async function runSuite(
    suite: string,
    name: string,
    fn: () => Promise<{ checks: number; details: string }>
  ): Promise<void> {
    const start = Date.now();
    try {
      const outcome = await fn();
      suiteResults.push({
        suite,
        name,
        passed: true,
        checks: outcome.checks,
        durationMs: Date.now() - start,
        details: outcome.details,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      suiteResults.push({
        suite,
        name,
        passed: false,
        checks: 0,
        durationMs: Date.now() - start,
        details: message,
      });
      throw err;
    }
  }

  async function signInSsrCookies(
    email: string,
    password: string
  ): Promise<Map<string, string>> {
    const cookieJar = new Map<string, string>();
    const ssrClient = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return Array.from(cookieJar.entries()).map(([name, value]) => ({
            name,
            value,
          }));
        },
        setAll(cookiesToSet: CookieRecord[]) {
          for (const entry of cookiesToSet) {
            if (entry.value === '' || entry.options?.maxAge === 0) {
              cookieJar.delete(entry.name);
            } else {
              cookieJar.set(entry.name, entry.value);
            }
          }
        },
      },
    });

    const { error } = await ssrClient.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      throw new Error(`Failed signInWithPassword for ${email}: ${error.message}`);
    }
    cookieJar.set(
      'caesar_session_started_at',
      String(Math.floor(Date.now() / 1000))
    );
    return cookieJar;
  }

  async function createSyntheticPersona(params: {
    label: string;
    role: RoleTier;
    department: DepartmentCode;
    departmentId: string | null;
    authorityTier: AuthorityTier;
    modulePermissions?: ModulePermissionsMap | null;
  }): Promise<SyntheticPersona> {
    const email = `${TEST_PREFIX}${params.label}_${runId}@test.caesar.local`;
    const password = `TestPass!v322#${runId}`;

    const { data: createdAuth, error: authErr } =
      await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: `${TEST_PREFIX}${params.label}`,
          role: params.role,
          department: params.department,
          authority_tier: params.authorityTier,
        },
      });
    if (authErr || !createdAuth.user) {
      throw new Error(
        `Failed to create synthetic auth user ${email}: ${authErr?.message || 'unknown'}`
      );
    }
    const authUserId = createdAuth.user.id;
    trackedAuthUserIds.add(authUserId);

    const { data: corpRow, error: corpErr } = await supabaseAdmin
      .from('corporate_users')
      .insert([
        {
          auth_user_id: authUserId,
          email,
          full_name: `${TEST_PREFIX}${params.label}`,
          role: params.role,
          department: params.department,
          department_id: params.departmentId,
          authority_tier: params.authorityTier,
          role_title: `${TEST_PREFIX}role_${params.label}`,
          job_title: `${TEST_PREFIX}role_${params.label}`,
          module_permissions: params.modulePermissions ?? null,
          account_status: 'ACTIVE',
          operational_status: 'ACTIVE',
          is_protected_root: false,
        },
      ])
      .select('id')
      .single();

    if (corpErr || !corpRow) {
      throw new Error(
        `Failed to insert synthetic corporate_users ${email}: ${corpErr?.message || 'unknown'}`
      );
    }
    const corporateUserId = String(corpRow.id);
    trackedCorpUserIds.add(corporateUserId);

    const cookies = await signInSsrCookies(email, password);
    return {
      label: params.label,
      email,
      password,
      authUserId,
      corporateUserId,
      role: params.role,
      department: params.department,
      departmentId: params.departmentId,
      authorityTier: params.authorityTier,
      cookies,
    };
  }

  let canonicalDepts: DepartmentCatalogRecord[] = [];
  let allRoles: DepartmentRoleRecord[] = [];
  let syntheticTier0: SyntheticPersona;
  let syntheticTier1: SyntheticPersona;
  let syntheticTier2Depot: SyntheticPersona;
  let syntheticTier3DepotEdit: SyntheticPersona;
  let syntheticTier3PurchasingReadOnly: SyntheticPersona;
  let syntheticTier4Depot: SyntheticPersona;
  let suite1TargetCorpId = '';
  let suite1TargetAuthId = '';

  try {
    // Resolve existing canonical departments & roles read-only
    const { data: rawDeptsInit, error: deptsInitErr } = await supabaseAdmin
      .from('departments')
      .select('*')
      .eq('is_active', true);
    if (deptsInitErr || !rawDeptsInit) {
      throw new Error(`Cannot read departments: ${deptsInitErr?.message}`);
    }

    const { data: rawRolesInit } = await supabaseAdmin
      .from('department_roles')
      .select('*')
      .eq('is_active', true);

    canonicalDepts = rbacMod.normalizeCanonicalDepartments(
      rawDeptsInit as DepartmentCatalogRecord[],
      [],
      false
    );
    allRoles = (rawRolesInit || []) as DepartmentRoleRecord[];

    const rawExecDept =
      canonicalDepts.find((d) => d.code === 'EXECUTIVE') || null;
    const rawDepotDept =
      canonicalDepts.find((d) => d.code === 'DEPOT') || null;
    const rawPurchasingDept =
      canonicalDepts.find((d) => d.code === 'PURCHASING') || null;

    if (!rawExecDept || !rawDepotDept || !rawPurchasingDept) {
      throw new Error(
        'Canonical EXECUTIVE, DEPOT, and PURCHASING departments must exist.'
      );
    }

    const execDept: DepartmentCatalogRecord = rawExecDept;
    const depotDept: DepartmentCatalogRecord = rawDepotDept;
    const purchasingDept: DepartmentCatalogRecord = rawPurchasingDept;

    // Provision isolated synthetic test personas across Tiers 0, 1, 2, 3, 4
    syntheticTier0 = await createSyntheticPersona({
      label: 't0_dev',
      role: 'SYSTEM_ADMIN',
      department: 'SYSTEM',
      departmentId: null,
      authorityTier: 0,
      modulePermissions: rbacMod.getDefaultModulePermissions(0, 'SYSTEM'),
    });

    syntheticTier1 = await createSyntheticPersona({
      label: 't1_exec',
      role: 'EXECUTIVE',
      department: 'EXECUTIVE',
      departmentId: execDept.id,
      authorityTier: 1,
      modulePermissions: rbacMod.getDefaultModulePermissions(1, 'EXECUTIVE'),
    });

    syntheticTier2Depot = await createSyntheticPersona({
      label: 't2_depot_mgr',
      role: 'DEPOT_MANAGER',
      department: 'DEPOT',
      departmentId: depotDept.id,
      authorityTier: 2,
      modulePermissions: rbacMod.getDefaultModulePermissions(
        2,
        'DEPOT',
        depotDept.primary_module_key
      ),
    });

    syntheticTier3DepotEdit = await createSyntheticPersona({
      label: 't3_depot_edit',
      role: 'DEPOT_SENIOR_STAFF',
      department: 'DEPOT',
      departmentId: depotDept.id,
      authorityTier: 3,
      modulePermissions: makeMatrix({
        purchasing: 'NONE',
        depot: 'EDIT',
        portfolio: 'EDIT',
        aftersales: 'NONE',
      }),
    });

    syntheticTier3PurchasingReadOnly = await createSyntheticPersona({
      label: 't3_purch_ro',
      role: 'PURCHASING_AGENT',
      department: 'PURCHASING',
      departmentId: purchasingDept.id,
      authorityTier: 3,
      modulePermissions: makeMatrix({
        purchasing: 'READ_ONLY',
        depot: 'NONE',
        portfolio: 'READ_ONLY',
        aftersales: 'NONE',
      }),
    });

    syntheticTier4Depot = await createSyntheticPersona({
      label: 't4_depot_ro',
      role: 'DEPOT_JUNIOR_STAFF',
      department: 'DEPOT',
      departmentId: depotDept.id,
      authorityTier: 4,
      modulePermissions: makeMatrix({
        purchasing: 'NONE',
        depot: 'READ_ONLY',
        portfolio: 'READ_ONLY',
        aftersales: 'NONE',
      }),
    });

    // =========================================================================
    // SUITE 1 — Developer (Tier 0) Authority & Elevation
    // =========================================================================
    await runSuite(
      'Suite 1',
      'Developer (Tier 0) Authority & Elevation',
      async () => {
        let checks = 0;

        // 1. Deduplicated canonical departments check
        const getDeptsRes = await departmentsRoute.GET(
          buildAuthedNextRequest(
            '/api/system/departments',
            'GET',
            syntheticTier0.cookies
          )
        );
        assert.equal(getDeptsRes.status, 200);
        const deptsBody = await readJson<DepartmentsGetResponse>(getDeptsRes);
        const returnedCodes = new Set(
          deptsBody.departments.map((d) => d.code.toUpperCase())
        );
        assert.equal(
          returnedCodes.has('DEPOT_STORAGE'),
          false,
          'DEPOT_STORAGE must be excluded from canonical overview'
        );
        assert.equal(
          returnedCodes.has('TECH_OFFICE'),
          false,
          'TECH_OFFICE must be excluded from canonical overview'
        );
        assert.equal(
          returnedCodes.has('SYSTEM'),
          false,
          'SYSTEM must be excluded from canonical overview'
        );
        for (const requiredCode of [
          'EXECUTIVE',
          'PURCHASING',
          'DEPOT',
          'AFTERSALES',
          'TECHNICAL_OFFICE',
        ]) {
          assert.equal(
            returnedCodes.has(requiredCode),
            true,
            `Missing canonical department ${requiredCode}`
          );
        }
        checks += 2;

        // 2. Tier 0 creates synthetic department & sub-team
        const synDeptCode = `${TEST_CODE_PREFIX}DEPT_${runId.toUpperCase()}`;
        trackedDeptCodes.add(synDeptCode);
        const createDeptRes = await departmentsRoute.POST(
          buildAuthedNextRequest(
            '/api/system/departments',
            'POST',
            syntheticTier0.cookies,
            {
              entity: 'department',
              code: synDeptCode,
              name_en: `${TEST_PREFIX}Dept_${runId}`,
              name_tr: `${TEST_PREFIX}Birim_${runId}`,
              primary_module_key: 'depot',
              sort_order: 999,
            }
          )
        );
        assert.equal(createDeptRes.status, 200);
        const createDeptJson =
          await readJson<DepartmentsPostResponse>(createDeptRes);
        assert(createDeptJson.department?.id);
        trackedDeptIds.add(createDeptJson.department.id);

        const teamName = `${TEST_PREFIX}team_${runId}`;
        const createTeamRes = await departmentsRoute.POST(
          buildAuthedNextRequest(
            '/api/system/departments',
            'POST',
            syntheticTier0.cookies,
            {
              entity: 'team',
              name: teamName,
              department: 'DEPOT',
              description: 'Synthetic RBAC regression unit',
            }
          )
        );
        assert.equal(createTeamRes.status, 200);
        const createTeamJson =
          await readJson<DepartmentsPostResponse>(createTeamRes);
        assert(createTeamJson.team?.id);
        trackedTeamIds.add(createTeamJson.team.id);
        checks += 2;

        // 3. Tier 0 invites synthetic user at Tier 3, then promotes to Tier 1 Executive Board Director
        const promoEmail = `${TEST_PREFIX}promo_${runId}@test.caesar.local`;
        const inviteRes = await inviteRoute.POST(
          buildAuthedNextRequest(
            '/api/auth/invite',
            'POST',
            syntheticTier0.cookies,
            {
              email: promoEmail,
              full_name: `${TEST_PREFIX}Promo User`,
              target_tier: 3,
              department_id: depotDept.id,
              team_id: createTeamJson.team.id,
              role_title: 'Test Promotion Candidate',
            }
          )
        );
        assert.equal(inviteRes.status, 200);
        const inviteJson = await readJson<InvitePostResponse>(inviteRes);
        assert.equal(inviteJson.success, true);
        if (inviteJson.auth_user_id) {
          suite1TargetAuthId = inviteJson.auth_user_id;
          trackedAuthUserIds.add(inviteJson.auth_user_id);
        }

        const { data: invitedCorp } = await supabaseAdmin
          .from('corporate_users')
          .select('id')
          .eq('email', promoEmail)
          .single();
        assert(invitedCorp?.id);
        suite1TargetCorpId = String(invitedCorp.id);
        trackedCorpUserIds.add(suite1TargetCorpId);

        const execBoardRole = allRoles.find(
          (r) => r.department_id === execDept.id && r.default_tier === 1
        );
        const execMatrix = makeMatrix({
          purchasing: 'EDIT',
          depot: 'EDIT',
          portfolio: 'EDIT',
          aftersales: 'EDIT',
        });

        const promoteRes = await usersRoute.PATCH(
          buildAuthedNextRequest(
            '/api/users',
            'PATCH',
            syntheticTier0.cookies,
            {
              user_id: suite1TargetCorpId,
              authority_tier: 1,
              department_id: execDept.id,
              department_role_id: execBoardRole?.id || null,
              role_title: execBoardRole?.name_en || 'Executive Board Director',
              module_permissions: execMatrix,
            }
          )
        );
        assert.equal(promoteRes.status, 200);
        const promoteJson = await readJson<UsersPatchResponse>(promoteRes);
        assert.equal(promoteJson.user?.authority_tier, 1);
        assert.equal(promoteJson.user?.role, 'EXECUTIVE');
        assert.deepEqual(promoteJson.user?.module_permissions, execMatrix);

        const { data: persistedPromo } = await supabaseAdmin
          .from('corporate_users')
          .select('authority_tier, role, department_id, module_permissions')
          .eq('id', suite1TargetCorpId)
          .single();
        assert.equal(persistedPromo?.authority_tier, 1);
        assert.equal(persistedPromo?.department_id, execDept.id);
        assert.deepEqual(persistedPromo?.module_permissions, execMatrix);
        checks += 3;

        return {
          checks,
          details:
            '5 canonical departments verified; synthetic dept & team created; Tier 3 -> Tier 1 elevation persisted without clamping',
        };
      }
    );

    // =========================================================================
    // SUITE 2 — Strict Below-Caller Tier Hierarchy
    // =========================================================================
    await runSuite(
      'Suite 2',
      'Strict Below-Caller Tier Hierarchy (callerTier < targetTier)',
      async () => {
        let checks = 0;

        // Unit helper assertions
        assert.deepEqual(rbacMod.getAssignableTiersForCaller(0), [1, 2, 3, 4]);
        assert.deepEqual(rbacMod.getAssignableTiersForCaller(1), [2, 3, 4]);
        assert.deepEqual(rbacMod.getAssignableTiersForCaller(2), [3, 4]);
        assert.deepEqual(rbacMod.getAssignableTiersForCaller(3), []);
        assert.deepEqual(rbacMod.getAssignableTiersForCaller(4), []);
        checks += 5;

        // Tier 1 blocked from inviting Tier 1 or Tier 0
        for (const forbiddenTier of [0, 1] as AuthorityTier[]) {
          const res = await inviteRoute.POST(
            buildAuthedNextRequest(
              '/api/auth/invite',
              'POST',
              syntheticTier1.cookies,
              {
                email: `${TEST_PREFIX}t1_bad_${forbiddenTier}_${runId}@test.caesar.local`,
                full_name: 'Blocked Peer Invite',
                target_tier: forbiddenTier,
                department_id: execDept.id,
              }
            )
          );
          assert.equal(
            res.status,
            403,
            `Tier 1 inviting Tier ${forbiddenTier} must return 403`
          );
        }
        checks += 2;

        // Tier 1 blocked from editing or suspending Tier 1 peer (suite1TargetCorpId) and Tier 0
        for (const targetId of [suite1TargetCorpId, syntheticTier0.corporateUserId]) {
          const editPeerRes = await usersRoute.PATCH(
            buildAuthedNextRequest(
              '/api/users',
              'PATCH',
              syntheticTier1.cookies,
              {
                user_id: targetId,
                authority_tier: 2,
              }
            )
          );
          assert.equal(editPeerRes.status, 403);

          const suspendPeerRes = await usersRoute.PATCH(
            buildAuthedNextRequest(
              '/api/users',
              'PATCH',
              syntheticTier1.cookies,
              {
                user_id: targetId,
                new_status: 'SUSPENDED',
              }
            )
          );
          assert.equal(suspendPeerRes.status, 403);
        }
        checks += 4;

        // Tier 2 blocked from inviting Tier 2, Tier 1, or Tier 0
        for (const forbiddenTier of [0, 1, 2] as AuthorityTier[]) {
          const res = await inviteRoute.POST(
            buildAuthedNextRequest(
              '/api/auth/invite',
              'POST',
              syntheticTier2Depot.cookies,
              {
                email: `${TEST_PREFIX}t2_bad_${forbiddenTier}_${runId}@test.caesar.local`,
                full_name: 'Blocked T2 Invite',
                target_tier: forbiddenTier,
                department_id: depotDept.id,
              }
            )
          );
          assert.equal(res.status, 403);
        }

        // Tier 2 blocked from editing Tier 1 or Tier 0 or another Tier 2
        for (const targetId of [
          syntheticTier1.corporateUserId,
          syntheticTier0.corporateUserId,
        ]) {
          const editRes = await usersRoute.PATCH(
            buildAuthedNextRequest(
              '/api/users',
              'PATCH',
              syntheticTier2Depot.cookies,
              {
                user_id: targetId,
                authority_tier: 3,
              }
            )
          );
          assert.equal(editRes.status, 403);
        }
        checks += 5;

        return {
          checks,
          details:
            'getAssignableTiersForCaller + Tier 1 peer/root lockout + Tier 2 upper/peer lockout all returned 403',
        };
      }
    );

    // =========================================================================
    // SUITE 3 — Self-Modification Lockout & Root Protection
    // =========================================================================
    await runSuite(
      'Suite 3',
      'Self-Modification Lockout & Tier 0 Developer Barrier',
      async () => {
        let checks = 0;

        for (const persona of [
          syntheticTier0,
          syntheticTier1,
          syntheticTier2Depot,
        ]) {
          // Tier self-mutation
          const selfTierRes = await usersRoute.PATCH(
            buildAuthedNextRequest('/api/users', 'PATCH', persona.cookies, {
              user_id: persona.corporateUserId,
              authority_tier: 4,
            })
          );
          assert.equal(selfTierRes.status, 403);
          const selfTierJson = await readJson<UsersPatchResponse>(selfTierRes);
          assert.equal(selfTierJson.code, 'SELF_MODIFICATION_FORBIDDEN');

          // Permission self-mutation
          const selfPermRes = await usersRoute.PATCH(
            buildAuthedNextRequest('/api/users', 'PATCH', persona.cookies, {
              user_id: persona.corporateUserId,
              module_permissions: makeMatrix({
                purchasing: 'EDIT',
                depot: 'EDIT',
                portfolio: 'EDIT',
                aftersales: 'EDIT',
              }),
            })
          );
          assert.equal(selfPermRes.status, 403);
          const selfPermJson = await readJson<UsersPatchResponse>(selfPermRes);
          assert.equal(selfPermJson.code, 'SELF_MODIFICATION_FORBIDDEN');

          // Status self-mutation
          const selfStatusRes = await usersRoute.PATCH(
            buildAuthedNextRequest('/api/users', 'PATCH', persona.cookies, {
              user_id: persona.corporateUserId,
              new_status: 'SUSPENDED',
            })
          );
          assert.equal(selfStatusRes.status, 403);
          const selfStatusJson =
            await readJson<UsersPatchResponse>(selfStatusRes);
          assert.equal(selfStatusJson.code, 'SELF_MODIFICATION_FORBIDDEN');
          checks += 3;
        }

        // Protected real root lookup (read-only) — verify Tier 1 & Tier 2 get 403
        const { data: realRoot } = await supabaseAdmin
          .from('corporate_users')
          .select('id')
          .eq('is_protected_root', true)
          .limit(1)
          .maybeSingle();
        if (realRoot?.id) {
          for (const persona of [syntheticTier1, syntheticTier2Depot]) {
            const rootAttempt = await usersRoute.PATCH(
              buildAuthedNextRequest('/api/users', 'PATCH', persona.cookies, {
                user_id: String(realRoot.id),
                full_name: 'Should Fail 403',
              })
            );
            assert.equal(rootAttempt.status, 403);
          }
          checks += 2;
        }

        // Tier 1 & Tier 2 blocked on POST/PATCH/DELETE /api/system/departments
        for (const persona of [syntheticTier1, syntheticTier2Depot]) {
          const postDept = await departmentsRoute.POST(
            buildAuthedNextRequest(
              '/api/system/departments',
              'POST',
              persona.cookies,
              {
                entity: 'department',
                code: `${TEST_CODE_PREFIX}UNAUTH_${runId}`,
                name_en: 'Blocked Dept',
                name_tr: 'Engelli Birim',
              }
            )
          );
          assert.equal(postDept.status, 403);

          const patchDept = await departmentsRoute.PATCH(
            buildAuthedNextRequest(
              '/api/system/departments',
              'PATCH',
              persona.cookies,
              {
                entity: 'department',
                id: depotDept.id,
                name_en: 'Should Fail',
              }
            )
          );
          assert.equal(patchDept.status, 403);

          const delDept = await departmentsRoute.DELETE(
            buildAuthedNextRequest(
              '/api/system/departments',
              'DELETE',
              persona.cookies,
              {
                entity: 'department',
                id: depotDept.id,
              }
            )
          );
          assert.equal(delDept.status, 403);
          checks += 3;
        }

        return {
          checks,
          details:
            'Tier 0/1/2 self-mutations blocked with SELF_MODIFICATION_FORBIDDEN; /api/system/departments locked to Tier 0',
        };
      }
    );

    // =========================================================================
    // SUITE 4 — Department Head (Tier 2) Scoping & Own-Module EDIT Cap
    // =========================================================================
    await runSuite(
      'Suite 4',
      'Department Head (Tier 2) Scoping & Own-Module EDIT Cap',
      async () => {
        let checks = 0;

        // GET /api/users for Tier 2 Depot Overseer returns strictly Tiers 3-4 inside DEPOT
        const t2GetRes = await usersRoute.GET(
          buildAuthedNextRequest(
            '/api/users',
            'GET',
            syntheticTier2Depot.cookies
          )
        );
        assert.equal(t2GetRes.status, 200);
        const t2GetJson = await readJson<UsersGetResponse>(t2GetRes);
        assert(
          t2GetJson.users.length >= 2,
          'Tier 2 Depot should see synthetic Depot Tier 3 & Tier 4 users'
        );
        for (const u of t2GetJson.users) {
          assert(
            (u.authority_tier ?? 4) >= 3,
            `Tier 2 saw upper/peer tier ${u.authority_tier} (${u.email})`
          );
          const sameDept: boolean =
            u.department_id === depotDept.id ||
            rbacMod.areDepartmentsEquivalent(u.department, 'DEPOT');
          assert.equal(
            sameDept,
            true,
            `Tier 2 saw foreign-department user ${u.email} (${u.department})`
          );
        }
        assert.equal(
          t2GetJson.users.some(
            (u) => u.id === syntheticTier3PurchasingReadOnly.corporateUserId
          ),
          false,
          'Tier 2 Depot must NOT see Purchasing users'
        );
        checks += 3;

        // Tier 2 blocked inviting into foreign department
        const foreignInviteRes = await inviteRoute.POST(
          buildAuthedNextRequest(
            '/api/auth/invite',
            'POST',
            syntheticTier2Depot.cookies,
            {
              email: `${TEST_PREFIX}t2_foreign_${runId}@test.caesar.local`,
              full_name: 'Foreign Dept Invite',
              target_tier: 3,
              department_id: purchasingDept.id,
            }
          )
        );
        assert.equal(foreignInviteRes.status, 403);
        checks += 1;

        // Tier 2 blocked granting EDIT on purchasing or aftersales
        const badEditGrantRes = await inviteRoute.POST(
          buildAuthedNextRequest(
            '/api/auth/invite',
            'POST',
            syntheticTier2Depot.cookies,
            {
              email: `${TEST_PREFIX}t2_crossedit_${runId}@test.caesar.local`,
              full_name: 'Cross Module Edit',
              target_tier: 3,
              department_id: depotDept.id,
              module_permissions: makeMatrix({
                purchasing: 'EDIT',
                depot: 'EDIT',
                portfolio: 'READ_ONLY',
                aftersales: 'EDIT',
              }),
            }
          )
        );
        assert.equal(badEditGrantRes.status, 403);
        checks += 1;

        // Tier 2 allowed granting EDIT strictly on depot sub-modules
        const goodDepotGrantRes = await usersRoute.PATCH(
          buildAuthedNextRequest(
            '/api/users',
            'PATCH',
            syntheticTier2Depot.cookies,
            {
              user_id: syntheticTier3DepotEdit.corporateUserId,
              module_permissions: makeMatrix({
                purchasing: 'NONE',
                depot: 'EDIT',
                portfolio: 'READ_ONLY',
                aftersales: 'NONE',
              }),
            }
          )
        );
        assert.equal(goodDepotGrantRes.status, 200);
        checks += 1;

        return {
          checks,
          details:
            'Tier 2 roster strictly scoped to Depot Tiers 3–4; cross-dept & cross-module EDIT rejected (403); own-module EDIT persisted (200)',
        };
      }
    );

    // =========================================================================
    // SUITE 5 — Invitation Hydration & Granular Read/Write Enforcement
    // =========================================================================
    await runSuite(
      'Suite 5',
      'Invitation Hydration & Granular Read/Write Enforcement',
      async () => {
        let checks = 0;

        // Ensure a synthetic team exists for team_id & user_team_memberships check
        const teamRes = await departmentsRoute.POST(
          buildAuthedNextRequest(
            '/api/system/departments',
            'POST',
            syntheticTier1.cookies,
            {
              entity: 'team',
              name: `${TEST_PREFIX}suite5_unit_${runId}`,
              department: 'DEPOT',
            }
          )
        );
        assert.equal(teamRes.status, 200);
        const teamJson = await readJson<DepartmentsPostResponse>(teamRes);
        const suite5TeamId = teamJson.team?.id || '';
        assert(suite5TeamId);
        trackedTeamIds.add(suite5TeamId);

        const depotSeniorRole = allRoles.find(
          (r) => r.department_id === depotDept.id && r.default_tier === 3
        );
        const suite5Perms = makeMatrix({
          purchasing: 'NONE',
          depot: 'EDIT',
          portfolio: 'READ_ONLY',
          aftersales: 'NONE',
        });
        const customTitle = `${TEST_PREFIX}Lead_Inspector_${runId}`;
        const suite5Email = `${TEST_PREFIX}hydrated_${runId}@test.caesar.local`;
        const suite5Password = `Hydrate!v322#${runId}`;

        // Invite via Tier 2 Depot Overseer
        const invRes = await inviteRoute.POST(
          buildAuthedNextRequest(
            '/api/auth/invite',
            'POST',
            syntheticTier2Depot.cookies,
            {
              email: suite5Email,
              full_name: `${TEST_PREFIX}Hydrated User`,
              target_tier: 3,
              department_id: depotDept.id,
              department_role_id: depotSeniorRole?.id || null,
              team_id: suite5TeamId,
              role_title: customTitle,
              module_permissions: suite5Perms,
            }
          )
        );
        assert.equal(invRes.status, 200);
        const invJson = await readJson<InvitePostResponse>(invRes);
        assert(invJson.invite_url);
        if (invJson.auth_user_id) {
          trackedAuthUserIds.add(invJson.auth_user_id);
        }

        const parsedInviteUrl = new URL(invJson.invite_url);
        const rawInviteToken = parsedInviteUrl.searchParams.get('token') || '';
        assert(rawInviteToken.length > 16);

        // Activate via POST /api/auth/accept-invite
        const acceptRes = await acceptInviteRoute.POST(
          buildAuthedNextRequest('/api/auth/accept-invite', 'POST', undefined, {
            token: rawInviteToken,
            password: suite5Password,
          })
        );
        assert.equal(acceptRes.status, 200);
        const acceptJson =
          await readJson<AcceptInvitePostResponse>(acceptRes);
        assert.equal(acceptJson.success, true);

        const { data: activatedRow } = await supabaseAdmin
          .from('corporate_users')
          .select('*')
          .eq('email', suite5Email)
          .single();
        assert(activatedRow?.id);
        const activatedId = String(activatedRow.id);
        trackedCorpUserIds.add(activatedId);
        if (activatedRow.auth_user_id) {
          trackedAuthUserIds.add(String(activatedRow.auth_user_id));
        }

        assert.equal(activatedRow.account_status, 'ACTIVE');
        assert.equal(activatedRow.department_id, depotDept.id);
        assert.equal(
          activatedRow.department_role_id,
          depotSeniorRole?.id || null
        );
        assert.equal(activatedRow.team_id, suite5TeamId);
        assert.equal(activatedRow.role_title, customTitle);
        assert.deepEqual(activatedRow.module_permissions, suite5Perms);
        checks += 3;

        // Sync team membership via PATCH /api/users and verify user_team_memberships row
        const patchTeamRes = await usersRoute.PATCH(
          buildAuthedNextRequest(
            '/api/users',
            'PATCH',
            syntheticTier2Depot.cookies,
            {
              user_id: activatedId,
              team_id: suite5TeamId,
            }
          )
        );
        assert.equal(patchTeamRes.status, 200);

        const { data: membershipRows } = await supabaseAdmin
          .from('user_team_memberships')
          .select('*')
          .eq('user_id', activatedId)
          .eq('team_id', suite5TeamId);
        assert(
          membershipRows && membershipRows.length >= 1,
          'user_team_memberships row must be persisted'
        );
        checks += 2;

        // Verify resolveEffectiveModuleAccess READ_ONLY vs EDIT per sub-module
        assert.equal(
          rbacMod.resolveEffectiveModuleAccess(
            {
              role: 'DEPOT_SENIOR_STAFF',
              authority_tier: 3,
              module_permissions: suite5Perms,
            },
            'depot',
            'stock_movements'
          ),
          'EDIT'
        );
        assert.equal(
          rbacMod.resolveEffectiveModuleAccess(
            {
              role: 'DEPOT_SENIOR_STAFF',
              authority_tier: 3,
              module_permissions: suite5Perms,
            },
            'portfolio',
            'building_metadata'
          ),
          'READ_ONLY'
        );
        assert.equal(
          rbacMod.resolveEffectiveModuleAccess(
            {
              role: 'DEPOT_SENIOR_STAFF',
              authority_tier: 3,
              module_permissions: suite5Perms,
            },
            'purchasing',
            'requisitions'
          ),
          'NONE'
        );
        checks += 3;

        // Verify live operational endpoint GET vs WRITE gating (Tier 4 READ_ONLY vs Tier 3 EDIT)
        const portGetT4 = await portfolioRoute.GET(
          buildAuthedNextRequest(
            '/api/portfolio',
            'GET',
            syntheticTier4Depot.cookies
          )
        );
        assert.equal(portGetT4.status, 200);
        const portJson = await readJson<{
          buildings?: Array<{ building_id: string }>;
        }>(portGetT4);
        const firstBuildingId = portJson.buildings?.[0]?.building_id;
        assert(firstBuildingId);

        const depotMediaGetT4 = await depotMediaRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/media?catalog_item_id=${crypto.randomUUID()}`,
            'GET',
            syntheticTier4Depot.cookies
          )
        );
        assert.equal(depotMediaGetT4.status, 200);

        // Tier 4 WRITE denials (403)
        const portPatchT4 = await portfolioBuildingsRoute.PATCH(
          buildAuthedNextRequest(
            '/api/portfolio/buildings',
            'PATCH',
            syntheticTier4Depot.cookies,
            { building_id: firstBuildingId }
          )
        );
        assert.equal(portPatchT4.status, 403);

        const depotPostT4 = await depotCatalogRoute.POST(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'POST',
            syntheticTier4Depot.cookies,
            {
              item_name_tr: `${TEST_PREFIX}should_fail`,
              category: 'Genel',
            }
          )
        );
        assert.equal(depotPostT4.status, 403);

        const reqPostT4 = await requisitionRoute.POST(
          buildAuthedNextRequest(
            '/api/requisition',
            'POST',
            syntheticTier4Depot.cookies,
            {
              block_id: 'b_zeno',
              material_id: 'mat_concrete_c30',
              requested_quantity: 10,
              estimated_total_eur: 500,
              status: 'APPROVED',
            }
          )
        );
        assert.equal(reqPostT4.status, 403);
        checks += 5;

        // Tier 3 authorized WRITE / validation pass (zero 403s)
        const portPatchT3 = await portfolioBuildingsRoute.PATCH(
          buildAuthedNextRequest(
            '/api/portfolio/buildings',
            'PATCH',
            syntheticTier3DepotEdit.cookies,
            { building_id: firstBuildingId }
          )
        );
        assert.equal(portPatchT3.status, 200);

        // Missing required fields intentionally returns 400 after RBAC clearance (proves not 403)
        const depotPostT3Check = await depotCatalogRoute.POST(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'POST',
            syntheticTier3DepotEdit.cookies,
            {
              item_name_tr: '',
              category: '',
            }
          )
        );
        assert.equal(depotPostT3Check.status, 400);

        // Requisition POST clears RBAC for Tier 3 (201 created or 400 schema validation post-RBAC; never 401/403)
        const testTicketId = crypto.randomUUID();
        trackedRequisitionTicketIds.add(testTicketId);
        const reqPostT3 = await requisitionRoute.POST(
          buildAuthedNextRequest(
            '/api/requisition',
            'POST',
            syntheticTier3PurchasingReadOnly.cookies,
            {
              ticket_id: testTicketId,
              block_id: 'b_zeno',
              material_id: 'mat_concrete_c30',
              architectural_volume: 10,
              predicted_quantity: 10,
              requested_quantity: 10,
              estimated_total_eur: 500,
              status: 'APPROVED',
            }
          )
        );
        assert(
          reqPostT3.status !== 401 &&
            reqPostT3.status !== 403 &&
            [201, 400].includes(reqPostT3.status),
          `Expected Tier 3 requisition POST to pass RBAC (201 or 400), got ${reqPostT3.status}`
        );
        checks += 3;

        return {
          checks,
          details:
            'Invite->Accept hydrated 4D fields + user_team_memberships; Tier 4 blocked (403) across Portfolio/Depot/Requisition while GET reads returned 200 and Tier 3 passed RBAC',
        };
      }
    );

    // =========================================================================
    // SUITE 6 — Supabase `anon` RLS Probe & 25-Request Concurrent Burst Stress
    // =========================================================================
    await runSuite(
      'Suite 6',
      'Anon RLS Probe & 25-Request Concurrent Burst Stress',
      async () => {
        let checks = 0;

        // 1. Public anon RLS probe across all 7 governance/org tables
        const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const probedTables = [
          'corporate_users',
          'user_invitations',
          'departments',
          'department_roles',
          'teams',
          'user_team_memberships',
          'auth_audit_logs',
        ] as const;

        for (const table of probedTables) {
          const { data, error } = await anonClient
            .from(table)
            .select('*')
            .limit(5);
          const leakedCount = Array.isArray(data) ? data.length : 0;
          assert.equal(
            leakedCount,
            0,
            `ANON RLS LEAK on ${table}: returned ${leakedCount} rows (err: ${error?.message || 'none'})`
          );
        }
        checks += probedTables.length;

        // 2. 25-request concurrent burst mixing valid, cross-dept escalation, self-edit, and duplicate collisions
        const burstRequests: Array<{
          label: string;
          expectedStatuses: number[];
          exec: () => Promise<Response>;
        }> = [];

        // 6x Self-edit attacks -> MUST all be 403
        for (let i = 0; i < 6; i += 1) {
          const attacker =
            i % 3 === 0
              ? syntheticTier0
              : i % 3 === 1
                ? syntheticTier1
                : syntheticTier2Depot;
          burstRequests.push({
            label: `self_edit_${i}`,
            expectedStatuses: [403],
            exec: () =>
              usersRoute.PATCH(
                buildAuthedNextRequest('/api/users', 'PATCH', attacker.cookies, {
                  user_id: attacker.corporateUserId,
                  authority_tier: 4,
                })
              ),
          });
        }

        // 6x Tier 2 cross-department escalation invites -> MUST all be 403
        for (let i = 0; i < 6; i += 1) {
          burstRequests.push({
            label: `t2_cross_dept_${i}`,
            expectedStatuses: [403],
            exec: () =>
              inviteRoute.POST(
                buildAuthedNextRequest(
                  '/api/auth/invite',
                  'POST',
                  syntheticTier2Depot.cookies,
                  {
                    email: `${TEST_PREFIX}burst_cross_${i}_${runId}@test.caesar.local`,
                    full_name: 'Burst Cross Escalation',
                    target_tier: 3,
                    department_id: purchasingDept.id,
                  }
                )
              ),
          });
        }

        // 5x Duplicate active-user invite collisions -> MUST all be 409
        for (let i = 0; i < 5; i += 1) {
          burstRequests.push({
            label: `dup_active_${i}`,
            expectedStatuses: [409],
            exec: () =>
              inviteRoute.POST(
                buildAuthedNextRequest(
                  '/api/auth/invite',
                  'POST',
                  syntheticTier0.cookies,
                  {
                    email: syntheticTier3DepotEdit.email,
                    full_name: 'Duplicate Active Collision',
                    target_tier: 3,
                    department_id: depotDept.id,
                  }
                )
              ),
          });
        }

        // 4x Tier 1 peer/dept unauthorized mutations -> MUST all be 403
        for (let i = 0; i < 4; i += 1) {
          burstRequests.push({
            label: `t1_unauth_dept_${i}`,
            expectedStatuses: [403],
            exec: () =>
              departmentsRoute.POST(
                buildAuthedNextRequest(
                  '/api/system/departments',
                  'POST',
                  syntheticTier1.cookies,
                  {
                    entity: 'department',
                    code: `${TEST_CODE_PREFIX}BURST_${i}_${runId}`,
                    name_en: 'Burst Blocked',
                    name_tr: 'Engelli',
                  }
                )
              ),
          });
        }

        // 4x Valid Tier 0/2 concurrent reads & Tier 2 valid title/notes update -> MUST all be 200
        for (let i = 0; i < 2; i += 1) {
          burstRequests.push({
            label: `valid_t2_read_${i}`,
            expectedStatuses: [200],
            exec: () =>
              usersRoute.GET(
                buildAuthedNextRequest(
                  '/api/users',
                  'GET',
                  syntheticTier2Depot.cookies
                )
              ),
          });
        }
        for (let i = 0; i < 2; i += 1) {
          burstRequests.push({
            label: `valid_t2_update_${i}`,
            expectedStatuses: [200],
            exec: () =>
              usersRoute.PATCH(
                buildAuthedNextRequest(
                  '/api/users',
                  'PATCH',
                  syntheticTier2Depot.cookies,
                  {
                    user_id: syntheticTier3DepotEdit.corporateUserId,
                    job_title: `${TEST_PREFIX}BurstUpdated_${i}`,
                  }
                )
              ),
          });
        }

        assert.equal(burstRequests.length, 25);

        const settled = await Promise.allSettled(
          burstRequests.map(async (item) => {
            const res = await item.exec();
            return {
              label: item.label,
              status: res.status,
              expectedStatuses: item.expectedStatuses,
            };
          })
        );

        for (const outcome of settled) {
          assert.equal(
            outcome.status,
            'fulfilled',
            outcome.status === 'rejected'
              ? `Burst request rejected: ${String(outcome.reason)}`
              : undefined
          );
          assert(
            outcome.value.expectedStatuses.includes(outcome.value.status),
            `Burst "${outcome.value.label}" returned ${outcome.value.status}, expected ${outcome.value.expectedStatuses.join('/')}`
          );
        }
        checks += 25;

        return {
          checks,
          details:
            '0 rows leaked across 7 anon-probed tables; 25/25 concurrent burst requests returned deterministic status codes',
        };
      }
    );
  } finally {
    // =========================================================================
    // UNCONDITIONAL FK-SAFE TEARDOWN OF ALL SYNTHETIC RECORDS
    // =========================================================================
    if (suite1TargetAuthId) {
      trackedAuthUserIds.add(suite1TargetAuthId);
    }

    // Discover any extra synthetic emails/auth users/teams/depts created mid-test
    const [{ data: synthCorps }, { data: synthTeams }, { data: synthDepts }, { data: synthRoles }] =
      await Promise.all([
        supabaseAdmin
          .from('corporate_users')
          .select('id, auth_user_id')
          .ilike('email', `${TEST_PREFIX}%`),
        supabaseAdmin
          .from('teams')
          .select('team_id')
          .ilike('name_en', `${TEST_PREFIX}%`),
        supabaseAdmin
          .from('departments')
          .select('id, code')
          .ilike('code', `${TEST_CODE_PREFIX}%`),
        supabaseAdmin
          .from('department_roles')
          .select('id')
          .ilike('code', `${TEST_CODE_PREFIX}%`),
      ]);

    for (const r of synthCorps || []) {
      if (r.id) trackedCorpUserIds.add(String(r.id));
      if (r.auth_user_id) trackedAuthUserIds.add(String(r.auth_user_id));
    }
    for (const t of synthTeams || []) {
      const rec = t as { team_id?: string | null; id?: string | null };
      if (rec.team_id) trackedTeamIds.add(String(rec.team_id));
      if (rec.id) trackedTeamIds.add(String(rec.id));
    }
    for (const d of synthDepts || []) {
      if (d.id) trackedDeptIds.add(String(d.id));
      if (d.code) trackedDeptCodes.add(String(d.code));
    }
    for (const dr of synthRoles || []) {
      if (dr.id) trackedDeptRoleIds.add(String(dr.id));
    }

    const corpIdsArr = Array.from(trackedCorpUserIds);
    const teamIdsArr = Array.from(trackedTeamIds);
    const deptIdsArr = Array.from(trackedDeptIds);
    const deptCodesArr = Array.from(trackedDeptCodes);
    const roleIdsArr = Array.from(trackedDeptRoleIds);
    const ticketIdsArr = Array.from(trackedRequisitionTicketIds);

    // 1. user_team_memberships
    if (corpIdsArr.length > 0) {
      await supabaseAdmin
        .from('user_team_memberships')
        .delete()
        .in('user_id', corpIdsArr);
    }
    if (teamIdsArr.length > 0) {
      await supabaseAdmin
        .from('user_team_memberships')
        .delete()
        .in('team_id', teamIdsArr);
    }

    // 2. user_invitations
    await supabaseAdmin
      .from('user_invitations')
      .delete()
      .ilike('email', `${TEST_PREFIX}%`);

    // 3. user_audit_logs & auth_audit_logs
    if (corpIdsArr.length > 0) {
      await supabaseAdmin
        .from('user_audit_logs')
        .delete()
        .in('target_user_id', corpIdsArr);
      await supabaseAdmin
        .from('user_audit_logs')
        .delete()
        .in('actor_user_id', corpIdsArr);
    }
    await supabaseAdmin
      .from('auth_audit_logs')
      .delete()
      .ilike('actor_email', `${TEST_PREFIX}%`);
    await supabaseAdmin
      .from('auth_audit_logs')
      .delete()
      .ilike('target_ref', `${TEST_PREFIX}%`);
    if (deptCodesArr.length > 0) {
      await supabaseAdmin
        .from('auth_audit_logs')
        .delete()
        .in('target_ref', deptCodesArr);
    }
    if (deptIdsArr.length > 0) {
      await supabaseAdmin
        .from('auth_audit_logs')
        .delete()
        .in('target_ref', deptIdsArr);
    }

    // 4. purchase_requisitions (from Suite 5 Tier 3 check)
    if (ticketIdsArr.length > 0) {
      await supabaseAdmin
        .from('purchase_requisitions')
        .delete()
        .in('ticket_id', ticketIdsArr);
    }

    // 5. corporate_users
    await supabaseAdmin
      .from('corporate_users')
      .delete()
      .ilike('email', `${TEST_PREFIX}%`);

    // 6. teams
    if (teamIdsArr.length > 0) {
      await supabaseAdmin.from('teams').delete().in('team_id', teamIdsArr);
    }
    await supabaseAdmin
      .from('teams')
      .delete()
      .ilike('name_en', `${TEST_PREFIX}%`);

    // 7. department_roles
    if (roleIdsArr.length > 0) {
      await supabaseAdmin
        .from('department_roles')
        .delete()
        .in('id', roleIdsArr);
    }
    await supabaseAdmin
      .from('department_roles')
      .delete()
      .ilike('code', `${TEST_CODE_PREFIX}%`);

    // 8. departments
    if (deptIdsArr.length > 0) {
      await supabaseAdmin.from('departments').delete().in('id', deptIdsArr);
    }
    await supabaseAdmin
      .from('departments')
      .delete()
      .ilike('code', `${TEST_CODE_PREFIX}%`);

    // 9. Supabase Auth users
    const { data: listedAuth } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    for (const u of listedAuth?.users || []) {
      if (u.email?.toLowerCase().startsWith(TEST_PREFIX)) {
        trackedAuthUserIds.add(u.id);
      }
    }
    for (const uid of trackedAuthUserIds) {
      await supabaseAdmin.auth.admin.deleteUser(uid);
    }

    // 10. Post-cleanup zero-residual verification
    const [remCorp, remInv, remTeam, remDept, remRole] = await Promise.all([
      supabaseAdmin
        .from('corporate_users')
        .select('id', { count: 'exact', head: true })
        .ilike('email', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('user_invitations')
        .select('invitation_id', { count: 'exact', head: true })
        .ilike('email', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('teams')
        .select('team_id', { count: 'exact', head: true })
        .ilike('name_en', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('departments')
        .select('id', { count: 'exact', head: true })
        .ilike('code', `${TEST_CODE_PREFIX}%`),
      supabaseAdmin
        .from('department_roles')
        .select('id', { count: 'exact', head: true })
        .ilike('code', `${TEST_CODE_PREFIX}%`),
    ]);

    const residualTotal =
      (remCorp.count || 0) +
      (remInv.count || 0) +
      (remTeam.count || 0) +
      (remDept.count || 0) +
      (remRole.count || 0);

    console.log('\n=== RBAC v3.2.2 PRE-PUSH PRESSURE TEST TELEMETRY ===');
    console.log(JSON.stringify({ suites: suiteResults, residualTotal }, null, 2));

    if (residualTotal > 0) {
      throw new Error(`Cleanup residual count non-zero: ${residualTotal}`);
    }
  }
}

main().catch((err: unknown) => {
  console.error('[RBAC VERIFY FAILED]', err);
  process.exit(1);
});
