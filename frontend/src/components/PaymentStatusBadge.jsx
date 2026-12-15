import { CheckCircle, Clock, XCircle } from 'lucide-react';
import { useLang } from '../context/LanguageContext';

export default function PaymentStatusBadge({ payment }) {
  const { t } = useLang();
  if (!payment) return null;

  const isVoid = Boolean(payment.is_void);
  const mode = String(payment.payment_mode || '').toUpperCase();
  const chequeStatus = String(payment.cheque_status || 'CLEARED').toUpperCase();
  const advRemaining = Number(payment.advance_remaining || 0);
  const isAdvance = String(payment.settlement_status || 'PAID').toUpperCase() === 'ADVANCE' || advRemaining > 0.001;
  const adjustedBills = Array.isArray(payment.allocations?.adjusted_bills)
    ? payment.allocations.adjusted_bills
    : [];
  const adjustedMonths = adjustedBills.map((b) => b.month_label).filter(Boolean).join(', ');

  if (isVoid) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">
        <XCircle className="h-3.5 w-3.5" />
        {t('VOID')}
      </span>
    );
  }

  if (mode === 'CHEQUE' && chequeStatus === 'BOUNCED') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">
        <XCircle className="h-3.5 w-3.5" />
        {t('BOUNCED')}
      </span>
    );
  }

  if (mode === 'CHEQUE' && chequeStatus === 'PENDING') {
    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">
          <Clock className="h-3.5 w-3.5" />
          {t('PENDING')}
        </span>
        {isAdvance && (
          <span className="text-[11px] font-semibold text-sky-700">{t('Advance')}</span>
        )}
      </div>
    );
  }

  const coverage = payment.coverage_summary || {};
  const upcomingAdvanceCount = Number(coverage.upcoming_advance_count || 0);
  const paidThroughLabel = coverage.paid_through_label || '';

  if (isAdvance) {
    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800">
          <Clock className="h-3.5 w-3.5" />
          {t('Advance')}
        </span>
        {upcomingAdvanceCount > 0 && paidThroughLabel ? (
          <span className="text-[11px] font-medium text-sky-700">
            {t('{count} Months Advance', { count: upcomingAdvanceCount })} · {t('Till')} {paidThroughLabel}
          </span>
        ) : (
          advRemaining > 0 && advRemaining < Number(payment.amount_received || 0) && (
            <span className="text-[11px] font-medium text-sky-700">
              ₹{advRemaining.toLocaleString('en-IN')} {t('unadjusted')}
            </span>
          )
        )}
        {adjustedMonths && (
          <span className="text-[11px] font-medium text-slate-500">
            {t('Adjusted')}: {adjustedMonths}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-start gap-0.5">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">
        <CheckCircle className="h-3.5 w-3.5" />
        {t('Paid')}
      </span>
      {adjustedMonths ? (
        <span className="text-[11px] font-medium text-slate-500">
          {t('Adjusted')}: {adjustedMonths}
        </span>
      ) : paidThroughLabel && coverage.paid_months?.length > 1 ? (
        <span className="text-[11px] font-medium text-slate-500">
          {t('Paid Through')}: {paidThroughLabel}
        </span>
      ) : null}
    </div>
  );
}
