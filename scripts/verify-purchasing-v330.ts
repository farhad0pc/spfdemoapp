import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type {
  AuthorityTier,
  DepartmentCode,
  ItemLifecycleHistoryResponse,
  PurchaseRequisition,
  RoleTier,
} from '@/types/requisition';

const TEST_PREFIX = '__purchasing_test_v330_';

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

interface DuplicateCheckPayload {
  success?: boolean;
  duplicateFound?: boolean;
  matches?: Array<{
    item: { item_id: string; legacy_code?: string | null };
    matchReasons: string[];
  }>;
  error?: string;
}

interface CatalogPatchPayload {
  success?: boolean;
  action?: string;
  error?: string;
  item?: {
    item_id: string;
    barcode_ean?: string | null;
    supplier_name?: string | null;
    base_cost_gbp?: number | null;
    attributes?: { alternate_barcodes?: string[] } | null;
  };
}

interface RequisitionResponsePayload {
  success?: boolean;
  error?: string;
  code?: string;
  advisoryHighValue?: boolean;
  data?: PurchaseRequisition;
}

function loadEnvLocalAndDisableSmtp(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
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

  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;

  if (!process.env.APPROVAL_TOKEN_SECRET) {
    process.env.APPROVAL_TOKEN_SECRET = `test-secret-${crypto.randomBytes(16).toString('hex')}`;
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/+$/, '');
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  return { supabaseUrl, supabaseAnonKey };
}

function buildAuthedNextRequest(
  pathWithQuery: string,
  method: 'GET' | 'POST' | 'PATCH',
  cookiesMap: Map<string, string>,
  body?: unknown
): NextRequest {
  const url = new URL(pathWithQuery, 'http://localhost:3000');
  const headers = new Headers();
  if (cookiesMap.size > 0) {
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

function computeEan13(first12: string): string {
  let sum = 0;
  for (let i = 11, pos = 0; i >= 0; i -= 1, pos += 1) {
    sum += Number(first12[i]) * (pos % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${first12}${check}`;
}

async function main(): Promise<void> {
  const { supabaseUrl, supabaseAnonKey } = loadEnvLocalAndDisableSmtp();

  const [
    { supabaseAdmin },
    catalogRoute,
    requisitionRoute,
    approveRoute,
    itemHistoryRoute,
    tokenService,
  ] = await Promise.all([
    import('@/lib/supabaseAdmin'),
    import('@/app/api/depot/catalog/route'),
    import('@/app/api/requisition/route'),
    import('@/app/api/approve/route'),
    import('@/app/api/depot/item-history/route'),
    import('@/lib/tokenService'),
  ]);

  const runId = crypto.randomBytes(4).toString('hex');
  const trackedAuthUserIds = new Set<string>();
  const trackedCorpUserIds = new Set<string>();
  const trackedCatalogItemIds = new Set<string>();
  const trackedRequisitionIds = new Set<string>();
  const trackedBalanceIds = new Set<string>();
  const trackedTxIds = new Set<string>();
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

  async function provisionTestUser(params: {
    label: string;
    role: RoleTier;
    department: DepartmentCode;
    authorityTier: AuthorityTier;
  }): Promise<{ corpId: string; email: string; cookies: Map<string, string> }> {
    const email = `${TEST_PREFIX}${params.label}_${runId}@test.caesar.local`;
    const password = `TestPass!v330#${runId}`;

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
    trackedAuthUserIds.add(createdAuth.user.id);

    const { data: corpRow, error: corpErr } = await supabaseAdmin
      .from('corporate_users')
      .insert([
        {
          auth_user_id: createdAuth.user.id,
          email,
          full_name: `${TEST_PREFIX}${params.label}`,
          role: params.role,
          department: params.department,
          authority_tier: params.authorityTier,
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
    const corpId = String(corpRow.id);
    trackedCorpUserIds.add(corpId);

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
    const { error: signInErr } = await ssrClient.auth.signInWithPassword({
      email,
      password,
    });
    if (signInErr) {
      throw new Error(`signInWithPassword failed: ${signInErr.message}`);
    }
    cookieJar.set(
      'caesar_session_started_at',
      String(Math.floor(Date.now() / 1000))
    );

    return { corpId, email, cookies: cookieJar };
  }

  try {
    const [
      sysAdminUser,
      execUser,
      purchasingMgrUser,
      purchasingAgentUser,
      purchasingJuniorUser,
      depotMgrUser,
    ] = await Promise.all([
      provisionTestUser({
        label: 't0_admin',
        role: 'SYSTEM_ADMIN',
        department: 'SYSTEM',
        authorityTier: 0,
      }),
      provisionTestUser({
        label: 't1_exec',
        role: 'EXECUTIVE',
        department: 'EXECUTIVE',
        authorityTier: 1,
      }),
      provisionTestUser({
        label: 't2_purch_mgr',
        role: 'PURCHASING_MANAGER',
        department: 'PURCHASING',
        authorityTier: 2,
      }),
      provisionTestUser({
        label: 't3_purch_agent',
        role: 'PURCHASING_AGENT',
        department: 'PURCHASING',
        authorityTier: 3,
      }),
      provisionTestUser({
        label: 't4_purch_junior',
        role: 'PURCHASING_JUNIOR',
        department: 'PURCHASING',
        authorityTier: 4,
      }),
      provisionTestUser({
        label: 't2_depot_mgr',
        role: 'DEPOT_MANAGER',
        department: 'DEPOT',
        authorityTier: 2,
      }),
    ]);

    const itemId = crypto.randomUUID();
    trackedCatalogItemIds.add(itemId);
    const balanceId = crypto.randomUUID();
    trackedBalanceIds.add(balanceId);
    const txId = crypto.randomUUID();
    trackedTxIds.add(txId);

    const uniqueNum = String((Date.now() % 899999) + 100000);
    const primaryBarcode = computeEan13(`869800${uniqueNum}`);
    const altBarcode = computeEan13(`869801${uniqueNum}`);
    const legacyCode = `MAT-${runId.slice(0, 4).toUpperCase()}`;
    const manufacturerArticle = `ART-${runId.toUpperCase()}`;
    const itemName = `${TEST_PREFIX}Hydraulic Pump ${runId}`;

    await supabaseAdmin.from('inventory_catalog').insert([
      {
        item_id: itemId,
        legacy_code: legacyCode,
        barcode_ean: primaryBarcode,
        manufacturer_article: manufacturerArticle,
        item_name_tr: itemName,
        item_name_en: itemName,
        category: 'Mechanical & HVAC',
        unit_of_measure: 'pcs',
        product_domain: 'CONSTRUCTION_MATERIALS',
        brand_model: 'STİLEVS',
        supplier_name: `${TEST_PREFIX}Initial Vendor`,
        source_currency: 'GBP',
        source_unit_price: 100,
        base_cost_gbp: 100,
        base_cost_eur: 117,
        valued_unit_price_gbp: 115,
        commercial_markup_pct: 15,
        record_status: 'active',
        review_status: 'approved',
        lifecycle_status: 'ACTIVE',
        attributes: {
          alternate_barcodes: [altBarcode],
        },
      },
    ]);

    await supabaseAdmin.from('depot_stock_balances').insert([
      {
        balance_id: balanceId,
        depot_id: 'DEPOT-PRJ02-MAIN',
        catalog_item_id: itemId,
        quantity_on_hand: 42,
        quantity_reserved: 0,
        min_stock_threshold: 5,
      },
    ]);

    await supabaseAdmin.from('depot_transactions').insert([
      {
        transaction_id: txId,
        transaction_code: `MOV-202612-${runId.slice(0, 4).toUpperCase()}`,
        depot_id: 'DEPOT-PRJ02-MAIN',
        catalog_item_id: itemId,
        movement_type: 'INBOUND_RECEIPT',
        quantity: 42,
        supplier_name: `${TEST_PREFIX}Initial Vendor`,
        irsaliye_number: `IRS-${runId.toUpperCase()}`,
        unit_cost_eur: 117,
        final_valued_cost_eur: 134.55,
        delivery_confirmed: true,
        actor_name: `${TEST_PREFIX}depot`,
        notes: `${TEST_PREFIX}Initial Depot Stock Receipt`,
      },
    ]);

    // -------------------------------------------------------------------------
    // Suite 1: Central Catalog Duplicate Detection & Non-Destructive Supplier Update
    // -------------------------------------------------------------------------
    await runSuite(
      'Suite 1',
      'Catalog duplicate detection & non-destructive supplier update',
      async () => {
        let checks = 0;

        // 1a. Check duplicate by primary barcode, alternate barcode, article, and name+brand
        for (const queryString of [
          `action=check_duplicate&barcode=${encodeURIComponent(primaryBarcode)}`,
          `action=check_duplicate&barcode=${encodeURIComponent(altBarcode)}`,
          `action=check_duplicate&article=${encodeURIComponent(manufacturerArticle)}`,
          `action=check_duplicate&name=${encodeURIComponent(itemName)}&brand=${encodeURIComponent('STİLEVS')}`,
        ]) {
          const dupRes = await catalogRoute.GET(
            buildAuthedNextRequest(
              `/api/depot/catalog?${queryString}`,
              'GET',
              purchasingAgentUser.cookies
            )
          );
          assert.equal(dupRes.status, 200);
          const dupJson = await readJson<DuplicateCheckPayload>(dupRes);
          assert.equal(dupJson.duplicateFound, true);
          assert.ok(
            dupJson.matches?.some((m) => m.item.item_id === itemId),
            `Expected match for ${queryString}`
          );
          checks += 2;
        }

        // 1b. Non-destructive supplier parameter update preserves item_id, balances, and barcodes
        const updRes = await catalogRoute.PATCH(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'PATCH',
            purchasingMgrUser.cookies,
            {
              action: 'UPDATE_SUPPLIER_PARAMS',
              item_id: itemId,
              supplier_name: `${TEST_PREFIX}Updated Vendor Ltd`,
              source_currency: 'EUR',
              source_unit_price: 234,
            }
          )
        );
        assert.equal(updRes.status, 200);
        const updJson = await readJson<CatalogPatchPayload>(updRes);
        assert.equal(updJson.action, 'UPDATE_SUPPLIER_PARAMS');
        assert.equal(updJson.item?.item_id, itemId);
        assert.equal(updJson.item?.barcode_ean, primaryBarcode);
        assert.deepEqual(updJson.item?.attributes?.alternate_barcodes, [
          altBarcode,
        ]);
        assert.equal(
          updJson.item?.supplier_name,
          `${TEST_PREFIX}Updated Vendor Ltd`
        );
        checks += 5;

        // Verify Depot stock balance remained untouched at 42
        const { data: balAfter } = await supabaseAdmin
          .from('depot_stock_balances')
          .select('quantity_on_hand')
          .eq('balance_id', balanceId)
          .single();
        assert.equal(Number(balAfter?.quantity_on_hand), 42);
        checks += 1;

        return {
          checks,
          details:
            'Matched primary/alternate barcodes, article, and name+brand; Path A updated supplier params while preserving item_id, Depot stock (42), and barcodes',
        };
      }
    );

    // -------------------------------------------------------------------------
    // Suite 2: RBAC Approvals across all amounts (including >€15,000)
    // -------------------------------------------------------------------------
    let standardTicketUuid = '';
    let highValueTicketUuid = '';
    let execTicketUuid = '';
    let rejectedTicketUuid = '';
    let rejectedTicketCode = '';

    await runSuite(
      'Suite 2',
      'Purchasing Manager + Tiers 0–1 approve all amounts (>€15k); unauthorized 403',
      async () => {
        let checks = 0;

        async function createReq(
          cookies: Map<string, string>,
          budgetEur: number,
          tag: string
        ): Promise<PurchaseRequisition> {
          const ticketCode = `${TEST_PREFIX}REQ_${tag}_${runId}`;
          const res = await requisitionRoute.POST(
            buildAuthedNextRequest('/api/requisition', 'POST', cookies, {
              ticket_id: ticketCode,
              location_block_id: 'PRJ-02-BLD-01',
              catalog_item_id: itemId,
              target_volume: 10,
              calculated_qty: 10,
              tech_approved_budget_eur: budgetEur,
              supplier_name: `${TEST_PREFIX}Updated Vendor Ltd`,
              supplier_quote_currency: 'EUR',
              lead_time_days: 5,
              urgency_level: 'HIGH',
              requester_department: 'PURCHASING',
              send_email: false,
            })
          );
          assert.equal(res.status, 201);
          const json = await readJson<RequisitionResponsePayload>(res);
          assert.ok(json.data?.id);
          trackedRequisitionIds.add(json.data.id);
          return json.data;
        }

        // Tier 4 blocked from creating requisitions (403)
        const t4CreateRes = await requisitionRoute.POST(
          buildAuthedNextRequest(
            '/api/requisition',
            'POST',
            purchasingJuniorUser.cookies,
            {
              location_block_id: 'PRJ-02-BLD-01',
              catalog_item_id: itemId,
              tech_approved_budget_eur: 500,
              send_email: false,
            }
          )
        );
        assert.equal(t4CreateRes.status, 403);
        checks += 1;

        const stdReq = await createReq(purchasingAgentUser.cookies, 2400, 'STD');
        const hvReq = await createReq(
          purchasingAgentUser.cookies,
          25000,
          'HV25K'
        );
        const execReq = await createReq(
          purchasingAgentUser.cookies,
          30000,
          'EXEC30K'
        );
        const rejReq = await createReq(
          purchasingAgentUser.cookies,
          18500,
          'REJ18K'
        );

        standardTicketUuid = stdReq.id;
        highValueTicketUuid = hvReq.id;
        execTicketUuid = execReq.id;
        rejectedTicketUuid = rejReq.id;
        rejectedTicketCode = rejReq.ticket_id;
        checks += 4;

        // Unauthorized roles (Tier 3 Agent, Tier 4 Junior, Tier 2 Depot Mgr) receive 403 on APPROVE
        for (const unauthCookies of [
          purchasingAgentUser.cookies,
          purchasingJuniorUser.cookies,
          depotMgrUser.cookies,
        ]) {
          const deniedRes = await requisitionRoute.PATCH(
            buildAuthedNextRequest('/api/requisition', 'PATCH', unauthCookies, {
              id: standardTicketUuid,
              action: 'APPROVE',
            })
          );
          assert.equal(deniedRes.status, 403);
          checks += 1;
        }

        // Purchasing Manager approves standard €2,400 requisition
        const pmStdRes = await requisitionRoute.PATCH(
          buildAuthedNextRequest(
            '/api/requisition',
            'PATCH',
            purchasingMgrUser.cookies,
            { id: standardTicketUuid, action: 'APPROVE' }
          )
        );
        assert.equal(pmStdRes.status, 200);
        const pmStdJson = await readJson<RequisitionResponsePayload>(pmStdRes);
        assert.equal(pmStdJson.data?.live_status, 'APPROVED');
        assert.equal(pmStdJson.advisoryHighValue, false);
        checks += 3;

        // Purchasing Manager approves >€15,000 (€25,000) requisition with advisoryHighValue=true
        const pmHvRes = await requisitionRoute.PATCH(
          buildAuthedNextRequest(
            '/api/requisition',
            'PATCH',
            purchasingMgrUser.cookies,
            { id: highValueTicketUuid, action: 'APPROVE' }
          )
        );
        assert.equal(pmHvRes.status, 200);
        const pmHvJson = await readJson<RequisitionResponsePayload>(pmHvRes);
        assert.equal(pmHvJson.data?.live_status, 'APPROVED');
        assert.equal(pmHvJson.advisoryHighValue, true);
        checks += 3;

        // Tier 1 Executive approves €30,000 requisition
        const execAppRes = await requisitionRoute.PATCH(
          buildAuthedNextRequest(
            '/api/requisition',
            'PATCH',
            execUser.cookies,
            { id: execTicketUuid, action: 'APPROVE' }
          )
        );
        assert.equal(execAppRes.status, 200);
        const execAppJson =
          await readJson<RequisitionResponsePayload>(execAppRes);
        assert.equal(execAppJson.data?.live_status, 'APPROVED');
        checks += 2;

        // Tier 0 System Admin rejects €18,500 requisition (prepares Suite 3)
        const rejRes = await requisitionRoute.PATCH(
          buildAuthedNextRequest(
            '/api/requisition',
            'PATCH',
            sysAdminUser.cookies,
            {
              id: rejectedTicketUuid,
              action: 'REJECT',
              rejection_reason: `${TEST_PREFIX}Vendor quote superseded`,
            }
          )
        );
        assert.equal(rejRes.status, 200);
        const rejJson = await readJson<RequisitionResponsePayload>(rejRes);
        assert.equal(rejJson.data?.live_status, 'REJECTED');
        checks += 2;

        return {
          checks,
          details:
            'Purchasing Manager approved €2.4k & €25k (>€15k advisory); Executive approved €30k; Tier 3, Tier 4 & non-purchasing Tier 2 received 403',
        };
      }
    );

    // -------------------------------------------------------------------------
    // Suite 3: Strict One-Way Rejection Lock (API + /api/approve + DB Trigger)
    // -------------------------------------------------------------------------
    await runSuite(
      'Suite 3',
      'One-way rejection immutability (409 API, 409 /api/approve, DB trigger)',
      async () => {
        let checks = 0;

        // 3a. PATCH /api/requisition REJECTED -> APPROVED returns 409 Conflict
        const apiReopenRes = await requisitionRoute.PATCH(
          buildAuthedNextRequest(
            '/api/requisition',
            'PATCH',
            sysAdminUser.cookies,
            { id: rejectedTicketUuid, action: 'APPROVE' }
          )
        );
        assert.equal(apiReopenRes.status, 409);
        const apiReopenJson =
          await readJson<RequisitionResponsePayload>(apiReopenRes);
        assert.equal(apiReopenJson.code, 'ONE_WAY_REJECTION_LOCK');
        checks += 2;

        // 3b. Signed HMAC /api/approve link on REJECTED requisition returns 409 Conflict
        const signedApproveToken = tokenService.generateApprovalToken({
          requisition_id: rejectedTicketUuid,
          approver_email: purchasingMgrUser.email,
          action: 'APPROVE',
        });
        const approveLinkRes = await approveRoute.GET(
          buildAuthedNextRequest(
            `/api/approve?token=${encodeURIComponent(signedApproveToken)}`,
            'GET',
            new Map()
          )
        );
        assert.equal(approveLinkRes.status, 409);
        checks += 1;

        // 3c. Direct DB trigger backstop raises ONE_WAY_REJECTION_LOCK
        const { error: triggerErr } = await supabaseAdmin
          .from('purchase_requisitions')
          .update({ live_status: 'APPROVED' })
          .eq('id', rejectedTicketUuid);
        assert.ok(triggerErr, 'Expected DB trigger to reject status transition');
        assert.ok(
          triggerErr.message.includes('ONE_WAY_REJECTION_LOCK'),
          `Unexpected DB trigger message: ${triggerErr.message}`
        );
        checks += 2;

        return {
          checks,
          details:
            'REJECTED -> APPROVED blocked with 409 via PATCH /api/requisition, 409 via GET /api/approve HMAC link, and DB BEFORE UPDATE trigger',
        };
      }
    );

    // -------------------------------------------------------------------------
    // Suite 4: Pre-Filled Resubmission Lineage (cloned_from_ticket_id)
    // -------------------------------------------------------------------------
    await runSuite(
      'Suite 4',
      'Resubmit as New Request creates distinct ticket with cloned_from_ticket_id',
      async () => {
        let checks = 0;

        const cloneCode = `${TEST_PREFIX}REQ_CLONE_${runId}`;
        const cloneRes = await requisitionRoute.POST(
          buildAuthedNextRequest(
            '/api/requisition',
            'POST',
            purchasingAgentUser.cookies,
            {
              ticket_id: cloneCode,
              location_block_id: 'PRJ-02-BLD-01',
              catalog_item_id: itemId,
              target_volume: 12,
              calculated_qty: 12,
              tech_approved_budget_eur: 16200,
              supplier_name: `${TEST_PREFIX}Updated Vendor Ltd`,
              supplier_quote_currency: 'EUR',
              lead_time_days: 4,
              urgency_level: 'HIGH',
              requester_department: 'PURCHASING',
              cloned_from_ticket_id: rejectedTicketCode,
              send_email: false,
            }
          )
        );
        assert.equal(cloneRes.status, 201);
        const cloneJson = await readJson<RequisitionResponsePayload>(cloneRes);
        assert.ok(cloneJson.data?.id);
        trackedRequisitionIds.add(cloneJson.data.id);
        assert.notEqual(cloneJson.data.id, rejectedTicketUuid);
        assert.equal(cloneJson.data.cloned_from_ticket_id, rejectedTicketCode);
        assert.equal(cloneJson.data.live_status, 'TECH_REVIEW');
        checks += 4;

        // Verify original rejected record remains untouched
        const { data: origRow } = await supabaseAdmin
          .from('purchase_requisitions')
          .select('live_status, ticket_id')
          .eq('id', rejectedTicketUuid)
          .single();
        assert.equal(origRow?.live_status, 'REJECTED');
        assert.equal(origRow?.ticket_id, rejectedTicketCode);
        checks += 2;

        return {
          checks,
          details:
            'Resubmitted requisition created a distinct REQ-* row with cloned_from_ticket_id while original remained REJECTED',
        };
      }
    );

    // -------------------------------------------------------------------------
    // Suite 5: Unified Item Lifecycle History Endpoint (GET /api/depot/item-history)
    // -------------------------------------------------------------------------
    await runSuite(
      'Suite 5',
      'Unified Item Lifecycle History aggregates Purchasing + Depot by item_id',
      async () => {
        let checks = 0;

        const unauthRes = await itemHistoryRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/item-history?item_id=${encodeURIComponent(itemId)}`,
            'GET',
            new Map()
          )
        );
        assert.equal(unauthRes.status, 401);
        checks += 1;

        const histRes = await itemHistoryRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/item-history?item_id=${encodeURIComponent(itemId)}`,
            'GET',
            purchasingMgrUser.cookies
          )
        );
        assert.equal(histRes.status, 200);
        const histJson =
          await readJson<ItemLifecycleHistoryResponse>(histRes);
        assert.equal(histJson.success, true);
        assert.equal(histJson.item.item_id, itemId);
        assert.ok(histJson.counts.requisitions >= 5);
        assert.ok(histJson.counts.approvals >= 5);
        assert.ok(histJson.counts.depot >= 1);
        assert.ok(histJson.counts.catalog >= 1);
        assert.ok(
          histJson.events.some(
            (e) => e.cloned_from_ticket_id === rejectedTicketCode
          )
        );
        checks += 7;

        return {
          checks,
          details: `Aggregated ${histJson.counts.total} chronological events (catalog=${histJson.counts.catalog}, reqs=${histJson.counts.requisitions}, approvals=${histJson.counts.approvals}, depot=${histJson.counts.depot})`,
        };
      }
    );
  } finally {
    // Unconditional FK-safe teardown
    const reqIdsArr = Array.from(trackedRequisitionIds);
    const itemIdsArr = Array.from(trackedCatalogItemIds);
    const txIdsArr = Array.from(trackedTxIds);
    const balIdsArr = Array.from(trackedBalanceIds);
    const corpIdsArr = Array.from(trackedCorpUserIds);

    if (reqIdsArr.length > 0) {
      await supabaseAdmin
        .from('requisition_approvals')
        .delete()
        .in('requisition_id', reqIdsArr);
      await supabaseAdmin
        .from('purchase_requisitions')
        .delete()
        .in('id', reqIdsArr);
    }
    await supabaseAdmin
      .from('purchase_requisitions')
      .delete()
      .ilike('ticket_id', `${TEST_PREFIX}%`);

    if (txIdsArr.length > 0) {
      await supabaseAdmin
        .from('depot_transactions')
        .delete()
        .in('transaction_id', txIdsArr);
    }
    if (itemIdsArr.length > 0) {
      await supabaseAdmin
        .from('depot_transactions')
        .delete()
        .in('catalog_item_id', itemIdsArr);
    }
    if (balIdsArr.length > 0) {
      await supabaseAdmin
        .from('depot_stock_balances')
        .delete()
        .in('balance_id', balIdsArr);
    }
    if (itemIdsArr.length > 0) {
      await supabaseAdmin
        .from('depot_stock_balances')
        .delete()
        .in('catalog_item_id', itemIdsArr);
      await supabaseAdmin
        .from('inventory_catalog')
        .delete()
        .in('item_id', itemIdsArr);
    }
    await supabaseAdmin
      .from('inventory_catalog')
      .delete()
      .ilike('item_name_tr', `${TEST_PREFIX}%`);

    if (corpIdsArr.length > 0) {
      await supabaseAdmin
        .from('user_audit_logs')
        .delete()
        .in('actor_user_id', corpIdsArr);
    }
    await supabaseAdmin
      .from('corporate_users')
      .delete()
      .ilike('email', `${TEST_PREFIX}%`);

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

    const [remCatalog, remReqs, remCorp] = await Promise.all([
      supabaseAdmin
        .from('inventory_catalog')
        .select('item_id', { count: 'exact', head: true })
        .ilike('item_name_tr', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('purchase_requisitions')
        .select('id', { count: 'exact', head: true })
        .ilike('ticket_id', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('corporate_users')
        .select('id', { count: 'exact', head: true })
        .ilike('email', `${TEST_PREFIX}%`),
    ]);

    const residualTotal =
      (remCatalog.count || 0) + (remReqs.count || 0) + (remCorp.count || 0);
    console.log('\n=== PURCHASING v3.3.0 VERIFICATION TELEMETRY ===');
    console.log(
      JSON.stringify({ suites: suiteResults, residualTotal }, null, 2)
    );

    if (residualTotal > 0) {
      throw new Error(`Cleanup residual count non-zero: ${residualTotal}`);
    }
  }
}

main().catch((err: unknown) => {
  console.error('[PURCHASING VERIFY FAILED]', err);
  process.exit(1);
});
