import { useEffect, useState } from 'react';
import api from './api';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Flats from './pages/Flats';
import BillingPayments from './pages/BillingPayments';
import ExpensesCashBank from './pages/ExpensesCashBank';
import ReportsSettings from './pages/ReportsSettings';
import { useLang } from './context/LanguageContext';
import {
  LayoutDashboard,
  Building2,
  Receipt,
  Wallet,
  Settings,
  LogOut,
  Shield
} from 'lucide-react';

export default function App() {
  const { lang, setLang, t } = useLang();
  const [isAuth, setIsAuth] = useState(Boolean(localStorage.getItem('token')));
  const [activeTab, setActiveTab] = useState('dashboard');
  const [societyName, setSocietyName] = useState('Rudraksh Society');

  const role = localStorage.getItem('role') || 'SUPER_ADMIN';
  const isSuperAdmin = role === 'SUPER_ADMIN';

  useEffect(() => {
    const handleAuthExpired = () => {
      setIsAuth(false);
    };
    window.addEventListener('auth-expired', handleAuthExpired);
    return () => window.removeEventListener('auth-expired', handleAuthExpired);
  }, []);

  useEffect(() => {
    if (!isAuth) return;
    api.get('/api/settings')
      .then((res) => setSocietyName(res.data?.society_name || 'Rudraksh Society'))
      .catch((err) => console.error('Unable to load society name', err));
  }, [isAuth]);

  useEffect(() => {
    if (activeTab === 'reports' && !isSuperAdmin) {
      setActiveTab('dashboard');
    }
  }, [activeTab, isSuperAdmin]);

  if (!isAuth) {
    return <Login onLogin={() => setIsAuth(true)} />;
  }

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'flats', label: 'Flats & Residents', icon: Building2 },
    { id: 'billing', label: 'Billing & Defaulters', icon: Receipt },
    { id: 'expenses', label: 'Expenses & Income', icon: Wallet },
  ];

  const mobileNavItems = [
    { id: 'dashboard', label: t('Dashboard'), icon: LayoutDashboard },
    { id: 'flats', label: lang === 'gu' ? 'ફ્લેટ' : 'Flats', icon: Building2 },
    { id: 'billing', label: lang === 'gu' ? 'બિલિંગ' : 'Billing', icon: Receipt },
    { id: 'expenses', label: lang === 'gu' ? 'ખર્ચ' : 'Expenses', icon: Wallet },
    ...(isSuperAdmin ? [{ id: 'reports', label: lang === 'gu' ? 'સેટિંગ્સ' : 'Settings', icon: Settings }] : []),
  ];

  const renderLanguageSwitch = (compact = false) => (
    <div
      className="inline-flex shrink-0 rounded-full border border-slate-700 bg-slate-800 p-1"
      role="group"
      aria-label={t('Language')}
    >
      <button
        type="button"
        onClick={() => setLang('en')}
        aria-pressed={lang === 'en'}
        className={`rounded-full px-2.5 py-1.5 text-xs font-bold transition ${
          lang === 'en' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-300 hover:text-white'
        } ${compact ? 'px-2 py-1 text-[10px]' : ''}`}
      >
        English
      </button>
      <button
        type="button"
        onClick={() => setLang('gu')}
        aria-pressed={lang === 'gu'}
        className={`rounded-full px-2.5 py-1.5 text-xs font-bold transition ${
          lang === 'gu' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-300 hover:text-white'
        } ${compact ? 'px-2 py-1 text-[10px]' : ''}`}
      >
        ગુજરાતી
      </button>
    </div>
  );

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('role');
    setIsAuth(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-100 font-sans text-slate-800">
      {/* Mobile Top Header */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-16 items-center justify-between gap-2 bg-slate-900 px-3 text-white shadow-md md:hidden">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-black tracking-tight text-[#02AFF8]">{societyName}</h1>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-300">
            <Shield className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{t(role)}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {renderLanguageSwitch(true)}
          <button
            type="button"
            onClick={handleLogout}
            aria-label={t('Logout')}
            title={t('Logout')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-slate-200 hover:bg-rose-600 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Sidebar Navigation */}
      <aside className="hidden w-64 shrink-0 bg-slate-900 p-5 text-white md:sticky md:top-0 md:flex md:h-screen md:flex-col md:justify-between">
        <div>
          {/* Header & Society Brand */}
          <div className="pt-2">
            <h1 className="truncate text-xl font-black tracking-tight text-[#02AFF8]">{societyName}</h1>
            <p className="text-[11px] text-slate-400 font-semibold mt-0.5">{t('Block 1 & 2 • 112 Flats')}</p>

            {/* Logged in User Role Badge */}
            <div className="mt-3 inline-flex items-center gap-1.5 bg-slate-800 px-2.5 py-1 rounded-full text-[10px] font-bold text-sky-400 border border-slate-700">
              <Shield className="w-3 h-3 text-[#02AFF8]" />
              <span>{t('Role:')} {t(role)}</span>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="mt-7 space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex min-h-11 items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-all ${
                    isActive
                      ? 'bg-[#02AFF8] text-white shadow-md'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(item.label)}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Settings and Logout */}
        <div className="mt-auto border-t border-slate-800 pt-3 space-y-2">
          <div className="flex items-center justify-between gap-3 px-3.5 pb-1">
            <span className="text-xs font-semibold text-slate-400">{t('Language')}</span>
            {renderLanguageSwitch()}
          </div>
          {isSuperAdmin && (
            <button
              onClick={() => setActiveTab('reports')}
              className={`w-full flex min-h-11 items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-all ${
                activeTab === 'reports'
                  ? 'bg-[#02AFF8] text-white shadow-md'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              <span>{t('Settings & Audit Log')}</span>
            </button>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex min-h-11 items-center gap-3 px-3.5 py-2.5 text-sm font-bold text-slate-300 rounded-xl hover:bg-rose-600 hover:text-white transition-all"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('Logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="min-w-0 flex-1 p-4 pt-20 pb-20 md:p-8 md:pb-8">
        {activeTab === 'dashboard' && <Dashboard setActiveTab={setActiveTab} societyName={societyName} />}
        {activeTab === 'flats' && <Flats societyName={societyName} />}
        {activeTab === 'billing' && <BillingPayments onCollectPayment={() => setActiveTab('flats')} societyName={societyName} />}
        {activeTab === 'expenses' && <ExpensesCashBank />}
        {activeTab === 'reports' && isSuperAdmin && (
          <ReportsSettings onSettingsUpdated={(nextName) => setSocietyName(nextName || 'Rudraksh Society')} />
        )}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-800 bg-slate-900 text-white md:hidden" aria-label="Mobile navigation">
        <div className={`grid ${mobileNavItems.length === 4 ? 'grid-cols-4' : 'grid-cols-5'}`}>
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-bold leading-tight ${
                  isActive ? 'text-sky-300' : 'text-slate-300'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
