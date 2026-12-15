import { useEffect, useState } from 'react';
import api, { downloadAuthFile } from '../api';
import { useLang } from '../context/LanguageContext';
import QuickCollectModal from '../components/QuickCollectModal';
import ReceiptViewerModal from '../components/ReceiptViewerModal';
import PaymentStatusBadge from '../components/PaymentStatusBadge';
import {
  AlertTriangle,
  CheckCircle,
  Clock,
  Download,
  Eye,
  FileCheck,
  FileDown,
  LoaderCircle,
  PlusCircle,
  Receipt,
  Search,
  Send,
  XCircle,
} from 'lucide-react';

const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

const getReceiptApiPath = (receipt) => {
  const url = receipt?.receipt_url || receipt?.pdf_url;
  if (url) return url;
  if (receipt?.id) return `/api/payments/${receipt.id}/receipt-pdf`;
  return '';
};

const normalizeIndianPhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `91${digits}`;
  return digits;
};

const formatReminderDate = (isoValue) => {
  if (!isoValue) return '';
  const dt = new Date(isoValue);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

const getReceiptFilename = (receipt) => `${String(receipt?.receipt_number || 'receipt').replace(/[\\/]/g, '_')}.pdf`;
const formatReceiptAmount = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatReceiptDate = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value || 'N/A');
};
const getPaidMonths = (receipt) => {
  const months = String(receipt?.months_covered || '').split(/\s*\|\s*Remaining Due:/i)[0].trim();
  return months || 'N/A';
};
const getReceiptRemainingDue = (receipt, fallback = 0) => {
  if (receipt?.remaining_due !== undefined && receipt?.remaining_due !== null) return Number(receipt.remaining_due);
  const match = String(receipt?.months_covered || '').match(/Remaining Due:\s*(?:Rs\.?\s*)?([\d,]+(?:\.\d+)?)/i);
  return match ? Number(match[1].replace(/,/g, '')) : Number(fallback || 0);
};
const sanitizeReceiptText = (value) => String(value || 'N/A').replace(/https?:\/\/\S+|localhost\S*/gi, '').trim() || 'N/A';
const buildReceiptMessage = (receipt, societyName, remainingDue) => [
  sanitizeReceiptText(societyName),
  'MAINTENANCE PAYMENT RECEIPT',
  `Receipt No.: ${sanitizeReceiptText(receipt.receipt_number)}`,
  `Date: ${sanitizeReceiptText(formatReceiptDate(receipt.payment_date))}`,
  `Flat No.: ${sanitizeReceiptText(receipt.flat_number)}`,
  `Resident Name: ${sanitizeReceiptText(receipt.resident_name)}`,
  `Paid Months: ${sanitizeReceiptText(getPaidMonths(receipt))}`,
  `Amount Paid: ${formatReceiptAmount(receipt.amount_received)}`,
  `Payment Mode: ${sanitizeReceiptText(String(receipt.payment_mode || 'N/A').replace(/_/g, ' '))}`,
  `Remaining Due: ${formatReceiptAmount(getReceiptRemainingDue(receipt, remainingDue))}`,
].join('\n');

export default function BillingPayments({ societyName = 'Rudraksh Society' }) {
  const { t } = useLang();
  const role = localStorage.getItem('role') || 'SUPER_ADMIN';
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const [activeTab, setActiveTab] = useState('defaulters');
  const [defaulters, setDefaulters] = useState([]);
  const [payments, setPayments] = useState([]);
  const [flats, setFlats] = useState([]);
  const [societyUpiId, setSocietyUpiId] = useState('');
  const [societySettings, setSocietySettings] = useState({ society_name: societyName });
  const [viewingReceipt, setViewingReceipt] = useState(null);
  const [quickCollectOpen, setQuickCollectOpen] = useState(false);
  const [loadingDefaulters, setLoadingDefaulters] = useState(false);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [loadingBills, setLoadingBills] = useState(false);
  const [selectedBillMonth, setSelectedBillMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [billStatus, setBillStatus] = useState(null);
  const [billResultMsg, setBillResultMsg] = useState('');
  const [loadingDefaultersPdf, setLoadingDefaultersPdf] = useState(false);
  const [defaultersError, setDefaultersError] = useState('');
  const [paymentsError, setPaymentsError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const loadDefaulters = async () => {
    setLoadingDefaulters(true);
    try {
      const res = await api.get('/api/defaulters');
      setDefaulters(res.data);
      setDefaultersError('');
    } catch (err) {
      setDefaultersError(err.response?.data?.detail || t('Could not load pending dues. Please refresh to try again.'));
    } finally {
      setLoadingDefaulters(false);
    }
  };

  const loadPayments = async () => {
    setLoadingPayments(true);
    try {
      const res = await api.get('/api/payments');
      setPayments(res.data);
      setPaymentsError('');
    } catch (err) {
      setPaymentsError(err.response?.data?.detail || t('Could not load the receipt register. Please refresh to try again.'));
    } finally {
      setLoadingPayments(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'defaulters') loadDefaulters();
    if (activeTab === 'register') loadPayments();
  }, [activeTab]);

  const loadFlats = () => {
    api.get('/api/flats')
      .then((res) => setFlats(res.data))
      .catch((err) => console.error('Unable to load resident contact details', err));
  };

  const loadBillStatus = async (monthStr = selectedBillMonth) => {
    try {
      const res = await api.get(`/api/bills/status?bill_month=${encodeURIComponent(monthStr)}`);
      setBillStatus(res.data || null);
    } catch {
      setBillStatus(null);
    }
  };

  useEffect(() => {
    loadFlats();
    api.get('/api/settings')
      .then((res) => {
        if (res.data) {
          setSocietySettings(res.data);
          setSocietyUpiId(res.data.society_upi_id || '');
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadBillStatus(selectedBillMonth);
  }, [selectedBillMonth]);

  const handleGenerateBills = async () => {
    const label = billStatus?.month_label || selectedBillMonth;
    if (!window.confirm(t('Generate monthly maintenance bills for {month}?', { month: label }))) return;
    setLoadingBills(true);
    setBillResultMsg('');
    try {
      const res = await api.post(`/api/bills/generate?bill_month=${encodeURIComponent(selectedBillMonth)}`);
      const msg = res.data?.message || t('Monthly bills generated successfully.');
      setBillResultMsg(msg);
      await loadBillStatus(selectedBillMonth);
      loadFlats();
      if (activeTab === 'defaulters') loadDefaulters();
      if (activeTab === 'register') loadPayments();
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not generate monthly bills.'));
    } finally {
      setLoadingBills(false);
    }
  };

  const handleDownloadDefaultersPdf = async () => {
    setLoadingDefaultersPdf(true);
    try {
      await downloadAuthFile('/api/reports/defaulters-pdf', 'defaulters-notice.pdf');
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to download the defaulters notice PDF.'));
    } finally {
      setLoadingDefaultersPdf(false);
    }
  };

  const handleSendDefaulterReminder = async (defaulter) => {
    if (!defaulter.whatsapp_reminder_url) return;
    window.open(defaulter.whatsapp_reminder_url, '_blank', 'noopener,noreferrer');
    try {
      const res = await api.post(`/api/flats/${defaulter.flat_id}/mark-reminded`);
      const remindedAt = res.data?.last_reminded_at || new Date().toISOString();
      setDefaulters((current) =>
        current.map((item) => (item.flat_id === defaulter.flat_id ? { ...item, last_reminded_at: remindedAt } : item)),
      );
    } catch {
      // non-blocking
    }
  };

  const handleDownloadReceipt = async (payment) => {
    const receiptPath = getReceiptApiPath(payment);
    if (!receiptPath) {
      alert(t('Unable to download receipt PDF.'));
      return;
    }
    try {
      await downloadAuthFile(receiptPath, getReceiptFilename(payment));
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to download receipt PDF.'));
    }
  };

  const handleChequeStatusUpdate = async (paymentId, newStatus) => {
    try {
      await api.put(`/api/payments/${paymentId}/cheque-status`, { cheque_status: newStatus });
      await loadPayments();
    } catch (err) {
      alert(err.response?.data?.detail || t('Failed to update cheque status.'));
    }
  };

  const handleVoidPayment = async (paymentId) => {
    const reason = window.prompt(t('Please enter the reason for voiding this payment receipt:'));
    if (!reason?.trim()) return;

    try {
      await api.post(`/api/payments/${paymentId}/void`, { void_reason: reason.trim() });
      await loadPayments();
    } catch (err) {
      alert(err.response?.data?.detail || t('Failed to void payment.'));
    }
  };

  const handleShareReceipt = async (payment) => {
    const flat = flats.find((item) => Number(item.id) === Number(payment.flat_id));
    const contacts = [flat?.owner, flat?.tenant].filter(Boolean);
    const recipient = contacts.find((contact) => contact.receive_whatsapp_bills && (contact.whatsapp || contact.whatsapp_number))
      || contacts.find((contact) => contact.whatsapp || contact.whatsapp_number);
    const phone = normalizeIndianPhone(recipient?.whatsapp || recipient?.whatsapp_number);
    if (!phone) {
      alert(t('No phone number'));
      return;
    }

    const receipt = {
      ...payment,
      flat_number: payment.flat_number || flat?.flat_number,
      resident_name: payment.resident_name || recipient?.name || recipient?.full_name,
    };
    const message = buildReceiptMessage(receipt, societyName, flat?.pending_dues);
    const whatsappUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    const shareWindow = window.open('about:blank', '_blank');
    let downloadFailed = false;

    try {
      const receiptPath = getReceiptApiPath(receipt);
      if (!receiptPath) throw new Error('Receipt path missing');
      await downloadAuthFile(receiptPath, getReceiptFilename(receipt));
    } catch (error) {
      downloadFailed = true;
      console.error('Unable to download receipt before WhatsApp sharing', error);
    }

    if (shareWindow) shareWindow.location.href = whatsappUrl;
    else window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    if (downloadFailed) alert('The receipt PDF could not be downloaded. You can still send the text receipt.');
  };

  const filteredPayments = payments.filter((payment) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    return [
      payment.receipt_number,
      payment.flat_number,
      payment.resident_name,
      payment.payment_mode,
    ].some((value) => String(value || '').toLowerCase().includes(query));
  });

  return (
    <div className="space-y-5 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Billing & Defaulters')}</h1>
          <p className="mt-1 text-sm text-slate-600">{t('Review pending dues and manage payment receipts.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadDefaultersPdf}
            disabled={loadingDefaultersPdf}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
          >
            {loadingDefaultersPdf ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
            {loadingDefaultersPdf ? t('Preparing PDF…') : t('Print Defaulters Notice PDF')}
          </button>
          <button
            type="button"
            onClick={() => setQuickCollectOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-sky-800"
          >
            <PlusCircle className="h-5 w-5" />
            <span>{t('Collect Payment (Select Flat)')}</span>
          </button>
        </div>
      </header>

      <section className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 rounded-xl bg-sky-700 p-2 text-white"><FileCheck className="h-5 w-5" /></span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">{t('Monthly Bill Generation')}</h2>
                {billStatus && (
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    billStatus.unbilled_flats === 0
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-amber-100 text-amber-900'
                  }`}>
                    {billStatus.unbilled_flats === 0
                      ? t('{billed}/{total} flats billed ({month})', {
                        billed: billStatus.billed_flats,
                        total: billStatus.total_flats,
                        month: billStatus.month_label,
                      })
                      : t('{unbilled} pending of {total} flats ({month})', {
                        unbilled: billStatus.unbilled_flats,
                        total: billStatus.total_flats,
                        month: billStatus.month_label,
                      })}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">
                {t('Creates monthly charges for unbilled flats, auto-adjusts Advance Credit, and updates overdue Late Fees.')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              aria-label={t('Select Billing Month')}
              value={selectedBillMonth}
              onChange={(e) => {
                setSelectedBillMonth(e.target.value);
                setBillResultMsg('');
              }}
              className="min-h-10 rounded-xl border border-sky-300 bg-white px-3 text-sm font-bold text-slate-800 outline-none focus:border-sky-600"
            />
            <button
              type="button"
              onClick={handleGenerateBills}
              disabled={loadingBills}
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-slate-800 px-4 text-sm font-bold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60"
            >
              {loadingBills ? t('Generating…') : t('Generate Monthly Bills')}
            </button>
          </div>
        </div>
        {billResultMsg && (
          <p role="status" className="rounded-xl border border-sky-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 sm:text-sm">
            {billResultMsg}
          </p>
        )}
      </section>

      <nav aria-label={t('Billing sections')} className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'defaulters'}
          onClick={() => setActiveTab('defaulters')}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold transition ${
            activeTab === 'defaulters' ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <AlertTriangle className="h-4 w-4" />
          {t('Pending Dues & Defaulters')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'register'}
          onClick={() => setActiveTab('register')}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold transition ${
            activeTab === 'register' ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Receipt className="h-4 w-4" />
          {t('Receipt Register')}
        </button>
      </nav>

      {activeTab === 'defaulters' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">{t('Pending Dues & Defaulters')}</h2>
              <p className="text-sm text-slate-600">{t('Send a payment reminder directly to a resident on WhatsApp.')}</p>
              {societyUpiId && (
                <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-900">
                  <span>{t('Pay via Society UPI ID:')}</span>
                  <span className="font-mono">{societyUpiId}</span>
                </p>
              )}
            </div>
            <button type="button" onClick={loadDefaulters} className="min-h-10 rounded-xl bg-slate-100 px-4 text-sm font-bold text-slate-700 hover:bg-slate-200">
              {t('Refresh List')}
            </button>
          </div>
          {loadingDefaulters ? (
            <div className="p-8 text-center text-sm text-slate-500">{t('Loading pending dues…')}</div>
          ) : defaultersError ? (
            <p role="alert" className="p-5 text-sm font-semibold text-rose-700">{defaultersError}</p>
          ) : defaulters.length === 0 ? (
            <div className="p-8 text-center">
              <CheckCircle className="mx-auto h-8 w-8 text-emerald-600" />
              <p className="mt-2 text-base font-bold text-slate-800">{t('All maintenance dues are cleared.')}</p>
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="p-4">{t('Flat')}</th>
                    <th className="p-4">{t('Resident')}</th>
                    <th className="p-4">{t('WhatsApp Number')}</th>
                    <th className="p-4">{t('Overdue Months')}</th>
                    <th className="p-4">{t('Total Due')}</th>
                    <th className="p-4">{t('Last Reminded')}</th>
                    <th className="p-4 text-right">{t('Reminder')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {defaulters.map((defaulter) => {
                    const remindedLabel = formatReminderDate(defaulter.last_reminded_at);
                    return (
                    <tr key={defaulter.flat_id} className="hover:bg-slate-50">
                      <td className="p-4 font-bold text-slate-900">{t('Flat')} {defaulter.flat_number}</td>
                      <td className="p-4 text-slate-700">{defaulter.resident_name}</td>
                      <td className="p-4 text-slate-600">{defaulter.whatsapp_number || t('No number recorded')}</td>
                      <td className="p-4">
                        <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">
                          {defaulter.overdue_months_count} {t('month(s)')}
                        </span>
                      </td>
                      <td className="p-4 font-extrabold text-rose-700">{formatCurrency(defaulter.total_due)}</td>
                      <td className="p-4">
                        {remindedLabel ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800">
                            <Clock className="h-3 w-3" /> {remindedLabel}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">{t('Not reminded yet')}</span>
                        )}
                      </td>
                      <td className="p-4 text-right">
                        {defaulter.whatsapp_reminder_url ? (
                          <button
                            type="button"
                            onClick={() => handleSendDefaulterReminder(defaulter)}
                            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white hover:bg-emerald-800"
                          >
                            <Send className="h-4 w-4" /> {t('Send WhatsApp Reminder')}
                          </button>
                        ) : <span className="text-sm text-slate-500">{t('No phone number')}</span>}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
                </table>
              </div>
              <div className="space-y-3 p-3 md:hidden">
                {defaulters.map((defaulter) => {
                  const remindedLabel = formatReminderDate(defaulter.last_reminded_at);
                  return (
                <article key={defaulter.flat_id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">{t('Flat')} {defaulter.flat_number}</p>
                      <p className="mt-0.5 truncate text-sm text-slate-600">{defaulter.resident_name || t('Resident')}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800">
                      {defaulter.overdue_months_count} {t('month(s)')}
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs font-semibold text-slate-500">{t('WhatsApp Number')}</dt><dd className="mt-0.5 break-all text-slate-700">{defaulter.whatsapp_number || t('No number recorded')}</dd></div>
                    <div><dt className="text-xs font-semibold text-slate-500">{t('Total Due')}</dt><dd className="mt-0.5 font-extrabold text-rose-700">{formatCurrency(defaulter.total_due)}</dd></div>
                    <div className="col-span-2">
                      <dt className="text-xs font-semibold text-slate-500">{t('Last Reminded')}</dt>
                      <dd className="mt-0.5 text-xs font-bold text-sky-800">{remindedLabel || t('Not reminded yet')}</dd>
                    </div>
                  </dl>
                  {defaulter.whatsapp_reminder_url ? (
                    <button
                      type="button"
                      onClick={() => handleSendDefaulterReminder(defaulter)}
                      className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white hover:bg-emerald-800"
                    >
                      <Send className="h-4 w-4" /> {t('Send WhatsApp Reminder')}
                    </button>
                  ) : <p className="mt-3 text-sm text-slate-500">{t('No phone number')}</p>}
                </article>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {activeTab === 'register' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">{t('Receipt Register')}</h2>
              <p className="text-sm text-slate-600">{t('Search receipts, download PDFs, and manage cheque status.')}</p>
            </div>
            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute left-3 top-3 h-5 w-5 text-slate-400" />
              <input
                type="search"
                placeholder={t('Search receipt, flat, resident, or mode…')}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 pl-10 pr-3 text-sm text-slate-800 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {loadingPayments ? (
            <div className="p-8 text-center text-sm text-slate-500">{t('Loading receipt register…')}</div>
          ) : paymentsError ? (
            <p role="alert" className="p-5 text-sm font-semibold text-rose-700">{paymentsError}</p>
          ) : filteredPayments.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">{t('No receipts match your search.')}</div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="p-4">{t('Receipt No.')}</th>
                    <th className="p-4">{t('Flat & Resident')}</th>
                    <th className="p-4">{t('Date / Mode')}</th>
                    <th className="p-4">{t('Amount')}</th>
                    <th className="p-4">{t('Payment Status')}</th>
                    <th className="p-4 text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayments.map((payment) => (
                    <tr key={payment.id} className={`${payment.is_void ? 'bg-slate-50 opacity-70' : ''} hover:bg-slate-50`}>
                      <td className="p-4 font-mono font-bold text-slate-900">
                        {payment.receipt_number}
                        {payment.is_void && <span className="mt-1 block font-sans text-xs font-bold text-rose-700">{t('VOIDED ·')} {payment.void_reason || t('No reason given')}</span>}
                      </td>
                      <td className="p-4">
                        <span className="block font-bold text-slate-800">{t('Flat')} {payment.flat_number}</span>
                        <span className="text-sm text-slate-600">{payment.resident_name}</span>
                      </td>
                      <td className="p-4">
                        <span className="block text-slate-800">{payment.payment_date}</span>
                        <span className="text-xs text-slate-500">{t(payment.payment_mode)}</span>
                      </td>
                      <td className="p-4 font-extrabold text-emerald-700">{formatCurrency(payment.amount_received)}</td>
                      <td className="p-4"><PaymentStatusBadge payment={payment} /></td>
                      <td className="p-4">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setViewingReceipt(payment)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                          >
                            <Eye className="h-4 w-4" /> {t('View')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadReceipt(payment)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                          >
                            <Download className="h-4 w-4" /> {t('Download PDF')}
                          </button>
                          {!payment.is_void && (
                            <button
                              type="button"
                              onClick={() => handleShareReceipt(payment)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                            >
                              <Send className="h-4 w-4" /> {t('Send on WhatsApp')}
                            </button>
                          )}
                          {payment.payment_mode === 'CHEQUE' && !payment.is_void && (
                            <>
                              <button type="button" onClick={() => handleChequeStatusUpdate(payment.id, 'CLEARED')} className="min-h-9 rounded-lg bg-emerald-100 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-200">{t('Mark Cleared')}</button>
                              <button type="button" onClick={() => handleChequeStatusUpdate(payment.id, 'BOUNCED')} className="min-h-9 rounded-lg bg-rose-100 px-3 text-xs font-bold text-rose-900 hover:bg-rose-200">{t('Mark Bounced')}</button>
                            </>
                          )}
                          {isSuperAdmin && !payment.is_void && (
                            <button type="button" onClick={() => handleVoidPayment(payment.id)} className="min-h-9 rounded-lg bg-slate-100 px-3 text-xs font-bold text-slate-800 hover:bg-rose-100 hover:text-rose-800">{t('Void Receipt')}</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                </table>
              </div>
              <div className="space-y-3 p-3 md:hidden">
                {filteredPayments.map((payment) => (
                <article key={payment.id} className={`rounded-xl border border-slate-200 p-4 ${payment.is_void ? 'bg-slate-100 opacity-70' : 'bg-white'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-all font-mono text-sm font-bold text-slate-900">{payment.receipt_number}</p>
                      {payment.is_void && <p className="mt-1 text-xs font-bold text-rose-700">{t('VOIDED ·')} {payment.void_reason || t('No reason given')}</p>}
                      <p className="mt-2 font-semibold text-slate-800">{t('Flat')} {payment.flat_number}</p>
                      <p className="truncate text-sm text-slate-600">{payment.resident_name}</p>
                    </div>
                    <div className="shrink-0">
                      <PaymentStatusBadge payment={payment} />
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs font-semibold text-slate-500">{t('Date / Mode')}</dt><dd className="mt-0.5">{formatReceiptDate(payment.payment_date)} · {t(payment.payment_mode)}</dd></div>
                    <div><dt className="text-xs font-semibold text-slate-500">{t('Amount')}</dt><dd className="mt-0.5 font-extrabold text-emerald-700">{formatCurrency(payment.amount_received)}</dd></div>
                  </dl>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setViewingReceipt(payment)} className="col-span-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
                      <Eye className="h-4 w-4" /> {t('View Receipt')}
                    </button>
                    <button type="button" onClick={() => handleDownloadReceipt(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2 text-xs font-bold text-white hover:bg-slate-700">
                      <Download className="h-4 w-4" /> {t('Download PDF')}
                    </button>
                    {!payment.is_void && (
                      <button type="button" onClick={() => handleShareReceipt(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-2 text-xs font-bold text-white hover:bg-emerald-800">
                        <Send className="h-4 w-4" /> {t('Send on WhatsApp')}
                      </button>
                    )}
                    {payment.payment_mode === 'CHEQUE' && !payment.is_void && (
                      <>
                        <button type="button" onClick={() => handleChequeStatusUpdate(payment.id, 'CLEARED')} className="min-h-11 rounded-lg bg-emerald-100 px-2 text-xs font-bold text-emerald-900 hover:bg-emerald-200">{t('Mark Cleared')}</button>
                        <button type="button" onClick={() => handleChequeStatusUpdate(payment.id, 'BOUNCED')} className="min-h-11 rounded-lg bg-rose-100 px-2 text-xs font-bold text-rose-900 hover:bg-rose-200">{t('Mark Bounced')}</button>
                      </>
                    )}
                    {isSuperAdmin && !payment.is_void && <button type="button" onClick={() => handleVoidPayment(payment.id)} className="col-span-2 min-h-11 rounded-lg bg-slate-100 px-3 text-xs font-bold text-slate-800 hover:bg-rose-100 hover:text-rose-800">{t('Void Receipt')}</button>}
                  </div>
                </article>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <QuickCollectModal
        isOpen={quickCollectOpen}
        onClose={() => setQuickCollectOpen(false)}
        onPaymentSuccess={() => {
          loadFlats();
          loadDefaulters();
          loadPayments();
        }}
        societyName={societyName}
      />

      <ReceiptViewerModal
        receipt={viewingReceipt}
        settings={societySettings}
        onClose={() => setViewingReceipt(null)}
        onDownloadPdf={handleDownloadReceipt}
        onShareWhatsApp={handleShareReceipt}
      />
    </div>
  );
}
