import { useEffect, useMemo, useState } from 'react';
import api, { downloadAuthFile, openAuthFile } from '../api';
import { useLang } from '../context/LanguageContext';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Landmark,
  Plus,
  Receipt,
  Search,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';

const getLocalDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

const formatDisplayDate = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : (value || '—');
};

const suggestNextVoucher = (expensesList) => {
  const year = new Date().getFullYear();
  let maxNum = expensesList.length;
  expensesList.forEach((item) => {
    const match = String(item?.voucher_number || '').match(/(\d+)\s*$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  });
  return `EXP-${year}-${String(maxNum + 1).padStart(3, '0')}`;
};

const fieldClass = 'min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium text-slate-900 outline-none transition focus:border-sky-600 focus:ring-4 focus:ring-sky-500/10';
const labelClass = 'mb-1.5 block text-xs font-extrabold uppercase tracking-wide text-slate-600';

function CategoryChipsPicker({
  type,
  categories,
  value,
  onChange,
  onCreateCategory,
  canCreateCategory,
  accent = 'rose',
}) {
  const { t } = useLang();
  const [isAdding, setIsAdding] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async () => {
    const name = categoryName.trim();
    if (!name) {
      setError(t('Enter a category name first.'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const category = await onCreateCategory(name, type);
      onChange(category.name);
      setCategoryName('');
      setIsAdding(false);
    } catch (err) {
      setError(err.response?.data?.detail || t('Could not add this category.'));
    } finally {
      setSaving(false);
    }
  };

  const activeChipClass = accent === 'emerald'
    ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
    : 'border-rose-700 bg-rose-700 text-white shadow-sm';

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-extrabold text-slate-800">
          {type === 'EXPENSE' ? t('1. Tap what you paid for') : t('1. Tap income source')}
        </span>
        {canCreateCategory && (
          <button
            type="button"
            onClick={() => {
              setIsAdding((open) => !open);
              setError('');
            }}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-bold text-sky-800 hover:bg-sky-100"
          >
            {isAdding ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{isAdding ? t('Cancel') : t('Add New Category')}</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {categories.map((cat) => {
          const selected = value === cat.name;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onChange(cat.name)}
              className={`min-h-11 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                selected
                  ? activeChipClass
                  : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400 hover:bg-white'
              }`}
            >
              {cat.name}
            </button>
          );
        })}
        {!categories.length && !isAdding && (
          <p className="text-sm text-slate-500">{t('No categories yet. Add one to continue.')}</p>
        )}
      </div>

      {canCreateCategory && isAdding && (
        <div className="flex flex-wrap gap-2 rounded-xl border border-sky-200 bg-sky-50/70 p-3">
          <input
            type="text"
            autoFocus
            value={categoryName}
            onChange={(event) => setCategoryName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleCreate();
              }
            }}
            placeholder={t('Type a category name')}
            className="min-h-11 min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-600"
            aria-label={t('New category name')}
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={saving}
            className="min-h-11 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800 disabled:opacity-60"
          >
            {saving ? t('Adding…') : t('Add')}
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    </div>
  );
}

function PaymentModeButtons({ value, onChange, direction = 'out' }) {
  const { t } = useLang();
  const options = [
    {
      id: 'CASH',
      title: t('Cash'),
      sub: direction === 'out' ? t('Uses Cash in Hand') : t('Adds to Cash in Hand'),
    },
    {
      id: 'UPI',
      title: t('UPI / Bank'),
      sub: direction === 'out' ? t('Uses Bank Balance') : t('Adds to Bank Balance'),
    },
    {
      id: 'CHEQUE',
      title: t('Cheque'),
      sub: direction === 'out' ? t('Uses Bank Balance') : t('Adds to Bank Balance'),
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`flex flex-col items-start rounded-xl border-2 px-3.5 py-2.5 text-left transition ${
              active
                ? 'border-sky-700 bg-sky-50 text-sky-950 shadow-xs'
                : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
            }`}
          >
            <span className="text-sm font-extrabold">{opt.title}</span>
            <span className={`text-xs font-medium ${active ? 'text-sky-800' : 'text-slate-500'}`}>{opt.sub}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function ExpensesCashBank() {
  const { t } = useLang();
  const role = localStorage.getItem('role') || 'SUPER_ADMIN';
  const canCreateCategory = role === 'SUPER_ADMIN' || role === 'COMMITTEE_MEMBER';

  const [activeTab, setActiveTab] = useState('expenses');
  const [expenses, setExpenses] = useState([]);
  const [incomeEntries, setIncomeEntries] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [balances, setBalances] = useState({ live_cash_in_hand: 0, live_bank_balance: 0, total_expenses: 0 });
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [incomeCategories, setIncomeCategories] = useState([]);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [loadingIncome, setLoadingIncome] = useState(false);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expenseLoadError, setExpenseLoadError] = useState('');
  const [incomeLoadError, setIncomeLoadError] = useState('');
  const [categoryLoadError, setCategoryLoadError] = useState('');
  const [statusBanner, setStatusBanner] = useState(null); // { tone, text, expense? }
  const [formError, setFormError] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [billFile, setBillFile] = useState(null);
  const [billInputKey, setBillInputKey] = useState(0);

  const [expenseForm, setExpenseForm] = useState({
    voucher_number: '',
    expense_date: getLocalDate(),
    category: '',
    vendor_name: '',
    description: '',
    amount: '',
    payment_mode: 'CASH',
  });
  const [incomeForm, setIncomeForm] = useState({
    income_date: getLocalDate(),
    category: '',
    received_from: '',
    description: '',
    amount: '',
    payment_mode: 'CASH',
  });
  const [transferForm, setTransferForm] = useState({
    transfer_date: getLocalDate(),
    transfer_type: 'CASH_TO_BANK',
    amount: '',
    notes: '',
  });

  const loadBalances = async () => {
    try {
      const res = await api.get('/api/dashboard');
      if (res.data) setBalances(res.data);
    } catch {
      // non-blocking
    }
  };

  const loadExpenses = async () => {
    setLoadingExpenses(true);
    try {
      const res = await api.get('/api/expenses');
      const list = res.data || [];
      setExpenses(list);
      setExpenseForm((cur) => (cur.voucher_number ? cur : { ...cur, voucher_number: suggestNextVoucher(list) }));
      setExpenseLoadError('');
    } catch (err) {
      setExpenseLoadError(t('Could not load expenses. Please try again.'));
      console.error('Unable to load expenses', err);
    } finally {
      setLoadingExpenses(false);
    }
  };

  const loadIncome = async () => {
    setLoadingIncome(true);
    try {
      const res = await api.get('/api/other-income');
      setIncomeEntries(res.data || []);
      setIncomeLoadError('');
    } catch (err) {
      setIncomeLoadError(t('Could not load other income. Please try again.'));
      console.error('Unable to load other income', err);
    } finally {
      setLoadingIncome(false);
    }
  };

  const loadTransfers = async () => {
    setLoadingTransfers(true);
    try {
      const res = await api.get('/api/transfers');
      setTransfers(res.data || []);
    } catch {
      setTransfers([]);
    } finally {
      setLoadingTransfers(false);
    }
  };

  const loadCategories = async () => {
    try {
      const [expenseRes, incomeRes] = await Promise.all([
        api.get('/api/categories?type=EXPENSE'),
        api.get('/api/categories?type=INCOME'),
      ]);
      setExpenseCategories(expenseRes.data || []);
      setIncomeCategories(incomeRes.data || []);
      setCategoryLoadError('');
    } catch (err) {
      setCategoryLoadError(t('Could not load categories. Refresh the page to try again.'));
      console.error('Unable to load categories', err);
    }
  };

  useEffect(() => {
    loadBalances();
    loadCategories();
    loadExpenses();
    loadIncome();
    loadTransfers();
  }, []);

  const totalIncomeSum = useMemo(
    () => incomeEntries.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    [incomeEntries],
  );
  const totalExpenseSum = useMemo(
    () => expenses.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    [expenses],
  );

  const handleCreateCategory = async (name, type) => {
    const res = await api.post('/api/categories', { name, type });
    const category = res.data.category;
    if (type === 'EXPENSE') {
      setExpenseCategories((current) => [...current, category].sort((a, b) => a.name.localeCompare(b.name)));
    } else {
      setIncomeCategories((current) => [...current, category].sort((a, b) => a.name.localeCompare(b.name)));
    }
    return category;
  };

  const handleSaveExpense = async (event) => {
    event.preventDefault();
    setFormError('');
    setStatusBanner(null);
    if (!expenseForm.category) {
      setFormError(t('Please tap a category first (e.g. Electricity Bill or Water Tanker).'));
      return;
    }

    setSaving(true);
    const formData = new FormData();
    const payload = {
      ...expenseForm,
      voucher_number: expenseForm.voucher_number.trim() || suggestNextVoucher(expenses),
      description: expenseForm.description.trim() || `${expenseForm.category} — ${expenseForm.vendor_name}`,
    };
    Object.entries(payload).forEach(([key, value]) => formData.append(key, value));
    if (billFile) formData.append('file', billFile);

    try {
      const res = await api.post('/api/expenses', formData);
      const savedId = res.data?.id;
      const savedVoucher = res.data?.voucher_number || payload.voucher_number;
      const savedAmt = Number(payload.amount || 0);
      setBillFile(null);
      setBillInputKey((key) => key + 1);
      await Promise.all([loadExpenses(), loadBalances()]);
      setExpenseForm({
        voucher_number: '',
        expense_date: getLocalDate(),
        category: '',
        vendor_name: '',
        description: '',
        amount: '',
        payment_mode: 'CASH',
      });
      setStatusBanner({
        tone: 'emerald',
        text: t('Saved expense {voucher} ({amount}).', { voucher: savedVoucher, amount: formatCurrency(savedAmt) }),
        expense: savedId ? { id: savedId, voucher_number: savedVoucher } : null,
      });
    } catch (err) {
      setFormError(err.response?.data?.detail || t('Could not record this expense.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIncome = async (event) => {
    event.preventDefault();
    setFormError('');
    setStatusBanner(null);
    if (!incomeForm.category) {
      setFormError(t('Please tap an income source first.'));
      return;
    }

    setSaving(true);
    try {
      const res = await api.post('/api/other-income', {
        ...incomeForm,
        amount: Number(incomeForm.amount),
      });
      const savedAmt = Number(incomeForm.amount || 0);
      setIncomeForm({
        income_date: getLocalDate(),
        category: '',
        received_from: '',
        description: '',
        amount: '',
        payment_mode: 'CASH',
      });
      await Promise.all([loadIncome(), loadBalances()]);
      setStatusBanner({
        tone: 'emerald',
        text: t('Saved extra income {receipt} ({amount}).', {
          receipt: res.data?.receipt_number || '',
          amount: formatCurrency(savedAmt),
        }),
      });
    } catch (err) {
      setFormError(err.response?.data?.detail || t('Could not record this income.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTransfer = async (event) => {
    event.preventDefault();
    setFormError('');
    setStatusBanner(null);
    setSaving(true);
    try {
      const amt = Number(transferForm.amount || 0);
      await api.post('/api/transfers', {
        ...transferForm,
        amount: amt,
      });
      const wasDeposit = transferForm.transfer_type === 'CASH_TO_BANK';
      setTransferForm({
        transfer_date: getLocalDate(),
        transfer_type: transferForm.transfer_type,
        amount: '',
        notes: '',
      });
      await Promise.all([loadTransfers(), loadBalances()]);
      setStatusBanner({
        tone: 'emerald',
        text: wasDeposit
          ? t('Recorded {amount} deposit from Cash into Bank.', { amount: formatCurrency(amt) })
          : t('Recorded {amount} withdrawal from Bank to Cash.', { amount: formatCurrency(amt) }),
      });
    } catch (err) {
      setFormError(err.response?.data?.detail || t('Could not record this transfer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadVoucher = async (expense) => {
    const safeVoucher = String(expense.voucher_number || expense.id).replace(/[\\/]/g, '_');
    try {
      await downloadAuthFile(`/api/expenses/${expense.id}/voucher-pdf`, `Voucher_${safeVoucher}.pdf`);
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to download expense voucher PDF.'));
    }
  };

  const handleViewBill = async (expense) => {
    try {
      await openAuthFile(`/api/expenses/${expense.id}/bill`);
    } catch (err) {
      alert(err.response?.data?.detail || t('Unable to open expense bill attachment.'));
    }
  };

  const filteredExpenses = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return expenses;
    return expenses.filter((e) =>
      [e.voucher_number, e.category, e.vendor_name, e.description, e.payment_mode]
        .some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [expenses, historySearch]);

  const filteredIncome = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return incomeEntries;
    return incomeEntries.filter((i) =>
      [i.receipt_number, i.category, i.received_from, i.description, i.payment_mode]
        .some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [incomeEntries, historySearch]);

  const tabs = [
    {
      id: 'expenses',
      title: t('1. Money Paid Out (Expenses)'),
      sub: t('Electricity, water, watchman, repairs'),
      icon: ArrowUpRight,
      activeBg: 'border-rose-600 bg-rose-50 ring-2 ring-rose-200',
      iconBg: 'bg-rose-600 text-white',
    },
    {
      id: 'income',
      title: t('2. Extra Money Received'),
      sub: t('Scrap sale, hall rent, donations'),
      icon: ArrowDownLeft,
      activeBg: 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-200',
      iconBg: 'bg-emerald-600 text-white',
    },
    {
      id: 'transfers',
      title: t('3. Move Cash ↔ Bank'),
      sub: t('Deposit cash to bank or withdraw cash'),
      icon: ArrowLeftRight,
      activeBg: 'border-indigo-600 bg-indigo-50 ring-2 ring-indigo-200',
      iconBg: 'bg-indigo-600 text-white',
    },
  ];

  const expenseAmtNum = Number(expenseForm.amount || 0);
  const incomeAmtNum = Number(incomeForm.amount || 0);
  const transferAmtNum = Number(transferForm.amount || 0);
  const currentCash = Number(balances.live_cash_in_hand || 0);
  const currentBank = Number(balances.live_bank_balance || 0);
  const isCashToBank = transferForm.transfer_type === 'CASH_TO_BANK';
  const previewCashAfter = transferAmtNum > 0 ? (isCashToBank ? currentCash - transferAmtNum : currentCash + transferAmtNum) : currentCash;
  const previewBankAfter = transferAmtNum > 0 ? (isCashToBank ? currentBank + transferAmtNum : currentBank - transferAmtNum) : currentBank;

  return (
    <div className="space-y-5 pb-10">
      {/* Header + 4 At-a-Glance Balance Cards */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Society Money & Expenses')}</h2>
          <p className="mt-1 text-base text-slate-600">{t('See your Cash & Bank balance in one look, and record bills or deposits in 2 simple steps.')}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">{t('Cash in Hand')}</span>
              <Wallet className="h-5 w-5 text-emerald-700" />
            </div>
            <p className="mt-1.5 text-2xl font-black text-slate-900">{formatCurrency(currentCash)}</p>
            <p className="mt-0.5 text-xs font-medium text-emerald-900">{t('Cash kept with Treasurer')}</p>
          </div>

          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-sky-800">{t('Bank Balance')}</span>
              <Landmark className="h-5 w-5 text-sky-700" />
            </div>
            <p className="mt-1.5 text-2xl font-black text-slate-900">{formatCurrency(currentBank)}</p>
            <p className="mt-0.5 text-xs font-medium text-sky-900">{t('Society bank account (incl. UPI)')}</p>
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-rose-800">{t('Total Spent (Expenses)')}</span>
              <Receipt className="h-5 w-5 text-rose-700" />
            </div>
            <p className="mt-1.5 text-2xl font-black text-rose-800">{formatCurrency(totalExpenseSum)}</p>
            <p className="mt-0.5 text-xs font-medium text-rose-900">{expenses.length} {t('expense vouchers')}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700">{t('Extra Income')}</span>
              <TrendingUp className="h-5 w-5 text-emerald-700" />
            </div>
            <p className="mt-1.5 text-2xl font-black text-emerald-800">{formatCurrency(totalIncomeSum)}</p>
            <p className="mt-0.5 text-xs font-medium text-slate-600">{incomeEntries.length} {t('income receipts')}</p>
          </div>
        </div>
      </section>

      {/* Big Visual Action Switcher */}
      <nav aria-label={t('Choose what you want to do')} className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveTab(tab.id);
                setFormError('');
                setStatusBanner(null);
                setHistorySearch('');
              }}
              className={`flex items-start gap-3.5 rounded-2xl border-2 p-4 text-left transition ${
                active ? tab.activeBg : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${active ? tab.iconBg : 'bg-slate-100 text-slate-700'}`}>
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-base font-extrabold text-slate-900">{tab.title}</p>
                <p className="mt-0.5 text-xs font-medium text-slate-600">{tab.sub}</p>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Feedback Banner */}
      {statusBanner && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-700" />
            <span className="text-base font-bold">{statusBanner.text}</span>
          </div>
          {statusBanner.expense && (
            <button
              type="button"
              onClick={() => handleDownloadVoucher(statusBanner.expense)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              {t('Download Voucher PDF')}
            </button>
          )}
        </div>
      )}

      {categoryLoadError && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{categoryLoadError}</p>
      )}

      {/* TAB 1: EXPENSES */}
      {activeTab === 'expenses' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveExpense} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-xl font-extrabold text-slate-900">{t('Record Money Paid Out (Expense)')}</h3>
              <p className="mt-0.5 text-sm text-slate-600">{t('Tap a category, enter the amount & person paid, and save.')}</p>
            </div>

            <CategoryChipsPicker
              type="EXPENSE"
              categories={expenseCategories}
              value={expenseForm.category}
              onChange={(category) => setExpenseForm({ ...expenseForm, category })}
              onCreateCategory={handleCreateCategory}
              canCreateCategory={canCreateCategory}
              accent="rose"
            />

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('2. How much and how was it paid?')}</span>
              <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
                <div>
                  <label className={labelClass}>{t('Amount (₹)')}</label>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    placeholder="e.g. 1500"
                    value={expenseForm.amount}
                    onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                    className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 text-xl font-black text-slate-900 outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Paid Using')}</label>
                  <PaymentModeButtons
                    value={expenseForm.payment_mode}
                    onChange={(mode) => setExpenseForm({ ...expenseForm, payment_mode: mode })}
                    direction="out"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('3. Who was paid & details')}</span>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className={labelClass}>{t('Paid To (Person / Shop)')}</label>
                  <input
                    required
                    value={expenseForm.vendor_name}
                    onChange={(e) => setExpenseForm({ ...expenseForm, vendor_name: e.target.value })}
                    placeholder={t('e.g. Torrent Power or Ramesh Plumber')}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Date')}</label>
                  <input
                    required
                    type="date"
                    value={expenseForm.expense_date}
                    onChange={(e) => setExpenseForm({ ...expenseForm, expense_date: e.target.value })}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Voucher No. (Auto-filled)')}</label>
                  <input
                    required
                    value={expenseForm.voucher_number}
                    onChange={(e) => setExpenseForm({ ...expenseForm, voucher_number: e.target.value })}
                    placeholder={t('e.g. EXP-2026-001')}
                    className={`${fieldClass} font-mono`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelClass}>{t('Short Note (Optional)')}</label>
                  <input
                    value={expenseForm.description}
                    onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                    placeholder={t('What was purchased or repaired?')}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Bill Photo / PDF (Optional)')}</label>
                  <label className="flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-100">
                    <span className="flex items-center gap-2 truncate">
                      <Upload className="h-4 w-4 shrink-0 text-sky-700" />
                      <span className="truncate">{billFile ? billFile.name : t('Tap to attach bill')}</span>
                    </span>
                    <input
                      key={billInputKey}
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setBillFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            {expenseAmtNum > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-sm font-bold text-rose-950">
                {expenseForm.payment_mode === 'CASH'
                  ? t('In One Look: Saves {amount} expense{cat} and reduces Cash in Hand ({current} → {next}).', {
                    amount: formatCurrency(expenseAmtNum),
                    cat: expenseForm.category ? ` (${expenseForm.category})` : '',
                    current: formatCurrency(currentCash),
                    next: formatCurrency(currentCash - expenseAmtNum),
                  })
                  : t('In One Look: Saves {amount} expense{cat} and reduces Bank Balance ({current} → {next}).', {
                    amount: formatCurrency(expenseAmtNum),
                    cat: expenseForm.category ? ` (${expenseForm.category})` : '',
                    current: formatCurrency(currentBank),
                    next: formatCurrency(currentBank - expenseAmtNum),
                  })}
              </div>
            )}

            {formError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{formError}</p>}

            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-rose-700 px-6 text-base font-bold text-white shadow-sm hover:bg-rose-800 disabled:opacity-60">
              <FileText className="h-5 w-5" />
              {saving ? t('Saving…') : t('Save Expense Voucher')}
            </button>
          </form>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Expense History')} ({filteredExpenses.length})</h3>
                <p className="text-sm text-slate-600">{t('All money paid out by the society.')}</p>
              </div>
              <div className="relative w-full sm:max-w-xs">
                <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={t('Search voucher, shop, or category…')}
                  className="min-h-11 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm outline-none focus:border-sky-500"
                />
              </div>
            </div>
            {loadingExpenses ? <p className="p-5 text-base text-slate-500">{t('Loading expense history…')}</p> : expenseLoadError ? <p role="alert" className="p-5 text-base font-semibold text-rose-700">{expenseLoadError}</p> : filteredExpenses.length === 0 ? <p className="p-5 text-base text-slate-500">{t('No expenses recorded yet.')}</p> : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="p-3.5">{t('Date & Voucher')}</th>
                        <th className="p-3.5">{t('What For (Category)')}</th>
                        <th className="p-3.5">{t('Paid To / Note')}</th>
                        <th className="p-3.5">{t('Paid Using')}</th>
                        <th className="p-3.5 text-right">{t('Amount')}</th>
                        <th className="p-3.5 text-right">{t('Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredExpenses.map((expense) => (
                        <tr key={expense.id} className="hover:bg-slate-50">
                          <td className="p-3.5">
                            <span className="block font-bold text-slate-800">{formatDisplayDate(expense.expense_date)}</span>
                            <span className="font-mono text-xs text-slate-500">{expense.voucher_number}</span>
                          </td>
                          <td className="p-3.5 font-bold text-slate-800">{expense.category}</td>
                          <td className="p-3.5">
                            <span className="block font-semibold text-slate-800">{expense.vendor_name || '—'}</span>
                            <span className="text-xs text-slate-500">{expense.description || '—'}</span>
                          </td>
                          <td className="p-3.5 text-slate-700">{t(expense.payment_mode)}</td>
                          <td className="p-3.5 text-right text-base font-extrabold text-rose-700">{formatCurrency(expense.amount)}</td>
                          <td className="p-3.5">
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => handleDownloadVoucher(expense)}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                              >
                                <Download className="h-3.5 w-3.5" /> {t('Voucher PDF')}
                              </button>
                              {expense.attachment_path && (
                                <button
                                  type="button"
                                  onClick={() => handleViewBill(expense)}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-bold text-sky-800 hover:bg-sky-100"
                                >
                                  <Eye className="h-3.5 w-3.5" /> {t('View Bill')}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-3 p-3 md:hidden">
                  {filteredExpenses.map((expense) => (
                    <article key={expense.id} className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-base font-extrabold text-slate-900">{expense.category}</p>
                          <p className="text-xs text-slate-500">{formatDisplayDate(expense.expense_date)} · <span className="font-mono">{expense.voucher_number}</span></p>
                        </div>
                        <p className="shrink-0 text-base font-black text-rose-700">{formatCurrency(expense.amount)}</p>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-slate-800">{expense.vendor_name || '—'}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{expense.description || '—'}</p>
                      <p className="mt-2 text-xs font-semibold text-slate-600">{t('Paid Using')}: {t(expense.payment_mode)}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadVoucher(expense)}
                          className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-700"
                        >
                          <Download className="h-3.5 w-3.5" /> {t('Voucher PDF')}
                        </button>
                        {expense.attachment_path && (
                          <button
                            type="button"
                            onClick={() => handleViewBill(expense)}
                            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-bold text-sky-800 hover:bg-sky-100"
                          >
                            <Eye className="h-3.5 w-3.5" /> {t('View Bill')}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: EXTRA INCOME */}
      {activeTab === 'income' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveIncome} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-xl font-extrabold text-slate-900">{t('Record Extra Money Received')}</h3>
              <p className="mt-0.5 text-sm text-slate-600">{t('Use this for scrap sales, hall rent, donations, or other non-maintenance income.')}</p>
            </div>

            <CategoryChipsPicker
              type="INCOME"
              categories={incomeCategories}
              value={incomeForm.category}
              onChange={(category) => setIncomeForm({ ...incomeForm, category })}
              onCreateCategory={handleCreateCategory}
              canCreateCategory={canCreateCategory}
              accent="emerald"
            />

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('2. How much and how was it received?')}</span>
              <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
                <div>
                  <label className={labelClass}>{t('Amount (₹)')}</label>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    placeholder="e.g. 2500"
                    value={incomeForm.amount}
                    onChange={(e) => setIncomeForm({ ...incomeForm, amount: e.target.value })}
                    className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 text-xl font-black text-slate-900 outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Received In')}</label>
                  <PaymentModeButtons
                    value={incomeForm.payment_mode}
                    onChange={(mode) => setIncomeForm({ ...incomeForm, payment_mode: mode })}
                    direction="in"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('3. Who paid & details')}</span>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className={labelClass}>{t('Received From (Person / Party)')}</label>
                  <input
                    required
                    value={incomeForm.received_from}
                    onChange={(e) => setIncomeForm({ ...incomeForm, received_from: e.target.value })}
                    placeholder={t('Person or business name')}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Date')}</label>
                  <input
                    required
                    type="date"
                    value={incomeForm.income_date}
                    onChange={(e) => setIncomeForm({ ...incomeForm, income_date: e.target.value })}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Short Note (Optional)')}</label>
                  <input
                    value={incomeForm.description}
                    onChange={(e) => setIncomeForm({ ...incomeForm, description: e.target.value })}
                    placeholder={t('Optional details')}
                    className={fieldClass}
                  />
                </div>
              </div>
            </div>

            {incomeAmtNum > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm font-bold text-emerald-950">
                {incomeForm.payment_mode === 'CASH'
                  ? t('In One Look: Adds {amount} extra income and increases Cash in Hand ({current} → {next}).', {
                    amount: formatCurrency(incomeAmtNum),
                    current: formatCurrency(currentCash),
                    next: formatCurrency(currentCash + incomeAmtNum),
                  })
                  : t('In One Look: Adds {amount} extra income and increases Bank Balance ({current} → {next}).', {
                    amount: formatCurrency(incomeAmtNum),
                    current: formatCurrency(currentBank),
                    next: formatCurrency(currentBank + incomeAmtNum),
                  })}
              </div>
            )}

            {formError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{formError}</p>}

            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-700 px-6 text-base font-bold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-60">
              <TrendingUp className="h-5 w-5" />
              {saving ? t('Saving…') : t('Save Extra Income')}
            </button>
          </form>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Other Income History')} ({filteredIncome.length})</h3>
                <p className="text-sm text-slate-600">{t('Extra income receipts recorded for the society.')}</p>
              </div>
              <div className="relative w-full sm:max-w-xs">
                <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={t('Search receipt, party, or category…')}
                  className="min-h-11 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm outline-none focus:border-sky-500"
                />
              </div>
            </div>
            {loadingIncome ? <p className="p-5 text-base text-slate-500">{t('Loading income history…')}</p> : incomeLoadError ? <p role="alert" className="p-5 text-base font-semibold text-rose-700">{incomeLoadError}</p> : filteredIncome.length === 0 ? <p className="p-5 text-base text-slate-500">{t('No other income recorded yet.')}</p> : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="p-3.5">{t('Date & Receipt')}</th>
                        <th className="p-3.5">{t('Income Source')}</th>
                        <th className="p-3.5">{t('Received From')}</th>
                        <th className="p-3.5">{t('Mode & Note')}</th>
                        <th className="p-3.5 text-right">{t('Amount')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredIncome.map((income) => (
                        <tr key={income.id} className="hover:bg-slate-50">
                          <td className="p-3.5">
                            <span className="block font-bold text-slate-800">{formatDisplayDate(income.income_date)}</span>
                            <span className="font-mono text-xs text-slate-500">{income.receipt_number}</span>
                          </td>
                          <td className="p-3.5 font-bold text-slate-800">{income.category}</td>
                          <td className="p-3.5 font-semibold text-slate-800">{income.received_from}</td>
                          <td className="p-3.5">
                            <span className="block text-slate-700">{t(income.payment_mode)}</span>
                            <span className="text-xs text-slate-500">{income.description || '—'}</span>
                          </td>
                          <td className="p-3.5 text-right text-base font-extrabold text-emerald-700">{formatCurrency(income.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-3 p-3 md:hidden">
                  {filteredIncome.map((income) => (
                    <article key={income.id} className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-base font-extrabold text-slate-900">{income.category}</p>
                          <p className="text-xs text-slate-500">{formatDisplayDate(income.income_date)} · <span className="font-mono">{income.receipt_number}</span></p>
                        </div>
                        <p className="shrink-0 text-base font-black text-emerald-700">{formatCurrency(income.amount)}</p>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-slate-800">{income.received_from}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{t(income.payment_mode)} · {income.description || '—'}</p>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: CASH <-> BANK TRANSFERS */}
      {activeTab === 'transfers' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveTransfer} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-xl font-extrabold text-slate-900">{t('Move Money Between Cash & Bank')}</h3>
              <p className="mt-0.5 text-sm text-slate-600">{t('Use this when depositing collected cash into the bank, or withdrawing cash from ATM/bank.')}</p>
            </div>

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('1. Tap what you did')}</span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setTransferForm({ ...transferForm, transfer_type: 'CASH_TO_BANK' })}
                  className={`flex items-start gap-3.5 rounded-2xl border-2 p-4 text-left transition ${
                    isCashToBank
                      ? 'border-indigo-700 bg-indigo-50 ring-2 ring-indigo-200'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${isCashToBank ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-700'}`}>
                    <Landmark className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-base font-extrabold text-slate-900">{t('Deposit Cash into Bank')}</p>
                    <p className="mt-0.5 text-xs font-medium text-slate-600">{t('Cash in Hand decreases (−) · Bank Balance increases (+)')}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setTransferForm({ ...transferForm, transfer_type: 'BANK_TO_CASH' })}
                  className={`flex items-start gap-3.5 rounded-2xl border-2 p-4 text-left transition ${
                    !isCashToBank
                      ? 'border-indigo-700 bg-indigo-50 ring-2 ring-indigo-200'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${!isCashToBank ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-700'}`}>
                    <Wallet className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-base font-extrabold text-slate-900">{t('Withdraw Cash from Bank')}</p>
                    <p className="mt-0.5 text-xs font-medium text-slate-600">{t('Bank Balance decreases (−) · Cash in Hand increases (+)')}</p>
                  </div>
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              <span className="block text-sm font-extrabold text-slate-800">{t('2. Enter amount & date')}</span>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelClass}>{t('Amount (₹)')}</label>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    placeholder="e.g. 5000"
                    value={transferForm.amount}
                    onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
                    className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 text-xl font-black text-slate-900 outline-none focus:border-indigo-600"
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Transfer Date')}</label>
                  <input
                    required
                    type="date"
                    value={transferForm.transfer_date}
                    onChange={(e) => setTransferForm({ ...transferForm, transfer_date: e.target.value })}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Slip / Cheque Note (Optional)')}</label>
                  <input
                    value={transferForm.notes}
                    onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })}
                    placeholder={t('e.g. SBI deposit slip #12')}
                    className={fieldClass}
                  />
                </div>
              </div>
            </div>

            {/* Live Before -> After Balance Preview */}
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-800">
                {t('In One Look — Balance After Saving')}
              </p>
              <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-white px-4 py-3">
                  <span className="text-sm font-bold text-slate-700">{t('Cash in Hand')}</span>
                  <span className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                    <span className="text-slate-500">{formatCurrency(currentCash)}</span>
                    <ArrowRight className="h-4 w-4 text-indigo-700" />
                    <span className={previewCashAfter < 0 ? 'text-rose-700' : 'text-emerald-700'}>{formatCurrency(previewCashAfter)}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-white px-4 py-3">
                  <span className="text-sm font-bold text-slate-700">{t('Bank Balance')}</span>
                  <span className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                    <span className="text-slate-500">{formatCurrency(currentBank)}</span>
                    <ArrowRight className="h-4 w-4 text-indigo-700" />
                    <span className={previewBankAfter < 0 ? 'text-rose-700' : 'text-sky-700'}>{formatCurrency(previewBankAfter)}</span>
                  </span>
                </div>
              </div>
            </div>

            {formError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{formError}</p>}

            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-700 px-6 text-base font-bold text-white shadow-sm hover:bg-indigo-800 disabled:opacity-60">
              <ArrowLeftRight className="h-5 w-5" />
              {saving ? t('Saving…') : (isCashToBank ? t('Save Bank Deposit') : t('Save Cash Withdrawal'))}
            </button>
          </form>

          {/* Transfer History */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h3 className="text-lg font-extrabold text-slate-900">{t('Cash ↔ Bank Transfer History')} ({transfers.length})</h3>
              <p className="text-sm text-slate-600">{t('Past cash deposits to bank and cash withdrawals.')}</p>
            </div>
            {loadingTransfers ? (
              <p className="p-5 text-base text-slate-500">{t('Loading transfer history…')}</p>
            ) : transfers.length === 0 ? (
              <p className="p-5 text-base text-slate-500">{t('No cash or bank transfers recorded yet.')}</p>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="p-3.5">{t('Date')}</th>
                        <th className="p-3.5">{t('What Happened')}</th>
                        <th className="p-3.5">{t('Note / Slip Ref')}</th>
                        <th className="p-3.5">{t('Recorded By')}</th>
                        <th className="p-3.5 text-right">{t('Amount')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {transfers.map((tr) => {
                        const isDeposit = tr.transfer_type === 'CASH_TO_BANK';
                        const isOpening = tr.transfer_type === 'OPENING_BALANCE';
                        return (
                          <tr key={tr.id} className="hover:bg-slate-50">
                            <td className="p-3.5 font-bold text-slate-800">{formatDisplayDate(tr.transfer_date)}</td>
                            <td className="p-3.5">
                              <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${
                                isOpening
                                  ? 'bg-slate-100 text-slate-800'
                                  : isDeposit
                                  ? 'bg-sky-50 text-sky-800'
                                  : 'bg-emerald-50 text-emerald-800'
                              }`}>
                                {isOpening ? t('Opening Balance') : isDeposit ? t('Cash → Bank Deposit') : t('Bank → Cash Withdrawal')}
                              </span>
                            </td>
                            <td className="p-3.5 text-slate-600">{tr.notes || '—'}</td>
                            <td className="p-3.5 text-slate-600">{tr.created_by || '—'}</td>
                            <td className="p-3.5 text-right text-base font-extrabold text-indigo-800">{formatCurrency(tr.amount)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-3 p-3 md:hidden">
                  {transfers.map((tr) => {
                    const isDeposit = tr.transfer_type === 'CASH_TO_BANK';
                    const isOpening = tr.transfer_type === 'OPENING_BALANCE';
                    return (
                      <article key={tr.id} className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-extrabold text-slate-900">
                              {isOpening ? t('Opening Balance') : isDeposit ? t('Cash → Bank Deposit') : t('Bank → Cash Withdrawal')}
                            </p>
                            <p className="text-xs text-slate-500">{formatDisplayDate(tr.transfer_date)}</p>
                          </div>
                          <p className="text-base font-black text-indigo-800">{formatCurrency(tr.amount)}</p>
                        </div>
                        {tr.notes && <p className="mt-2 text-xs text-slate-600">{tr.notes}</p>}
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
