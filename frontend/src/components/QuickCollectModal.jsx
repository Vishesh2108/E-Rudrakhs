import { useEffect, useMemo, useState } from 'react';
import api, { downloadAuthFile } from '../api';
import { useLang } from '../context/LanguageContext';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  LoaderCircle,
  Receipt,
  Search,
  Send,
  Wallet,
  X,
} from 'lucide-react';

const getLocalDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;
const formatReceiptAmount = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatReceiptDate = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value || 'N/A');
};
const normalizeIndianPhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `91${digits}`;
  return digits;
};
const getFlatRecipient = (flat) => {
  const contacts = [flat?.owner, flat?.tenant].filter(Boolean);
  return contacts.find((c) => c.receive_whatsapp_bills && (c.whatsapp || c.whatsapp_number))
    || (flat?.occupancy_status === 'RENTED' ? flat?.tenant : flat?.owner)
    || contacts[0]
    || null;
};
const getFlatDisplayName = (flat) => {
  if (!flat) return '';
  const primary = flat.occupancy_status === 'RENTED'
    ? (flat.tenant?.name || flat.owner?.name)
    : (flat.owner?.name || flat.tenant?.name);
  return primary || '';
};

export default function QuickCollectModal({
  isOpen,
  onClose,
  onPaymentSuccess,
  societyName = 'Rudraksh Society',
}) {
  const { t } = useLang();
  const [flats, setFlats] = useState([]);
  const [payments, setPayments] = useState([]);
  const [selectedLedger, setSelectedLedger] = useState(null);
  const [loadingData, setLoadingData] = useState(false);
  const [flatSearch, setFlatSearch] = useState('');
  const [selectedFlatId, setSelectedFlatId] = useState('');
  const [paymentDate, setPaymentDate] = useState(getLocalDate());
  const [amountReceived, setAmountReceived] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [allowAdvance, setAllowAdvance] = useState(false);
  const [transactionRef, setTransactionRef] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [lastReceipt, setLastReceipt] = useState(null);
  const [nextFlash, setNextFlash] = useState('');

  const loadModalData = async () => {
    setLoadingData(true);
    try {
      const [flatsRes, paymentsRes] = await Promise.all([
        api.get('/api/flats'),
        api.get('/api/payments'),
      ]);
      setFlats(flatsRes.data || []);
      setPayments(paymentsRes.data || []);
    } catch (err) {
      console.error('Unable to load quick collect data', err);
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setLastReceipt(null);
    setNextFlash('');
    setPaymentDate(getLocalDate());
    loadModalData();
  }, [isOpen]);

  const filteredFlats = useMemo(() => {
    const q = flatSearch.trim().toLowerCase();
    if (!q) return flats;
    return flats.filter((f) =>
      f.flat_number.toLowerCase().includes(q)
      || (f.owner?.name || '').toLowerCase().includes(q)
      || (f.tenant?.name || '').toLowerCase().includes(q)
    );
  }, [flats, flatSearch]);

  const selectedFlat = useMemo(
    () => flats.find((f) => String(f.id) === String(selectedFlatId)) || null,
    [flats, selectedFlatId],
  );

  const pendingDue = Number(selectedLedger?.total_pending_dues ?? selectedFlat?.pending_dues ?? 0);
  const lateFeeDue = useMemo(() => {
    const bills = selectedLedger?.bills || [];
    return bills.reduce((sum, bill) => {
      const due = Math.max(0, Number(bill.total_payable ?? bill.amount ?? 0) - Number(bill.amount_paid || 0));
      if (due <= 0) return sum;
      const basePart = Math.max(0, Number(bill.total_payable ?? bill.amount ?? 0) - Number(bill.late_fee || 0));
      const latePaid = Math.max(0, Number(bill.amount_paid || 0) - basePart);
      return sum + Math.max(0, Number(bill.late_fee || 0) - latePaid);
    }, 0);
  }, [selectedLedger]);
  const baseDue = Math.max(0, pendingDue - lateFeeDue);
  const zeroDue = Boolean(selectedFlat) && pendingDue <= 0;

  const selectFlat = (flat) => {
    setSelectedFlatId(String(flat.id));
    setSelectedLedger(null);
    setError('');
    setLastReceipt(null);
    const due = Number(flat.pending_dues || 0);
    const defaultRate = flat.occupancy_status === 'RENTED' ? 800 : 500;
    setAmountReceived(String(due > 0 ? due : defaultRate));
    setAllowAdvance(due <= 0);
    api.get(`/api/flats/${flat.id}/ledger`)
      .then((res) => {
        setSelectedLedger(res.data);
        const syncedDue = Number(res.data?.total_pending_dues || 0);
        setAmountReceived(String(syncedDue > 0 ? syncedDue : defaultRate));
        setAllowAdvance(syncedDue <= 0);
      })
      .catch(() => {});
  };

  const todayStr = getLocalDate();
  const todayTally = useMemo(() => {
    const validToday = payments.filter(
      (p) => String(p.payment_date || '').slice(0, 10) === todayStr && !p.is_void && p.cheque_status !== 'BOUNCED',
    );
    return validToday.reduce(
      (acc, p) => {
        const amt = Number(p.amount_received || 0);
        const mode = String(p.payment_mode || 'CASH').toUpperCase();
        if (mode === 'UPI') acc.upi += amt;
        else if (mode === 'CHEQUE') acc.cheque += amt;
        else acc.cash += amt;
        acc.total += amt;
        acc.count += 1;
        return acc;
      },
      { cash: 0, upi: 0, cheque: 0, total: 0, count: 0 },
    );
  }, [payments, todayStr]);

  if (!isOpen) return null;

  const submitPayment = async (collectNext) => {
    if (!selectedFlat) {
      setError(t('Select a flat first.'));
      return;
    }
    const amt = Number(amountReceived);
    if (!amt || amt <= 0) {
      setError(t('Enter a valid amount greater than ₹0.'));
      return;
    }
    if (zeroDue && !allowAdvance) {
      setError(t('All billed months are already PAID for this flat. Check “Collect as Advance Payment” to record an advance.'));
      return;
    }

    setSubmitting(true);
    setError('');
    setNextFlash('');
    try {
      const res = await api.post('/api/payments', {
        flat_id: Number(selectedFlat.id),
        payment_date: paymentDate,
        amount_received: amt,
        payment_mode: paymentMode,
        allow_advance: Boolean(allowAdvance),
        cheque_number: paymentMode === 'CHEQUE' ? (chequeNumber || null) : null,
        bank_name: paymentMode === 'CHEQUE' ? (bankName || null) : null,
        transaction_ref: paymentMode === 'UPI' ? (transactionRef || null) : null,
      });

      const recipient = getFlatRecipient(selectedFlat);
      const remainingAfter = Math.max(0, pendingDue - amt);
      const savedData = {
        ...res.data,
        id: res.data.payment_id,
        flat_number: selectedFlat.flat_number,
        resident_name: recipient?.name || getFlatDisplayName(selectedFlat) || 'N/A',
        whatsapp_number: normalizeIndianPhone(recipient?.whatsapp || recipient?.whatsapp_number),
        payment_date: paymentDate,
        amount_received: amt,
        payment_mode: paymentMode,
        remaining_due: remainingAfter,
      };

      await loadModalData();
      onPaymentSuccess?.(savedData);

      if (collectNext) {
        setNextFlash(
          t('Saved {receipt} for Flat {flat} ({amount}). Ready for next flat.', {
            receipt: savedData.receipt_number,
            flat: savedData.flat_number,
            amount: formatCurrency(amt),
          }),
        );
        setSelectedFlatId('');
        setFlatSearch('');
        setAmountReceived('');
        setAllowAdvance(false);
        setTransactionRef('');
        setChequeNumber('');
        setBankName('');
        setLastReceipt(null);
      } else {
        setLastReceipt(savedData);
      }
    } catch (err) {
      setError(err.response?.data?.detail || t('Payment recording failed. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadReceipt = async (receipt) => {
    const filename = `${String(receipt.receipt_number || 'receipt').replace(/[\\/]/g, '_')}.pdf`;
    try {
      const url = receipt.receipt_url || `/api/payments/${receipt.id}/receipt-pdf`;
      await downloadAuthFile(url, filename);
    } catch {
      alert(t('Unable to download receipt PDF.'));
    }
  };

  const handleShareWhatsApp = async (receipt) => {
    const phone = normalizeIndianPhone(receipt.whatsapp_number);
    if (!phone) {
      alert(t('No WhatsApp number is recorded for this flat.'));
      return;
    }
    const text = [
      societyName,
      'MAINTENANCE PAYMENT RECEIPT',
      `Receipt No.: ${receipt.receipt_number}`,
      `Date: ${formatReceiptDate(receipt.payment_date)}`,
      `Flat No.: ${receipt.flat_number}`,
      `Resident Name: ${receipt.resident_name}`,
      `Amount Paid: ${formatReceiptAmount(receipt.amount_received)}`,
      `Payment Mode: ${receipt.payment_mode}`,
      `Remaining Due: ${formatReceiptAmount(receipt.remaining_due)}`,
    ].join('\n');
    const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
    const shareWindow = window.open('about:blank', '_blank');
    try {
      await handleDownloadReceipt(receipt);
    } catch {
      // allow WhatsApp text share even if PDF download fails
    }
    if (shareWindow) shareWindow.location.href = waUrl;
    else window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-sky-50 p-2.5 text-[#02AFF8]"><CreditCard className="h-5 w-5" /></span>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">{t('Quick Collect Maintenance')}</h2>
              <p className="text-xs text-slate-500">{t('Fast collection register with 1-tap presets and today’s cash tally.')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close')}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Today's Cash Tally */}
          <section className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-950">
                <Wallet className="h-4 w-4 text-emerald-700" />
                <span>{t('Today’s Collection Summary')} ({todayTally.count} {t('Receipts')})</span>
              </div>
              <span className="text-base font-black text-emerald-900">{formatCurrency(todayTally.total)}</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100">
                <p className="font-semibold text-slate-500">{t('Cash')}</p>
                <p className="mt-0.5 text-sm font-extrabold text-emerald-800">{formatCurrency(todayTally.cash)}</p>
              </div>
              <div className="rounded-lg bg-white px-3 py-2 border border-sky-100">
                <p className="font-semibold text-slate-500">{t('UPI')}</p>
                <p className="mt-0.5 text-sm font-extrabold text-sky-800">{formatCurrency(todayTally.upi)}</p>
              </div>
              <div className="rounded-lg bg-white px-3 py-2 border border-slate-200">
                <p className="font-semibold text-slate-500">{t('Cheque')}</p>
                <p className="mt-0.5 text-sm font-extrabold text-slate-800">{formatCurrency(todayTally.cheque)}</p>
              </div>
            </div>
          </section>

          {nextFlash && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
              <span>{nextFlash}</span>
            </div>
          )}

          {/* Flat Search & Selection */}
          <div className="space-y-3">
            <label className="block text-sm font-bold text-slate-800">{t('1. Find & Select Flat')}</label>
            <div className="relative">
              <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={flatSearch}
                onChange={(e) => setFlatSearch(e.target.value)}
                placeholder={t('Search flat (e.g. 1-101) or resident name…')}
                className="min-h-11 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm outline-none focus:border-sky-500"
              />
            </div>

            {loadingData && !flats.length ? (
              <p className="flex items-center gap-2 text-sm text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Loading flats…')}</p>
            ) : (
              <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2 sm:grid-cols-3">
                {filteredFlats.slice(0, 24).map((flat) => {
                  const isSelected = String(flat.id) === String(selectedFlatId);
                  const due = Number(flat.pending_dues || 0);
                  const displayName = getFlatDisplayName(flat);
                  return (
                    <button
                      key={flat.id}
                      type="button"
                      onClick={() => selectFlat(flat)}
                      className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition ${
                        isSelected
                          ? 'border-sky-600 bg-sky-700 text-white shadow-sm'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-sky-400'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="flex items-center gap-1 text-sm font-extrabold">
                          <Building2 className="h-3.5 w-3.5 shrink-0" />
                          {flat.flat_number}
                        </span>
                        <span className={`text-xs font-bold ${
                          isSelected ? 'text-sky-100' : due > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}>
                          {due > 0 ? formatCurrency(due) : t('Paid')}
                        </span>
                      </div>
                      <span className={`mt-0.5 w-full truncate text-[11px] ${isSelected ? 'text-sky-100' : 'text-slate-500'}`}>
                        {displayName || t('Not recorded')}
                      </span>
                    </button>
                  );
                })}
                {!filteredFlats.length && (
                  <p className="col-span-full py-4 text-center text-xs text-slate-500">{t('No flats match those filters.')}</p>
                )}
              </div>
            )}
          </div>

          {selectedFlat && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <p className="text-base font-extrabold text-slate-900">
                    {t('Flat')} {selectedFlat.flat_number} · {getFlatDisplayName(selectedFlat) || t('Resident')}
                  </p>
                  <p className="text-xs text-slate-600">
                    {t(selectedFlat.occupancy_status === 'RENTED' ? 'Rented' : 'Self-Occupied')}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-bold uppercase text-slate-500">{t('Pending Due')}</p>
                  <p className={`text-lg font-extrabold ${pendingDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {formatCurrency(pendingDue)}
                  </p>
                </div>
              </div>

              {pendingDue > 0 && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div>
                    <p className="font-bold uppercase text-slate-500">{t('Base Maintenance')}</p>
                    <p className="mt-0.5 text-sm font-extrabold text-slate-900">{formatCurrency(baseDue)}</p>
                  </div>
                  <div>
                    <p className="font-bold uppercase text-slate-500">{t('Late Fee')}</p>
                    <p className={`mt-0.5 text-sm font-extrabold ${lateFeeDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {lateFeeDue > 0 ? `+${formatCurrency(lateFeeDue)}` : formatCurrency(0)}
                    </p>
                  </div>
                  <div>
                    <p className="font-bold uppercase text-slate-500">{t('Total Payable')}</p>
                    <p className="mt-0.5 text-sm font-black text-sky-900">{formatCurrency(pendingDue)}</p>
                  </div>
                </div>
              )}

              {zeroDue && (
                <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t('All billed months are already PAID for this flat. Check “Collect as Advance Payment” to record an advance.')}</span>
                </div>
              )}

              {/* 1-Tap Amount Chips */}
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">{t('Quick Amount Presets')}</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: `₹500 (${t('Owner')})`, value: 500 },
                    { label: `₹800 (${t('Rented')})`, value: 800 },
                    ...(pendingDue > 0 ? [{ label: `${t('Full Due')} (${formatCurrency(pendingDue)})`, value: pendingDue }] : []),
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setAmountReceived(String(chip.value))}
                      className={`min-h-9 rounded-full border px-3 text-xs font-bold transition ${
                        Number(amountReceived) === Number(chip.value)
                          ? 'border-sky-700 bg-sky-700 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:border-sky-500'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">{t('Amount (₹)')}</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={amountReceived}
                    onChange={(e) => setAmountReceived(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">{t('Payment Date')}</label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">{t('Payment Mode')}</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'CASH', label: t('Cash') },
                    { id: 'UPI', label: t('UPI') },
                    { id: 'CHEQUE', label: t('Cheque') },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setPaymentMode(mode.id)}
                      className={`min-h-11 rounded-xl border text-sm font-bold transition ${
                        paymentMode === mode.id
                          ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMode === 'UPI' && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">{t('UPI Ref / Note')}</label>
                  <input
                    value={transactionRef}
                    onChange={(e) => setTransactionRef(e.target.value)}
                    placeholder="UTR / GPay / PhonePe ref"
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-500"
                  />
                </div>
              )}

              {paymentMode === 'CHEQUE' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">{t('Cheque Number')}</label>
                    <input
                      value={chequeNumber}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">{t('Bank Name')}</label>
                    <input
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              )}

              <label className="flex min-h-11 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={allowAdvance}
                  onChange={(e) => setAllowAdvance(e.target.checked)}
                  className="h-4 w-4 accent-sky-700"
                />
                <span>{t('Collect as Advance Payment for Upcoming Months')}</span>
              </label>

              {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{error}</p>}

              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitPayment(false)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                >
                  <Receipt className="h-4 w-4" />
                  {submitting ? t('Saving…') : t('Record & Generate Receipt')}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitPayment(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <ArrowRight className="h-4 w-4" />
                  {submitting ? t('Saving…') : t('Save & Collect Next Flat')}
                </button>
              </div>
            </div>
          )}

          {lastReceipt && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-800">{t('Payment recorded successfully')}</p>
                  <p className="font-mono text-base font-extrabold text-slate-900">{lastReceipt.receipt_number}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadReceipt(lastReceipt)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800"
                  >
                    <Download className="h-4 w-4" />
                    {t('Download PDF')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShareWhatsApp(lastReceipt)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    <Send className="h-4 w-4" />
                    {t('Send on WhatsApp')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
