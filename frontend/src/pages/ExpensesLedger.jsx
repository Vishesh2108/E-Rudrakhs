import { useEffect, useState } from 'react';
import api from '../api';

export default function ExpensesLedger() {
  const [expenses, setExpenses] = useState([]);
  const [expForm, setExpForm] = useState({
    category: 'Security & Housekeeping',
    vendor_name: '',
    description: '',
    amount: '',
    payment_mode: 'CASH',
  });
  const [billFile, setBillFile] = useState(null);
  const [transferForm, setTransferForm] = useState({
    transfer_type: 'CASH_TO_BANK',
    amount: '',
    notes: '',
  });

  const loadExpenses = () => {
    api.get('/api/expenses').then((res) => setExpenses(res.data)).catch(console.error);
  };

  useEffect(() => {
    loadExpenses();
  }, []);

  const handleAddExpense = async (e) => {
    e.preventDefault();
    const formData = new FormData();
    Object.entries(expForm).forEach(([k, v]) => formData.append(k, v));
    if (billFile) formData.append('bill_image', billFile);

    try {
      await api.post('/api/expenses', formData);
      setExpForm({ category: 'Security & Housekeeping', vendor_name: '', description: '', amount: '', payment_mode: 'CASH' });
      setBillFile(null);
      loadExpenses();
    } catch (err) {
      alert(err.response?.data?.detail || 'Failed to add expense');
    }
  };

  const handleTransfer = async (e) => {
    e.preventDefault();
    try {
      await api.post('/api/transfers', { ...transferForm, amount: Number(transferForm.amount) });
      setTransferForm({ transfer_type: 'CASH_TO_BANK', amount: '', notes: '' });
      alert('Cash/Bank transfer recorded!');
    } catch (err) {
      alert(err.response?.data?.detail || 'Transfer failed');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold text-slate-800">Expenses & Cash/Bank Ledger</h2>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleAddExpense} className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-3">
          <h3 className="text-lg font-bold text-slate-800">Record Society Expense</h3>
          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              placeholder="Category (e.g. Lift AMC)"
              value={expForm.category}
              onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
              className="p-2 border border-slate-300 rounded-lg text-sm"
              required
            />
            <input
              type="text"
              placeholder="Vendor / Payee Name"
              value={expForm.vendor_name}
              onChange={(e) => setExpForm({ ...expForm, vendor_name: e.target.value })}
              className="p-2 border border-slate-300 rounded-lg text-sm"
              required
            />
          </div>
          <input
            type="text"
            placeholder="Description / Work details"
            value={expForm.description}
            onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
            className="w-full p-2 border border-slate-300 rounded-lg text-sm"
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              type="number"
              placeholder="Amount (₹)"
              value={expForm.amount}
              onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
              className="p-2 border border-slate-300 rounded-lg text-sm"
              required
            />
            <select
              value={expForm.payment_mode}
              onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
              className="p-2 border border-slate-300 rounded-lg text-sm"
            >
              <option value="CASH">Paid from Cash</option>
              <option value="UPI">Paid via UPI / Bank</option>
              <option value="CHEQUE">Paid via Cheque</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Attach Bill / Invoice Photo (Optional)</label>
            <input type="file" onChange={(e) => setBillFile(e.target.files[0])} className="text-xs text-slate-600" />
          </div>
          <button type="submit" className="w-full py-2 bg-[#02AFF8] text-white font-semibold rounded-lg text-sm">
            Save Expense Voucher
          </button>
        </form>

        <form onSubmit={handleTransfer} className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-3 h-fit">
          <h3 className="text-lg font-bold text-slate-800">Cash ↔ Bank Contra Transfer</h3>
          <select
            value={transferForm.transfer_type}
            onChange={(e) => setTransferForm({ ...transferForm, transfer_type: e.target.value })}
            className="w-full p-2 border border-slate-300 rounded-lg text-sm"
          >
            <option value="CASH_TO_BANK">Deposit Cash into Society Bank</option>
            <option value="BANK_TO_CASH">Withdraw Cash from Society Bank</option>
          </select>
          <input
            type="number"
            placeholder="Transfer Amount (₹)"
            value={transferForm.amount}
            onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
            className="w-full p-2 border border-slate-300 rounded-lg text-sm"
            required
          />
          <input
            type="text"
            placeholder="Notes / Deposit Slip Ref"
            value={transferForm.notes}
            onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })}
            className="w-full p-2 border border-slate-300 rounded-lg text-sm"
          />
          <button type="submit" className="w-full py-2 bg-[#5C88A6] text-white font-semibold rounded-lg text-sm">
            Record Transfer
          </button>
        </form>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="p-3">Voucher</th>
              <th className="p-3">Category</th>
              <th className="p-3">Vendor</th>
              <th className="p-3">Mode</th>
              <th className="p-3">Amount</th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((ex) => (
              <tr key={ex.id} className="border-b last:border-none">
                <td className="p-3 font-mono text-xs">{ex.voucher_number || `EXP-${ex.id}`}</td>
                <td className="p-3 font-medium">{ex.category}</td>
                <td className="p-3">{ex.vendor_name}</td>
                <td className="p-3">{ex.payment_mode}</td>
                <td className="p-3 font-semibold text-rose-600">₹{ex.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}