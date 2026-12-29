import { formatTicketId } from '@/lib/formatUtils';
import { NextRequest, NextResponse } from 'next/server';
import { verifyApprovalToken } from '@/lib/tokenService';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { canApprovePurchaseRequisition } from '@/lib/rbac';
import type { AuthorityTier, RoleTier, TicketStatus } from '@/types/requisition';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');

  if (!token) {
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: 'GEÇERSİZ İŞLEM / INVALID ACTION',
        subtitle: 'TOKEN EKSİK / TOKEN MISSING',
        message:
          'Onay bağlantısında kriptografik belirteç (token) bulunamadı. / Token parameter is missing from the link.',
        statusColor: '#e11d48',
      }),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const payload = verifyApprovalToken(token);

  if (!payload) {
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: 'ONAY BAĞLANTISI GEÇERSİZ VEYA SÜRESİ DOLMUŞ',
        subtitle: 'TOKEN VERIFICATION FAILED',
        message:
          'Bu onay bağlantısının süresi dolmuş (72 saat) veya dijital imzası doğrulanamadı. / Approval token is invalid or has expired (72h limit).',
        statusColor: '#e11d48',
      }),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const { requisition_id, action, approver_email } = payload;
  const newStatus: TicketStatus =
    action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const isApproved = action === 'APPROVE';

  // 1. Verify approver authorization in public.corporate_users
  const { data: userRec } = await supabaseAdmin
    .from('corporate_users')
    .select('id, email, role, authority_tier, department, account_status')
    .ilike('email', approver_email.trim())
    .maybeSingle();

  if (
    !userRec ||
    String(userRec.account_status || 'ACTIVE').toUpperCase() === 'SUSPENDED' ||
    !canApprovePurchaseRequisition({
      role: userRec.role as RoleTier,
      authority_tier: userRec.authority_tier as AuthorityTier,
      department: userRec.department as string | null,
    })
  ) {
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: 'YETKİSİZ ONAY GİRİŞİMİ / UNAUTHORIZED',
        subtitle: '403 FORBIDDEN',
        message:
          'Bu e-posta hesabının satın alma taleplerini onaylama veya reddetme yetkisi bulunmamaktadır. / This account is not authorized to approve or reject purchase requisitions.',
        ticketId: requisition_id,
        approverEmail: approver_email,
        statusColor: '#e11d48',
      }),
      { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  // 2. Locate target requisition by UUID id or ticket_id
  let reqQuery = supabaseAdmin
    .from('purchase_requisitions')
    .select('id, ticket_id, live_status');
  if (UUID_REGEX.test(requisition_id)) {
    reqQuery = reqQuery.eq('id', requisition_id);
  } else {
    reqQuery = reqQuery.eq('ticket_id', requisition_id);
  }

  const { data: currentReq, error: findErr } = await reqQuery.maybeSingle();

  if (findErr || !currentReq) {
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: 'TALEP BULUNAMADI / NOT FOUND',
        subtitle: '404 REQUISITION NOT FOUND',
        message:
          'İlgili satın alma talebi veritabanında bulunamadı. / The referenced purchase requisition could not be found.',
        ticketId: requisition_id,
        approverEmail: approver_email,
        statusColor: '#e11d48',
      }),
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  // 3. Enforce strict One-Way Rejection Lock (409 Conflict)
  if (currentReq.live_status === 'REJECTED') {
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: 'TALEP KALICI OLARAK REDDEDİLMİŞ / ONE-WAY REJECTION LOCK',
        subtitle: '409 CONFLICT — IMMUTABLE RECORD',
        message:
          'Reddedilmiş bir satın alma talebi sonradan onaylanamaz veya yeniden açılamaz. Değişiklik gerekiyorsa Satın Alma Masası üzerinden "Yeni Talep Olarak Yeniden Gönder" seçeneğini kullanınız. / A rejected requisition is permanently locked and cannot be reopened or approved.',
        ticketId: currentReq.ticket_id,
        approverEmail: approver_email,
        statusColor: '#e11d48',
      }),
      { status: 409, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  // 4. Persist live_status update & aligned requisition_approvals audit record
  const { error: updateErr } = await supabaseAdmin
    .from('purchase_requisitions')
    .update({
      live_status: newStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', currentReq.id);

  if (updateErr) {
    const isLockErr = updateErr.message.includes('ONE_WAY_REJECTION_LOCK');
    return new NextResponse(
      renderHtmlResponse({
        success: false,
        title: isLockErr
          ? 'TEK YÖNLÜ RED KİLİDİ / ONE-WAY REJECTION LOCK'
          : 'GÜNCELLEME HATASI / UPDATE FAILED',
        subtitle: isLockErr ? '409 CONFLICT' : '500 DATABASE ERROR',
        message: updateErr.message,
        ticketId: currentReq.ticket_id,
        approverEmail: approver_email,
        statusColor: '#e11d48',
      }),
      {
        status: isLockErr ? 409 : 500,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }
    );
  }

  const { error: auditError } = await supabaseAdmin
    .from('requisition_approvals')
    .insert([
      {
        requisition_id: currentReq.id,
        actor_uuid: userRec.id,
        action: `EMAIL_TOKEN_${action}`,
        old_payload: { status: currentReq.live_status },
        new_payload: {
          status: newStatus,
          approver_email,
          actor_role: userRec.role,
          via: 'HMAC-SHA256',
        },
      },
    ]);

  if (auditError) {
    console.error('[API/APPROVE] Audit Insert Error:', auditError.message);
  }

  console.log(
    `[APPROVAL ENGINE] ✓ Action "${action}" executed successfully for Ticket ${formatTicketId(
      currentReq.ticket_id
    )} by ${approver_email}`
  );

  return new NextResponse(
    renderHtmlResponse({
      success: true,
      title: isApproved ? 'TALEP BAŞARIYLA ONAYLANDI' : 'TALEP REDDEDİLDİ',
      subtitle: isApproved
        ? 'REQUISITION OFFICIALLY APPROVED'
        : 'REQUISITION REJECTED',
      message: isApproved
        ? 'Sipariş emri aktif edilmiş ve satınalma alt-defterine işlenmiştir. Tedarikçi sevkiyatı başlatılabilir.'
        : 'Malzeme talebi kalıcı olarak reddedilmiştir. Gerekirse "Yeni Talep Olarak Yeniden Gönder" ile klonlanabilir.',
      ticketId: currentReq.ticket_id,
      approverEmail: approver_email,
      action,
      statusColor: isApproved ? '#10b981' : '#e11d48',
    }),
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

function renderHtmlResponse(params: {
  success: boolean;
  title: string;
  subtitle?: string;
  message: string;
  ticketId?: string;
  approverEmail?: string;
  action?: 'APPROVE' | 'REJECT';
  statusColor: string;
}): string {
  const {
    title,
    subtitle,
    message,
    ticketId,
    approverEmail,
    action,
    statusColor,
  } = params;

  const subtitleBlock = subtitle
    ? `<div style="font-size: 13px; font-weight: 700; color: #94a3b8; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.05em;">${subtitle}</div>`
    : '';

  const ticketTableBlock = ticketId
    ? `<table style="width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 28px; font-size: 13px;">
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); color: #94a3b8;">Talep Kodu / Ticket ID</td>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); font-weight: 700; color: #ffffff; text-align: right; font-family: monospace;">${ticketId}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); color: #94a3b8;">Yetkili Onaycı / Approver</td>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); font-weight: 600; color: #f59e0b; text-align: right;">${approverEmail}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); color: #94a3b8;">Güvenlik Doğrulaması</td>
          <td style="padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); font-weight: 700; color: #10b981; text-align: right;">HMAC-SHA256 Doğrulandı</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; color: #94a3b8;">İşlem Zamanı / Timestamp</td>
          <td style="padding: 10px 0; font-weight: 600; color: #cbd5e1; text-align: right;">${new Date().toLocaleString('tr-TR')}</td>
        </tr>
      </table>`
    : '';

  const symbol = action === 'APPROVE' ? '✓' : action === 'REJECT' ? '✕' : 'ℹ';

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - Caesar Purchasing Ledger</title>
</head>
<body style="margin: 0; padding: 0; background-color: #05080f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center;">
  <div style="width: 100%; max-width: 560px; margin: 40px 16px; background-color: #090d16; border: 1px solid #f59e0b; border-radius: 20px; overflow: hidden; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);">
    <div style="background: linear-gradient(135deg, rgba(245, 158, 11, 0.25) 0%, rgba(9, 13, 22, 0.95) 100%); padding: 32px 32px 24px; text-align: center; border-bottom: 1px solid rgba(245, 158, 11, 0.25);">
      <div style="display: inline-block; background-color: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); padding: 4px 14px; border-radius: 9999px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; color: #f59e0b; margin-bottom: 12px;">
        CAESAR RESORT & SPA — GOVERNANCE
      </div>
      <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #ffffff; letter-spacing: 0.05em; text-transform: uppercase;">
        ${title}
      </h1>
      ${subtitleBlock}
    </div>
    <div style="padding: 32px;">
      <div style="background-color: ${statusColor}15; border: 1px solid ${statusColor}40; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 24px;">
        <div style="font-size: 36px; line-height: 1; margin-bottom: 8px;">
          ${symbol}
        </div>
        <div style="font-size: 14px; font-weight: 600; color: #e2e8f0; line-height: 1.5;">
          ${message}
        </div>
      </div>
      ${ticketTableBlock}
      <div style="text-align: center;">
        <a href="/" style="display: inline-block; background-color: #f59e0b; color: #05080f; font-size: 13px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.05em; text-decoration: none; padding: 14px 32px; border-radius: 12px; box-shadow: 0 4px 14px rgba(245, 158, 11, 0.35);">
          ← Caesar Satınalma Defteri'ne Dön
        </a>
      </div>
    </div>
    <div style="background-color: #05080f; padding: 16px 32px; border-top: 1px solid rgba(255, 255, 255, 0.08); text-align: center; font-size: 11px; color: #64748b;">
      Afik Group &bull; Caesar Resort &amp; Spa Sub-Ledger System
    </div>
  </div>
</body>
</html>`;
}
