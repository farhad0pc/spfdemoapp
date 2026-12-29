import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest } from '@/lib/authSession';
import type {
  InventoryCatalogItem,
  ItemLifecycleEvent,
} from '@/types/requisition';

interface RequisitionRow {
  id: string;
  ticket_id: string;
  location_block_id: string;
  requesting_party_uuid: string;
  handover_recipient_role: string;
  catalog_item_id: string;
  custom_technical_specs: Record<string, unknown> | null;
  tech_approved_budget_eur: number | null;
  purchasing_actual_quota_eur: number | null;
  live_status: string;
  created_at: string;
  updated_at: string;
  supplier_name?: string | null;
  supplier_quote_currency?: string | null;
  lead_time_days?: number | null;
  urgency_level?: string | null;
  requester_department?: string | null;
  cloned_from_ticket_id?: string | null;
  rejection_reason?: string | null;
}

interface ApprovalRow {
  id: string;
  requisition_id: string;
  actor_uuid: string;
  action: string;
  old_payload: Record<string, unknown> | null;
  new_payload: Record<string, unknown> | null;
  created_at: string;
}

interface DepotTxRow {
  transaction_id: string;
  transaction_code: string;
  depot_id: string;
  catalog_item_id: string | null;
  movement_type: string;
  quantity: number | null;
  requisition_id?: string | null;
  origin_requisition_id?: string | null;
  target_building_id?: string | null;
  target_unit_label?: string | null;
  irsaliye_number?: string | null;
  irsaliye_doc_url?: string | null;
  invoice_number?: string | null;
  invoice_doc_url?: string | null;
  receipt_document_url?: string | null;
  supplier_name?: string | null;
  unit_cost_eur: number | null;
  final_valued_cost_eur: number | null;
  actor_name?: string | null;
  changed_fields?: Record<string, unknown> | null;
  notes?: string | null;
  created_at: string;
}

/**
 * GET /api/depot/item-history?item_id=<uuid>
 * Unified read-only Item Lifecycle History endpoint keyed strictly on
 * public.inventory_catalog(item_id). Aggregates:
 *  1) Catalog creation & supplier/commercial parameter updates
 *  2) Linked Purchase Requisitions & Approval audit logs
 *  3) Depot movements, inbound/outbound handovers & irsaliye/PDF receipts
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          error: 'Oturum doğrulanamadı. / Authentication required.',
          error_tr: 'Oturum doğrulanamadı.',
          error_en: 'Authentication required.',
        },
        { status: 401 }
      );
    }

    const itemId = (request.nextUrl.searchParams.get('item_id') || '').trim();
    if (!itemId) {
      return NextResponse.json(
        {
          error: 'item_id parametresi zorunludur. / item_id query parameter is required.',
          error_tr: 'item_id parametresi zorunludur.',
          error_en: 'item_id query parameter is required.',
        },
        { status: 400 }
      );
    }

    const eventTypeFilter = (
      request.nextUrl.searchParams.get('event_type') || 'ALL'
    )
      .trim()
      .toUpperCase();
    const dateFrom = (request.nextUrl.searchParams.get('date_from') || '').trim();
    const dateTo = (request.nextUrl.searchParams.get('date_to') || '').trim();

    const canViewFinancials = session.authorityTier <= 2;

    const [catalogRes, reqRes, txRes] = await Promise.all([
      supabaseAdmin
        .from('inventory_catalog')
        .select('*')
        .eq('item_id', itemId)
        .maybeSingle(),
      supabaseAdmin
        .from('purchase_requisitions')
        .select('*')
        .eq('catalog_item_id', itemId)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('depot_transactions')
        .select('*')
        .eq('catalog_item_id', itemId)
        .order('created_at', { ascending: false }),
    ]);

    if (catalogRes.error) {
      return NextResponse.json(
        { error: 'Katalog öğesi okunamadı: ' + catalogRes.error.message },
        { status: 500 }
      );
    }
    if (!catalogRes.data) {
      return NextResponse.json(
        {
          error: 'Katalog kalemi bulunamadı. / Catalog item not found.',
          error_tr: 'Katalog kalemi bulunamadı.',
          error_en: 'Catalog item not found.',
        },
        { status: 404 }
      );
    }

    const catalogItem = catalogRes.data as InventoryCatalogItem;
    const reqRows = (reqRes.data || []) as RequisitionRow[];
    const txRows = (txRes.data || []) as DepotTxRow[];

    const reqIds = reqRows.map((r) => r.id);
    let approvalRows: ApprovalRow[] = [];
    if (reqIds.length > 0) {
      const { data: appData } = await supabaseAdmin
        .from('requisition_approvals')
        .select('*')
        .in('requisition_id', reqIds)
        .order('created_at', { ascending: false });
      approvalRows = (appData || []) as ApprovalRow[];
    }

    // Collect actor UUIDs for human-readable labels
    const actorUuids = new Set<string>();
    reqRows.forEach((r) => {
      if (r.requesting_party_uuid) actorUuids.add(r.requesting_party_uuid);
    });
    approvalRows.forEach((a) => {
      if (a.actor_uuid) actorUuids.add(a.actor_uuid);
    });

    const userNameMap = new Map<string, string>();
    if (actorUuids.size > 0) {
      const { data: corpUsers } = await supabaseAdmin
        .from('corporate_users')
        .select('id, full_name, email')
        .in('id', Array.from(actorUuids));
      (corpUsers || []).forEach((u) => {
        const label =
          (typeof u.full_name === 'string' && u.full_name.trim()) ||
          (typeof u.email === 'string' && u.email.trim()) ||
          u.id;
        userNameMap.set(u.id, label);
      });
    }

    const reqById = new Map<string, RequisitionRow>();
    reqRows.forEach((r) => reqById.set(r.id, r));

    const allEvents: ItemLifecycleEvent[] = [];

    // 1. Catalog Introduction Baseline Event (if not already covered by a CATALOG_CREATED tx)
    const hasExplicitCatalogCreatedTx = txRows.some(
      (tx) => tx.movement_type === 'CATALOG_CREATED'
    );
    if (!hasExplicitCatalogCreatedTx && catalogItem.created_at) {
      allEvents.push({
        event_id: `cat-intro-${catalogItem.item_id}`,
        event_type: 'CATALOG_INTRODUCED',
        category_group: 'CATALOG',
        timestamp: catalogItem.created_at,
        title: `Catalog SKU Introduced (${catalogItem.legacy_code || catalogItem.item_id.slice(0, 8)})`,
        subtitle: catalogItem.item_name_en || catalogItem.item_name_tr,
        actor_label: 'Central Catalog',
        status_badge: catalogItem.lifecycle_status || 'ACTIVE',
        reference_code: catalogItem.legacy_code || catalogItem.barcode_ean || null,
        supplier_name: catalogItem.supplier_name || null,
        amount_eur: canViewFinancials ? catalogItem.base_cost_eur : null,
        currency: catalogItem.source_currency || 'GBP',
        notes: catalogItem.specification || null,
      });
    }

    // 2. Purchase Requisitions
    for (const req of reqRows) {
      const specs = (req.custom_technical_specs || {}) as Record<string, unknown>;
      const supplier =
        req.supplier_name ||
        (typeof specs.supplier_name === 'string' ? specs.supplier_name : null);
      const quoteOrBudget =
        req.purchasing_actual_quota_eur ?? req.tech_approved_budget_eur ?? null;
      const qtyRaw =
        specs.calculated_qty ?? specs.target_volume ?? specs.requested_quantity;
      const qty =
        qtyRaw !== undefined && qtyRaw !== null && Number.isFinite(Number(qtyRaw))
          ? Number(qtyRaw)
          : null;

      allEvents.push({
        event_id: `req-${req.id}`,
        event_type: 'REQUISITION_CREATED',
        category_group: 'REQUISITION',
        timestamp: req.created_at,
        title: `Requisition ${req.ticket_id}`,
        subtitle: req.cloned_from_ticket_id
          ? `Cloned from ${req.cloned_from_ticket_id}`
          : req.requester_department || req.handover_recipient_role,
        actor_label:
          userNameMap.get(req.requesting_party_uuid) ||
          req.handover_recipient_role,
        status_badge: req.live_status,
        reference_code: req.ticket_id,
        location_label: req.location_block_id,
        supplier_name: supplier,
        quantity: qty,
        unit_of_measure:
          (typeof specs.unit_of_measure === 'string'
            ? specs.unit_of_measure
            : catalogItem.unit_of_measure) || null,
        amount_eur: canViewFinancials ? quoteOrBudget : null,
        currency: req.supplier_quote_currency || 'EUR',
        notes:
          req.rejection_reason ||
          (typeof specs.purchasing_notes === 'string'
            ? specs.purchasing_notes
            : typeof specs.special_notes === 'string'
              ? specs.special_notes
              : null),
        cloned_from_ticket_id: req.cloned_from_ticket_id || null,
      });
    }

    // 3. Requisition Approvals & Decisions
    for (const app of approvalRows) {
      const parentReq = reqById.get(app.requisition_id);
      const newPayload = (app.new_payload || {}) as Record<string, unknown>;
      const statusBadge =
        typeof newPayload.status === 'string' ? newPayload.status : null;
      const payloadActor =
        typeof newPayload.actor_email === 'string'
          ? newPayload.actor_email
          : typeof newPayload.approver_email === 'string'
            ? newPayload.approver_email
            : null;
      const actorLabel =
        userNameMap.get(app.actor_uuid) || payloadActor || app.actor_uuid;
      const reason =
        typeof newPayload.rejection_reason === 'string'
          ? newPayload.rejection_reason
          : typeof newPayload.notes === 'string'
            ? newPayload.notes
            : null;
      const amountVal =
        newPayload.quota_eur !== undefined && newPayload.quota_eur !== null
          ? Number(newPayload.quota_eur)
          : newPayload.budget !== undefined && newPayload.budget !== null
            ? Number(newPayload.budget)
            : null;

      allEvents.push({
        event_id: `app-${app.id}`,
        event_type: 'REQUISITION_APPROVAL',
        category_group: 'APPROVAL',
        timestamp: app.created_at,
        title: app.action,
        subtitle: parentReq
          ? `Ticket ${parentReq.ticket_id} • ${parentReq.location_block_id}`
          : app.requisition_id,
        actor_label: actorLabel,
        status_badge: statusBadge,
        reference_code: parentReq?.ticket_id || null,
        location_label: parentReq?.location_block_id || null,
        supplier_name:
          typeof newPayload.supplier === 'string'
            ? newPayload.supplier
            : parentReq?.supplier_name || null,
        amount_eur:
          canViewFinancials && amountVal !== null && Number.isFinite(amountVal)
            ? amountVal
            : null,
        currency: 'EUR',
        notes: reason,
      });
    }

    // 4. Depot Transactions (Catalog Creation/Updates + Inbound/Outbound/Adjustments)
    for (const tx of txRows) {
      const isCatalogCreated = tx.movement_type === 'CATALOG_CREATED';
      const isCatalogUpdated =
        tx.movement_type === 'CATALOG_UPDATED' ||
        tx.movement_type === 'CATALOG_MODIFICATION';
      const isOutbound = tx.movement_type === 'OUTBOUND_HANDOVER';
      const isAdjustment = tx.movement_type === 'STOCK_ADJUSTMENT';

      const eventType: ItemLifecycleEvent['event_type'] = isCatalogCreated
        ? 'CATALOG_INTRODUCED'
        : isCatalogUpdated
          ? 'CATALOG_SUPPLIER_UPDATED'
          : isOutbound
            ? 'DEPOT_OUTBOUND'
            : isAdjustment
              ? 'DEPOT_ADJUSTMENT'
              : 'DEPOT_INBOUND';

      const categoryGroup: ItemLifecycleEvent['category_group'] =
        isCatalogCreated || isCatalogUpdated ? 'CATALOG' : 'DEPOT';

      const docUrl =
        tx.receipt_document_url?.trim() ||
        tx.irsaliye_doc_url?.trim() ||
        tx.invoice_doc_url?.trim() ||
        null;
      const docRef = tx.irsaliye_number || tx.invoice_number || null;

      let signedQty = Number(tx.quantity || 0);
      if (isOutbound) {
        signedQty = -Math.abs(signedQty);
      } else if (isAdjustment) {
        const fields = (tx.changed_fields?.fields || {}) as Record<
          string,
          unknown
        >;
        const delta = Number(fields.quantity_delta);
        if (Number.isFinite(delta) && delta !== 0) {
          signedQty = delta;
        }
      }

      const locationParts = [
        tx.depot_id,
        tx.target_building_id,
        tx.target_unit_label,
      ].filter(Boolean);

      allEvents.push({
        event_id: `tx-${tx.transaction_id}`,
        event_type: eventType,
        category_group: categoryGroup,
        timestamp: tx.created_at,
        title: `${tx.movement_type} (${tx.transaction_code})`,
        subtitle:
          tx.origin_requisition_id || tx.requisition_id
            ? `Req: ${tx.origin_requisition_id || tx.requisition_id}`
            : locationParts.join(' • '),
        actor_label: tx.actor_name || 'Depot System',
        status_badge: tx.movement_type,
        reference_code: tx.transaction_code,
        location_label: locationParts.join(' • ') || tx.depot_id,
        supplier_name: tx.supplier_name || null,
        quantity:
          isCatalogCreated || isCatalogUpdated ? null : signedQty,
        unit_of_measure: catalogItem.unit_of_measure || null,
        amount_eur: canViewFinancials
          ? Number(tx.final_valued_cost_eur || tx.unit_cost_eur || 0)
          : null,
        currency: 'EUR',
        document_url: docUrl,
        document_ref: docRef,
        notes: tx.notes || null,
      });
    }

    // Sort chronologically descending (newest first)
    allEvents.sort((a, b) => {
      const ta = new Date(a.timestamp).getTime() || 0;
      const tb = new Date(b.timestamp).getTime() || 0;
      return tb - ta;
    });

    const counts = {
      total: allEvents.length,
      catalog: allEvents.filter((e) => e.category_group === 'CATALOG').length,
      requisitions: allEvents.filter((e) => e.category_group === 'REQUISITION')
        .length,
      approvals: allEvents.filter((e) => e.category_group === 'APPROVAL').length,
      depot: allEvents.filter((e) => e.category_group === 'DEPOT').length,
    };

    const filteredEvents = allEvents.filter((ev) => {
      if (eventTypeFilter !== 'ALL' && ev.category_group !== eventTypeFilter) {
        return false;
      }
      if (dateFrom) {
        const fromMs = new Date(`${dateFrom}T00:00:00.000Z`).getTime();
        const evMs = new Date(ev.timestamp).getTime();
        if (Number.isFinite(fromMs) && evMs < fromMs) return false;
      }
      if (dateTo) {
        const toMs = new Date(`${dateTo}T23:59:59.999Z`).getTime();
        const evMs = new Date(ev.timestamp).getTime();
        if (Number.isFinite(toMs) && evMs > toMs) return false;
      }
      return true;
    });

    return NextResponse.json({
      success: true,
      item: catalogItem,
      canViewFinancials,
      counts,
      events: filteredEvents,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
