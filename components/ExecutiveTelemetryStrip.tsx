'use client';

import React from 'react';
import { PurchaseRequisition } from '@/types/requisition';
import { useCurrency } from '@/lib/currencyContext';
import { PURCHASING_HIGH_VALUE_ADVISORY_EUR } from '@/lib/rbac';

interface ExecutiveTelemetryStripProps {
  requisitions: PurchaseRequisition[];
  lang?: 'tr' | 'en';
}

export default function ExecutiveTelemetryStrip({
  requisitions,
  lang = 'tr',
}: ExecutiveTelemetryStripProps) {
  const { formatMoneyFromEurLegacy } = useCurrency();
  const approvedTickets = requisitions.filter(
    (r) => r.live_status === 'APPROVED'
  );
  const rejectedTickets = requisitions.filter(
    (r) => r.live_status === 'REJECTED'
  );
  const highValueAdvisoryTickets = requisitions.filter((r) => {
    const val = Number(
      r.purchasing_actual_quota_eur ?? r.tech_approved_budget_eur ?? 0
    );
    return (
      val > PURCHASING_HIGH_VALUE_ADVISORY_EUR &&
      r.live_status !== 'APPROVED' &&
      r.live_status !== 'REJECTED'
    );
  });

  const approvedCapital = approvedTickets.reduce(
    (acc, r) =>
      acc +
      Number(r.purchasing_actual_quota_eur ?? r.tech_approved_budget_eur ?? 0),
    0
  );

  const preservedCapital = rejectedTickets.reduce(
    (acc, r) =>
      acc +
      Number(r.purchasing_actual_quota_eur ?? r.tech_approved_budget_eur ?? 0),
    0
  );

  const advisoryCapital = highValueAdvisoryTickets.reduce(
    (acc, r) =>
      acc +
      Number(r.purchasing_actual_quota_eur ?? r.tech_approved_budget_eur ?? 0),
    0
  );

  const overrunExposure = requisitions.reduce((acc, r) => {
    const actual = Number(r.purchasing_actual_quota_eur || 0);
    const approved = Number(r.tech_approved_budget_eur || 0);
    return actual > approved ? acc + (actual - approved) : acc;
  }, 0);

  const totalClosed = approvedTickets.length + rejectedTickets.length;
  const rejectionRate =
    totalClosed > 0
      ? ((rejectedTickets.length / totalClosed) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="mb-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 font-sans">
      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex justify-between items-start gap-2">
          <div>
            <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              {lang === 'tr' ? 'Onaylanan Toplam Sermaye' : 'Approved Capital'}
            </span>
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
              {formatMoneyFromEurLegacy(approvedCapital)}
            </span>
          </div>
          <span className="text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800 shrink-0">
            {approvedTickets.length} {lang === 'tr' ? 'Talep' : 'Tickets'}
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-light mt-2 block">
          {lang === 'tr'
            ? 'Bağlanan kesin satın alma bütçesi'
            : 'Committed purchase order capital'}
        </span>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex justify-between items-start gap-2">
          <div>
            <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              {lang === 'tr'
                ? 'Korunan Sermaye (Reddedilen)'
                : 'Preserved Capital (Rejected)'}
            </span>
            <span className="text-2xl font-bold text-slate-700 dark:text-slate-200 mt-1 block">
              {formatMoneyFromEurLegacy(preservedCapital)}
            </span>
          </div>
          <span className="text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 shrink-0">
            %{rejectionRate} {lang === 'tr' ? 'Red' : 'Rejected'}
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-light mt-2 block">
          {lang === 'tr'
            ? 'Tek yönlü kilitle kapatılan talepler'
            : 'Locked via one-way rejection governance'}
        </span>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 shadow-xs bg-amber-50/20 dark:bg-amber-950/15">
        <div className="flex justify-between items-start gap-2">
          <div>
            <span className="block text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider">
              {lang === 'tr'
                ? '> €15.000 İç İnceleme'
                : '> €15,000 Internal Review'}
            </span>
            <span className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1 block">
              {formatMoneyFromEurLegacy(advisoryCapital)}
            </span>
          </div>
          <span className="text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2.5 py-1 rounded-full border border-amber-300 dark:border-amber-800 shrink-0">
            {highValueAdvisoryTickets.length}{' '}
            {lang === 'tr' ? 'Açık' : 'Open'}
          </span>
        </div>
        <span className="text-[11px] text-amber-700 dark:text-amber-400 font-light mt-2 block">
          {lang === 'tr'
            ? 'Satın Alma Müdürü + Yönetim Kurulu onayına açık'
            : 'Approvable by Purchasing Mgr & Tiers 0–1'}
        </span>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex justify-between items-start gap-2">
          <div>
            <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              {lang === 'tr' ? 'Bütçe Aşımı Maruziyeti' : 'Overrun Exposure'}
            </span>
            <span className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1 block">
              {formatMoneyFromEurLegacy(overrunExposure)}
            </span>
          </div>
          <span className="text-xs font-bold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2.5 py-1 rounded-full border border-rose-200 dark:border-rose-800 shrink-0">
            {lang === 'tr' ? 'Kota Farkı' : 'Variance'}
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-light mt-2 block">
          {lang === 'tr'
            ? 'Teknik limit üstü tedarikçi teklif toplamı'
            : 'Supplier quotes above technical ceiling'}
        </span>
      </div>
    </div>
  );
}
