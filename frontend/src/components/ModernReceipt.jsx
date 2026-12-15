import { ShieldCheck } from 'lucide-react';

const ONES = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const underThousandToWords = (n) => {
  const words = [];
  const hundreds = Math.floor(n / 100);
  const remainder = n % 100;
  if (hundreds) {
    words.push(ONES[hundreds], 'Hundred');
    if (remainder) words.push('and');
  }
  if (remainder < 20) {
    if (remainder) words.push(ONES[remainder]);
  } else {
    const ten = Math.floor(remainder / 10);
    const unit = remainder % 10;
    words.push(TENS[ten]);
    if (unit) words.push(ONES[unit]);
  }
  return words.join(' ') || 'Zero';
};

const integerToIndianWords = (n) => {
  if (n >= 10000000) {
    const crore = Math.floor(n / 10000000);
    const rem = n % 10000000;
    return rem ? `${integerToIndianWords(crore)} Crore ${integerToIndianWords(rem)}` : `${integerToIndianWords(crore)} Crore`;
  }
  if (n >= 100000) {
    const lakh = Math.floor(n / 100000);
    const rem = n % 100000;
    return rem ? `${integerToIndianWords(lakh)} Lakh ${integerToIndianWords(rem)}` : `${integerToIndianWords(lakh)} Lakh`;
  }
  if (n >= 1000) {
    const thousand = Math.floor(n / 1000);
    const rem = n % 1000;
    return rem ? `${integerToIndianWords(thousand)} Thousand ${integerToIndianWords(rem)}` : `${integerToIndianWords(thousand)} Thousand`;
  }
  return underThousandToWords(n);
};

export const amountToIndianWords = (amount) => {
  const abs = Math.round(Math.abs(Number(amount || 0)) * 100) / 100;
  let rupees = Math.floor(abs);
  let paise = Math.round((abs - rupees) * 100);
  if (paise === 100) {
    rupees += 1;
    paise = 0;
  }
  let text = `Rupees ${integerToIndianWords(rupees)}`;
  if (paise > 0) text += ` and Paise ${integerToIndianWords(paise)}`;
  return `${Number(amount) < 0 ? 'Minus ' : ''}${text} Only`;
};

const formatDate = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : (value || 'N/A');
};

const formatMoney = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;

export const buildLineItemsFromPayment = (payment) => {
  if (Array.isArray(payment?.line_items) && payment.line_items.length > 0) {
    const waivedMonths = (payment?.allocations?.bills || [])
      .filter((entry) => entry.late_fee_waived)
      .map((entry) => entry.month_label || 'Maintenance');
    return {
      lineItems: payment.line_items,
      waivedNote: waivedMonths.length ? `Late fee waived for ${waivedMonths.join(', ')}.` : '',
    };
  }
  const alloc = payment?.allocations;
  if (alloc && typeof alloc === 'object') {
    const items = [];
    const waivedMonths = [];
    (alloc.bills || []).forEach((entry) => {
      const mLabel = entry.month_label || 'Maintenance';
      const baseApplied = Number(entry.base_applied || 0);
      const lateApplied = Number(entry.late_fee_applied || 0);
      if (baseApplied > 0) {
        items.push({ description: 'Monthly Maintenance Charge', detail: mLabel, amount: baseApplied });
      }
      if (lateApplied > 0) {
        items.push({ description: 'Late Payment Fee', detail: mLabel, amount: lateApplied });
      }
      if (baseApplied <= 0 && lateApplied <= 0 && Number(entry.amount || 0) > 0) {
        items.push({ description: 'Monthly Maintenance Charge', detail: mLabel, amount: Number(entry.amount || 0) });
      }
      if (entry.late_fee_waived) waivedMonths.push(mLabel);
    });
    const advAdded = Number(alloc.advance_added || 0);
    const adjustedBills = Array.isArray(alloc.adjusted_bills) ? alloc.adjusted_bills : [];
    if (advAdded > 0) {
      let detailNote = 'Upcoming Months';
      if (adjustedBills.length > 0) {
        const adjLabels = adjustedBills.map((a) => a.month_label).filter(Boolean).join(', ');
        const advRem = Number(payment?.advance_remaining || 0);
        detailNote = `Adjusted: ${adjLabels}${advRem > 0.001 ? ` · Rs. ${advRem.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} unadjusted` : ''}`;
      }
      items.push({ description: 'Advance Maintenance Credit', detail: detailNote, amount: advAdded });
    }
    if (items.length > 0) {
      return {
        lineItems: items,
        waivedNote: waivedMonths.length ? `Late fee waived for ${waivedMonths.join(', ')}.` : '',
      };
    }
  }
  return {
    lineItems: [
      {
        description: 'Monthly Maintenance Charges',
        detail: String(payment?.months_covered || 'Maintenance').split(/\s*\|\s*Remaining Due:/i)[0].trim() || 'Maintenance',
        amount: Number(payment?.amount_received || 0),
      },
    ],
    waivedNote: '',
  };
};

export default function ModernReceipt({
  settings = {},
  receipt = {},
  lineItems = null,
  waivedNote = '',
  compact = false,
}) {
  const themeColor = settings.receipt_theme_color || '#02AFF8';
  const paperSize = String(settings.receipt_paper_size || 'A4').toUpperCase();
  const societyName = settings.society_name || 'Rudraksh Society';
  const societyAddress = settings.society_address || 'Ambawadi, Ahmedabad';
  const registrationNo = settings.registration_no || 'REG/2026/001';
  const societyUpiId = settings.society_upi_id || '';
  const footerNote = settings.receipt_footer_note || 'Thank you for timely maintenance payment.';
  const signatoryLabel = settings.authorized_signatory_label || 'Authorized Signatory';
  const logoData = settings.society_logo_data || null;
  const signatureData = settings.signature_image_data || null;
  const stampData = settings.stamp_image_data || null;

  const isVoid = Boolean(receipt.is_void);
  const rawMode = String(receipt.payment_mode || 'CASH').toUpperCase();
  const modeLabel = rawMode === 'UPI' ? 'UPI' : rawMode.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const chequeStatus = String(receipt.cheque_status || 'CLEARED').toUpperCase();
  const settlementStatus = String(receipt.settlement_status || 'PAID').toUpperCase();
  const isAdvanceUnadjusted = settlementStatus === 'ADVANCE' || Number(receipt.advance_remaining || 0) > 0.001;

  let statusLabel = 'PAID';
  let statusClass = 'border-emerald-300 bg-emerald-50 text-emerald-800';
  if (isVoid) {
    statusLabel = 'VOID / CANCELLED';
    statusClass = 'border-rose-300 bg-rose-50 text-rose-800';
  } else if (rawMode === 'CHEQUE' && chequeStatus === 'BOUNCED') {
    statusLabel = 'CHEQUE BOUNCED';
    statusClass = 'border-rose-300 bg-rose-50 text-rose-800';
  } else if (rawMode === 'CHEQUE' && chequeStatus === 'PENDING') {
    statusLabel = 'PENDING CLEARANCE';
    statusClass = 'border-amber-300 bg-amber-50 text-amber-800';
  } else if (isAdvanceUnadjusted) {
    statusLabel = 'ADVANCE';
    statusClass = 'border-sky-300 bg-sky-50 text-sky-800';
  }

  const occupancyMap = {
    SELF_OCCUPIED: 'Self-Occupied',
    RENTED: 'Rented',
    VACANT: 'Vacant',
  };
  const occupancyLabel = occupancyMap[String(receipt.occupancy_status || 'SELF_OCCUPIED').toUpperCase()] || 'Self-Occupied';

  const items = lineItems && lineItems.length
    ? lineItems
    : [{
      description: 'Monthly Maintenance Charges',
      detail: receipt.period_label || 'Maintenance',
      amount: Number(receipt.amount_received || 0),
    }];

  let subtotal = 0;
  let discountTotal = Number(receipt.discount_amount || 0);
  items.forEach((item) => {
    const amt = Number(item.amount || 0);
    if (item.is_credit) discountTotal += Math.abs(amt);
    else subtotal += amt;
  });

  const amountPaid = Number(receipt.amount_received ?? Math.max(0, subtotal - discountTotal));
  const remainingDue = Number(receipt.remaining_due || 0);
  const advanceBalance = Number(receipt.advance_balance || 0);
  const periodLabel = receipt.period_label
    || String(receipt.months_covered || 'Maintenance').split(/\s*\|\s*Remaining Due:/i)[0].trim()
    || 'Maintenance';

  return (
    <article
      className={`relative overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm print:rounded-none print:border-0 print:shadow-none ${
        paperSize === 'A5' ? 'mx-auto max-w-2xl' : 'mx-auto max-w-3xl'
      }`}
    >
      {/* Top sleek accent bar */}
      <div className="h-1.5 w-full" style={{ backgroundColor: themeColor }} />

      {isVoid && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-25 select-none text-4xl font-black tracking-widest text-rose-600/20 sm:text-5xl">
            VOID / CANCELLED
          </span>
        </div>
      )}

      <div className={compact ? 'space-y-4 p-4 sm:p-5' : 'space-y-5 p-5 sm:p-7'}>
        {/* Modern Split Header */}
        <header className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start">
          <div className="flex min-w-0 items-center gap-3.5">
            {logoData && (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1">
                <img src={logoData} alt="Society logo" className="max-h-full max-w-full object-contain" />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="break-words text-lg font-black tracking-tight text-slate-900 sm:text-xl">
                {societyName}
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{societyAddress}</p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                Reg. No.: {registrationNo}
                {societyUpiId ? ` • UPI: ${societyUpiId}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-start sm:items-end">
            <span className="text-[10px] font-extrabold uppercase tracking-widest" style={{ color: themeColor }}>
              Maintenance Receipt
            </span>
            <p className="mt-0.5 font-mono text-sm font-extrabold text-slate-900 sm:text-base">
              {receipt.receipt_number || 'SOC/2026-27/0001'}
            </p>
            <span className={`mt-1.5 inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold tracking-wide ${statusClass}`}>
              {statusLabel}
            </span>
          </div>
        </header>

        {/* Billed To & Payment Details Strip */}
        <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/80 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className="p-3.5 sm:p-4">
            <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: themeColor }}>
              Received From
            </p>
            <p className="mt-1 text-base font-extrabold text-slate-900">{receipt.resident_name || 'N/A'}</p>
            <p className="mt-0.5 text-xs font-medium text-slate-600">
              Flat <strong className="text-slate-900">{receipt.flat_number || 'N/A'}</strong> • {occupancyLabel}
            </p>
            {receipt.coverage_summary && (receipt.coverage_summary.paid_range_label || receipt.coverage_summary.advance_range_label) ? (
              <div className="mt-2 space-y-1 text-xs">
                {receipt.coverage_summary.paid_range_label && (
                  <p className="text-slate-700">
                    <span className="font-bold text-emerald-700">Paid:</span> {receipt.coverage_summary.paid_range_label}
                  </p>
                )}
                {receipt.coverage_summary.advance_range_label && (
                  <p className="text-slate-700">
                    <span className="font-bold text-sky-700">Advance Paid:</span>{' '}
                    {receipt.coverage_summary.advance_range_label} ({receipt.coverage_summary.upcoming_advance_count}{' '}
                    {receipt.coverage_summary.upcoming_advance_count === 1 ? 'Month' : 'Months'})
                  </p>
                )}
                {receipt.coverage_summary.paid_through_label && receipt.coverage_summary.upcoming_advance_count > 0 && (
                  <p className="text-slate-600">
                    <strong className="text-slate-800">Paid Through:</strong> {receipt.coverage_summary.paid_through_label}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-1 text-xs text-slate-500">Period: {periodLabel}</p>
            )}
          </div>

          <div className="p-3.5 sm:p-4">
            <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: themeColor }}>
              Payment Details
            </p>
            <dl className="mt-1.5 space-y-1 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Receipt Date</dt>
                <dd className="font-bold text-slate-900">{formatDate(receipt.payment_date)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Payment Mode</dt>
                <dd className="font-bold text-slate-900">{modeLabel}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Reference / UTR</dt>
                <dd className="font-bold text-slate-900">{receipt.reference_no || receipt.upi_reference || receipt.transaction_ref || receipt.cheque_number || '—'}</dd>
              </div>
              {receipt.created_by && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Recorded By</dt>
                  <dd className="font-bold text-slate-900">{receipt.created_by}</dd>
                </div>
              )}
            </dl>
          </div>
        </section>

        {/* Borderless Modern Particulars Table */}
        <section className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wider text-slate-500" style={{ borderBottom: `2px solid ${themeColor}` }}>
                <th className="py-2.5 pl-2.5 pr-2 w-8">#</th>
                <th className="py-2.5 px-2">Particulars</th>
                <th className="py-2.5 px-2">Period / Note</th>
                <th className="py-2.5 pl-2 pr-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80">
              {items.map((item, idx) => (
                <tr key={idx}>
                  <td className="py-2.5 pl-2.5 pr-2 text-slate-400 font-medium">{idx + 1}</td>
                  <td className="py-2.5 px-2 font-semibold text-slate-900">{item.description}</td>
                  <td className="py-2.5 px-2 text-slate-500">{item.detail || '—'}</td>
                  <td className={`py-2.5 pl-2 pr-2.5 text-right font-bold whitespace-nowrap ${
                    item.is_credit ? 'text-emerald-700' : 'text-slate-900'
                  }`}>
                    {item.is_credit ? `- ${formatMoney(Math.abs(item.amount))}` : formatMoney(item.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Two-Column Summary */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-[1.15fr_0.85fr] sm:items-start">
          <div className="space-y-2.5">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: themeColor }}>
                Amount in Words
              </p>
              <p className="mt-0.5 text-xs font-bold leading-relaxed text-slate-900">
                {amountToIndianWords(amountPaid)}
              </p>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">{footerNote}</p>
            {waivedNote && <p className="text-xs font-semibold text-emerald-700">{waivedNote}</p>}
            {isVoid && receipt.void_reason && (
              <p className="text-xs font-bold text-rose-700">VOID REASON: {receipt.void_reason}</p>
            )}
          </div>

          <div className="space-y-1 text-xs">
            {discountTotal > 0 && (
              <>
                <div className="flex justify-between px-2.5 py-1">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="font-bold text-slate-900">{formatMoney(subtotal)}</span>
                </div>
                <div className="flex justify-between px-2.5 py-1">
                  <span className="text-slate-600">Discount / Waived</span>
                  <span className="font-bold text-emerald-700">- {formatMoney(discountTotal)}</span>
                </div>
              </>
            )}
            <div
              className="flex items-center justify-between rounded-lg px-2.5 py-2"
              style={{
                backgroundColor: `${themeColor}14`,
                borderTop: `1.5px solid ${themeColor}`,
                borderBottom: `1.5px solid ${themeColor}`,
              }}
            >
              <span className="text-xs font-extrabold text-slate-900 sm:text-sm">Total Amount Paid</span>
              <span className="text-sm font-black sm:text-base" style={{ color: themeColor }}>
                {formatMoney(amountPaid)}
              </span>
            </div>
            <div className="flex justify-between px-2.5 py-1">
              <span className="text-slate-600">Remaining Pending Due</span>
              <span className={`font-bold ${remainingDue > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                {formatMoney(remainingDue)}
              </span>
            </div>
            <div className="flex justify-between px-2.5 py-1">
              <span className="text-slate-600">Advance Credit Balance</span>
              <span className="font-bold text-slate-900">{formatMoney(advanceBalance)}</span>
            </div>
          </div>
        </section>

        {/* Signature & Official Stamp OR Automatic Digital Verification Notice */}
        {signatureData || stampData ? (
          <footer className="flex flex-col items-start justify-between gap-4 border-t border-slate-200 pt-4 sm:flex-row sm:items-end">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Digitally authorized &amp; verified society receipt.
            </p>
            <div className="flex flex-col items-center self-end">
              <div className="flex items-end justify-center gap-3 pb-1.5">
                {stampData && (
                  <img
                    src={stampData}
                    alt="Official society stamp"
                    className="max-h-14 max-w-16 object-contain"
                  />
                )}
                {signatureData && (
                  <img
                    src={signatureData}
                    alt="Authorized signature"
                    className="max-h-11 max-w-28 object-contain"
                  />
                )}
              </div>
              <div className="w-44 border-t border-slate-400 pt-1 text-center text-[11px] font-bold text-slate-700">
                {signatoryLabel}
              </div>
            </div>
          </footer>
        ) : (
          <footer className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-[11px] font-semibold text-slate-600">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Digitally generated receipt. No physical signature or stamp is required.</span>
          </footer>
        )}
      </div>
    </article>
  );
}
