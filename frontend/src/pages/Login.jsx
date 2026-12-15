import { useState } from 'react';
import api from '../api';
import { useLang } from '../context/LanguageContext';

export default function Login({ onLogin }) {
  const { lang, setLang, t } = useLang();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/api/auth/login', { username, password });
      localStorage.setItem('token', res.data.access_token);
      localStorage.setItem('role', res.data.role || 'SUPER_ADMIN');
      onLogin();
    } catch (err) {
      const detail = err.response?.data?.detail;
      const msg = Array.isArray(detail)
        ? detail.map((d) => d.msg).join(', ')
        : typeof detail === 'string'
        ? detail
        : t('Login failed. Check credentials.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="bg-white p-8 rounded-xl shadow-md w-full max-w-md border border-slate-200">
        <div className="flex justify-end mb-3">
          <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5" role="group" aria-label={t('Language')}>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`rounded-full px-2.5 py-1 text-xs font-bold ${lang === 'en' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLang('gu')}
              className={`rounded-full px-2.5 py-1 text-xs font-bold ${lang === 'gu' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              ગુજરાતી
            </button>
          </div>
        </div>
        <h1 className="text-2xl font-bold text-slate-800 text-center">Rudraksh Society</h1>
        <p className="text-sm text-slate-500 text-center mt-1 mb-6">{t('Maintenance & Accounting Portal')}</p>
        {error && <div className="mb-4 p-3 bg-red-50 text-red-700 text-sm rounded-lg">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{t('Username')}</label>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-[#02AFF8]"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{t('Password')}</label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-[#02AFF8]"
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-[#02AFF8] hover:bg-sky-600 text-white font-semibold rounded-lg transition"
          >
            {loading ? t('Signing in...') : t('Sign In')}
          </button>
        </form>
      </div>
    </div>
  );
}