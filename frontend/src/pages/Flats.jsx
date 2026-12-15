import { useEffect, useMemo, useState } from 'react';
import api, { downloadAuthFile } from '../api';
import { useLang } from '../context/LanguageContext';
import ReceiptViewerModal from '../components/ReceiptViewerModal';
import PaymentStatusBadge from '../components/PaymentStatusBadge';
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
  Eye,
  FileDown,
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
  if (Array.isArray(ledger?.monthly_timeline) && ledger.monthly_timeline.length > 0) {
    return ledger.monthly_timeline.map((item) => ({
      ...item,
      amount: Number(item.amount || 0),
      base_amount: Number(item.base_amount || 0),
      late_fee: Number(item.late_fee || 0),
      paid: Number(item.paid || 0),
      remaining: Number(item.remaining || 0),
    }));
  }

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
      base_amount: Number(bill?.base_amount || 0),
      late_fee: Number(bill?.late_fee || 0),
      amount,
      paid,
      remaining,
      paid_date: bill?.paid_date || payment?.payment_date || null,
      receipt_number: bill?.receipt_number || payment?.receipt_number || null,
      bill,
      payment,
    };
  });
};

const addMonthsToKey = (monthKey, count) => {
  const match = String(monthKey || '').match(/^(\d{4})-(\d{2})/);
  const baseDate = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, 1)
    : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const target = new Date(baseDate.getFullYear(), baseDate.getMonth() + count, 1);
  return target.toLocaleString('en-US', { month: 'short', year: 'numeric' });
};

const getReceiptApiPath = (payment) => {
  const url = payment?.receipt_url || payment?.pdf_url;
  if (url) return url;
  if (payment?.id) return `/api/payments/${payment.id}/receipt-pdf`;
  return '';
};

const normalizeIndianPhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `91${digits}`;
  return digits;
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
  const role = localStorage.getItem('role') || 'SUPER_ADMIN';
  const canManageLateFee = role === 'SUPER_ADMIN' || role === 'COMMITTEE_MEMBER';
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
  const [downloadingStatement, setDownloadingStatement] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [receiptResult, setReceiptResult] = useState(null);
  const [viewingReceipt, setViewingReceipt] = useState(null);
  const [societySettings, setSocietySettings] = useState({ society_name: societyName });
  const [feeModal, setFeeModal] = useState(null); // { bill, mode: 'waive' | 'adjust', amount: '', reason: '', saving: false, error: '' }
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
    api.get('/api/settings')
      .then((res) => {
        if (res.data) setSocietySettings(res.data);
      })
      .catch(() => {});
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
  const advanceSchedule = ledgerData?.advance_schedule || [];
  const combinedBillRows = [...bills, ...advanceSchedule].sort((a, b) =>
    getMonthKey(a.month || a.bill_month).localeCompare(getMonthKey(b.month || b.bill_month)),
  );
  const unpaidBills = useMemo(() => bills
    .map((bill) => ({
      ...bill,
      remaining: Math.max(0, Number(bill.amount ?? bill.total_payable ?? 0) - Number(bill.amount_paid || 0)),
    }))
    .filter((bill) => bill.remaining > 0)
    .sort((a, b) => getMonthKey(a.month || a.bill_month).localeCompare(getMonthKey(b.month || b.bill_month))),
  [bills]);
  const totalDue = unpaidBills.reduce((sum, bill) => sum + bill.remaining, 0);
  const totalLateFeeDue = unpaidBills.reduce((sum, bill) => {
    const basePart = Math.max(0, Number(bill.total_payable ?? bill.amount ?? 0) - Number(bill.late_fee || 0));
    const latePaid = Math.max(0, Number(bill.amount_paid || 0) - basePart);
    return sum + Math.max(0, Number(bill.late_fee || 0) - latePaid);
  }, 0);
  const totalBaseDue = Math.max(0, totalDue - totalLateFeeDue);
  const amountReceived = Math.max(0, Number(collectForm.amount_received) || 0);
  const monthlyStatusTiles = buildMonthlyStatusTiles(ledgerData);

  let previewBalance = amountReceived;
  const clearedMonths = [];
  let partialMonth = null;
  let clearedLateFeeTotal = 0;
  for (const bill of unpaidBills) {
    if (previewBalance <= 0) break;
    const month = new Date(`${getMonthKey(bill.month || bill.bill_month)}-01T00:00:00`);
    const monthLabel = Number.isNaN(month.getTime())
      ? String(bill.month || bill.bill_month)
      : month.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    if (Number(bill.late_fee || 0) > 0) {
      clearedLateFeeTotal += Number(bill.late_fee || 0);
    }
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

  const advanceInfo = ledgerData?.advance_info || null;
  const monthlyRate = Number(advanceInfo?.monthly_rate || (selectedIsRented ? 800 : 500));
  const advanceAmountToAdd = totalDue === 0 ? amountReceived : previewAdvance;
  const previewAdvanceMonthsCount = monthlyRate > 0 ? Math.floor(advanceAmountToAdd / monthlyRate) : 0;

  const existingCoveredMonths = monthlyStatusTiles
    .filter((tile) => tile.status === 'PAID' || tile.status === 'ADVANCE_PAID')
    .map((tile) => tile.key);
  const lastUnpaidKey = unpaidBills.length ? getMonthKey(unpaidBills[unpaidBills.length - 1].month || unpaidBills[unpaidBills.length - 1].bill_month) : '';
  const anchorForPreview = (previewRemainingDue === 0 && lastUnpaidKey)
    ? lastUnpaidKey
    : existingCoveredMonths.length
    ? existingCoveredMonths[existingCoveredMonths.length - 1]
    : getLocalDate().slice(0, 7);
  const alreadyOffset = Number(advanceInfo?.months_covered_count || 0);
  const previewCoveredTill = previewAdvanceMonthsCount > 0
    ? addMonthsToKey(anchorForPreview, (previewRemainingDue === 0 && lastUnpaidKey ? 0 : alreadyOffset) + previewAdvanceMonthsCount)
    : '';

  const overdueBillsWithFee = unpaidBills.filter((bill) => Number(bill.late_fee || 0) > 0);
  const sampleOverdueBill = overdueBillsWithFee[0] || null;

  const previewSentences = [];
  if (amountReceived <= 0) {
    previewSentences.push(t('Enter an amount above ₹0 to see how this payment will be applied.'));
  } else {
    const affectedMonths = [
      ...clearedMonths,
      ...(partialMonth ? [`${partialMonth.label} (${formatCurrency(partialMonth.amount)})`] : []),
    ];
    if (affectedMonths.length > 0) {
      if (clearedLateFeeTotal > 0) {
        previewSentences.push(
          t('Clears {months} including {fee} late penalty.', {
            months: affectedMonths.join(', '),
            fee: formatCurrency(clearedLateFeeTotal),
          }),
        );
      } else {
        previewSentences.push(
          t('Clears {months}.', { months: affectedMonths.join(', ') }),
        );
      }
      if (previewRemainingDue > 0) {
        previewSentences.push(`${t('Remaining Due')}: ${formatCurrency(previewRemainingDue)}`);
      }
    }
    if (advanceAmountToAdd > 0) {
      if (previewAdvanceMonthsCount > 0 && previewCoveredTill) {
        previewSentences.push(
          t('Covers {count} upcoming month(s) in advance (up to {till}).', {
            count: previewAdvanceMonthsCount,
            till: previewCoveredTill,
          }),
        );
      } else {
        previewSentences.push(
          t('{amount} will be added to Advance Credit for upcoming months.', {
            amount: formatCurrency(advanceAmountToAdd),
          }),
        );
      }
    }
  }
  const paymentPreview = previewSentences.join(' ');

  const handleSendReminder = () => {
    const phone = normalizeIndianPhone(getResidentPhone(reminderResident));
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
    api.post(`/api/flats/${selectedFlatId}/mark-reminded`).catch(() => {});
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  };

  const handleDownloadStatement = async () => {
    if (!selectedFlatId) return;
    setDownloadingStatement(true);
    try {
      const flatLabel = String(activeFlat?.flat_number || ledgerData?.flat?.flat_number || selectedFlatId).replace(/[\\/]/g, '_');
      await downloadAuthFile(`/api/flats/${selectedFlatId}/statement-pdf`, `Flat_${flatLabel}_Statement.pdf`);
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not download annual statement PDF.'));
    } finally {
      setDownloadingStatement(false);
    }
  };

  const handleDownloadReceipt = async (payment) => {
    const url = getReceiptApiPath(payment);
    if (!url) {
      alert(t('Unable to download receipt PDF.'));
      return;
    }
    try {
      await downloadAuthFile(url, getReceiptFilename(payment));
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to download receipt PDF.'));
    }
  };

  const openFeeModal = (bill, mode) => {
    setFeeModal({
      bill,
      mode,
      amount: mode === 'waive' ? '0' : String(Number(bill.late_fee || 0)),
      reason: '',
      saving: false,
      error: '',
    });
  };

  const handleFeeModalSubmit = async (event) => {
    event.preventDefault();
    if (!feeModal) return;
    const reason = feeModal.reason.trim();
    if (!reason) {
      setFeeModal((cur) => ({ ...cur, error: t('Please enter a reason.') }));
      return;
    }

    setFeeModal((cur) => ({ ...cur, saving: true, error: '' }));
    try {
      if (feeModal.mode === 'waive') {
        await api.post(`/api/bills/${feeModal.bill.id}/waive-late-fee`, { reason });
      } else {
        await api.post(`/api/bills/${feeModal.bill.id}/adjust-late-fee`, {
          late_fee_amount: Math.max(0, Number(feeModal.amount) || 0),
          reason,
        });
      }
      setFeeModal(null);
      loadFlats();
      setLedgerRefreshKey((key) => key + 1);
    } catch (err) {
      setFeeModal((cur) => ({
        ...cur,
        saving: false,
        error: err.response?.data?.detail || t('Could not update late fee.'),
      }));
    }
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
        id: result.data.payment_id,
        flat_number: activeFlat?.flat_number || ledgerData.flat.flat_number,
        resident_name: getResidentName(reminderResident) || 'N/A',
        occupancy_status: activeFlat?.occupancy_status || ledgerData.flat.occupancy_status,
        payment_date: collectForm.payment_date,
        amount_received: Number(collectForm.amount_received),
        payment_mode: collectForm.payment_mode,
        upi_reference: collectForm.payment_mode === 'UPI' ? collectForm.transaction_ref : '',
        cheque_number: collectForm.payment_mode === 'CHEQUE' ? collectForm.cheque_number : '',
        cheque_status: collectForm.payment_mode === 'CHEQUE' ? 'PENDING' : 'CLEARED',
        settlement_status: result.data.settlement_status,
        advance_remaining: result.data.advance_remaining,
        advance_balance: result.data.advance_balance ?? (Number(ledgerData.advance_credit_balance || 0) + Number(previewAdvance || 0)),
        line_items: result.data.line_items,
        coverage_summary: result.data.coverage_summary,
        allocations: result.data.allocations,
        months_covered: result.data.months_covered || paidMonths.join(', ') || 'Advance Payment (Upcoming Months)',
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
    const phone = normalizeIndianPhone(getResidentPhone(reminderResident));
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
      const receiptPath = getReceiptApiPath(payment);
      if (!receiptPath) throw new Error('Receipt path missing');
      await downloadAuthFile(receiptPath, getReceiptFilename(payment));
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
              {Number(advanceInfo?.amount ?? ledgerData.advance_credit_balance ?? 0) > 0 && (
                <div role="status" className="rounded-2xl border-2 border-sky-300 bg-sky-50 p-4 text-sky-950 shadow-sm sm:p-5">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-sky-700" />
                    <div className="w-full space-y-3">
                      <p className="text-base font-bold leading-relaxed text-sky-900">
                        {advanceInfo?.covered_till_label
                          ? t('Advance Paid: {amount} (Received on {date}) — Maintenance Covered Till {till}', {
                            amount: formatCurrency(advanceInfo?.amount ?? ledgerData.advance_credit_balance),
                            date: formatPaidDate(advanceInfo?.paid_date, t),
                            till: advanceInfo.covered_till_label,
                          })
                          : t('Advance Credit: {amount} (Received on {date})', {
                            amount: formatCurrency(advanceInfo?.amount ?? ledgerData.advance_credit_balance),
                            date: formatPaidDate(advanceInfo?.paid_date, t),
                          })}
                      </p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div className="rounded-xl border border-sky-200 bg-white/90 px-3.5 py-2.5">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('Paid Through')}</p>
                          <p className="mt-0.5 text-base font-extrabold text-sky-900">
                            {advanceInfo?.covered_till_label || '—'}
                          </p>
                        </div>
                        <div className="rounded-xl border border-sky-200 bg-white/90 px-3.5 py-2.5">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            {t('Current Month')} ({advanceInfo?.current_month_label || '—'})
                          </p>
                          <p className={`mt-0.5 text-base font-extrabold ${
                            advanceInfo?.current_month_status === 'PAID'
                              ? 'text-emerald-700'
                              : advanceInfo?.current_month_status === 'ADVANCE_PAID'
                              ? 'text-sky-700'
                              : 'text-rose-700'
                          }`}>
                            {t(advanceInfo?.current_month_status === 'ADVANCE_PAID' ? 'Advance Paid' : advanceInfo?.current_month_status === 'PAID' ? 'Paid' : (advanceInfo?.current_month_status || 'Unpaid'))}
                          </p>
                        </div>
                        <div className="rounded-xl border border-sky-200 bg-white/90 px-3.5 py-2.5">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('Upcoming Months')}</p>
                          <p className="mt-0.5 text-base font-extrabold text-sky-900">
                            {Number(advanceInfo?.upcoming_advance_count || 0) > 0
                              ? t('{count} Months Advance', { count: advanceInfo.upcoming_advance_count })
                              : t('0 Months Advance')}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {sampleOverdueBill && (
                <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 text-base font-semibold text-rose-950 shadow-sm sm:p-5">
                  <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-rose-700" />
                  <p className="leading-relaxed">
                    {t('Late Payment Notice: {fee} late penalty applied per overdue month ({base} + {fee} = {total})', {
                      fee: formatCurrency(sampleOverdueBill.late_fee),
                      base: formatCurrency(sampleOverdueBill.base_amount),
                      total: formatCurrency(sampleOverdueBill.total_payable ?? sampleOverdueBill.amount),
                    })}
                  </p>
                </div>
              )}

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
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadStatement}
                      disabled={downloadingStatement}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
                    >
                      <FileDown className="h-4 w-4" />
                      {downloadingStatement ? t('Preparing PDF…') : t('Download Yearly Statement (PDF)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(activeFlat)}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 text-sm font-bold text-sky-800 transition hover:bg-sky-100"
                    >
                      <Edit className="h-4 w-4" />
                      {t('Edit Resident / Phone / Occupancy')}
                    </button>
                  </div>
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

                <form onSubmit={handleCollectPayment} className="space-y-5">
                  {totalDue > 0 && (
                    <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:grid-cols-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('Base Maintenance')}</p>
                        <p className="mt-1 text-lg font-extrabold text-slate-900">{formatCurrency(totalBaseDue)}</p>
                      </div>
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('Late Fee Penalty')}</p>
                        <p className={`mt-1 text-lg font-extrabold ${totalLateFeeDue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {totalLateFeeDue > 0 ? `+${formatCurrency(totalLateFeeDue)}` : formatCurrency(0)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('Total Payable')}</p>
                        <p className="mt-1 text-xl font-black text-sky-900">{formatCurrency(totalDue)}</p>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Payment Date')}</label>
                      <input required type="date" value={collectForm.payment_date} onChange={(event) => setCollectForm({ ...collectForm, payment_date: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Amount (₹)')}</label>
                      <input required type="number" min="0.01" step="0.01" value={collectForm.amount_received} onChange={(event) => setCollectForm({ ...collectForm, amount_received: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-base font-bold text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Payment Mode')}</label>
                      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1">
                        {[
                          { id: 'CASH', label: t('Cash') },
                          { id: 'UPI', label: t('UPI') },
                          { id: 'CHEQUE', label: t('Cheque') },
                        ].map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setCollectForm({ ...collectForm, payment_mode: m.id })}
                            className={`min-h-9 rounded-lg text-xs font-bold transition ${
                              collectForm.payment_mode === m.id
                                ? 'bg-sky-700 text-white shadow-xs'
                                : 'text-slate-700 hover:bg-white/70'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {collectForm.payment_mode === 'UPI' && (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('UPI Ref / Note')}</label>
                        <input value={collectForm.transaction_ref} onChange={(event) => setCollectForm({ ...collectForm, transaction_ref: event.target.value })} placeholder="UTR / GPay / PhonePe reference" className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
                      </div>
                    )}
                    {collectForm.payment_mode === 'CHEQUE' && (
                      <>
                        <div>
                          <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Cheque Number')}</label>
                          <input value={collectForm.cheque_number} onChange={(event) => setCollectForm({ ...collectForm, cheque_number: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Bank Name')}</label>
                          <input value={collectForm.bank_name} onChange={(event) => setCollectForm({ ...collectForm, bank_name: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
                        </div>
                      </>
                    )}
                  </div>

                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-100/70">
                    <input type="checkbox" checked={collectForm.allow_advance} onChange={(event) => setCollectForm({ ...collectForm, allow_advance: event.target.checked })} className="h-4 w-4 accent-sky-700" />
                    {t('Collect as Advance Payment for Upcoming Months')}
                    {zeroDue && <span className="font-normal text-amber-800">{t('(required when billed dues are ₹0)')}</span>}
                  </label>

                  <div aria-live="polite" className="rounded-xl border-2 border-indigo-200 bg-indigo-50 p-4">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-indigo-900">{t('Payment preview')}</p>
                    <p className="mt-1.5 text-base font-semibold leading-relaxed text-indigo-950">{paymentPreview}</p>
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
                        <button type="button" onClick={() => setViewingReceipt(receiptResult)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:bg-slate-50">
                          <Eye className="h-4 w-4" /> {t('View Receipt')}
                        </button>
                        {(receiptResult.receipt_url || receiptResult.pdf_url || receiptResult.id) && (
                          <button type="button" onClick={() => handleDownloadReceipt(receiptResult)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800">
                            <Download className="h-4 w-4" /> {t('Download PDF')}
                          </button>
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
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                  {monthlyStatusTiles.map((tile) => {
                    const styles = {
                      PAID: 'border-2 border-emerald-300 bg-emerald-50 text-emerald-950',
                      ADVANCE_PAID: 'border-2 border-sky-300 bg-sky-50 text-sky-950',
                      PARTIAL: 'border-2 border-rose-300 bg-rose-50 text-rose-950',
                      UNPAID: 'border-2 border-rose-300 bg-rose-50 text-rose-950',
                      UPCOMING: 'border border-slate-300 bg-slate-50 text-slate-700',
                      'NO BILL': 'border border-slate-300 bg-slate-50 text-slate-600',
                    };
                    const statusBadgeLabel = {
                      PAID: 'PAID',
                      ADVANCE_PAID: 'Advance Paid',
                      PARTIAL: 'PARTIAL',
                      UNPAID: 'UNPAID',
                      UPCOMING: 'Upcoming',
                      'NO BILL': 'NO BILL',
                    };
                    const receiptNumber = tile.receipt_number || tile.bill?.receipt_number || tile.payment?.receipt_number;
                    const paidDate = tile.paid_date || tile.bill?.paid_date || tile.payment?.payment_date;
                    const icon = (tile.status === 'PAID' || tile.status === 'ADVANCE_PAID')
                      ? <CheckCircle2 className="h-5 w-5 shrink-0" />
                      : (tile.status === 'UNPAID' || tile.status === 'PARTIAL')
                      ? <AlertTriangle className="h-5 w-5 shrink-0" />
                      : <Clock className="h-5 w-5 shrink-0" />;

                    return (
                      <article key={tile.key} className={`min-h-40 rounded-2xl p-4 shadow-xs ${styles[tile.status] || styles['NO BILL']}`}>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xl font-black">{tile.month}</h3>
                          <span className="text-sm font-bold opacity-75">{tile.year}</span>
                        </div>
                        <p className="mt-2 flex items-center gap-1.5 text-sm font-extrabold uppercase tracking-wide">
                          {icon}{t(statusBadgeLabel[tile.status] || tile.status)}
                        </p>
                        <div className="mt-3 space-y-1.5 text-sm leading-relaxed">
                          {tile.status === 'PAID' && (
                            <>
                              <p className="text-base font-bold">{t('Paid on')} {formatPaidDate(paidDate, t)}</p>
                              <p className="break-all text-sm font-semibold opacity-90">{t('Receipt No.')}: {receiptNumber || t('Not linked')}</p>
                            </>
                          )}
                          {tile.status === 'ADVANCE_PAID' && (
                            <>
                              <p className="text-base font-bold">{t('Paid on')} {formatPaidDate(paidDate, t)}</p>
                              {receiptNumber && (
                                <p className="break-all text-sm font-semibold opacity-90">{t('Receipt No.')}: {receiptNumber}</p>
                              )}
                            </>
                          )}
                          {(tile.status === 'UNPAID' || tile.status === 'PARTIAL') && (
                            <>
                              <p className="text-lg font-black text-rose-900">{t('DUE:')} {formatCurrency(tile.remaining)}</p>
                              {tile.late_fee > 0 && (
                                <p className="text-sm font-bold text-rose-800">
                                  {t('({base} + {fee} Late Fee)', {
                                    base: formatCurrency(tile.base_amount),
                                    fee: formatCurrency(tile.late_fee),
                                  })}
                                </p>
                              )}
                              {tile.status === 'PARTIAL' && (
                                <p className="text-sm font-semibold">{t('Paid:')} {formatCurrency(tile.paid)}</p>
                              )}
                            </>
                          )}
                          {tile.status === 'UPCOMING' && (
                            <p className="text-base font-semibold text-slate-600">{t('Upcoming')}</p>
                          )}
                          {tile.status === 'NO BILL' && (
                            <p className="text-sm font-semibold text-slate-500">{t('No bill recorded')}</p>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
                <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-100 pt-4 text-sm font-bold">
                  <span className="flex items-center gap-1.5 text-emerald-800"><CheckCircle2 className="h-4 w-4" />{t('Paid')}</span>
                  <span className="flex items-center gap-1.5 text-sky-800"><CheckCircle2 className="h-4 w-4" />{t('Advance Paid')}</span>
                  <span className="flex items-center gap-1.5 text-rose-800"><AlertTriangle className="h-4 w-4" />{t('Unpaid')}</span>
                  <span className="flex items-center gap-1.5 text-slate-600"><Clock className="h-4 w-4" />{t('Upcoming')}</span>
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-5 sm:p-6">
                  <h2 className="text-lg font-extrabold text-slate-900">{t('Full Bills & Receipts')}</h2>
                  <p className="mt-1 text-sm text-slate-600">{t('Complete maintenance bill and receipt records for this flat.')}</p>
                </div>
                <div className="border-b border-slate-100 p-5 sm:p-6">
                  <h3 className="mb-3 text-base font-bold text-slate-800">{t('Maintenance Bills & Advance Schedule')} ({combinedBillRows.length})</h3>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[820px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                        <tr>
                          <th className="p-3">{t('Month')}</th>
                          <th className="p-3">{t('Base Maintenance')}</th>
                          <th className="p-3">{t('Late Fee')}</th>
                          <th className="p-3">{t('Total Payable')}</th>
                          <th className="p-3">{t('Paid')}</th>
                          <th className="p-3">{t('Status')}</th>
                          <th className="p-3">{t('Paid Date')}</th>
                          <th className="p-3">{t('Receipt No.')}</th>
                          {canManageLateFee && <th className="p-3 text-right">{t('Actions')}</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {combinedBillRows.map((bill) => {
                          const isSchedule = Boolean(bill.is_advance_schedule);
                          const isBillPaid = isSchedule || (bill.status === 'PAID' && Number(bill.amount_paid || 0) >= Number(bill.total_payable ?? bill.amount ?? 0));
                          const statusBadgeClass = bill.status === 'ADVANCE_PAID'
                            ? 'bg-sky-50 text-sky-800 border border-sky-200'
                            : bill.status === 'PAID'
                            ? 'bg-emerald-50 text-emerald-800'
                            : bill.status === 'PARTIAL'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-rose-50 text-rose-800';
                          return (
                          <tr key={bill.id} className={isSchedule ? 'bg-sky-50/35' : ''}>
                            <td className="p-3 font-semibold text-slate-800">
                              <span className="block">{bill.month || bill.bill_month}</span>
                              {bill.month_label && isSchedule && (
                                <span className="text-[11px] font-medium text-sky-700">{bill.month_label}</span>
                              )}
                              {!isSchedule && bill.effective_due_date && !isBillPaid && (
                                <span className="text-[11px] text-slate-500">{t('Effective Due Date')}: {formatPaidDate(bill.effective_due_date, t)}</span>
                              )}
                            </td>
                            <td className="p-3">{formatCurrency(bill.base_amount ?? bill.total_payable)}</td>
                            <td className="p-3">
                              {Number(bill.late_fee || 0) > 0 ? (
                                <span className="font-bold text-rose-700">+{formatCurrency(bill.late_fee)}</span>
                              ) : bill.late_fee_waived ? (
                                <div>
                                  <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">{t('Waived')}</span>
                                  {bill.late_fee_waiver_reason && (
                                    <p className="mt-0.5 max-w-44 text-[11px] text-slate-500">
                                      {bill.late_fee_waiver_reason}{bill.late_fee_waived_by ? ` (${bill.late_fee_waived_by})` : ''}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="p-3 font-bold text-slate-900">{formatCurrency(bill.amount ?? bill.total_payable)}</td>
                            <td className="p-3">{formatCurrency(bill.amount_paid)}</td>
                            <td className="p-3">
                              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass}`}>
                                {t(bill.status === 'ADVANCE_PAID' ? 'Advance Paid' : bill.status)}
                              </span>
                            </td>
                            <td className="p-3">{bill.paid_date ? formatPaidDate(bill.paid_date, t) : '—'}</td>
                            <td className="p-3 font-mono text-xs">{bill.receipt_number || '—'}</td>
                            {canManageLateFee && (
                              <td className="p-3 text-right">
                                {!isBillPaid && (
                                  <div className="flex justify-end gap-1.5">
                                    {Number(bill.late_fee || 0) > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => openFeeModal(bill, 'waive')}
                                        className="rounded-lg bg-emerald-100 px-2.5 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-200"
                                      >
                                        {t('Waive Fee')}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openFeeModal(bill, 'adjust')}
                                      className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-200"
                                    >
                                      {t('Adjust Fee')}
                                    </button>
                                  </div>
                                )}
                              </td>
                            )}
                          </tr>
                          );
                        })}
                        {!combinedBillRows.length && <tr><td colSpan={canManageLateFee ? 9 : 8} className="p-5 text-center text-slate-500">{t('No maintenance bills recorded.')}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-3 md:hidden">
                    {combinedBillRows.map((bill) => {
                      const isSchedule = Boolean(bill.is_advance_schedule);
                      const isBillPaid = isSchedule || (bill.status === 'PAID' && Number(bill.amount_paid || 0) >= Number(bill.total_payable ?? bill.amount ?? 0));
                      const statusBadgeClass = bill.status === 'ADVANCE_PAID'
                        ? 'bg-sky-100 text-sky-900'
                        : bill.status === 'PAID'
                        ? 'bg-emerald-100 text-emerald-900'
                        : bill.status === 'PARTIAL'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-rose-100 text-rose-900';
                      return (
                      <article key={bill.id} className={`rounded-xl border p-4 ${isSchedule ? 'border-sky-200 bg-sky-50/40' : 'border-slate-200 bg-slate-50'}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-bold text-slate-900">{bill.month || bill.bill_month}</p>
                            {isSchedule && bill.month_label && <p className="text-xs font-medium text-sky-700">{bill.month_label}</p>}
                          </div>
                          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass}`}>{t(bill.status === 'ADVANCE_PAID' ? 'Advance Paid' : bill.status)}</span>
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Base Maintenance')}</dt><dd className="mt-0.5 font-bold">{formatCurrency(bill.base_amount ?? bill.total_payable)}</dd></div>
                          <div>
                            <dt className="text-xs font-semibold text-slate-500">{t('Late Fee')}</dt>
                            <dd className="mt-0.5 font-bold">
                              {Number(bill.late_fee || 0) > 0
                                ? <span className="text-rose-700">+{formatCurrency(bill.late_fee)}</span>
                                : bill.late_fee_waived
                                ? <span className="text-emerald-700">{t('Waived')}</span>
                                : '—'}
                            </dd>
                          </div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Total Payable')}</dt><dd className="mt-0.5 font-bold">{formatCurrency(bill.amount ?? bill.total_payable)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Paid')}</dt><dd className="mt-0.5 font-bold">{formatCurrency(bill.amount_paid)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Paid Date')}</dt><dd className="mt-0.5">{bill.paid_date ? formatPaidDate(bill.paid_date, t) : '—'}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Receipt No.')}</dt><dd className="mt-0.5 break-all font-mono text-xs">{bill.receipt_number || '—'}</dd></div>
                        </dl>
                        {bill.late_fee_waived && bill.late_fee_waiver_reason && (
                          <p className="mt-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900">
                            {t('Waived')}: {bill.late_fee_waiver_reason} {bill.late_fee_waived_by ? `(${bill.late_fee_waived_by})` : ''}
                          </p>
                        )}
                        {canManageLateFee && !isBillPaid && (
                          <div className="mt-3 flex gap-2">
                            {Number(bill.late_fee || 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => openFeeModal(bill, 'waive')}
                                className="min-h-10 flex-1 rounded-lg bg-emerald-100 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-200"
                              >
                                {t('Waive Fee')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openFeeModal(bill, 'adjust')}
                              className="min-h-10 flex-1 rounded-lg bg-white border border-slate-300 px-3 text-xs font-bold text-slate-800 hover:bg-slate-100"
                            >
                              {t('Adjust Fee')}
                            </button>
                          </div>
                        )}
                      </article>
                      );
                    })}
                    {!combinedBillRows.length && <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">{t('No maintenance bills recorded.')}</p>}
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
                            <td className="p-3"><PaymentStatusBadge payment={payment} /></td>
                            <td className="p-3">
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setViewingReceipt({ ...payment, flat_number: activeFlat?.flat_number || ledgerData.flat.flat_number, resident_name: getResidentName(reminderResident) || payment.resident_name || 'N/A', occupancy_status: activeFlat?.occupancy_status || ledgerData.flat.occupancy_status })}
                                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                                >
                                  <Eye className="h-4 w-4" />{t('View')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadReceipt(payment)}
                                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                                >
                                  <Download className="h-4 w-4" />{t('Download PDF')}
                                </button>
                                {!payment.is_void && (
                                  <button type="button" onClick={() => handleShareReceipt(payment)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800">
                                    <Send className="h-4 w-4" />{t('Send on WhatsApp')}
                                  </button>
                                )}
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
                          <PaymentStatusBadge payment={payment} />
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Date')}</dt><dd className="mt-0.5">{formatPaidDate(payment.payment_date, t)}</dd></div>
                          <div><dt className="text-xs font-semibold text-slate-500">{t('Mode')}</dt><dd className="mt-0.5">{t(payment.payment_mode)}</dd></div>
                          <div className="col-span-2"><dt className="text-xs font-semibold text-slate-500">{t('Amount')}</dt><dd className="mt-0.5 font-extrabold text-emerald-700">{formatCurrency(payment.amount_received)}</dd></div>
                        </dl>
                        <div className="mt-4 grid grid-cols-2 gap-2">
                          <button type="button" onClick={() => setViewingReceipt({ ...payment, flat_number: activeFlat?.flat_number || ledgerData.flat.flat_number, resident_name: getResidentName(reminderResident) || payment.resident_name || 'N/A', occupancy_status: activeFlat?.occupancy_status || ledgerData.flat.occupancy_status })} className="col-span-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
                            <Eye className="h-4 w-4" />{t('View Receipt')}
                          </button>
                          <button type="button" onClick={() => handleDownloadReceipt(payment)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2 text-xs font-bold text-white hover:bg-slate-700">
                            <Download className="h-4 w-4" />{t('Download PDF')}
                          </button>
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
              <div className="relative w-full sm:w-56">
                <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input type="search" placeholder={t('Search flat or resident…')} value={search} onChange={(event) => setSearch(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-sky-500" />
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
              <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Occupancy Status')}</label>
              <select value={form.occupancy_status} onChange={(event) => setForm({ ...form, occupancy_status: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10">
                <option value="SELF_OCCUPIED">{t('Self-Occupied')}</option><option value="RENTED">{t('Rented')}</option><option value="VACANT">{t('Vacant')}</option>
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Owner Name')}</label><input value={form.owner_name} onChange={(event) => setForm({ ...form, owner_name: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
              <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Owner WhatsApp')}</label><input placeholder="919876543210" value={form.owner_whatsapp} onChange={(event) => setForm({ ...form, owner_whatsapp: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
              <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Owner Email')}</label><input type="email" value={form.owner_email} onChange={(event) => setForm({ ...form, owner_email: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
              {form.occupancy_status === 'RENTED' && <>
                <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Tenant Name')}</label><input value={form.tenant_name} onChange={(event) => setForm({ ...form, tenant_name: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
                <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Tenant WhatsApp')}</label><input placeholder="919876543210" value={form.tenant_whatsapp} onChange={(event) => setForm({ ...form, tenant_whatsapp: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
                <div><label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Tenant Email')}</label><input type="email" value={form.tenant_email} onChange={(event) => setForm({ ...form, tenant_email: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" /></div>
              </>}
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Send Bills / Receipts To')}</label>
              <select value={form.receive_whatsapp_bills} onChange={(event) => setForm({ ...form, receive_whatsapp_bills: event.target.value })} className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10">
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

      {feeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleFeeModalSubmit} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  {feeModal.mode === 'waive' ? t('Waive Late Fee') : t('Adjust Late Fee')}
                </h2>
                <p className="text-xs font-semibold text-slate-500">
                  {t('Flat')} {activeFlat?.flat_number} · {feeModal.bill.month || feeModal.bill.bill_month}
                </p>
              </div>
              <button type="button" onClick={() => setFeeModal(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
              <div>
                <p className="text-xs font-semibold text-slate-500">{t('Base Maintenance')}</p>
                <p className="font-extrabold text-slate-900">{formatCurrency(feeModal.bill.base_amount ?? feeModal.bill.total_payable)}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">{t('Late Fee')}</p>
                <p className="font-extrabold text-rose-700">{formatCurrency(feeModal.bill.late_fee)}</p>
              </div>
            </div>

            {feeModal.mode === 'adjust' && (
              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Late Fee (₹)')}</label>
                <input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={feeModal.amount}
                  onChange={(e) => setFeeModal((cur) => ({ ...cur, amount: e.target.value }))}
                  className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-base font-bold text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">{t('Reason for waiver / adjustment')}</label>
              <textarea
                required
                rows="3"
                value={feeModal.reason}
                onChange={(e) => setFeeModal((cur) => ({ ...cur, reason: e.target.value }))}
                placeholder={t('e.g. Medical emergency approved by committee')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10"
              />
            </div>

            {feeModal.error && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{feeModal.error}</p>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setFeeModal(null)} className="min-h-10 rounded-xl bg-slate-100 px-4 text-sm font-bold text-slate-700 hover:bg-slate-200">
                {t('Cancel')}
              </button>
              <button type="submit" disabled={feeModal.saving} className="min-h-10 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800 disabled:opacity-60">
                {feeModal.saving ? t('Saving…') : (feeModal.mode === 'waive' ? t('Save Waiver') : t('Save Adjustment'))}
              </button>
            </div>
          </form>
        </div>
      )}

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
