import { useEffect, useState } from 'react';
import api from '../api';
import { useLang } from '../context/LanguageContext';
import {
  AlertTriangle,
  CheckCircle,
  Download,
  FileCheck,
  FileDown,
  LoaderCircle,
  PlusCircle,
  Receipt,
  Search,
  Send,
  XCircle,
} from 'lucide-react';

const BACKEND_URL = 'http://127.0.0.1:8000';
const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

const getReceiptUrl = (receipt) => {
  const url = receipt?.receipt_url || receipt?.pdf_url;
  if (url?.startsWith('http')) return url;
  if (url) return `${BACKEND_URL}${url.startsWith('/') ? '' : '/'}${url}`;
  return `${BACKEND_URL}/storage/receipts/${String(receipt?.receipt_number || '').replace(/[\\/]/g, '_')}.pdf`;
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

export default function BillingPayments({ onCollectPayment, societyName = 'Rudraksh Society' }) {
  const { t } = useLang();
  const [activeTab, setActiveTab] = useState('defaulters');
  const [defaulters, setDefaulters] = useState([]);
  const [payments, setPayments] = useState([]);
  const [flats, setFlats] = useState([]);
  const [loadingDefaulters, setLoadingDefaulters] = useState(false);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [loadingBills, setLoadingBills] = useState(false);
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

  useEffect(() => {
    api.get('/api/flats')
      .then((res) => setFlats(res.data))
      .catch((err) => console.error('Unable to load resident contact details', err));
  }, []);

  const handleGenerateBills = async () => {
    if (!window.confirm(t('Generate monthly maintenance bills for all flats?'))) return;
    setLoadingBills(true);
    try {
      const res = await api.post('/api/bills/generate');
      alert(res.data.message || t('Monthly bills generated successfully.'));
      if (activeTab === 'defaulters') loadDefaulters();
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not generate monthly bills.'));
    } finally {
      setLoadingBills(false);
    }
  };

  const handleDownloadDefaultersPdf = async () => {
    setLoadingDefaultersPdf(true);
    let downloadUrl;
    try {
      const res = await api.get(`${BACKEND_URL}/api/reports/defaulters-pdf`, { responseType: 'blob' });
      downloadUrl = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = 'defaulters-notice.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to download the defaulters notice PDF.'));
    } finally {
      if (downloadUrl) window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 1000);
      setLoadingDefaultersPdf(false);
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
    const phone = String(recipient?.whatsapp || recipient?.whatsapp_number || '').replace(/\D/g, '');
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
      const response = await fetch(getReceiptUrl(receipt));
      if (!response.ok) throw new Error(`Receipt download failed with status ${response.status}`);
      const downloadUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = getReceiptFilename(receipt);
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
            onClick={onCollectPayment}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-sky-800"
          >
            <PlusCircle className="h-5 w-5" />
            <span>{t('Collect Payment (Select Flat)')}</span>
          </button>
        </div>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-sky-700 p-2 text-white"><FileCheck className="h-5 w-5" /></span>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">{t('Monthly Bill Generation')}</h2>
            <p className="text-sm text-slate-600">{t('Create this month’s maintenance bills for all flats.')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleGenerateBills}
          disabled={loadingBills}
          className="inline-flex min-h-10 items-center justify-center rounded-xl bg-slate-800 px-4 text-sm font-bold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60"
        >
          {loadingBills ? t('Generating…') : t('Generate Monthly Bills')}
        </button>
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
                    <th className="p-4 text-right">{t('Reminder')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {defaulters.map((defaulter) => (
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
                      <td className="p-4 text-right">
                        {defaulter.whatsapp_reminder_url ? (
                          <button
                            type="button"
                            onClick={() => window.open(defaulter.whatsapp_reminder_url, '_blank', 'noopener,noreferrer')}
                            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white hover:bg-emerald-800"
                          >
                            <Send className="h-4 w-4" /> {t('Send WhatsApp Reminder')}
                          </button>
                        ) : <span className="text-sm text-slate-500">{t('No phone number')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
                </table>
              </div>
              <div className="space-y-3 p-3 md:hidden">
                {defaulters.map((defaulter) => (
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
                  </dl>
                  {defaulter.whatsapp_reminder_url ? (
                    <button
                      type="button"
                      onClick={() => window.open(defaulter.whatsapp_reminder_url, '_blank', 'noopener,noreferrer')}
                      className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white hover:bg-emerald-800"
                    >
                      <Send className="h-4 w-4" /> {t('Send WhatsApp Reminder')}
                    </button>
                  ) : <p className="mt-3 text-sm text-slate-500">{t('No phone number')}</p>}
                </article>
                ))}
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
                    <th className="p-4">{t('Cheque Status')}</th>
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
                      <td className="p-4">
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                          payment.cheque_status === 'CLEARED'
                            ? 'bg-emerald-50 text-emerald-800'
                            : payment.cheque_status === 'BOUNCED'
                            ? 'bg-rose-50 text-rose-800'
                            : 'bg-amber-50 text-amber-800'
                        }`}>
                          {payment.cheque_status === 'CLEARED' ? <CheckCircle className="h-3.5 w-3.5" /> : payment.cheque_status === 'BOUNCED' ? <XCircle className="h-3.5 w-3.5" /> : null}
                          {t(payment.cheque_status || 'CLEARED')}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap justify-end gap-2">
                          <a
                            href={getReceiptUrl(payment)}
                            target="_blank"
                            rel="noreferrer"
                            download={getReceiptFilename(payment)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                          >
                            <Download className="h-4 w-4" /> {t('Download PDF')}
                          </a>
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
                          {!payment.is_void && (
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
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
                      payment.cheque_status === 'CLEARED'
                        ? 'bg-emerald-50 text-emerald-800'
                        : payment.cheque_status === 'BOUNCED'
                        ? 'bg-rose-50 text-rose-800'
                        : 'bg-amber-50 text-amber-800'
                    }`}>{t(payment.cheque_status || 'CLEARED')}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs font-semibold text-slate-500">{t('Date / Mode')}</dt><dd className="mt-0.5">{formatReceiptDate(payment.payment_date)} · {t(payment.payment_mode)}</dd></div>
                    <div><dt className="text-xs font-semibold text-slate-500">{t('Amount')}</dt><dd className="mt-0.5 font-extrabold text-emerald-700">{formatCurrency(payment.amount_received)}</dd></div>
                  </dl>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <a href={getReceiptUrl(payment)} target="_blank" rel="noreferrer" download={getReceiptFilename(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2 text-xs font-bold text-white hover:bg-slate-700">
                      <Download className="h-4 w-4" /> {t('Download PDF')}
                    </a>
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
                    {!payment.is_void && <button type="button" onClick={() => handleVoidPayment(payment.id)} className="col-span-2 min-h-11 rounded-lg bg-slate-100 px-3 text-xs font-bold text-slate-800 hover:bg-rose-100 hover:text-rose-800">{t('Void Receipt')}</button>}
                  </div>
                </article>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
