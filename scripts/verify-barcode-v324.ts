import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { AuthorityTier, DepartmentCode, RoleTier } from '@/types/requisition';

const TEST_PREFIX = '__barcode_test_v324_';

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

interface BarcodeLookupPayload {
  foundInCatalog: boolean;
  found: boolean;
  classification: string;
  normalizedBarcode: string;
  unwrappedEan13: string | null;
  name?: string;
  brand?: string;
  source?: string;
  gs1CountryCode?: string | null;
  isTurkishGs1: boolean;
  gs1MatchedPrefix?: string | null;
  suggestedDomain?: string;
  skippedReason?: string;
  catalogItem?: { item_id?: string; barcode_ean?: string } | null;
  ikeaMetadata?: {
    articleNumber: string;
    rawArticle: string;
    seriesName?: string;
    typeName?: string;
    supplierId?: string;
    productionWeek?: string;
    isCarton: boolean;
    localeSource?: string;
  } | null;
  publicMatch?: {
    found: boolean;
    source?: string;
    brand?: string;
    title?: string;
  };
}

interface CatalogPatchPayload {
  success?: boolean;
  action?: string;
  alreadyLinked?: boolean;
  linkTarget?: string;
  linkedBarcode?: string;
  error?: string;
  item?: {
    item_id?: string;
    barcode_ean?: string | null;
    attributes?: { alternate_barcodes?: string[] } | null;
  };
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
  method: 'GET' | 'PATCH',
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
    gs1Mod,
    lookupRoute,
    catalogRoute,
  ] = await Promise.all([
    import('@/lib/supabaseAdmin'),
    import('@/lib/gs1TurkeyBrands'),
    import('@/app/api/depot/barcode-lookup/route'),
    import('@/app/api/depot/catalog/route'),
  ]);

  const runId = crypto.randomBytes(4).toString('hex');
  const trackedAuthUserIds = new Set<string>();
  const trackedCorpUserIds = new Set<string>();
  const trackedCatalogItemIds = new Set<string>();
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
  }): Promise<{ corpId: string; cookies: Map<string, string> }> {
    const email = `${TEST_PREFIX}${params.label}_${runId}@test.caesar.local`;
    const password = `TestPass!v324#${runId}`;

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

    return { corpId, cookies: cookieJar };
  }

  try {
    const [tier3User, tier4User] = await Promise.all([
      provisionTestUser({
        label: 't3_depot',
        role: 'DEPOT_SENIOR_STAFF',
        department: 'DEPOT',
        authorityTier: 3,
      }),
      provisionTestUser({
        label: 't4_depot',
        role: 'DEPOT_JUNIOR_STAFF',
        department: 'DEPOT',
        authorityTier: 4,
      }),
    ]);

    // Generate deterministic, unique synthetic EAN-13 & GTIN-14 for this test run
    const rand8 = String(parseInt(runId.slice(0, 6), 16) % 90000000 + 10000000).padStart(
      8,
      '0'
    );
    const synthEan13 = computeEan13(`4009${rand8.slice(0, 8)}`);
    const synthGtin14 = `0${synthEan13}`;
    const synthAltBarcode = computeEan13(`8697${rand8.slice(0, 8)}`);

    const itemWithBarcodeId = crypto.randomUUID();
    const itemBlankBarcodeId = crypto.randomUUID();
    trackedCatalogItemIds.add(itemWithBarcodeId);
    trackedCatalogItemIds.add(itemBlankBarcodeId);

    const { error: seedErr } = await supabaseAdmin
      .from('inventory_catalog')
      .insert([
        {
          item_id: itemWithBarcodeId,
          legacy_code: `${TEST_PREFIX}SKU1_${runId}`.toUpperCase(),
          item_name_tr: `${TEST_PREFIX}Test Malzeme 1`,
          item_name_en: `${TEST_PREFIX}Test Item 1`,
          category: 'Beyaz Eşya & Elektrikli Aletler',
          unit_of_measure: 'adet',
          base_cost_eur: 100,
          base_cost_gbp: 85,
          valued_unit_price_gbp: 110,
          commercial_markup_pct: 30,
          consumption_rate: 1,
          consumption_metric: 'pcs_per_building',
          record_status: 'active',
          review_status: 'approved',
          barcode_ean: synthEan13,
          is_trackable_asset: false,
          packaging_unit_type: 'SINGLE_ITEM',
          set_piece_count: 1,
          product_domain: 'FURNISHING_AND_EQUIPMENT',
          attributes: {},
        },
        {
          item_id: itemBlankBarcodeId,
          legacy_code: `${TEST_PREFIX}SKU2_${runId}`.toUpperCase(),
          item_name_tr: `${TEST_PREFIX}Test Malzeme 2`,
          item_name_en: `${TEST_PREFIX}Test Item 2`,
          category: 'Mobilya & Ofis Donanımı',
          unit_of_measure: 'adet',
          base_cost_eur: 50,
          base_cost_gbp: 42,
          valued_unit_price_gbp: 55,
          commercial_markup_pct: 30,
          consumption_rate: 1,
          consumption_metric: 'pcs_per_building',
          record_status: 'active',
          review_status: 'approved',
          barcode_ean: null,
          is_trackable_asset: false,
          packaging_unit_type: 'SINGLE_ITEM',
          set_piece_count: 1,
          product_domain: 'FURNISHING_AND_EQUIPMENT',
          attributes: {},
        },
      ]);

    if (seedErr) {
      throw new Error(`Failed seeding test catalog items: ${seedErr.message}`);
    }

    // =========================================================================
    // SUITE 1 — Existing EAN-13 Inventory Match & URL/Garbage Rejection
    // =========================================================================
    await runSuite(
      'Suite 1',
      'EAN-13 Inventory Match & URL/Noise Rejection',
      async () => {
        let checks = 0;
        const hitRes = await lookupRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/barcode-lookup?code=${encodeURIComponent(synthEan13)}`,
            'GET',
            tier3User.cookies
          )
        );
        assert.equal(hitRes.status, 200);
        const hitJson = await readJson<BarcodeLookupPayload>(hitRes);
        assert.equal(hitJson.foundInCatalog, true);
        assert.equal(hitJson.classification, 'INVENTORY_MATCH');
        assert.equal(hitJson.catalogItem?.item_id, itemWithBarcodeId);
        checks += 3;

        for (const garbage of [
          'https://spfdemoapp.vercel.app/scan/123',
          'www.google.com/search?q=barcode',
          'plain-text-note',
        ]) {
          const rejRes = await lookupRoute.GET(
            buildAuthedNextRequest(
              `/api/depot/barcode-lookup?code=${encodeURIComponent(garbage)}`,
              'GET',
              tier3User.cookies
            )
          );
          assert.equal(rejRes.status, 200);
          const rejJson = await readJson<BarcodeLookupPayload>(rejRes);
          assert.equal(rejJson.foundInCatalog, false);
          assert.equal(rejJson.found, false);
          assert.equal(rejJson.skippedReason, 'URL_OR_NON_GTIN');
          checks += 1;
        }

        return {
          checks,
          details:
            'EAN-13 matched inventory_catalog cleanly; 3/3 URL/noise payloads rejected with URL_OR_NON_GTIN',
        };
      }
    );

    // =========================================================================
    // SUITE 2 — GTIN-14 -> EAN-13 Unwrap & Dotted / 18-Digit IKEA Normalization
    // =========================================================================
    await runSuite(
      'Suite 2',
      'GTIN-14 Unwrapping & Dotted / 18-Digit IKEA Normalization',
      async () => {
        let checks = 0;

        assert.equal(gs1Mod.unwrapGtin14ToEan13(synthGtin14), synthEan13);
        const dottedIkea = gs1Mod.parseIkeaBarcode('002.638.50');
        assert(dottedIkea);
        assert.equal(dottedIkea.isIkea, true);
        assert.equal(dottedIkea.isCarton, false);
        assert.equal(dottedIkea.articleRaw, '00263850');
        assert.equal(dottedIkea.articleFormatted, '002.638.50');

        const carton18Ikea = gs1Mod.parseIkeaBarcode('002638501234524181');
        assert(carton18Ikea);
        assert.equal(carton18Ikea.isIkea, true);
        assert.equal(carton18Ikea.isCarton, true);
        assert.equal(carton18Ikea.articleRaw, '00263850');
        assert.equal(carton18Ikea.supplierId, '12345');
        assert.equal(carton18Ikea.productionWeek, '2418');
        checks += 3;

        // Route check: GTIN-14 unwraps cleanly and matches seeded EAN-13 in inventory
        const gtin14Res = await lookupRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/barcode-lookup?code=${encodeURIComponent(synthGtin14)}`,
            'GET',
            tier3User.cookies
          )
        );
        assert.equal(gtin14Res.status, 200);
        const gtin14Json = await readJson<BarcodeLookupPayload>(gtin14Res);
        assert.equal(gtin14Json.foundInCatalog, true);
        assert.equal(gtin14Json.unwrappedEan13, synthEan13);
        assert.equal(gtin14Json.catalogItem?.item_id, itemWithBarcodeId);
        checks += 3;

        return {
          checks,
          details:
            'GTIN-14 unwrapped to EAN-13 & hit inventory; 002.638.50 and 18-digit carton (supplier 12345, YYWW 2418) decoded cleanly',
        };
      }
    );

    // =========================================================================
    // SUITE 3 — Live IKEA tr/tr -> gb/en Lookup & Deterministic Offline Fallback
    // =========================================================================
    await runSuite(
      'Suite 3',
      'IKEA tr/tr -> gb/en Lookup & Offline Decoder Fallback',
      async () => {
        let checks = 0;

        // 1. Live route check (network allowed; if IKEA API returns 200 or times out, deterministic contract succeeds)
        const liveIkeaRes = await lookupRoute.GET(
          buildAuthedNextRequest(
            '/api/depot/barcode-lookup?code=002.638.50',
            'GET',
            tier3User.cookies
          )
        );
        assert.equal(liveIkeaRes.status, 200);
        const liveIkeaJson = await readJson<BarcodeLookupPayload>(liveIkeaRes);
        assert.equal(liveIkeaJson.found, true);
        assert.equal(liveIkeaJson.brand, 'IKEA');
        assert.equal(liveIkeaJson.classification, 'IKEA_ARTICLE');
        assert.equal(liveIkeaJson.suggestedDomain, 'FURNISHING_AND_EQUIPMENT');
        assert.equal(liveIkeaJson.ikeaMetadata?.articleNumber, '002.638.50');
        checks += 5;

        // 2. Deterministic offline fallback check (intercept fetch strictly for IKEA host & restore cleanly)
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (
          input: URL | RequestInfo,
          init?: RequestInit
        ): Promise<Response> => {
          const urlStr = typeof input === 'string' ? input : input.toString();
          if (urlStr.includes('sik.search.blue.cdtapps.com')) {
            throw new Error('Simulated offline IKEA endpoint');
          }
          return originalFetch(input, init);
        };

        try {
          const offlineRes = await lookupRoute.GET(
            buildAuthedNextRequest(
              '/api/depot/barcode-lookup?code=002638501234524181',
              'GET',
              tier3User.cookies
            )
          );
          assert.equal(offlineRes.status, 200);
          const offlineJson = await readJson<BarcodeLookupPayload>(offlineRes);
          assert.equal(offlineJson.found, true);
          assert.equal(offlineJson.classification, 'IKEA_CARTON');
          assert.equal(offlineJson.brand, 'IKEA');
          assert.equal(offlineJson.source, 'IKEA Offline Decoder');
          assert.equal(offlineJson.ikeaMetadata?.localeSource, 'offline');
          assert.equal(offlineJson.ikeaMetadata?.supplierId, '12345');
          assert.equal(offlineJson.ikeaMetadata?.productionWeek, '2418');
          checks += 7;
        } finally {
          globalThis.fetch = originalFetch;
        }

        return {
          checks,
          details: `IKEA lookup verified (live locale=${liveIkeaJson.ikeaMetadata?.localeSource || 'unknown'}) + deterministic offline fallback parsed Supplier #12345 & YYWW 2418`,
        };
      }
    );

    // =========================================================================
    // SUITE 4 — GS1 Turkey (868/869) Prefixes & Stilevs Quick-Fill Directory
    // =========================================================================
    await runSuite(
      'Suite 4',
      'GS1 Turkey (868/869) Prefix Intelligence & Stilevs Directory',
      async () => {
        let checks = 0;

        const arcelik = gs1Mod.resolveGs1TurkeyPrefix('8690842000019');
        assert.equal(arcelik.isTurkishGs1, true);
        assert.equal(arcelik.gs1CountryCode, 'TR');
        assert.equal(arcelik.matchedPrefix, '8690842');
        assert.equal(arcelik.brand, 'Arçelik / Beko / Grundig / Altus');

        const vestel = gs1Mod.resolveGs1TurkeyPrefix('8698902000010');
        assert.equal(vestel.isTurkishGs1, true);
        assert.equal(vestel.matchedPrefix, '8698902');
        assert.equal(vestel.brand, 'Vestel / Regal');

        // Generic unverified 868 code MUST flag Turkey without fabricating a company brand
        const genericTr = gs1Mod.resolveGs1TurkeyPrefix('8680001000019');
        assert.equal(genericTr.isTurkishGs1, true);
        assert.equal(genericTr.gs1CountryCode, 'TR');
        assert.equal(genericTr.matchedPrefix, null);
        assert.equal(genericTr.brand, null);

        // Non-Turkish EAN MUST NOT trigger GS1 TR
        const nonTr = gs1Mod.resolveGs1TurkeyPrefix('4006381333931');
        assert.equal(nonTr.isTurkishGs1, false);
        assert.equal(nonTr.gs1CountryCode, 'DE');
        assert.equal(nonTr.brand, null);
        checks += 4;

        const chipLabels = new Set(
          gs1Mod.TURKISH_BRAND_QUICK_DIRECTORY.map((c) => c.label)
        );
        for (const expectedBrand of [
          'Stilevs',
          'Stiller',
          'Arçelik',
          'Vestel',
          'İstikbal',
          'Doğtaş',
          'Yataş / Enza Home',
          'Uğur',
          'Eczacıbaşı',
          'VitrA',
        ]) {
          assert.equal(
            chipLabels.has(expectedBrand),
            true,
            `Missing Turkish brand chip: ${expectedBrand}`
          );
        }
        checks += 1;

        return {
          checks,
          details:
            'Verified 8690842/8698902 prefixes, generic 868 zero-fabrication check, non-TR isolation, and UTF-8 Turkish directory with Stilevs',
        };
      }
    );

    // =========================================================================
    // SUITE 5 — Zero-SQL attributes.alternate_barcodes Linking & Scan Hit
    // =========================================================================
    await runSuite(
      'Suite 5',
      'Zero-SQL alternate_barcodes Linking, Tier 4 403 & Rescan Hit',
      async () => {
        let checks = 0;

        // 1. Tier 4 strictly blocked (403)
        const t4LinkRes = await catalogRoute.PATCH(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'PATCH',
            tier4User.cookies,
            {
              action: 'LINK_BARCODE',
              item_id: itemWithBarcodeId,
              barcode: synthAltBarcode,
            }
          )
        );
        assert.equal(t4LinkRes.status, 403);
        checks += 1;

        // 2. Tier 3 links secondary barcode to item already having barcode_ean -> attributes.alternate_barcodes
        const linkAltRes = await catalogRoute.PATCH(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'PATCH',
            tier3User.cookies,
            {
              action: 'LINK_BARCODE',
              item_id: itemWithBarcodeId,
              barcode: synthAltBarcode,
            }
          )
        );
        assert.equal(linkAltRes.status, 200);
        const linkAltJson = await readJson<CatalogPatchPayload>(linkAltRes);
        assert.equal(linkAltJson.success, true);
        assert.equal(linkAltJson.linkTarget, 'alternate_barcodes');
        assert.equal(linkAltJson.item?.barcode_ean, synthEan13);
        assert.equal(
          linkAltJson.item?.attributes?.alternate_barcodes?.includes(
            synthAltBarcode
          ),
          true
        );
        checks += 4;

        // 3. Subsequent barcode lookup on secondary barcode hits inventory_catalog directly!
        const rescanRes = await lookupRoute.GET(
          buildAuthedNextRequest(
            `/api/depot/barcode-lookup?code=${encodeURIComponent(synthAltBarcode)}`,
            'GET',
            tier4User.cookies
          )
        );
        assert.equal(rescanRes.status, 200);
        const rescanJson = await readJson<BarcodeLookupPayload>(rescanRes);
        assert.equal(rescanJson.foundInCatalog, true);
        assert.equal(rescanJson.classification, 'INVENTORY_MATCH');
        assert.equal(rescanJson.catalogItem?.item_id, itemWithBarcodeId);
        checks += 3;

        // 4. Linking to item with empty barcode_ean populates barcode_ean cleanly
        const linkPrimaryBarcode = computeEan13(`8695${rand8.slice(0, 8)}`);
        const linkBlankRes = await catalogRoute.PATCH(
          buildAuthedNextRequest(
            '/api/depot/catalog',
            'PATCH',
            tier3User.cookies,
            {
              action: 'LINK_BARCODE',
              item_id: itemBlankBarcodeId,
              barcode: linkPrimaryBarcode,
            }
          )
        );
        assert.equal(linkBlankRes.status, 200);
        const linkBlankJson =
          await readJson<CatalogPatchPayload>(linkBlankRes);
        assert.equal(linkBlankJson.linkTarget, 'barcode_ean');
        assert.equal(linkBlankJson.item?.barcode_ean, linkPrimaryBarcode);
        checks += 2;

        return {
          checks,
          details:
            'Tier 4 blocked (403); Tier 3 persisted attributes.alternate_barcodes + primary barcode_ean; rescan of alternate barcode matched INVENTORY_MATCH',
        };
      }
    );
  } finally {
    // Unconditional FK-safe teardown
    const itemIdsArr = Array.from(trackedCatalogItemIds);
    const corpIdsArr = Array.from(trackedCorpUserIds);

    if (itemIdsArr.length > 0) {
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

    const [remCatalog, remCorp] = await Promise.all([
      supabaseAdmin
        .from('inventory_catalog')
        .select('item_id', { count: 'exact', head: true })
        .ilike('item_name_tr', `${TEST_PREFIX}%`),
      supabaseAdmin
        .from('corporate_users')
        .select('id', { count: 'exact', head: true })
        .ilike('email', `${TEST_PREFIX}%`),
    ]);

    const residualTotal = (remCatalog.count || 0) + (remCorp.count || 0);
    console.log('\n=== BARCODE v3.2.4 VERIFICATION TELEMETRY ===');
    console.log(JSON.stringify({ suites: suiteResults, residualTotal }, null, 2));

    if (residualTotal > 0) {
      throw new Error(`Cleanup residual count non-zero: ${residualTotal}`);
    }
  }
}

main().catch((err: unknown) => {
  console.error('[BARCODE VERIFY FAILED]', err);
  process.exit(1);
});
