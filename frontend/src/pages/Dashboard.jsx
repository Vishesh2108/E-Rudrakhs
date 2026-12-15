import { useEffect, useMemo, useState } from 'react';
import api from '../api';
import { useLang } from '../context/LanguageContext';
import QuickCollectModal from '../components/QuickCollectModal';
import {
  TrendingUp,
  AlertCircle,
  Users,
  Wallet,
  Building2,
  Receipt,
  PlusCircle,
  Share2,
  PieChart as PieChartIcon,
  BarChart3,
  Calendar
} from 'lucide-react';

const getLocalDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function Dashboard({ setActiveTab, societyName = 'Rudraksh Society' }) {
  const { t } = useLang();
  const [stats, setStats] = useState({
    total_collection_this_month: 0,
    total_pending_dues: 0,
    defaulters_count: 0,
    live_cash_in_hand: 0,
    live_bank_balance: 0,
    total_expenses: 0,
  });

  const [monthlyAnalytics, setMonthlyAnalytics] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [quickCollectOpen, setQuickCollectOpen] = useState(false);

  const loadDashboardData = () => {
    Promise.all([
      api.get('/api/dashboard'),
      api.get('/api/analytics/monthly'),
      api.get('/api/payments'),
    ])
      .then(([dashRes, analyticsRes, paymentsRes]) => {
        setStats(dashRes.data);
        setMonthlyAnalytics(analyticsRes.data || []);
        setPayments(paymentsRes.data || []);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboardData();
  }, []);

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

  const handleShareSummary = () => {
    const todayStr = new Date().toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    const text = `*${t('E-Society Financial Summary Snapshot')}*
🗓️ *${t('Date')}:* ${todayStr}

💵 *${t('This Month Collection')}:* ₹${(stats.total_collection_this_month || 0).toLocaleString('en-IN')}
💵 *${t('Live Cash in Hand')}:* ₹${(stats.live_cash_in_hand || 0).toLocaleString('en-IN')}
🏦 *${t('Live Bank Balance')}:* ₹${(stats.live_bank_balance || 0).toLocaleString('en-IN')}
⚠️ *${t('Total Pending Dues')}:* ₹${(stats.total_pending_dues || 0).toLocaleString('en-IN')}
🚨 *${t('Defaulters Count')}:* ${stats.defaulters_count || 0} ${t('Flats')}
📉 *${t('Total Expenses')}:* ₹${(stats.total_expenses || 0).toLocaleString('en-IN')}

_${t('Shared with Committee (Chairman, Secretary & Treasurer)')}_`;

    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const kpiCards = [
    {
      label: t('This Month Collection'),
      value: `₹${(stats.total_collection_this_month || 0).toLocaleString('en-IN')}`,
      icon: TrendingUp,
      accent: 'border-[#02AFF8]',
      iconBg: 'bg-sky-50 text-[#02AFF8]'
    },
    {
      label: t('Total Pending Dues'),
      value: `₹${(stats.total_pending_dues || 0).toLocaleString('en-IN')}`,
      icon: AlertCircle,
      accent: 'border-amber-500',
      iconBg: 'bg-amber-50 text-amber-500'
    },
    {
      label: t('Defaulters Count'),
      value: stats.defaulters_count || 0,
      icon: Users,
      accent: 'border-rose-500',
      iconBg: 'bg-rose-50 text-rose-500'
    },
    {
      label: t('Live Cash in Hand'),
      value: `₹${(stats.live_cash_in_hand || 0).toLocaleString('en-IN')}`,
      icon: Wallet,
      accent: 'border-emerald-500',
      iconBg: 'bg-emerald-50 text-emerald-500'
    },
    {
      label: t('Live Bank Balance'),
      value: `₹${(stats.live_bank_balance || 0).toLocaleString('en-IN')}`,
      icon: Building2,
      accent: 'border-[#5C88A6]',
      iconBg: 'bg-slate-100 text-[#5C88A6]'
    },
    {
      label: t('Total Expenses'),
      value: `₹${(stats.total_expenses || 0).toLocaleString('en-IN')}`,
      icon: Receipt,
      accent: 'border-slate-500',
      iconBg: 'bg-slate-50 text-slate-600'
    },
  ];

  // Aggregated mode totals across analytics
  const totalModeCollection = monthlyAnalytics.reduce((acc, curr) => {
    acc.CASH += curr.payment_modes?.CASH || 0;
    acc.UPI += curr.payment_modes?.UPI || 0;
    acc.CHEQUE += curr.payment_modes?.CHEQUE || 0;
    return acc;
  }, { CASH: 0, UPI: 0, CHEQUE: 0 });

  const grandModeTotal = totalModeCollection.CASH + totalModeCollection.UPI + totalModeCollection.CHEQUE || 1;

  // Max value for bar chart calculation
  const maxBarValue = Math.max(
    ...monthlyAnalytics.flatMap(m => [m.total_collection || 0, m.total_expenses || 0]),
    1000
  );

  return (
    <div className="space-y-6 pb-8">
      {/* Top Action Header */}
      <div className="flex flex-wrap justify-between items-center gap-4 bg-white p-5 rounded-2xl shadow-sm border border-slate-200">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 tracking-tight">{t('Society Overview & Analytics')}</h2>
          <p className="text-xs text-slate-500 mt-1">{t('Real-time maintenance collections, expense tracking & financial metrics')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => setQuickCollectOpen(true)}
            className="flex min-h-[44px] max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-[#02AFF8] px-4 py-2.5 text-center text-sm font-semibold text-white shadow-sm transition-all hover:bg-sky-600"
          >
            <PlusCircle className="h-4 w-4 shrink-0" />
            <span className="whitespace-normal">{t('+ Collect Maintenance')}</span>
          </button>
          <button
            onClick={() => setActiveTab('expenses')}
            className="flex min-h-[44px] max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-[#5C88A6] px-4 py-2.5 text-center text-sm font-semibold text-white shadow-sm transition-all hover:bg-slate-600"
          >
            <PlusCircle className="h-4 w-4 shrink-0" />
            <span className="whitespace-normal">{t('+ Add Expense')}</span>
          </button>
          <button
            onClick={handleShareSummary}
            className="flex min-h-[44px] max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-center text-sm font-semibold text-white shadow-sm transition-all hover:bg-emerald-700"
          >
            <Share2 className="h-4 w-4 shrink-0" />
            <span className="whitespace-normal">{t('Share Summary on WhatsApp')}</span>
          </button>
        </div>
      </div>

      {/* Today's Cash Tally */}
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-emerald-600 p-2 text-white"><Wallet className="h-4 w-4" /></span>
            <div>
              <h3 className="text-sm font-extrabold text-emerald-950">{t('Today’s Collection Summary')}</h3>
              <p className="text-xs text-emerald-800">{todayTally.count} {t('Receipts')} · {todayStr}</p>
            </div>
          </div>
          <p className="text-xl font-black text-emerald-900">₹{todayTally.total.toLocaleString('en-IN')}</p>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2.5">
            <p className="text-[11px] font-bold uppercase text-slate-500">{t('Cash')}</p>
            <p className="mt-0.5 text-base font-extrabold text-emerald-800">₹{todayTally.cash.toLocaleString('en-IN')}</p>
          </div>
          <div className="rounded-xl border border-sky-100 bg-white px-3 py-2.5">
            <p className="text-[11px] font-bold uppercase text-slate-500">{t('UPI')}</p>
            <p className="mt-0.5 text-base font-extrabold text-sky-800">₹{todayTally.upi.toLocaleString('en-IN')}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
            <p className="text-[11px] font-bold uppercase text-slate-500">{t('Cheque')}</p>
            <p className="mt-0.5 text-base font-extrabold text-slate-800">₹{todayTally.cheque.toLocaleString('en-IN')}</p>
          </div>
        </div>
      </section>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {kpiCards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className={`bg-white p-5 rounded-2xl shadow-sm border-l-4 border-slate-200 transition-all hover:shadow-md ${c.accent}`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{c.label}</p>
                  <p className="text-2xl font-extrabold text-slate-800 mt-2">{loading ? '...' : c.value}</p>
                </div>
                <div className={`p-3.5 rounded-xl ${c.iconBg}`}>
                  <Icon className="w-6 h-6" />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Visual Analytics Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Monthly Collection vs Expenses Bar Chart */}
        <div className="lg:col-span-2 bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-sky-50 text-[#02AFF8] rounded-lg">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800">{t('Monthly Collection vs Expenses')}</h3>
                  <p className="text-xs text-slate-500">{t('Compare monthly maintenance inflows against society expenses')}</p>
                </div>
              </div>
              <div className="flex items-center gap-4 text-xs font-semibold">
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#02AFF8]"></span>
                  <span className="text-slate-600">{t('Collection')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-rose-500"></span>
                  <span className="text-slate-600">{t('Expenses')}</span>
                </div>
              </div>
            </div>

            {monthlyAnalytics.length === 0 ? (
              <div className="h-48 flex items-center justify-center text-slate-400 text-sm">
                {t('No monthly analytics available yet')}
              </div>
            ) : (
              <div className="space-y-4 pt-2">
                {monthlyAnalytics.map((m) => {
                  const collWidth = Math.round(((m.total_collection || 0) / maxBarValue) * 100);
                  const expWidth = Math.round(((m.total_expenses || 0) / maxBarValue) * 100);
                  return (
                    <div key={m.month} className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {m.month}
                        </span>
                        <span className="break-words text-right">
                          ₹{(m.total_collection || 0).toLocaleString('en-IN')} / ₹{(m.total_expenses || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                          <div
                            className="bg-[#02AFF8] h-2.5 rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(collWidth, 2)}%` }}
                          ></div>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                          <div
                            className="bg-rose-500 h-2.5 rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(expWidth, 2)}%` }}
                          ></div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Payment Mode Split */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-6">
              <div className="p-2 bg-slate-100 text-[#5C88A6] rounded-lg">
                <PieChartIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-800">{t('Payment Mode Split')}</h3>
                <p className="text-xs text-slate-500">{t('Cash vs. UPI vs. Cheque breakdown')}</p>
              </div>
            </div>

            <div className="space-y-5">
              {/* Cash */}
              <div>
                <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold mb-1">
                  <span className="text-slate-700">{t('Cash Payments')}</span>
                  <span className="text-emerald-600">
                    ₹{totalModeCollection.CASH.toLocaleString('en-IN')} ({Math.round((totalModeCollection.CASH / grandModeTotal) * 100)}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                  <div
                    className="bg-emerald-500 h-3 rounded-full transition-all"
                    style={{ width: `${Math.round((totalModeCollection.CASH / grandModeTotal) * 100)}%` }}
                  ></div>
                </div>
              </div>

              {/* UPI */}
              <div>
                <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold mb-1">
                  <span className="text-slate-700">{t('UPI Payments')}</span>
                  <span className="text-[#02AFF8]">
                    ₹{totalModeCollection.UPI.toLocaleString('en-IN')} ({Math.round((totalModeCollection.UPI / grandModeTotal) * 100)}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                  <div
                    className="bg-[#02AFF8] h-3 rounded-full transition-all"
                    style={{ width: `${Math.round((totalModeCollection.UPI / grandModeTotal) * 100)}%` }}
                  ></div>
                </div>
              </div>

              {/* Cheque */}
              <div>
                <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold mb-1">
                  <span className="text-slate-700">{t('Cheque Payments')}</span>
                  <span className="text-[#5C88A6]">
                    ₹{totalModeCollection.CHEQUE.toLocaleString('en-IN')} ({Math.round((totalModeCollection.CHEQUE / grandModeTotal) * 100)}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                  <div
                    className="bg-[#5C88A6] h-3 rounded-full transition-all"
                    style={{ width: `${Math.round((totalModeCollection.CHEQUE / grandModeTotal) * 100)}%` }}
                  ></div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 text-center">
            <span className="text-xs text-slate-500 font-medium">
              {t('Total Inflow tracked:')} <strong className="text-slate-800">₹{(grandModeTotal === 1 ? 0 : grandModeTotal).toLocaleString('en-IN')}</strong>
            </span>
          </div>
        </div>
      </div>

      <QuickCollectModal
        isOpen={quickCollectOpen}
        onClose={() => setQuickCollectOpen(false)}
        onPaymentSuccess={loadDashboardData}
        societyName={societyName}
      />
    </div>
  );
}
