import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sendApprovalEmail } from '@/lib/emailService';
import { getSessionFromRequest } from '@/lib/authSession';
import {
  canApprovePurchaseRequisition,
  canCreatePurchaseRequisition,
  normalizeDepartmentCode,
  PURCHASING_HIGH_VALUE_ADVISORY_EUR,
} from '@/lib/rbac';
import type { TicketStatus } from '@/types/requisition';

const clampNumeric = (num: number, max = 99999999.99) =>
  Math.min(Math.max(Number(num) || 0, 0), max);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function generateTicketCode(): string {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}`;
  const hex = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `REQ-${ym}-${hex}`;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          error: 'Authentication required. / Oturum doğrulanamadı.',
          error_en: 'Authentication required.',
          error_tr: 'Oturum doğrulanamadı.',
        },
        { status: 401 }
      );
    }

    if (!canCreatePurchaseRequisition(session)) {
      return NextResponse.json(
        {
          error:
            'Forbidden (403): Read-only Tier 4 accounts cannot create purchase requisitions. / Yetkisiz işlem (403): Yalnızca okuma yetkisine sahip Kademe 4 hesaplar satın alma talebi oluşturamaz.',
          error_en:
            'Forbidden (403): Read-only Tier 4 accounts cannot create purchase requisitions.',
          error_tr:
            'Yetkisiz işlem (403): Yalnızca okuma yetkisine sahip Kademe 4 hesaplar satın alma talebi oluşturamaz.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;

    const catalogItemId = String(body.catalog_item_id || '').trim();
    const locationBlockId = String(
      body.location_block_id || body.block_id || ''
    ).trim();

    if (!catalogItemId || !UUID_REGEX.test(catalogItemId)) {
      return NextResponse.json(
        {
          error:
            'Geçerli bir catalog_item_id (UUID) zorunludur. / A valid catalog_item_id (UUID) is required.',
          error_tr: 'Geçerli bir catalog_item_id (UUID) zorunludur.',
          error_en: 'A valid catalog_item_id (UUID) is required.',
        },
        { status: 400 }
      );
    }

    if (!locationBlockId) {
      return NextResponse.json(
        {
          error:
            'Lokasyon / Blok (location_block_id) zorunludur. / Location block ID is required.',
          error_tr: 'Lokasyon / Blok (location_block_id) zorunludur.',
          error_en: 'Location block ID is required.',
        },
        { status: 400 }
      );
    }

    const { data: catalogItem, error: catErr } = await supabaseAdmin
      .from('inventory_catalog')
      .select('item_id, item_name_tr, item_name_en, supplier_name')
      .eq('item_id', catalogItemId)
      .maybeSingle();

    if (catErr || !catalogItem) {
      return NextResponse.json(
        {
          error:
            'Seçilen katalog kalemi bulunamadı. / Selected catalog item not found.',
          error_tr: 'Seçilen katalog kalemi bulunamadı.',
          error_en: 'Selected catalog item not found.',
        },
        { status: 404 }
      );
    }

    const requestedTicketId =
      typeof body.ticket_id === 'string' && body.ticket_id.trim()
        ? body.ticket_id.trim()
        : generateTicketCode();

    const techApprovedBudgetEur = clampNumeric(
      Number(body.tech_approved_budget_eur ?? body.estimated_total_eur ?? 0)
    );
    const purchasingActualQuotaEur =
      body.purchasing_actual_quota_eur !== undefined &&
      body.purchasing_actual_quota_eur !== null &&
      String(body.purchasing_actual_quota_eur).trim() !== ''
        ? clampNumeric(Number(body.purchasing_actual_quota_eur))
        : null;

    const supplierName =
      typeof body.supplier_name === 'string' && body.supplier_name.trim()
        ? body.supplier_name.trim()
        : catalogItem.supplier_name || null;
    const supplierQuoteCurrency =
      typeof body.supplier_quote_currency === 'string' &&
      body.supplier_quote_currency.trim()
        ? body.supplier_quote_currency.trim().toUpperCase()
        : null;
    const leadTimeDays =
      body.lead_time_days !== undefined &&
      body.lead_time_days !== null &&
      String(body.lead_time_days).trim() !== ''
        ? Math.max(0, Math.round(Number(body.lead_time_days) || 0))
        : null;
    const urgencyLevel =
      typeof body.urgency_level === 'string' && body.urgency_level.trim()
        ? body.urgency_level.trim().toUpperCase()
        : 'STANDARD';
    const requesterDepartment =
      typeof body.requester_department === 'string' &&
      body.requester_department.trim()
        ? body.requester_department.trim()
        : normalizeDepartmentCode(session.department);
    const clonedFromTicketId =
      typeof body.cloned_from_ticket_id === 'string' &&
      body.cloned_from_ticket_id.trim()
        ? body.cloned_from_ticket_id.trim()
        : null;

    const customSpecs =
      body.custom_technical_specs &&
      typeof body.custom_technical_specs === 'object' &&
      !Array.isArray(body.custom_technical_specs)
        ? ({
            ...(body.custom_technical_specs as Record<string, unknown>),
          } as Record<string, unknown>)
        : {};

    if (supplierName && !customSpecs.supplier_name) {
      customSpecs.supplier_name = supplierName;
    }
    if (body.target_volume !== undefined) {
      customSpecs.target_volume = Number(body.target_volume) || 0;
    }
    if (body.calculated_qty !== undefined) {
      customSpecs.calculated_qty = Number(body.calculated_qty) || 0;
    }
    customSpecs.initiator_name = session.fullName || session.email;
    customSpecs.initiator_email = session.email;
    if (clonedFromTicketId) {
      customSpecs.cloned_from_ticket_id = clonedFromTicketId;
    }

    const initialStatus: TicketStatus =
      body.live_status === 'DRAFTING' ||
      body.live_status === 'TECH_REVIEW' ||
      body.live_status === 'PURCHASING_SOURCING'
        ? body.live_status
        : 'TECH_REVIEW';

    const insertPayload = {
      ticket_id: requestedTicketId,
      location_block_id: locationBlockId,
      requesting_party_uuid: session.userId,
      handover_recipient_role: session.role,
      catalog_item_id: catalogItemId,
      custom_technical_specs: customSpecs,
      tech_approved_budget_eur: techApprovedBudgetEur,
      purchasing_actual_quota_eur: purchasingActualQuotaEur,
      live_status: initialStatus,
      supplier_name: supplierName,
      supplier_quote_currency: supplierQuoteCurrency,
      lead_time_days: leadTimeDays,
      urgency_level: urgencyLevel,
      requester_department: requesterDepartment,
      cloned_from_ticket_id: clonedFromTicketId,
    };

    const { data: newTicket, error: dbError } = await supabaseAdmin
      .from('purchase_requisitions')
      .insert([insertPayload])
      .select('*, catalog_item:inventory_catalog(*)')
      .single();

    if (dbError || !newTicket) {
      console.error('[API/REQUISITION] Insert Error:', dbError?.message);
      return NextResponse.json(
        { error: dbError?.message || 'Talep oluşturulamadı.' },
        { status: 400 }
      );
    }

    await supabaseAdmin.from('requisition_approvals').insert([
      {
        requisition_id: newTicket.id,
        actor_uuid: session.userId,
        action: clonedFromTicketId
          ? 'TICKET_RESUBMITTED_FROM_REJECTED'
          : 'TICKET_CREATED_TECH_OFFICE',
        new_payload: {
          status: initialStatus,
          budget: techApprovedBudgetEur,
          actor_email: session.email,
          actor_name: session.fullName,
          cloned_from_ticket_id: clonedFromTicketId,
        },
      },
    ]);

    // Optional SMTP notification when SMTP credentials are configured
    if (
      body.send_email !== false &&
      process.env.GMAIL_USER &&
      process.env.GMAIL_APP_PASSWORD
    ) {
      try {
        await sendApprovalEmail({
          ticketId: newTicket.ticket_id,
          materialName: catalogItem.item_name_en || catalogItem.item_name_tr,
          block: locationBlockId,
          quantity: Number(body.calculated_qty || body.requested_quantity || 1),
          totalEur: purchasingActualQuotaEur ?? techApprovedBudgetEur,
          overrunPct: Number(body.variance_pct || 0),
          approverEmail: 'farhadmokhtari22@gmail.com',
          approverName: 'Approval Desk',
        });
      } catch (mailError: unknown) {
        const errorMsg =
          mailError instanceof Error ? mailError.message : String(mailError);
        console.error('[API/REQUISITION] Email Dispatch Warning:', errorMsg);
      }
    }

    return NextResponse.json(
      { success: true, data: newTicket },
      { status: 201 }
    );
  } catch (error: unknown) {
    const errorMsg =
      error instanceof Error ? error.message : 'Internal server error';
    console.error('[API/REQUISITION] Unexpected Server Error:', error);
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  }
}

type PatchAction =
  | 'APPROVE'
  | 'REJECT'
  | 'TECH_APPROVE'
  | 'UPDATE_QUOTA'
  | 'BATCH_APPROVE'
  | 'BATCH_REJECT';

interface ExistingRequisitionRow {
  id: string;
  ticket_id: string;
  live_status: TicketStatus;
  tech_approved_budget_eur: number | null;
  purchasing_actual_quota_eur: number | null;
  custom_technical_specs: Record<string, unknown> | null;
  supplier_name?: string | null;
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          error: 'Authentication required. / Oturum doğrulanamadı.',
          error_en: 'Authentication required.',
          error_tr: 'Oturum doğrulanamadı.',
        },
        { status: 401 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || '')
      .trim()
      .toUpperCase() as PatchAction;

    if (!action) {
      return NextResponse.json(
        { error: 'action alanı zorunludur. / action is required.' },
        { status: 400 }
      );
    }

    // Batch Approve / Reject (Tiers 0–1 + Purchasing Manager across ALL amounts)
    if (action === 'BATCH_APPROVE' || action === 'BATCH_REJECT') {
      if (!canApprovePurchaseRequisition(session)) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Only Purchasing Manager, Executive, or System Admin can approve or reject requisitions.',
            error_tr:
              'Yetkisiz işlem (403): Talep onaylama/reddetme yetkisi yalnızca Satın Alma Müdürü, Yönetim Kurulu veya Sistem Yöneticisine aittir.',
            error_en:
              'Forbidden (403): Only Purchasing Manager, Executive, or System Admin can approve or reject requisitions.',
          },
          { status: 403 }
        );
      }

      const rawIds = Array.isArray(body.ids) ? body.ids : [];
      const ids = rawIds
        .map((v) => String(v || '').trim())
        .filter((v) => UUID_REGEX.test(v));
      if (ids.length === 0) {
        return NextResponse.json(
          { error: 'Geçerli talep ID listesi zorunludur. / Valid ids required.' },
          { status: 400 }
        );
      }

      const { data: existingRows, error: fetchErr } = await supabaseAdmin
        .from('purchase_requisitions')
        .select('id, ticket_id, live_status, tech_approved_budget_eur, purchasing_actual_quota_eur')
        .in('id', ids);

      if (fetchErr) {
        return NextResponse.json(
          { error: fetchErr.message },
          { status: 500 }
        );
      }

      const rows = (existingRows || []) as ExistingRequisitionRow[];
      const lockedRejected = rows.filter((r) => r.live_status === 'REJECTED');
      if (lockedRejected.length > 0) {
        return NextResponse.json(
          {
            error: `One-Way Rejection Lock (409 Conflict): Rejected requisition(s) [${lockedRejected
              .map((r) => r.ticket_id)
              .join(', ')}] cannot be modified or reopened.`,
            error_tr: `Tek Yönlü Red Kilidi (409 Conflict): Reddedilmiş talepler [${lockedRejected
              .map((r) => r.ticket_id)
              .join(', ')}] yeniden açılamaz veya değiştirilemez.`,
            error_en: `One-Way Rejection Lock (409 Conflict): Rejected requisition(s) cannot be modified or reopened.`,
            code: 'ONE_WAY_REJECTION_LOCK',
          },
          { status: 409 }
        );
      }

      const nextStatus: TicketStatus =
        action === 'BATCH_APPROVE' ? 'APPROVED' : 'REJECTED';
      const rejectionReason =
        nextStatus === 'REJECTED' &&
        typeof body.rejection_reason === 'string' &&
        body.rejection_reason.trim()
          ? body.rejection_reason.trim()
          : null;

      const updateFields: Record<string, unknown> = {
        live_status: nextStatus,
        updated_at: new Date().toISOString(),
      };
      if (rejectionReason) {
        updateFields.rejection_reason = rejectionReason;
      }

      const { data: updatedRows, error: updErr } = await supabaseAdmin
        .from('purchase_requisitions')
        .update(updateFields)
        .in('id', ids)
        .select('*, catalog_item:inventory_catalog(*)');

      if (updErr) {
        const statusCode = updErr.message.includes('ONE_WAY_REJECTION_LOCK')
          ? 409
          : 500;
        return NextResponse.json({ error: updErr.message }, { status: statusCode });
      }

      const auditInserts = rows.map((r) => ({
        requisition_id: r.id,
        actor_uuid: session.userId,
        action: `${session.role}_${nextStatus}_BATCH`,
        old_payload: { status: r.live_status },
        new_payload: {
          status: nextStatus,
          batch: true,
          actor_email: session.email,
          actor_name: session.fullName,
          rejection_reason: rejectionReason,
        },
      }));
      if (auditInserts.length > 0) {
        await supabaseAdmin.from('requisition_approvals').insert(auditInserts);
      }

      return NextResponse.json({
        success: true,
        data: updatedRows || [],
      });
    }

    // Single Requisition Operations
    const id = String(body.id || '').trim();
    const ticketIdParam = String(body.ticket_id || '').trim();
    if (!id && !ticketIdParam) {
      return NextResponse.json(
        { error: 'id veya ticket_id zorunludur. / id or ticket_id is required.' },
        { status: 400 }
      );
    }

    let query = supabaseAdmin.from('purchase_requisitions').select('*');
    if (id && UUID_REGEX.test(id)) {
      query = query.eq('id', id);
    } else {
      query = query.eq('ticket_id', ticketIdParam || id);
    }

    const { data: existing, error: findErr } = await query.maybeSingle();
    if (findErr) {
      return NextResponse.json({ error: findErr.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json(
        {
          error: 'Satın alma talebi bulunamadı. / Purchase requisition not found.',
          error_tr: 'Satın alma talebi bulunamadı.',
          error_en: 'Purchase requisition not found.',
        },
        { status: 404 }
      );
    }

    const current = existing as ExistingRequisitionRow;

    // Strict One-Way Rejection Lock: permanently immutable once REJECTED
    if (current.live_status === 'REJECTED') {
      return NextResponse.json(
        {
          error: `One-Way Rejection Lock (409 Conflict): Ticket ${current.ticket_id} is permanently REJECTED and cannot be reopened or modified. Use "Resubmit as New Request" instead.`,
          error_tr: `Tek Yönlü Red Kilidi (409 Conflict): ${current.ticket_id} talebi kalıcı olarak REDDEDİLDİ ve yeniden açılamaz. Lütfen "Yeni Talep Olarak Yeniden Gönder" seçeneğini kullanın.`,
          error_en: `One-Way Rejection Lock (409 Conflict): Ticket ${current.ticket_id} is permanently REJECTED and cannot be reopened or modified.`,
          code: 'ONE_WAY_REJECTION_LOCK',
        },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();

    if (action === 'APPROVE' || action === 'REJECT') {
      if (!canApprovePurchaseRequisition(session)) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Only Purchasing Manager, Executive, or System Admin can approve or reject requisitions.',
            error_tr:
              'Yetkisiz işlem (403): Talep onaylama/reddetme yetkisi yalnızca Satın Alma Müdürü, Yönetim Kurulu veya Sistem Yöneticisine aittir.',
            error_en:
              'Forbidden (403): Only Purchasing Manager, Executive, or System Admin can approve or reject requisitions.',
          },
          { status: 403 }
        );
      }

      const nextStatus: TicketStatus =
        action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const rejectionReason =
        nextStatus === 'REJECTED' &&
        typeof body.rejection_reason === 'string' &&
        body.rejection_reason.trim()
          ? body.rejection_reason.trim()
          : null;

      const existingSpecs = {
        ...(current.custom_technical_specs || {}),
      } as Record<string, unknown>;
      existingSpecs.approver_name = session.fullName || session.email;
      existingSpecs.approver_email = session.email;

      const effectiveEur = Number(
        current.purchasing_actual_quota_eur ??
          current.tech_approved_budget_eur ??
          0
      );
      const isAdvisoryHighValue =
        effectiveEur > PURCHASING_HIGH_VALUE_ADVISORY_EUR;

      const updatePayload: Record<string, unknown> = {
        live_status: nextStatus,
        custom_technical_specs: existingSpecs,
        updated_at: nowIso,
      };
      if (rejectionReason) {
        updatePayload.rejection_reason = rejectionReason;
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('purchase_requisitions')
        .update(updatePayload)
        .eq('id', current.id)
        .select('*, catalog_item:inventory_catalog(*)')
        .single();

      if (updErr) {
        const statusCode = updErr.message.includes('ONE_WAY_REJECTION_LOCK')
          ? 409
          : 500;
        return NextResponse.json(
          { error: updErr.message },
          { status: statusCode }
        );
      }

      await supabaseAdmin.from('requisition_approvals').insert([
        {
          requisition_id: current.id,
          actor_uuid: session.userId,
          action: `${session.role}_${nextStatus}`,
          old_payload: { status: current.live_status },
          new_payload: {
            status: nextStatus,
            actor_email: session.email,
            actor_name: session.fullName,
            effective_eur: effectiveEur,
            advisory_high_value: isAdvisoryHighValue,
            rejection_reason: rejectionReason,
          },
        },
      ]);

      return NextResponse.json({
        success: true,
        advisoryHighValue: isAdvisoryHighValue,
        data: updated,
      });
    }

    if (action === 'TECH_APPROVE') {
      const allowedTechApprove =
        session.authorityTier <= 1 ||
        session.role === 'TECH_OFFICE_MANAGER' ||
        (session.authorityTier === 2 &&
          normalizeDepartmentCode(session.department) === 'TECHNICAL_OFFICE');

      if (!allowedTechApprove) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Only Technical Office Manager or Tiers 0–1 can lock technical budget.',
            error_tr:
              'Yetkisiz işlem (403): Teknik bütçe kilitleme yetkisi yalnızca Teknik Ofis Müdürü veya Kademe 0–1 yöneticilerine aittir.',
            error_en:
              'Forbidden (403): Only Technical Office Manager or Tiers 0–1 can lock technical budget.',
          },
          { status: 403 }
        );
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('purchase_requisitions')
        .update({
          live_status: 'PURCHASING_SOURCING',
          updated_at: nowIso,
        })
        .eq('id', current.id)
        .select('*, catalog_item:inventory_catalog(*)')
        .single();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }

      await supabaseAdmin.from('requisition_approvals').insert([
        {
          requisition_id: current.id,
          actor_uuid: session.userId,
          action: 'TECH_OFFICE_MANAGER_APPROVED',
          old_payload: { status: current.live_status },
          new_payload: {
            status: 'PURCHASING_SOURCING',
            actor_email: session.email,
            actor_name: session.fullName,
          },
        },
      ]);

      return NextResponse.json({ success: true, data: updated });
    }

    if (action === 'UPDATE_QUOTA') {
      const allowedPurchasingUpdate =
        session.authorityTier <= 1 ||
        session.role === 'PURCHASING_MANAGER' ||
        session.role === 'PURCHASING_AGENT' ||
        normalizeDepartmentCode(session.department) === 'PURCHASING';

      if (!allowedPurchasingUpdate || session.authorityTier >= 4) {
        return NextResponse.json(
          {
            error:
              'Forbidden (403): Not authorized to enter purchasing supplier quotes.',
            error_tr:
              'Yetkisiz işlem (403): Tedarikçi kotası girme yetkiniz bulunmamaktadır.',
            error_en:
              'Forbidden (403): Not authorized to enter purchasing supplier quotes.',
          },
          { status: 403 }
        );
      }

      const quotaEur = clampNumeric(
        Number(body.purchasing_actual_quota_eur ?? body.quota_eur ?? 0)
      );
      const supplierName =
        typeof body.supplier_name === 'string' && body.supplier_name.trim()
          ? body.supplier_name.trim()
          : current.supplier_name || null;
      const supplierCurrency =
        typeof body.supplier_quote_currency === 'string' &&
        body.supplier_quote_currency.trim()
          ? body.supplier_quote_currency.trim().toUpperCase()
          : null;
      const leadTimeDays =
        body.lead_time_days !== undefined &&
        body.lead_time_days !== null &&
        String(body.lead_time_days).trim() !== ''
          ? Math.max(0, Math.round(Number(body.lead_time_days) || 0))
          : null;
      const purchasingNotes =
        typeof body.purchasing_notes === 'string'
          ? body.purchasing_notes.trim()
          : '';

      const existingSpecs = {
        ...(current.custom_technical_specs || {}),
      } as Record<string, unknown>;
      if (supplierName) existingSpecs.supplier_name = supplierName;
      if (purchasingNotes) existingSpecs.purchasing_notes = purchasingNotes;
      existingSpecs.quota_overrun =
        quotaEur > Number(current.tech_approved_budget_eur || 0);

      // Keep PURCHASING_SOURCING unless caller explicitly approves and holds approval authority
      const finalizeApprove =
        Boolean(body.finalize_approve) && canApprovePurchaseRequisition(session);
      const escalateToExec = Boolean(body.escalate_to_exec);
      const nextStatus: TicketStatus = finalizeApprove
        ? 'APPROVED'
        : escalateToExec
          ? 'EXECUTIVE_RATIFICATION'
          : 'PURCHASING_SOURCING';

      const updateFields: Record<string, unknown> = {
        purchasing_actual_quota_eur: quotaEur,
        live_status: nextStatus,
        custom_technical_specs: existingSpecs,
        supplier_name: supplierName,
        updated_at: nowIso,
      };
      if (supplierCurrency) {
        updateFields.supplier_quote_currency = supplierCurrency;
      }
      if (leadTimeDays !== null) {
        updateFields.lead_time_days = leadTimeDays;
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('purchase_requisitions')
        .update(updateFields)
        .eq('id', current.id)
        .select('*, catalog_item:inventory_catalog(*)')
        .single();

      if (updErr) {
        const statusCode = updErr.message.includes('ONE_WAY_REJECTION_LOCK')
          ? 409
          : 500;
        return NextResponse.json(
          { error: updErr.message },
          { status: statusCode }
        );
      }

      await supabaseAdmin.from('requisition_approvals').insert([
        {
          requisition_id: current.id,
          actor_uuid: session.userId,
          action: finalizeApprove
            ? 'SUPPLIER_QUOTA_FINALIZED_AND_APPROVED'
            : escalateToExec
              ? 'ESCALATED_TO_EXECUTIVE'
              : 'SUPPLIER_QUOTA_UPDATED',
          old_payload: {
            status: current.live_status,
            quota_eur: current.purchasing_actual_quota_eur,
          },
          new_payload: {
            quota_eur: quotaEur,
            supplier: supplierName,
            status: nextStatus,
            advisory_high_value: quotaEur > PURCHASING_HIGH_VALUE_ADVISORY_EUR,
            actor_email: session.email,
            actor_name: session.fullName,
          },
        },
      ]);

      return NextResponse.json({ success: true, data: updated });
    }

    return NextResponse.json(
      { error: `Unsupported action: ${action}` },
      { status: 400 }
    );
  } catch (error: unknown) {
    const errorMsg =
      error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  }
}
