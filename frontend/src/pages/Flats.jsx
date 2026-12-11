import { useEffect, useMemo, useState } from 'react';
import api from '../api';
import { useLang } from '../context/LanguageContext';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  Edit,
  Mail,
  Phone,
  Receipt,
  Search,
  Send,
  User,
  X,
} from 'lucide-react';

const getLocalDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;
const getMonthKey = (value) => String(value || '').slice(0, 7);

const formatPaidDate = (value, t) => {
  if (!value) return t('Date not recorded');
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value);
};

const getReceiptForMonth = (payments, monthDate) => {
  const shortLabel = monthDate.toLocaleString('en-US', { month: 'short', year: 'numeric' }).toLowerCase();
  const longLabel = monthDate.toLocaleString('en-US', { month: 'long', year: 'numeric' }).toLowerCase();
  return payments.find((payment) => {
    const monthsCovered = String(payment.months_covered || '').toLowerCase();
    return !payment.is_void && (monthsCovered.includes(shortLabel) || monthsCovered.includes(longLabel));
  });
};

const buildMonthlyStatusTiles = (ledger) => {
  const now = new Date();
  const fiscalStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const billsByMonth = new Map((ledger?.bills || []).map((bill) => [
    getMonthKey(bill.month || bill.bill_month),
    bill,
  ]));

  return Array.from({ length: 12 }, (_, index) => {
    const monthDate = new Date(fiscalStartYear, index + 3, 1);
    const monthKey = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
    const bill = billsByMonth.get(monthKey);
    const amount = Number(bill?.amount ?? bill?.total_payable ?? 0);
    const paid = Number(bill?.amount_paid || 0);
    const remaining = Math.max(0, amount - paid);
    const isUpcoming = monthKey > currentMonthKey;
    let status = 'NO BILL';

    if (bill && (bill.status === 'PAID' || remaining <= 0)) status = 'PAID';
    else if (bill && paid > 0) status = 'PARTIAL';
    else if (bill) status = 'UNPAID';
    else if (isUpcoming) status = 'UPCOMING';

    const payment = bill ? getReceiptForMonth(ledger?.payments || [], monthDate) : null;
    return {
      key: monthKey,
      month: monthDate.toLocaleString('en-US', { month: 'short' }),
      year: monthDate.getFullYear(),
      status,
      amount,
      paid,
      remaining,
      bill,
      payment,
    };
  });
};

const getReceiptUrl = (payment) => {
  const url = payment.receipt_url || payment.pdf_url;
  if (url?.startsWith('http')) return url;
  if (url) return `http://127.0.0.1:8000${url.startsWith('/') ? '' : '/'}${url}`;
  return `http://127.0.0.1:8000/storage/receipts/${String(payment.receipt_number || '').replace(/[\\/]/g, '_')}.pdf`;
};

const getReceiptFilename = (payment) => `${String(payment.receipt_number || 'receipt').replace(/[\\/]/g, '_')}.pdf`;
const formatReceiptAmount = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatReceiptDate = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value || 'N/A');
};
const getPaidMonths = (payment) => {
  const months = String(payment.months_covered || '').split(/\s*\|\s*Remaining Due:/i)[0].trim();
  return months || 'Advance Payment (Upcoming Months)';
};
const getReceiptRemainingDue = (payment, fallback = 0) => {
  if (payment.remaining_due !== undefined && payment.remaining_due !== null) return Number(payment.remaining_due);
  const match = String(payment.months_covered || '').match(/Remaining Due:\s*(?:Rs\.?\s*)?([\d,]+(?:\.\d+)?)/i);
  return match ? Number(match[1].replace(/,/g, '')) : Number(fallback || 0);
};
const sanitizeReceiptText = (value) => String(value || 'N/A').replace(/https?:\/\/\S+|localhost\S*/gi, '').trim() || 'N/A';
const buildReceiptMessage = (payment, societyName, residentName, remainingDue) => [
  sanitizeReceiptText(societyName),
  'MAINTENANCE PAYMENT RECEIPT',
  `Receipt No.: ${sanitizeReceiptText(payment.receipt_number)}`,
  `Date: ${sanitizeReceiptText(formatReceiptDate(payment.payment_date))}`,
  `Flat No.: ${sanitizeReceiptText(payment.flat_number)}`,
  `Resident Name: ${sanitizeReceiptText(residentName || payment.resident_name)}`,
  `Paid Months: ${sanitizeReceiptText(getPaidMonths(payment))}`,
  `Amount Paid: ${formatReceiptAmount(payment.amount_received)}`,
  `Payment Mode: ${sanitizeReceiptText(String(payment.payment_mode || 'N/A').replace(/_/g, ' '))}`,
  `Remaining Due: ${formatReceiptAmount(getReceiptRemainingDue(payment, remainingDue))}`,
].join('\n');

const getResidentPhone = (resident) => resident?.whatsapp_number || resident?.whatsapp || '';
const getResidentName = (resident) => resident?.full_name || resident?.name || '';

export default function Flats({ societyName = 'Rudraksh Society' }) {
  const { t } = useLang();
  const [flats, setFlats] = useState([]);
  const [blockFilter, setBlockFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedFlatId, setSelectedFlatId] = useState(null);
  const [ledgerData, setLedgerData] = useState(null);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [ledgerRefreshKey, setLedgerRefreshKey] = useState(0);
  const [collectingPayment, setCollectingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [receiptResult, setReceiptResult] = useState(null);
  const [collectForm, setCollectForm] = useState({
    payment_date: getLocalDate(),
    amount_received: '',
    payment_mode: 'CASH',
    allow_advance: false,
    cheque_number: '',
    bank_name: '',
    transaction_ref: '',
  });

  const [editingFlat, setEditingFlat] = useState(null);
  const [form, setForm] = useState({
    occupancy_status: 'SELF_OCCUPIED',
    owner_name: '',
    owner_whatsapp: '',
    owner_email: '',
    tenant_name: '',
    tenant_whatsapp: '',
    tenant_email: '',
    receive_whatsapp_bills: 'OWNER',
  });

  const loadFlats = () => {
    api.get('/api/flats')
      .then((res) => setFlats(res.data))
      .catch((err) => console.error('Unable to load flats', err));
  };

  useEffect(() => {
    loadFlats();
  }, []);

  useEffect(() => {
    if (!selectedFlatId) {
      setLedgerData(null);
      return undefined;
    }

    let cancelled = false;
    setLoadingLedger(true);
    setLedgerError('');
    api.get(`/api/flats/${selectedFlatId}/ledger`)
      .then((res) => {
        if (!cancelled) setLedgerData(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLedgerData(null);
          setLedgerError(err.response?.data?.detail || t('Could not load this flat’s ledger.'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLedger(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedFlatId, ledgerRefreshKey]);

  const openFlatManagement = (flat) => {
    setSelectedFlatId(flat.id);
    setLedgerData(null);
    setReceiptResult(null);
    setPaymentError('');
    setCollectForm({
      payment_date: getLocalDate(),
      amount_received: flat.occupancy_status === 'RENTED' ? 800 : 500,
      payment_mode: 'CASH',
      allow_advance: false,
      cheque_number: '',
      bank_name: '',
      transaction_ref: '',
    });
  };

  const backToFlats = () => {
    setSelectedFlatId(null);
    setLedgerData(null);
    setLedgerError('');
    setReceiptResult(null);
    setPaymentError('');
  };

  const openEdit = (flat) => {
    const owner = flat.owner || {};
    const tenant = flat.tenant || {};
    let preference = 'OWNER';
    if (owner.receive_whatsapp_bills && tenant.receive_whatsapp_bills) preference = 'BOTH';
    else if (tenant.receive_whatsapp_bills) preference = 'TENANT';

    setEditingFlat(flat);
    setForm({
      occupancy_status: flat.occupancy_status || 'SELF_OCCUPIED',
      owner_name: owner.name || owner.full_name || '',
      owner_whatsapp: owner.whatsapp || owner.whatsapp_number || '',
      owner_email: owner.email || '',
      tenant_name: tenant.name || tenant.full_name || '',
      tenant_whatsapp: tenant.whatsapp || tenant.whatsapp_number || '',
      tenant_email: tenant.email || '',
      receive_whatsapp_bills: preference,
    });
  };

  const handleSave = async (event) => {
    event.preventDefault();
    try {
      await api.put(`/api/flats/${editingFlat.id}`, form);
      const updatedId = editingFlat.id;
      setEditingFlat(null);
      loadFlats();
      if (selectedFlatId === updatedId) setLedgerRefreshKey((key) => key + 1);
    } catch (err) {
      alert(err.response?.data?.detail || t('Failed to update flat'));
    }
  };

  const activeResidents = ledgerData?.active_residents || [];
  const ownerResident = activeResidents.find((resident) => String(resident.role).toUpperCase() === 'OWNER');
  const tenantResident = activeResidents.find((resident) => String(resident.role).toUpperCase() === 'TENANT');
  const activeFlat = flats.find((flat) => Number(flat.id) === Number(selectedFlatId)) || ledgerData?.flat;
  const selectedIsRented = activeFlat?.occupancy_status === 'RENTED';
  const reminderResident = activeResidents.find((resident) => resident.receive_whatsapp_bills)
    || (selectedIsRented && tenantResident ? tenantResident : ownerResident)
    || activeResidents[0];

  const bills = ledgerData?.bills || [];
  const unpaidBills = useMemo(() => bills
    .map((bill) => ({
      ...bill,
      remaining: Math.max(0, Number(bill.amount ?? bill.total_payable ?? 0) - Number(bill.amount_paid || 0)),
    }))
    .filter((bill) => bill.remaining > 0)
    .sort((a, b) => getMonthKey(a.month || a.bill_month).localeCompare(getMonthKey(b.month || b.bill_month))),
  [bills]);
  const totalDue = unpaidBills.reduce((sum, bill) => sum + bill.remaining, 0);
  const amountReceived = Math.max(0, Number(collectForm.amount_received) || 0);
  const monthlyStatusTiles = buildMonthlyStatusTiles(ledgerData);

  let previewBalance = amountReceived;
  const clearedMonths = [];
  let partialMonth = null;
  for (const bill of unpaidBills) {
    if (previewBalance <= 0) break;
    const month = new Date(`${getMonthKey(bill.month || bill.bill_month)}-01T00:00:00`);
    const monthLabel = Number.isNaN(month.getTime())
      ? String(bill.month || bill.bill_month)
      : month.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    if (previewBalance >= bill.remaining) {
      clearedMonths.push(monthLabel);
      previewBalance -= bill.remaining;
    } else {
      partialMonth = { label: monthLabel, amount: previewBalance };
      previewBalance = 0;
    }
  }
  const previewRemainingDue = Math.max(0, totalDue - amountReceived);
  const previewAdvance = Math.max(0, amountReceived - totalDue);
  let paymentPreview = t('Enter an amount above ₹0 to see how this payment will be applied.');
  if (amountReceived > 0 && totalDue === 0) {
    paymentPreview = t('{amount} will be added to Advance Credit for upcoming months.', {
      amount: formatCurrency(amountReceived),
    });
  } else if (amountReceived > 0 && previewRemainingDue === 0) {
    paymentPreview = t('{amount} will clear all remaining dues{months}.{advance}', {
      amount: formatCurrency(amountReceived),
      months: clearedMonths.length ? ` (${clearedMonths.join(', ')})` : '',
      advance: previewAdvance > 0
        ? t(' {amount} will go into Advance Credit.', { amount: formatCurrency(previewAdvance) })
        : '',
    });
  } else if (amountReceived > 0) {
    const allocation = clearedMonths.length
      ? t('clear {count} oldest month(s) ({months}){partial}', {
        count: clearedMonths.length,
        months: clearedMonths.join(', '),
        partial: partialMonth
          ? t(' and put {amount} toward {month}', {
            amount: formatCurrency(partialMonth.amount),
            month: partialMonth.label,
          })
          : '',
      })
      : t('put {amount} toward {month}', {
        amount: formatCurrency(partialMonth?.amount || amountReceived),
        month: partialMonth?.label || '',
      });
    paymentPreview = t('{amount} will {allocation}. Remaining Due will be {remaining}.', {
      amount: formatCurrency(amountReceived),
      allocation,
      remaining: formatCurrency(previewRemainingDue),
    });
  }

  const handleSendReminder = () => {
    const phone = getResidentPhone(reminderResident);
    if (!phone) {
      alert(t('No WhatsApp number is recorded for this flat.'));
      return;
    }
    const residentName = getResidentName(reminderResident) || 'Resident';
    const message = t('Dear {resident}, this is a payment reminder for Flat {flat}. You have outstanding maintenance dues of {due}. Please clear it at your earliest convenience.', {
      resident: residentName,
      flat: activeFlat?.flat_number,
      due: formatCurrency(totalDue),
    });
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  };

  const handleCollectPayment = async (event) => {
    event.preventDefault();
    setPaymentError('');
    setCollectingPayment(true);
    try {
      const result = await api.post('/api/payments', {
        flat_id: Number(selectedFlatId),
        payment_date: collectForm.payment_date,
        amount_received: Number(collectForm.amount_received),
        payment_mode: collectForm.payment_mode,
        allow_advance: Boolean(collectForm.allow_advance),
        cheque_number: collectForm.cheque_number || null,
        bank_name: collectForm.bank_name || null,
        transaction_ref: collectForm.transaction_ref || null,
      });
      const paidMonths = [
        ...clearedMonths,
        ...(partialMonth ? [`${partialMonth.label} (Partial)`] : []),
      ];
      if (previewAdvance > 0) {
        paidMonths.push(`${paidMonths.length ? 'Advance Credit' : 'Advance Payment (Upcoming Months)'}: ${formatReceiptAmount(previewAdvance)}`);
      }
      setReceiptResult({
        ...result.data,
        flat_number: activeFlat?.flat_number || ledgerData.flat.flat_number,
        resident_name: getResidentName(reminderResident) || 'N/A',
        payment_date: collectForm.payment_date,
        amount_received: Number(collectForm.amount_received),
        payment_mode: collectForm.payment_mode,
        months_covered: paidMonths.join(', ') || 'Advance Payment (Upcoming Months)',
        remaining_due: previewRemainingDue,
      });
      loadFlats();
      setLedgerRefreshKey((key) => key + 1);
    } catch (err) {
      setPaymentError(err.response?.data?.detail || t('Payment recording failed. Please try again.'));
    } finally {
      setCollectingPayment(false);
    }
  };

  const handleShareReceipt = async (payment) => {
    const phone = String(getResidentPhone(reminderResident) || '').replace(/\D/g, '');
    if (!phone) {
      alert(t('No WhatsApp number is recorded for this flat.'));
      return;
    }
    const message = buildReceiptMessage(
      payment,
      societyName,
      getResidentName(reminderResident),
      ledgerData?.total_pending_dues,
    );
    const whatsappUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    const shareWindow = window.open('about:blank', '_blank');
    let downloadFailed = false;

    try {
      const response = await fetch(getReceiptUrl(payment));
      if (!response.ok) throw new Error(`Receipt download failed with status ${response.status}`);
      const downloadUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = getReceiptFilename(payment);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (error) {
      downloadFailed = true;
      console.error('Unable to download receipt before WhatsApp sharing', error);
    }

    if (shareWindow) shareWindow.location.href = whatsappUrl;
    else window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    if (downloadFailed) alert('The receipt PDF could not be downloaded. You can still send the text receipt.');
  };

  const filtered = flats.filter((flat) => {
    const matchesBlock = blockFilter === 'ALL' || flat.flat_number.startsWith(blockFilter);
    let matchesStatus = true;
    if (statusFilter === 'SELF_OCCUPIED') matchesStatus = flat.occupancy_status === 'SELF_OCCUPIED';
    else if (statusFilter === 'RENTED') matchesStatus = flat.occupancy_status === 'RENTED';
    else if (statusFilter === 'PENDING_DUES') matchesStatus = (flat.pending_dues || 0) > 0;
    const query = search.toLowerCase();
    const matchesSearch = flat.flat_number.toLowerCase().includes(query)
      || (flat.owner?.name || '').toLowerCase().includes(query)
      || (flat.tenant?.name || '').toLowerCase().includes(query);
    return matchesBlock && matchesStatus && matchesSearch;
  });

  const zeroDue = Boolean(ledgerData) && totalDue === 0;
  const canSubmitPayment = Boolean(ledgerData)
    && !loadingLedger
    && !collectingPayment
    && amountReceived > 0
    && (!zeroDue || collectForm.allow_advance);

  return (
    <div className="space-y-6 pb-8">
      {selectedFlatId ? (
        <div className="space-y-6">
          <button
            type="button"
            onClick={backToFlats}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 shadow-sm transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('Back to All Flats')}
          </button>

          {loadingLedger ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-base font-semibold text-slate-500">
              {t('Loading flat details and payment history…')}
            </div>
          ) : ledgerError ? (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-base font-semibold text-rose-800">
              {ledgerError}
            </div>
          ) : ledgerData && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-5">
                  <div className="flex items-start gap-4">
                    <span className="rounded-2xl bg-sky-50 p-3 text-sky-700"><Building2 className="h-7 w-7" /></span>
                    <div>
                      <div className="flex flex-wrap items-center gap-3">
                        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Flat')} {activeFlat?.flat_number || ledgerData.flat.flat_number}</h1>
                        <span className={`rounded-full border px-3 py-1 text-sm font-bold ${
                          selectedIsRented ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-sky-200 bg-sky-50 text-sky-800'
                        }`}>
                          {t(selectedIsRented ? 'Rented' : 'Self-Occupied')}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">{t('360° Flat Management & Payment History')}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEdit(activeFlat)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 text-sm font-bold text-sky-800 transition hover:bg-sky-100"
                  >
                    <Edit className="h-4 w-4" />
                    {t('Edit Resident / Phone / Occupancy')}
                  </button>
                </div>

                <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,0.7fr)]">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[{ label: 'Owner', resident: ownerResident || activeFlat?.owner }, ...(selectedIsRented ? [{ label: 'Tenant', resident: tenantResident || activeFlat?.tenant }] : [])].map(({ label, resident }) => (
                      <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t(`${label} Contact`)}</p>
                        <p className="mt-1 text-base font-bold text-slate-900">{getResidentName(resident) || t('Not recorded')}</p>
                        {getResidentPhone(resident) && (
                          <p className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                            <Phone className="h-4 w-4 text-emerald-700" />{getResidentPhone(resident)}
                          </p>
                        )}
                        {resident?.email && (
                          <p className="mt-1 flex items-center gap-2 break-all text-sm text-slate-600">
                            <Mail className="h-4 w-4 text-sky-700" />{resident.email}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-rose-800">{t('Total Due')}</p>
                      <p className="mt-1 text-2xl font-extrabold text-rose-900">{formatCurrency(ledgerData.total_pending_dues)}</p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">{t('Advance Balance')}</p>
                      <p className="mt-1 text-2xl font-extrabold text-emerald-900">{formatCurrency(ledgerData.advance_credit_balance)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSendReminder}
                      disabled={Number(ledgerData.total_pending_dues || 0) <= 0}
                      className="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      <Send className="h-5 w-5" />
                      {t('Send WhatsApp Reminder')}
                    </button>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
                  <span className="rounded-xl bg-sky-50 p-2.5 text-sky-700"><CreditCard className="h-5 w-5" /></span>
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">{t('On-the-Spot Collect Maintenance')}</h2>
                    <p className="text-sm text-slate-600">{t('Record a payment directly from this flat’s ledger.')}</p>
                  </div>
                </div>

                {zeroDue && (
                  <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <span>{t('All billed months are already PAID for this flat. Check “Collect as Advance Payment” to record an advance.')}</span>
                  </div>
                )}

                <form onSubmit={handleCollectPayment} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Payment Date')}</label>
                      <input required type="date" value={collectForm.payment_date} onChange={(event) => setCollectForm({ ...collectForm, payment_date: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Amount (₹)')}</label>
                      <input required type="number" min="0.01" step="0.01" value={collectForm.amount_received} onChange={(event) => setCollectForm({ ...collectForm, amount_received: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Payment Mode')}</label>
                      <select value={collectForm.payment_mode} onChange={(event) => setCollectForm({ ...collectForm, payment_mode: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-sky-500">
                        <option value="CASH">{t('Cash')}</option><option value="UPI">{t('UPI / Online')}</option><option value="CHEQUE">{t('Cheque')}</option>
                      </select>
                    </div>
                    {collectForm.payment_mode === 'UPI' && (
                      <div>
                        <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('UPI Ref / Note')}</label>
                        <input value={collectForm.transaction_ref} onChange={(event) => setCollectForm({ ...collectForm, transaction_ref: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
                      </div>
                    )}
                    {collectForm.payment_mode === 'CHEQUE' && (
                      <>
                        <div>
                          <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Cheque Number')}</label>
                          <input value={collectForm.cheque_number} onChange={(event) => setCollectForm({ ...collectForm, cheque_number: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Bank Name')}</label>
                          <input value={collectForm.bank_name} onChange={(event) => setCollectForm({ ...collectForm, bank_name: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
                        </div>
                      </>
                    )}
                  </div>

                  <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-bold text-slate-800">
                    <input type="checkbox" checked={collectForm.allow_advance} onChange={(event) => setCollectForm({ ...collectForm, allow_advance: event.target.checked })} className="h-5 w-5 accent-sky-700" />
                    {t('Collect as Advance Payment for Upcoming Months')}
                    {zeroDue && <span className="font-normal text-amber-800">{t('(required when billed dues are ₹0)')}</span>}
                  </label>

                  <div aria-live="polite" className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-indigo-900">{t('Payment preview')}</p>
                    <p className="mt-1 text-sm leading-relaxed text-indigo-950">{paymentPreview}</p>
                  </div>

                  {paymentError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{paymentError}</p>}

                  <button type="submit" disabled={!canSubmitPayment} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-sky-700 px-5 text-base font-bold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:bg-slate-300">
                    <Receipt className="h-5 w-5" />
                    {collectingPayment ? t('Recording Payment…') : t('Record Payment & Generate Receipt')}
                  </button>
                </form>

                {receiptResult && (
                  <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-emerald-800">{t('Payment recorded successfully')}</p>
                        <p className="mt-1 font-mono text-lg font-extrabold text-slate-900">{receiptResult.receipt_number}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(receiptResult.receipt_url || receiptResult.pdf_url || receiptResult.receipt_number) && (
                          <a href={getReceiptUrl(receiptResult)} target="_blank" rel="noreferrer" download className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800">
                            <Download className="h-4 w-4" /> {t('Download PDF')}
                          </a>
                        )}
                        <button type="button" onClick={() => handleShareReceipt(receiptResult)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800">
                          <Send className="h-4 w-4" /> {t('Send on WhatsApp')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              <section aria-label={t('12-Month Visual Status')} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="mb-5 flex items-center gap-3">
                  <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700"><CalendarDays className="h-5 w-5" /></span>
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">{t('12-Month Visual Status')}</h2>
                    <p className="text-sm text-slate-600">{t('April to March · exact bill and payment details by month')}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {monthlyStatusTiles.map((tile) => {
                    const styles = {
                      PAID: 'border-emerald-300 bg-emerald-50 text-emerald-950',
                      PARTIAL: 'border-amber-300 bg-amber-50 text-amber-950',
                      UNPAID: 'border-rose-300 bg-rose-50 text-rose-950',
                      UPCOMING: 'border-sky-300 bg-sky-50 text-sky-950',
                      'NO BILL': 'border-slate-300 bg-slate-50 text-slate-700',
                    };
                    const receiptNumber = tile.bill?.receipt_number || tile.payment?.receipt_number;
                    const paidDate = tile.bill?.paid_date || tile.payment?.payment_date;
                    const icon = tile.status === 'PAID'
                      ? <CheckCircle2 className="h-4 w-4" />
                      : tile.status === 'UNPAID' || tile.status === 'PARTIAL'
                      ? <AlertTriangle className="h-4 w-4" />
                      : <Clock className="h-4 w-4" />;

                    return (
                      <article key={tile.key} className={`min-h-36 rounded-xl border p-4 ${styles[tile.status]}`}>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-lg font-extrabold">{tile.month}</h3>
                          <span className="text-xs font-semibold opacity-75">{tile.year}</span>
                        </div>
                        <p className="mt-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide">
                          {icon}{t(tile.status)}
                        </p>
                        <div className="mt-3 space-y-1.5 text-sm leading-relaxed">
                          {tile.status === 'PAID' && (
                            <>
                              <p className="font-bold">{t('Paid on')} {formatPaidDate(paidDate, t)}</p>
                              <p className="break-all text-xs">{t('Receipt No.')}: {receiptNumber || t('Not linked')}</p>
                            </>
                          )}
                          {tile.status === 'PARTIAL' && (
                            <>
                              <p>{t('Paid:')} {formatCurrency(tile.paid)}</p>
                              <p>{t('Due:')} {formatCurrency(tile.remaining)} / {formatCurrency(tile.amount)}</p>
                            </>
                          )}
                          {tile.status === 'UNPAID' && <p className="font-bold text-rose-800">{t('Due:')} {formatCurrency(tile.remaining)}</p>}
                          {tile.status === 'UPCOMING' && (
                            <p>{Number(ledgerData.advance_credit_balance || 0) > 0 ? `${t('Advance available:')} ${formatCurrency(ledgerData.advance_credit_balance)}` : t('No bill due yet')}</p>
                          )}
                          {tile.status === 'NO BILL' && <p>{t('No bill recorded')}</p>}
                        </div>
                      </article>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-xs font-bold">
                  <span className="flex items-center gap-1.5 text-emerald-800"><CheckCircle2 className="h-4 w-4" />{t('Paid')}</span>
                  <span className="flex items-center gap-1.5 text-amber-800"><AlertTriangle className="h-4 w-4" />{t('Partial')}</span>
                  <span className="flex items-center gap-1.5 text-rose-800"><AlertTriangle className="h-4 w-4" />{t('Unpaid')}</span>
                  <span className="flex items-center gap-1.5 text-sky-800"><Clock className="h-4 w-4" />{t('Upcoming / advance')}</span>
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-5 sm:p-6">
                  <h2 className="text-lg font-extrabold text-slate-900">{t('Full Bills & Receipts')}</h2>
                  <p className="mt-1 text-sm text-slate-600">{t('Complete maintenance bill and receipt records for this flat.')}</p>
                </div>
                <div className="border-b border-slate-100 p-5 sm:p-6">
                  <h3 className="mb-3 text-base font-bold text-slate-800">{t('Maintenance Bills')} ({bills.length})</h3>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[700px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                        <tr><th className="p-3">{t('Month')}</th><th className="p-3">{t('Amount')}</th><th className="p-3">{t('Paid')}</th><th className="p-3">{t('Status')}</th><th className="p-3">{t('Paid Date')}</th><th className="p-3">{t('Receipt No.')}</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bills.map((bill) => (
                          <tr key={bill.id}>
                            <td className="p-3 font-semibold text-slate-800">{bill.month || bill.bill_month}</td>
                            <td className="p-3">{formatCurrency(bill.amount ?? bill.total_payable)}</td>
                            <td className="p-3">{formatCurrency(bill.amount_paid)}</td>
                            <td className="p-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">{t(bill.status)}</span></td>
                            <td className="p-3">{bill.paid_date ? formatPaidDate(bill.paid_date, t) : '—'}</td>
                            <td className="p-3 font-mono text-xs">{bill.receipt_number || '—'}</td>
                          </tr>
                        ))}
                        {!bills.length && <tr><td colSpan="6" className="p-5 text-center text-slate-500">{t('No maintenance bills recorded.')}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-3 md:hidden">
                    {bills.map((bill) => (
                      <article key={bill.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-bold text-slate-900">{bill.month || bill.bill_month}</p>
                          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-800">{t(bill.status)}</span>
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Amount')}</dt><dd className="mt-0.5 font-bold">{formatCurrency(bill.amount ?? bill.total_payable)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Paid')}</dt><dd className="mt-0.5 font-bold">{formatCurrency(bill.amount_paid)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Paid Date')}</dt><dd className="mt-0.5">{bill.paid_date ? formatPaidDate(bill.paid_date, t) : '—'}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Receipt No.')}</dt><dd className="mt-0.5 break-all font-mono text-xs">{bill.receipt_number || '—'}</dd></div>
                        </dl>
                      </article>
                    ))}
                    {!bills.length && <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">{t('No maintenance bills recorded.')}</p>}
                  </div>
                </div>
                <div className="p-5 sm:p-6">
                  <h3 className="mb-3 text-base font-bold text-slate-800">{t('Payment Receipts')} ({ledgerData.payments?.length || 0})</h3>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[800px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                        <tr><th className="p-3">{t('Receipt No.')}</th><th className="p-3">{t('Date')}</th><th className="p-3">{t('Mode')}</th><th className="p-3">{t('Amount')}</th><th className="p-3">{t('Status')}</th><th className="p-3 text-right">{t('Actions')}</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(ledgerData.payments || []).map((payment) => (
                          <tr key={payment.id} className={payment.is_void ? 'bg-slate-50 opacity-70' : ''}>
                            <td className="p-3 font-mono font-bold text-slate-800">{payment.receipt_number}{payment.is_void ? ' · VOID' : ''}</td>
                            <td className="p-3">{formatPaidDate(payment.payment_date, t)}</td>
                            <td className="p-3">{t(payment.payment_mode)}</td>
                            <td className="p-3 font-bold text-emerald-700">{formatCurrency(payment.amount_received)}</td>
                            <td className="p-3">{t(payment.cheque_status || 'CLEARED')}</td>
                            <td className="p-3">
                              <div className="flex justify-end gap-2">
                                <a
                                  href={getReceiptUrl(payment)}
                                  target="_blank"
                                  rel="noreferrer"
                                  download={getReceiptFilename(payment)}
                                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                                >
                                  <Download className="h-4 w-4" />{t('Download PDF')}
                                </a>
                                <button type="button" onClick={() => handleShareReceipt(payment)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800">
                                  <Send className="h-4 w-4" />{t('Send on WhatsApp')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {!(ledgerData.payments || []).length && <tr><td colSpan="6" className="p-5 text-center text-slate-500">{t('No payment receipts recorded.')}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-3 md:hidden">
                    {(ledgerData.payments || []).map((payment) => (
                      <article key={payment.id} className={`rounded-xl border border-slate-200 p-4 ${payment.is_void ? 'bg-slate-100 opacity-70' : 'bg-white'}`}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="break-all font-mono text-sm font-bold text-slate-900">{payment.receipt_number}{payment.is_void ? ' · VOID' : ''}</p>
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold">{t(payment.cheque_status || 'CLEARED')}</span>
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Date')}</dt><dd className="mt-0.5">{formatPaidDate(payment.payment_date, t)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Mode')}</dt><dd className="mt-0.5">{t(payment.payment_mode)}</dd></div>
                          <div className="col-span-2"><dt className="text-xs font-semibold text-slate-500">{t('Amount')}</dt><dd className="mt-0.5 font-extrabold text-emerald-700">{formatCurrency(payment.amount_received)}</dd></div>
                        </dl>
                        <div className="mt-4 grid grid-cols-2 gap-2">
                          <a href={getReceiptUrl(payment)} target="_blank" rel="noreferrer" download={getReceiptFilename(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2 text-xs font-bold text-white hover:bg-slate-700">
                            <Download className="h-4 w-4" />{t('Download PDF')}
                          </a>
                          {!payment.is_void && (
                            <button type="button" onClick={() => handleShareReceipt(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-2 text-xs font-bold text-white hover:bg-emerald-800">
                              <Send className="h-4 w-4" />{t('Send on WhatsApp')}
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                    {!(ledgerData.payments || []).length && <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">{t('No payment receipts recorded.')}</p>}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Flats & Resident Management')}</h1>
              <p className="mt-1 text-sm text-slate-600">{t('Choose any flat to open its full management view and payment history.')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex rounded-xl bg-slate-100 p-1">
                {['ALL', '1-', '2-'].map((block) => (
                  <button key={block} type="button" onClick={() => setBlockFilter(block)} className={`min-h-10 rounded-lg px-3 text-sm font-bold transition ${blockFilter === block ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-700 hover:text-slate-950'}`}>
                    {t(block === 'ALL' ? 'All Blocks' : block === '1-' ? 'Block 1' : 'Block 2')}
                  </button>
                ))}
              </div>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 outline-none focus:border-sky-500">
                <option value="ALL">{t('All Status')}</option>
                <option value="SELF_OCCUPIED">{t('Self-Occupied')}</option>
                <option value="RENTED">{t('Rented')}</option>
                <option value="PENDING_DUES">{t('Has Pending Dues')}</option>
              </select>
              <div className="relative">
                <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input type="search" placeholder={t('Search flat or resident…')} value={search} onChange={(event) => setSearch(event.target.value)} className="min-h-11 w-56 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-sky-500" />
              </div>
            </div>
          </header>

          {filtered.length ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filtered.map((flat) => {
                const isRented = flat.occupancy_status === 'RENTED';
                const hasDues = Number(flat.pending_dues || 0) > 0;
                return (
                  <button key={flat.id} type="button" onClick={() => openFlatManagement(flat)} className="group flex min-h-56 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-sky-400 hover:shadow-md">
                    <div>
                      <div className="mb-4 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="rounded-xl bg-sky-50 p-2.5 text-sky-700 transition group-hover:bg-sky-700 group-hover:text-white"><Building2 className="h-5 w-5" /></span>
                          <span className="text-xl font-extrabold text-slate-900">{flat.flat_number}</span>
                        </div>
                        <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${isRented ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-sky-200 bg-sky-50 text-sky-800'}`}>
                          {t(isRented ? 'Rented' : 'Owner')}
                        </span>
                      </div>
                      <div className="space-y-2 text-sm">
                        <p className="flex items-center gap-2 text-slate-700"><User className="h-4 w-4 shrink-0 text-slate-400" /><span className="font-semibold">{t('Owner:')}</span><span className="truncate">{flat.owner?.name || t('Not recorded')}</span></p>
                        {isRented && <p className="flex items-center gap-2 text-slate-700"><User className="h-4 w-4 shrink-0 text-amber-600" /><span className="font-semibold">{t('Tenant:')}</span><span className="truncate">{flat.tenant?.name || t('Not recorded')}</span></p>}
                      </div>
                    </div>
                    <div className="mt-4 flex items-end justify-between border-t border-slate-100 pt-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('Pending Due')}</p>
                        <p className={`mt-1 text-lg font-extrabold ${hasDues ? 'text-rose-700' : 'text-emerald-700'}`}>{formatCurrency(flat.pending_dues)}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('Advance')}</p>
                        <p className="mt-1 text-lg font-extrabold text-emerald-700">{formatCurrency(flat.advance_credit_balance)}</p>
                      </div>
                    </div>
                    <div className="mt-4 flex items-center justify-between text-sm font-bold text-sky-800">
                      <span>{t('Open Flat Management')}</span><ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-base text-slate-500">{t('No flats match those filters.')}</div>
          )}
        </>
      )}

      {editingFlat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <form onSubmit={handleSave} className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">{t('Edit Flat')} {editingFlat.flat_number}</h2>
                <p className="mt-1 text-sm text-slate-600">{t('Update occupancy and resident contact details.')}</p>
              </div>
              <button type="button" onClick={() => setEditingFlat(null)} aria-label={t('Close edit form')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Occupancy Status')}</label>
              <select value={form.occupancy_status} onChange={(event) => setForm({ ...form, occupancy_status: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-sky-500">
                <option value="SELF_OCCUPIED">{t('Self-Occupied')}</option><option value="RENTED">{t('Rented')}</option><option value="VACANT">{t('Vacant')}</option>
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Owner Name')}</label><input value={form.owner_name} onChange={(event) => setForm({ ...form, owner_name: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
              <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Owner WhatsApp')}</label><input placeholder="919876543210" value={form.owner_whatsapp} onChange={(event) => setForm({ ...form, owner_whatsapp: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
              <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Owner Email')}</label><input type="email" value={form.owner_email} onChange={(event) => setForm({ ...form, owner_email: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
              {form.occupancy_status === 'RENTED' && <>
                <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Tenant Name')}</label><input value={form.tenant_name} onChange={(event) => setForm({ ...form, tenant_name: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
                <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Tenant WhatsApp')}</label><input placeholder="919876543210" value={form.tenant_whatsapp} onChange={(event) => setForm({ ...form, tenant_whatsapp: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
                <div><label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Tenant Email')}</label><input type="email" value={form.tenant_email} onChange={(event) => setForm({ ...form, tenant_email: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" /></div>
              </>}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Send Bills / Receipts To')}</label>
              <select value={form.receive_whatsapp_bills} onChange={(event) => setForm({ ...form, receive_whatsapp_bills: event.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-sky-500">
                <option value="OWNER">{t('Owner Only')}</option><option value="TENANT">{t('Tenant Only')}</option><option value="BOTH">{t('Both Owner & Tenant')}</option>
              </select>
            </div>
            <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => setEditingFlat(null)} className="min-h-11 rounded-xl bg-slate-100 px-4 text-sm font-bold text-slate-700 hover:bg-slate-200">{t('Cancel')}</button>
              <button type="submit" className="min-h-11 rounded-xl bg-sky-700 px-5 text-sm font-bold text-white hover:bg-sky-800">{t('Save Changes')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
