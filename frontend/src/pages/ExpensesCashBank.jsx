import { useEffect, useState } from 'react';
import api from '../api';
import { useLang } from '../context/LanguageContext';
import {
  ArrowLeftRight,
  CalendarDays,
  CircleDollarSign,
  FileText,
  Plus,
  Receipt,
  TrendingUp,
  X,
} from 'lucide-react';

const getLocalDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatCurrency = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

function CategoryPicker({ type, categories, value, onChange, onCreateCategory }) {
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

  return (
    <div>
      <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Category')}</label>
      <div className="flex items-stretch gap-2">
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-12 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
          required
        >
          <option value="" disabled>{t('Select a category')}</option>
          {categories.map((category) => (
            <option key={category.id} value={category.name}>{category.name}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            setIsAdding((open) => !open);
            setError('');
          }}
          className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-sm font-bold text-sky-800 transition-colors hover:bg-sky-100"
        >
          {isAdding ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          <span>{isAdding ? t('Cancel') : t('Add New Category')}</span>
        </button>
      </div>
      {isAdding && (
        <div className="mt-2 flex gap-2">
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
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-sky-500"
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
      {error && <p role="alert" className="mt-1 text-sm font-semibold text-rose-700">{error}</p>}
      {!categories.length && !isAdding && (
        <p className="mt-1 text-sm text-slate-500">{t('No categories yet. Add one to continue.')}</p>
      )}
    </div>
  );
}

export default function ExpensesCashBank() {
  const { t } = useLang();
  const [activeTab, setActiveTab] = useState('expenses');
  const [expenses, setExpenses] = useState([]);
  const [incomeEntries, setIncomeEntries] = useState([]);
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [incomeCategories, setIncomeCategories] = useState([]);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [loadingIncome, setLoadingIncome] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expenseLoadError, setExpenseLoadError] = useState('');
  const [incomeLoadError, setIncomeLoadError] = useState('');
  const [categoryLoadError, setCategoryLoadError] = useState('');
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

  const loadExpenses = async () => {
    setLoadingExpenses(true);
    try {
      const res = await api.get('/api/expenses');
      setExpenses(res.data);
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
      setIncomeEntries(res.data);
      setIncomeLoadError('');
    } catch (err) {
      setIncomeLoadError(t('Could not load other income. Please try again.'));
      console.error('Unable to load other income', err);
    } finally {
      setLoadingIncome(false);
    }
  };

  const loadCategories = async () => {
    try {
      const [expenseRes, incomeRes] = await Promise.all([
        api.get('/api/categories?type=EXPENSE'),
        api.get('/api/categories?type=INCOME'),
      ]);
      setExpenseCategories(expenseRes.data);
      setIncomeCategories(incomeRes.data);
      setCategoryLoadError('');
    } catch (err) {
      setCategoryLoadError(t('Could not load categories. Refresh the page to try again.'));
      console.error('Unable to load categories', err);
    }
  };

  useEffect(() => {
    loadCategories();
    loadExpenses();
    loadIncome();
  }, []);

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
    setSaving(true);
    const formData = new FormData();
    Object.entries(expenseForm).forEach(([key, value]) => formData.append(key, value));
    if (billFile) formData.append('file', billFile);

    try {
      await api.post('/api/expenses', formData);
      setExpenseForm({
        voucher_number: '',
        expense_date: getLocalDate(),
        category: '',
        vendor_name: '',
        description: '',
        amount: '',
        payment_mode: 'CASH',
      });
      setBillFile(null);
      setBillInputKey((key) => key + 1);
      await loadExpenses();
      alert(t('Society expense recorded.'));
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not record this expense.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIncome = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/api/other-income', {
        ...incomeForm,
        amount: Number(incomeForm.amount),
      });
      setIncomeForm({
        income_date: getLocalDate(),
        category: '',
        received_from: '',
        description: '',
        amount: '',
        payment_mode: 'CASH',
      });
      await loadIncome();
      alert(t('Other income recorded.'));
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not record this income.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTransfer = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/api/transfers', {
        ...transferForm,
        amount: Number(transferForm.amount),
      });
      setTransferForm({
        transfer_date: getLocalDate(),
        transfer_type: 'CASH_TO_BANK',
        amount: '',
        notes: '',
      });
      alert(t('Cash-to-bank transfer recorded.'));
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not record this transfer.'));
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { id: 'expenses', label: t('Society Expenses'), icon: Receipt },
    { id: 'income', label: t('Other Income / Profit'), icon: TrendingUp },
    { id: 'transfers', label: t('Cash ↔ Bank Transfers'), icon: ArrowLeftRight },
  ];

  return (
    <div className="space-y-6 pb-8">
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Expenses, Other Income & Cash/Bank Ledger')}</h2>
        <p className="mt-1 text-base text-slate-600">{t('Record society spending, income, and transfers in one place.')}</p>
      </header>

      <nav aria-label={t('Expenses and income sections')} className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm sm:grid-cols-3">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`inline-flex min-h-[44px] w-full flex-wrap items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-sm font-bold leading-tight transition-colors ${
              activeTab === id ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Icon className="h-5 w-5 shrink-0" />
            <span className="whitespace-normal">{label}</span>
          </button>
        ))}
      </nav>

      {activeTab === 'expenses' && (
        <div className="space-y-6">
          {categoryLoadError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{categoryLoadError}</p>}
          <form onSubmit={handleSaveExpense} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <span className="rounded-xl bg-rose-50 p-2.5 text-rose-700"><Receipt className="h-5 w-5" /></span>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Record a Society Expense')}</h3>
                <p className="text-sm text-slate-600">{t('Enter the voucher, payment details, and category.')}</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Voucher Number')}</label>
                <input required value={expenseForm.voucher_number} onChange={(e) => setExpenseForm({ ...expenseForm, voucher_number: e.target.value })} placeholder={t('e.g. EXP-2026-001')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Date')}</label>
                <input required type="date" value={expenseForm.expense_date} onChange={(e) => setExpenseForm({ ...expenseForm, expense_date: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
              </div>
              <CategoryPicker type="EXPENSE" categories={expenseCategories} value={expenseForm.category} onChange={(category) => setExpenseForm({ ...expenseForm, category })} onCreateCategory={handleCreateCategory} />
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Vendor / Payee')}</label>
                <input required value={expenseForm.vendor_name} onChange={(e) => setExpenseForm({ ...expenseForm, vendor_name: e.target.value })} placeholder={t('Person or business paid')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Amount (₹)')}</label>
                <input required min="0.01" step="0.01" type="number" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Paid Using')}</label>
                <select value={expenseForm.payment_mode} onChange={(e) => setExpenseForm({ ...expenseForm, payment_mode: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-sky-500">
                  <option value="CASH">{t('Cash')}</option><option value="UPI">{t('UPI / Bank')}</option><option value="CHEQUE">{t('Cheque')}</option>
                </select>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Description')}</label>
                <input required value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} placeholder={t('What was purchased or paid for?')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-sky-500" />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Bill / Invoice Photo (optional)')}</label>
                <input key={billInputKey} type="file" accept="image/*,.pdf" onChange={(e) => setBillFile(e.target.files?.[0] || null)} className="block min-h-11 w-full rounded-xl border border-slate-300 p-2 text-sm text-slate-700" />
              </div>
            </div>
            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-sky-700 px-5 text-base font-bold text-white hover:bg-sky-800 disabled:opacity-60">
              <FileText className="h-5 w-5" />{saving ? t('Saving…') : t('Save Expense Voucher')}
            </button>
          </form>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h3 className="text-lg font-extrabold text-slate-900">{t('Expense History')}</h3>
              <p className="text-sm text-slate-600">{t('Recent society payments and vouchers.')}</p>
            </div>
            {loadingExpenses ? <p className="p-5 text-base text-slate-500">{t('Loading expense history…')}</p> : expenseLoadError ? <p role="alert" className="p-5 text-base font-semibold text-rose-700">{expenseLoadError}</p> : expenses.length === 0 ? <p className="p-5 text-base text-slate-500">{t('No expenses recorded yet.')}</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <tr><th className="p-3.5">{t('Date / Voucher')}</th><th className="p-3.5">{t('Category')}</th><th className="p-3.5">{t('Vendor / Description')}</th><th className="p-3.5">{t('Mode')}</th><th className="p-3.5 text-right">{t('Amount')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenses.map((expense) => (
                      <tr key={expense.id}>
                        <td className="p-3.5"><span className="block font-semibold text-slate-800">{expense.expense_date}</span><span className="text-xs text-slate-500">{expense.voucher_number}</span></td>
                        <td className="p-3.5 font-semibold text-slate-800">{expense.category}</td>
                        <td className="p-3.5"><span className="block text-slate-800">{expense.vendor_name || '—'}</span><span className="text-xs text-slate-500">{expense.description || '—'}</span></td>
                        <td className="p-3.5 text-slate-700">{t(expense.payment_mode)}</td>
                        <td className="p-3.5 text-right font-extrabold text-rose-700">{formatCurrency(expense.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'income' && (
        <div className="space-y-6">
          {categoryLoadError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{categoryLoadError}</p>}
          <form onSubmit={handleSaveIncome} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <span className="rounded-xl bg-emerald-50 p-2.5 text-emerald-700"><CircleDollarSign className="h-5 w-5" /></span>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Record Other Income / Profit')}</h3>
                <p className="text-sm text-slate-600">{t('For scrap sales, hall or terrace rent, donations, penalties, and more.')}</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Date')}</label>
                <input required type="date" value={incomeForm.income_date} onChange={(e) => setIncomeForm({ ...incomeForm, income_date: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-emerald-600" />
              </div>
              <CategoryPicker type="INCOME" categories={incomeCategories} value={incomeForm.category} onChange={(category) => setIncomeForm({ ...incomeForm, category })} onCreateCategory={handleCreateCategory} />
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Received From')}</label>
                <input required value={incomeForm.received_from} onChange={(e) => setIncomeForm({ ...incomeForm, received_from: e.target.value })} placeholder={t('Person or business')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-emerald-600" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Amount (₹)')}</label>
                <input required min="0.01" step="0.01" type="number" value={incomeForm.amount} onChange={(e) => setIncomeForm({ ...incomeForm, amount: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-emerald-600" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Received By')}</label>
                <select value={incomeForm.payment_mode} onChange={(e) => setIncomeForm({ ...incomeForm, payment_mode: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-emerald-600">
                  <option value="CASH">{t('Cash')}</option><option value="UPI">{t('UPI')}</option><option value="CHEQUE">{t('Cheque')}</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Description')}</label>
                <input value={incomeForm.description} onChange={(e) => setIncomeForm({ ...incomeForm, description: e.target.value })} placeholder={t('Optional details')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-emerald-600" />
              </div>
            </div>
            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-700 px-5 text-base font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
              <TrendingUp className="h-5 w-5" />{saving ? t('Saving…') : t('Record Other Income')}
            </button>
          </form>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h3 className="text-lg font-extrabold text-slate-900">{t('Other Income History')}</h3>
              <p className="text-sm text-slate-600">{t('Income receipts for the society.')}</p>
            </div>
            {loadingIncome ? <p className="p-5 text-base text-slate-500">{t('Loading income history…')}</p> : incomeLoadError ? <p role="alert" className="p-5 text-base font-semibold text-rose-700">{incomeLoadError}</p> : incomeEntries.length === 0 ? <p className="p-5 text-base text-slate-500">{t('No other income recorded yet.')}</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <tr><th className="p-3.5">{t('Date / Receipt')}</th><th className="p-3.5">{t('Category')}</th><th className="p-3.5">{t('Received From')}</th><th className="p-3.5">{t('Mode / Description')}</th><th className="p-3.5 text-right">{t('Amount')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {incomeEntries.map((income) => (
                      <tr key={income.id}>
                        <td className="p-3.5"><span className="block font-semibold text-slate-800">{income.income_date}</span><span className="text-xs text-slate-500">{income.receipt_number}</span></td>
                        <td className="p-3.5 font-semibold text-slate-800">{income.category}</td>
                        <td className="p-3.5 text-slate-800">{income.received_from}</td>
                        <td className="p-3.5"><span className="block text-slate-700">{t(income.payment_mode)}</span><span className="text-xs text-slate-500">{income.description || '—'}</span></td>
                        <td className="p-3.5 text-right font-extrabold text-emerald-700">{formatCurrency(income.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'transfers' && (
        <section className="max-w-3xl space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700"><ArrowLeftRight className="h-5 w-5" /></span>
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">{t('Cash ↔ Bank Transfer')}</h3>
              <p className="text-sm text-slate-600">{t('Record cash deposits to the bank or cash withdrawals from the bank.')}</p>
            </div>
          </div>
          <form onSubmit={handleSaveTransfer} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Transfer Date')}</label>
              <input required type="date" value={transferForm.transfer_date} onChange={(e) => setTransferForm({ ...transferForm, transfer_date: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-indigo-500" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Transfer Direction')}</label>
              <select value={transferForm.transfer_type} onChange={(e) => setTransferForm({ ...transferForm, transfer_type: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-indigo-500">
                <option value="CASH_TO_BANK">{t('Deposit cash into society bank')}</option>
                <option value="BANK_TO_CASH">{t('Withdraw cash from society bank')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Amount (₹)')}</label>
              <input required min="0.01" step="0.01" type="number" value={transferForm.amount} onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-indigo-500" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">{t('Note / Deposit Slip Reference')}</label>
              <input value={transferForm.notes} onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })} placeholder={t('Optional reference')} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-indigo-500" />
            </div>
            <button type="submit" disabled={saving} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-700 px-5 text-base font-bold text-white hover:bg-indigo-800 disabled:opacity-60 sm:col-span-2">
              <CalendarDays className="h-5 w-5" />{saving ? t('Saving…') : t('Record Transfer')}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
