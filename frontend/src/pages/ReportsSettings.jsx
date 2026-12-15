import { useEffect, useMemo, useState } from 'react';
import api, { downloadAuthFile } from '../api';
import { useLang } from '../context/LanguageContext';
import ModernReceipt from '../components/ModernReceipt';
import {
  Building2,
  CalendarPlus,
  CheckCircle,
  Download,
  Eye,
  FileUp,
  FileSpreadsheet,
  History,
  ImagePlus,
  LoaderCircle,
  Palette,
  PenTool,
  Search,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Stamp,
  Trash2,
  UserPlus,
} from 'lucide-react';

const monthNumbers = {
  jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03',
  apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07',
  july: '07', aug: '08', august: '08', sep: '09', sept: '09', september: '09',
  oct: '10', october: '10', nov: '11', november: '11', dec: '12', december: '12',
};

const getMonthFromHeader = (header) => {
  const text = String(header || '').trim();
  const yearFirst = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (yearFirst && Number(yearFirst[2]) >= 1 && Number(yearFirst[2]) <= 12) {
    return `${yearFirst[1]}-${String(yearFirst[2]).padStart(2, '0')}`;
  }

  const monthFirst = text.match(/^([a-z]+)[\s/_-]+(\d{2,4})$/i);
  if (!monthFirst || !monthNumbers[monthFirst[1].toLowerCase()]) return '';
  const yearValue = Number(monthFirst[2]);
  const year = monthFirst[2].length === 2 ? 2000 + yearValue : yearValue;
  return `${year}-${monthNumbers[monthFirst[1].toLowerCase()]}`;
};

const themeColors = [
  { name: 'Sky Blue', value: '#02AFF8' },
  { name: 'Emerald', value: '#059669' },
  { name: 'Navy', value: '#1E3A8A' },
  { name: 'Maroon', value: '#991B1B' },
];

const initialSettings = {
  society_name: 'Rudraksh Society',
  society_address: '',
  registration_no: '',
  receipt_prefix: 'SOC/2026-27/',
  last_receipt_number: 0,
  self_occupied_rate: 500,
  rented_rate: 800,
  late_fee_amount: 100,
  late_fee_enabled: true,
  grace_period_days: 10,
  late_fee_frequency: 'ONCE_PER_BILL',
  due_day_of_month: 10,
  receipt_footer_note: 'Thank you for timely maintenance payment.',
  receipt_theme_color: '#02AFF8',
  society_upi_id: '',
  receipt_paper_size: 'A4',
  authorized_signatory_label: 'Authorized Signatory',
  society_logo_data: '',
  signature_image_data: '',
  stamp_image_data: '',
};

const readAndResizeBrandingImage = (file, maxDimension = 640) =>
  new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected.'));
      return;
    }
    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      reject(new Error('Please upload a PNG, JPG, or WebP image.'));
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      reject(new Error('Image file must be under 4 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const largest = Math.max(img.width || 0, img.height || 0);
        if (!largest || (largest <= maxDimension && dataUrl.length <= 450000)) {
          resolve(dataUrl);
          return;
        }
        const scale = Math.min(1, maxDimension / largest);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        // Preserve alpha channel for PNG/WebP logos, signatures, and stamps
        const outputMime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        resolve(outputMime === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 0.88) : canvas.toDataURL('image/png'));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });

const computeNextFyPrefix = (currentPrefix) => {
  const prefix = String(currentPrefix || 'SOC/2026-27/');
  const match = prefix.match(/(\d{4})-(\d{2,4})/);
  if (match) {
    const nextStart = Number(match[1]) + 1;
    const nextEnd = match[2].length === 4 ? String(nextStart + 1) : String((nextStart + 1) % 100).padStart(2, '0');
    return prefix.replace(match[0], `${nextStart}-${nextEnd}`);
  }
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `SOC/${startYear + 1}-${String((startYear + 2) % 100).padStart(2, '0')}/`;
};

const formatAction = (action) => String(action || 'UPDATE')
  .toLowerCase()
  .split('_')
  .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  .join(' ');

const getLogDescription = (log, t) => {
  if (log.description) return log.description;
  const actor = log.changed_by || t('A committee member');
  const table = String(log.table_name || 'society records').replace(/_/g, ' ');
  const actionDescriptions = {
    CREATE_EXPENSE: 'recorded an expense',
    CREATE_OTHER_INCOME: 'recorded other income',
    CREATE_PAYMENT: 'recorded a maintenance payment',
    CREATE_USER: 'created a committee account',
    CREATE_CATEGORY: 'added a category',
    CREATE_TRANSFER: 'recorded a cash/bank transfer',
    UPDATE_SETTINGS: 'updated society settings',
  };
  const action = t(actionDescriptions[log.action] || `completed ${formatAction(log.action).toLowerCase()} on ${table}`);
  const record = log.record_id ? ` (record ${log.record_id})` : '';
  return `${actor} ${action}${record}.`;
};

const inputClass = 'min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10';
const labelClass = 'mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600';

export default function ReportsSettings({ onSettingsUpdated }) {
  const { t } = useLang();
  const role = localStorage.getItem('role') || 'SUPER_ADMIN';
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const [settings, setSettings] = useState(null);
  const [logs, setLogs] = useState([]);
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [previewingPdf, setPreviewingPdf] = useState(false);
  const [brandingError, setBrandingError] = useState('');
  const [rollingOverFy, setRollingOverFy] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [settingsLoadError, setSettingsLoadError] = useState('');
  const [logsLoadError, setLogsLoadError] = useState('');
  const [usersLoadError, setUsersLoadError] = useState('');
  const [importFile, setImportFile] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importMapping, setImportMapping] = useState({
    flat_col: '',
    name_col: '',
    phone_col: '',
    occupancy_col: '',
    advance_col: '',
    pending_due_col: '',
    paid_months_col: '',
    unpaid_months_col: '',
    month_columns: {},
  });
  const [loadingImportPreview, setLoadingImportPreview] = useState(false);
  const [submittingImport, setSubmittingImport] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [userForm, setUserForm] = useState({
    username: '',
    password: '',
    role: 'COMMITTEE_MEMBER',
    flat_id: '',
  });

  const loadSettingsAndLogs = () => {
    api.get('/api/settings')
      .then((res) => {
        setSettings({ ...initialSettings, ...(res.data || {}) });
        setSettingsLoadError('');
      })
      .catch((err) => {
        setSettingsLoadError(t('Could not load society settings. Please refresh the page to try again.'));
        console.error('Unable to load society settings', err);
      });
    if (isSuperAdmin) {
      api.get('/api/audit-logs')
        .then((res) => {
          setLogs(res.data);
          setLogsLoadError('');
        })
        .catch((err) => {
          setLogsLoadError(t('Could not load the activity log. Please refresh the page to try again.'));
          console.error('Unable to load activity log', err);
        });
    }
  };

  const loadUsers = () => {
    if (!isSuperAdmin) return;
    setLoadingUsers(true);
    api.get('/api/users')
      .then((res) => {
        setUsers(res.data);
        setUsersLoadError('');
      })
      .catch((err) => {
        setUsersLoadError(t('Could not load committee accounts. Please refresh the page to try again.'));
        console.error('Unable to load committee accounts', err);
      })
      .finally(() => setLoadingUsers(false));
  };

  useEffect(() => {
    loadSettingsAndLogs();
    loadUsers();
  }, []);

  const buildSettingsPayload = (currentSettings) => ({
    ...currentSettings,
    next_receipt_serial_no: Number(currentSettings?.last_receipt_number || 0) + 1,
    society_logo_data: currentSettings?.society_logo_data || '',
    signature_image_data: currentSettings?.signature_image_data || '',
    stamp_image_data: currentSettings?.stamp_image_data || '',
    receipt_paper_size: currentSettings?.receipt_paper_size || 'A4',
    authorized_signatory_label: currentSettings?.authorized_signatory_label || 'Authorized Signatory',
  });

  const handleBrandingUpload = async (field, maxDim, event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBrandingError('');
    try {
      const encoded = await readAndResizeBrandingImage(file, maxDim);
      updateSetting(field, encoded);
    } catch (err) {
      setBrandingError(err.message || t('Could not process the selected image.'));
    }
  };

  const handlePreviewActualPdf = async () => {
    if (!settings) return;
    setPreviewingPdf(true);
    try {
      const response = await api.post(
        '/api/settings/receipt-preview-pdf',
        buildSettingsPayload(settings),
        { responseType: 'blob' },
      );
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const blobUrl = window.URL.createObjectURL(blob);
      const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = `Sample_Receipt_${settings.receipt_paper_size || 'A4'}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not generate receipt PDF preview.'));
    } finally {
      setPreviewingPdf(false);
    }
  };

  const handleSaveSettings = async (event) => {
    event.preventDefault();
    setSavingSettings(true);
    try {
      await api.put('/api/settings', buildSettingsPayload(settings));
      onSettingsUpdated?.(settings.society_name);
      alert(t('Society settings saved.'));
      loadSettingsAndLogs();
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not save society settings.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (event) => {
    event.preventDefault();
    try {
      const payload = {
        ...userForm,
        flat_id: userForm.flat_id ? Number(userForm.flat_id) : null,
      };
      await api.post('/api/users', payload);
      alert(t('Committee account created successfully.'));
      setUserForm({ username: '', password: '', role: 'COMMITTEE_MEMBER', flat_id: '' });
      loadUsers();
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not create the committee account.'));
    }
  };

  const handleDownloadCA = async () => {
    try {
      await downloadAuthFile('/api/reports/ca-export', 'Rudraksh_Society_Year_End_CA_Report.xlsx');
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not download the year-end CA report.'));
    }
  };

  const handleFinancialYearRollover = async () => {
    if (!settings) return;
    const nextPrefix = computeNextFyPrefix(settings.receipt_prefix);
    const confirmed = window.confirm(
      `Start New Financial Year?\n\n1. Download full Year-End CA Excel backup first\n2. Change Receipt Prefix from "${settings.receipt_prefix}" to "${nextPrefix}"\n3. Reset Next Receipt Serial No. to 1\n\nAll existing pending dues and advance balances remain untouched.`,
    );
    if (!confirmed) return;

    setRollingOverFy(true);
    try {
      await downloadAuthFile('/api/reports/ca-export', 'Society_Year_End_CA_Backup.xlsx');
      await api.put('/api/settings', {
        receipt_prefix: nextPrefix,
        next_receipt_serial_no: 1,
      });
      loadSettingsAndLogs();
      alert(`Financial year rolled over! New receipt prefix is ${nextPrefix} starting at 0001.`);
    } catch (err) {
      alert(err.response?.data?.detail || t('Could not complete financial year rollover.'));
    } finally {
      setRollingOverFy(false);
    }
  };

  const handleDownloadImportTemplate = async () => {
    try {
      await downloadAuthFile('/api/import/template', 'E_Society_Import_Template.xlsx');
    } catch (err) {
      setImportError(err.response?.data?.detail || t('Could not download the sample template.'));
    }
  };

  const handleImportFileSelect = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      setImportFile(null);
      setImportPreview(null);
      setImportError(t('Choose an .xlsx or .csv file.'));
      return;
    }

    setImportFile(file);
    setImportPreview(null);
    setImportResult(null);
    setImportError('');
    setLoadingImportPreview(true);

    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await api.post('/api/import/preview', formData);
      const preview = response.data;
      const suggested = preview.suggested_mapping || {};
      const monthColumns = { ...(suggested.month_columns || {}) };
      (preview.columns || []).forEach((column) => {
        const month = monthColumns[column] || getMonthFromHeader(column);
        if (month) monthColumns[column] = month;
      });

      setImportPreview(preview);
      setImportMapping({
        flat_col: suggested.flat_col || '',
        name_col: suggested.name_col || '',
        phone_col: suggested.phone_col || '',
        occupancy_col: suggested.occupancy_col || '',
        advance_col: suggested.advance_col || '',
        pending_due_col: suggested.pending_due_col || '',
        paid_months_col: suggested.paid_months_col || '',
        unpaid_months_col: suggested.unpaid_months_col || '',
        month_columns: monthColumns,
      });
    } catch (err) {
      setImportError(err.response?.data?.detail || t('Could not preview this spreadsheet.'));
    } finally {
      setLoadingImportPreview(false);
    }
  };

  const updateImportMapping = (key, value) => {
    setImportMapping((current) => {
      const updated = { ...current, [key]: value };
      const reservedColumns = new Set([
        updated.flat_col,
        updated.name_col,
        updated.phone_col,
        updated.occupancy_col,
        updated.advance_col,
        updated.pending_due_col,
        updated.paid_months_col,
        updated.unpaid_months_col,
      ].filter(Boolean));
      updated.month_columns = Object.fromEntries(
        Object.entries(current.month_columns || {}).filter(([column]) => !reservedColumns.has(column)),
      );
      return updated;
    });
  };

  const toggleMonthColumn = (column, checked) => {
    setImportMapping((current) => {
      const monthColumns = { ...(current.month_columns || {}) };
      if (checked) monthColumns[column] = monthColumns[column] || getMonthFromHeader(column);
      else delete monthColumns[column];
      return { ...current, month_columns: monthColumns };
    });
  };

  const updateMonthColumn = (column, month) => {
    setImportMapping((current) => ({
      ...current,
      month_columns: { ...current.month_columns, [column]: month },
    }));
  };

  const handleImportSubmit = async (event) => {
    event.preventDefault();
    if (!importFile || !importMapping.flat_col) {
      setImportError(t('Select a file and map its flat number column before importing.'));
      return;
    }
    const incompleteMonth = Object.entries(importMapping.month_columns || {}).some(
      ([, month]) => !/^\d{4}-\d{2}$/.test(month || ''),
    );
    if (incompleteMonth) {
      setImportError(t('Choose a month for every selected month column.'));
      return;
    }

    setSubmittingImport(true);
    setImportError('');
    try {
      const formData = new FormData();
      formData.append('file', importFile);
      formData.append('mapping', JSON.stringify(importMapping));
      const response = await api.post('/api/import/excel', formData);
      setImportResult(response.data);
      loadSettingsAndLogs();
    } catch (err) {
      setImportError(err.response?.data?.detail || t('Could not import this spreadsheet.'));
    } finally {
      setSubmittingImport(false);
    }
  };

  const filteredLogs = useMemo(() => {
    const query = auditSearch.trim().toLowerCase();
    if (!query) return logs;
    return logs.filter((log) => [
      getLogDescription(log, t),
      log.changed_by,
      log.action,
      log.table_name,
      log.record_id,
    ].some((value) => String(value || '').toLowerCase().includes(query)));
  }, [auditSearch, logs, t]);

  const updateSetting = (key, value) => setSettings((current) => ({ ...current, [key]: value }));
  const importColumns = importPreview?.columns || [];
  const reservedImportColumns = new Set([
    importMapping.flat_col,
    importMapping.name_col,
    importMapping.phone_col,
    importMapping.occupancy_col,
    importMapping.advance_col,
    importMapping.pending_due_col,
    importMapping.paid_months_col,
    importMapping.unpaid_months_col,
  ].filter(Boolean));
  const monthColumnOptions = importColumns.filter((column) => !reservedImportColumns.has(column));
  const incompleteMonthMapping = Object.entries(importMapping.month_columns || {}).some(
    ([, month]) => !/^\d{4}-\d{2}$/.test(month || ''),
  );
  const renderImportColumnSelect = (key, label, required = false) => (
    <div key={key}>
      <label className={labelClass}>{t(label)}</label>
      <select
        required={required}
        value={importMapping[key] || ''}
        onChange={(event) => updateImportMapping(key, event.target.value)}
        className={inputClass}
      >
        <option value="">{t('Not mapped')}</option>
        {importColumns.map((column) => <option key={column} value={column}>{column}</option>)}
      </select>
    </div>
  );

  return (
    <div className="space-y-6 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{t('Reports, Custom Settings & Activity Log')}</h2>
          <p className="mt-1 text-base text-slate-600">{t('Manage receipts and society rules, review changes, and prepare the CA report.')}</p>
        </div>
        <button
          type="button"
          onClick={handleDownloadCA}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-700 px-5 text-base font-bold text-white shadow-sm transition-colors hover:bg-emerald-800"
        >
          <FileSpreadsheet className="h-5 w-5" />
          <span>{t('Download Year-End CA Excel Report')}</span>
        </button>
      </header>

      <section className="space-y-5 rounded-2xl border border-sky-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-sky-50 p-2.5 text-sky-700"><FileSpreadsheet className="h-5 w-5" /></span>
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">{t('Import Past Society Excel Data')}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{t('Upload a past society spreadsheet, match its columns, and review the data before importing.')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDownloadImportTemplate}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 text-sm font-bold text-sky-800 hover:bg-sky-100 sm:w-auto"
          >
            <Download className="h-5 w-5" />{t('Download Sample Template')}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="mb-3 text-sm font-extrabold text-slate-800"><span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-700 text-white">1</span>{t('Upload and preview')}</p>
            <label className={labelClass}>{t('Choose an .xlsx or .csv file')}</label>
            <input
              type="file"
              accept=".xlsx,.csv"
              onChange={handleImportFileSelect}
              className="block min-h-12 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-700 file:mr-3 file:min-h-9 file:rounded-lg file:border-0 file:bg-sky-100 file:px-3 file:text-sm file:font-bold file:text-sky-800"
            />
            {importFile && <p className="mt-2 break-all text-xs text-slate-500">{importFile.name}</p>}
            {loadingImportPreview && <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-sky-800"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Reading spreadsheet preview…')}</p>}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="mb-2 text-sm font-extrabold text-slate-800"><span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-700 text-white">2</span>{t('Match spreadsheet columns')}</p>
            {!importPreview ? (
              <p className="text-sm leading-relaxed text-slate-600">{t('After upload, choose which headers contain flat details and maintenance months.')}</p>
            ) : (
              <>
                <p className="mb-3 text-xs leading-relaxed text-slate-600">{t('Month headers are suggested automatically. Review the year for each selected month.')}</p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {renderImportColumnSelect('flat_col', 'Flat Number', true)}
                  {renderImportColumnSelect('name_col', 'Resident Name')}
                  {renderImportColumnSelect('phone_col', 'Phone')}
                  {renderImportColumnSelect('occupancy_col', 'Occupancy')}
                  {renderImportColumnSelect('advance_col', 'Advance Balance')}
                  {renderImportColumnSelect('pending_due_col', 'Pending Due')}
                  {renderImportColumnSelect('paid_months_col', 'Paid Months List')}
                  {renderImportColumnSelect('unpaid_months_col', 'Unpaid Months List')}
                </div>
              </>
            )}
          </div>
        </div>

        {importPreview && (
          <form onSubmit={handleImportSubmit} className="space-y-4">
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-extrabold text-slate-800"><span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-700 text-white">3</span>{t('Select maintenance month columns')}</h4>
                <span className="text-xs text-slate-500">{t('Selected columns will create paid or pending monthly bills.')}</span>
              </div>
              {monthColumnOptions.length === 0 ? (
                <p className="text-sm text-slate-500">{t('No remaining columns are available for month mapping.')}</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {monthColumnOptions.map((column) => {
                    const selected = Object.prototype.hasOwnProperty.call(importMapping.month_columns || {}, column);
                    return (
                      <div key={column} className="grid grid-cols-1 items-center gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(150px,0.8fr)]">
                        <label className="flex min-h-11 min-w-0 items-center gap-2 text-sm font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={(event) => toggleMonthColumn(column, event.target.checked)}
                            className="h-5 w-5 shrink-0 rounded border-slate-300 text-sky-700 focus:ring-sky-500"
                          />
                          <span className="break-all">{column}</span>
                        </label>
                        {selected && (
                          <input
                            type="month"
                            required
                            aria-label={`${t('Month for')} ${column}`}
                            value={importMapping.month_columns[column] || ''}
                            onChange={(event) => updateMonthColumn(column, event.target.value)}
                            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-sky-500"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h4 className="mb-3 text-sm font-extrabold text-slate-800">{t('Three-row spreadsheet preview')}</h4>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="bg-white text-slate-600">
                    <tr>{importColumns.map((column) => <th key={column} className="whitespace-nowrap p-2.5 font-bold">{column}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(importPreview.preview_rows || []).slice(0, 3).map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {importColumns.map((column) => (
                          <td key={column} className="max-w-56 break-words p-2.5 text-slate-700">{row?.[column] == null ? '—' : String(row[column])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="submit"
                disabled={submittingImport || !importMapping.flat_col || incompleteMonthMapping}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-5 text-base font-bold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {submittingImport ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <FileUp className="h-5 w-5" />}
                {submittingImport ? t('Importing data…') : t('Import Past Society Data')}
              </button>
              {incompleteMonthMapping && <p className="text-sm font-semibold text-amber-800">{t('Choose a month for every selected month column.')}</p>}
            </div>
          </form>
        )}

        {importError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{importError}</p>}

        {importResult && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <h4 className="mb-3 flex items-center gap-2 text-base font-extrabold text-emerald-900"><CheckCircle className="h-5 w-5" />{t('Import completed')}</h4>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                [t('Flats Updated'), importResult.imported_flats],
                [t('Paid Months Recorded'), importResult.paid_bills_created],
                [t('Pending Dues Created'), importResult.unpaid_bills_created],
                [t('Skipped Rows'), importResult.skipped_rows],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-white p-3">
                  <p className="text-xs font-semibold text-slate-600">{label}</p>
                  <p className="mt-1 text-xl font-extrabold text-slate-900">{Number(value || 0).toLocaleString('en-IN')}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <span className="rounded-xl bg-sky-50 p-2.5 text-sky-700"><ShieldCheck className="h-5 w-5" /></span>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">{t('Committee & Office Bearers Management')}</h3>
            <p className="text-sm text-slate-600">{t('Create accounts for the Chairman, Secretary, Treasurer, and Accountant.')}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <form onSubmit={handleCreateUser} className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <h4 className="flex items-center gap-2 text-base font-bold text-slate-800">
              <UserPlus className="h-5 w-5 text-sky-700" /> {t('Create Committee Account')}
            </h4>
            <div>
              <label className={labelClass}>{t('Username')}</label>
              <input required autoComplete="username" value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} placeholder={t('e.g. society_treasurer')} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>{t('Password')}</label>
              <input required type="password" autoComplete="new-password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>{t('Role')}</label>
              <select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })} className={inputClass}>
                <option value="SUPER_ADMIN">{t('Chairman / Full Control')}</option>
                <option value="COMMITTEE_MEMBER">{t('Secretary / Treasurer')}</option>
                <option value="ACCOUNTANT">{t('Accountant')}</option>
              </select>
            </div>
            <button type="submit" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 text-base font-bold text-white hover:bg-sky-800">
              <UserPlus className="h-5 w-5" /> {t('Create Account')}
            </button>
          </form>

          <div className="overflow-x-auto">
            <h4 className="mb-3 text-base font-bold text-slate-800">{t('Active Committee Accounts')}</h4>
            {loadingUsers ? <p className="text-base text-slate-500">{t('Loading user accounts…')}</p> : usersLoadError ? <p role="alert" className="text-sm font-semibold text-rose-700">{usersLoadError}</p> : users.length === 0 ? <p className="text-base text-slate-500">{t('No committee accounts found.')}</p> : (
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <tr><th className="p-3">{t('User ID')}</th><th className="p-3">{t('Username')}</th><th className="p-3">{t('Role')}</th><th className="p-3">{t('Status')}</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td className="p-3 font-mono text-slate-500">#{user.id}</td>
                      <td className="p-3 font-bold text-slate-800">{user.username}</td>
                      <td className="p-3">
                        <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800">{t(user.role)}</span>
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex items-center gap-1.5 text-sm font-bold ${user.is_active ? 'text-emerald-700' : 'text-slate-500'}`}>
                          <CheckCircle className="h-4 w-4" />{t(user.is_active ? 'Active' : 'Inactive')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {settingsLoadError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{settingsLoadError}</p>}
      {settings && (
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
          <form onSubmit={handleSaveSettings} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700"><SlidersHorizontal className="h-5 w-5" /></span>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Receipt & Society Customizer')}</h3>
                <p className="text-sm text-slate-600">{t('These details appear on society receipts and guide maintenance billing.')}</p>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">{t('Society Profile & Receipt Identity')}</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>{t('Society Name')}</label>
                  <input value={settings.society_name || ''} onChange={(e) => updateSetting('society_name', e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>{t('Registration No.')}</label>
                  <input value={settings.registration_no || ''} onChange={(e) => updateSetting('registration_no', e.target.value)} className={inputClass} />
                </div>
                <div className="md:col-span-2">
                  <label className={labelClass}>{t('Society Address')}</label>
                  <input value={settings.society_address || ''} onChange={(e) => updateSetting('society_address', e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>{t('Receipt Prefix')}</label>
                  <input value={settings.receipt_prefix || ''} onChange={(e) => updateSetting('receipt_prefix', e.target.value)} placeholder="SOC/2026-27/" className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>{t('Next Receipt Serial No.')}</label>
                  <input required min="1" step="1" type="number" value={Number(settings.last_receipt_number || 0) + 1} onChange={(e) => updateSetting('last_receipt_number', Math.max(0, Number(e.target.value) - 1))} className={inputClass} />
                </div>
                <div className="md:col-span-2">
                  <label className={labelClass}>{t('Society UPI ID')}</label>
                  <input value={settings.society_upi_id || ''} onChange={(e) => updateSetting('society_upi_id', e.target.value)} placeholder="e.g. rudrakshsociety@sbi" className={inputClass} />
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">{t('Monthly Maintenance Rates')}</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>{t('Self-Occupied Rate (₹)')}</label>
                  <input type="number" min="0" value={settings.self_occupied_rate ?? 500} onChange={(e) => updateSetting('self_occupied_rate', Number(e.target.value))} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>{t('Rented Rate (₹)')}</label>
                  <input type="number" min="0" value={settings.rented_rate ?? 800} onChange={(e) => updateSetting('rented_rate', Number(e.target.value))} className={inputClass} />
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-amber-200/90 bg-amber-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wider text-amber-900">{t('Late Fee Policy')}</p>
                  <p className="text-xs text-slate-600 mt-0.5">Configure when and how late payment charges apply.</p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-800 shadow-xs">
                  <input
                    type="checkbox"
                    checked={settings.late_fee_enabled ?? true}
                    onChange={(e) => updateSetting('late_fee_enabled', e.target.checked)}
                    className="h-4 w-4 accent-sky-700"
                  />
                  <span>{t('Enable Late Fees')}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>{t('Due Day of Month')}</label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={settings.due_day_of_month ?? 10}
                    onChange={(e) => updateSetting('due_day_of_month', Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Grace Period (Days)')}</label>
                  <input
                    type="number"
                    min="0"
                    max="60"
                    disabled={!(settings.late_fee_enabled ?? true)}
                    value={settings.grace_period_days ?? 10}
                    onChange={(e) => updateSetting('grace_period_days', Math.min(60, Math.max(0, Number(e.target.value) || 0)))}
                    className={`${inputClass} disabled:opacity-50`}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Late Fee (₹)')}</label>
                  <input
                    type="number"
                    min="0"
                    disabled={!(settings.late_fee_enabled ?? true)}
                    value={settings.late_fee_amount ?? 100}
                    onChange={(e) => updateSetting('late_fee_amount', Math.max(0, Number(e.target.value) || 0))}
                    className={`${inputClass} disabled:opacity-50`}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t('Late Fee Frequency')}</label>
                  <select
                    disabled={!(settings.late_fee_enabled ?? true)}
                    value={settings.late_fee_frequency || 'ONCE_PER_BILL'}
                    onChange={(e) => updateSetting('late_fee_frequency', e.target.value)}
                    className={`${inputClass} disabled:opacity-50`}
                  >
                    <option value="ONCE_PER_BILL">{t('Once per Overdue Bill')}</option>
                    <option value="ONCE_PER_PAYMENT">{t('Once per Delayed Payment')}</option>
                    <option value="MONTHLY_RECURRING">{t('Monthly Recurring')}</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700">
                {(settings.late_fee_enabled ?? true) ? (
                  <>
                    Example: Bill due on day <strong>{settings.due_day_of_month ?? 10}</strong> +{' '}
                    <strong>{settings.grace_period_days ?? 10}</strong> grace days → Late fee of{' '}
                    <strong>₹{Number(settings.late_fee_amount ?? 100).toLocaleString('en-IN')}</strong> applies after day{' '}
                    <strong>{Math.min(31, Number(settings.due_day_of_month ?? 10) + Number(settings.grace_period_days ?? 10))}</strong>.
                  </>
                ) : (
                  'Late fees are currently disabled. No automatic penalty will be added to overdue bills.'
                )}
              </div>
            </div>

            <div>
              <label className={labelClass}>{t('Receipt Footer Note')}</label>
              <textarea rows="3" value={settings.receipt_footer_note || ''} onChange={(e) => updateSetting('receipt_footer_note', e.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/10" />
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">{t('Receipt Branding, Signature & Stamp')}</p>
                <span className="text-[11px] font-medium text-slate-500">{t('Transparent PNG works best for signature & stamp')}</span>
              </div>

              {brandingError && (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{brandingError}</p>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>{t('Receipt Paper Size')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'A4', label: t('A4 Portrait') },
                      { value: 'A5', label: t('A5 Landscape') },
                    ].map((opt) => {
                      const active = (settings.receipt_paper_size || 'A4') === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => updateSetting('receipt_paper_size', opt.value)}
                          className={`min-h-11 rounded-xl border px-3 text-xs font-bold transition ${
                            active
                              ? 'border-sky-600 bg-sky-50 text-sky-900 ring-2 ring-sky-200'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className={labelClass}>{t('Signatory Label')}</label>
                  <input
                    value={settings.authorized_signatory_label || ''}
                    onChange={(e) => updateSetting('authorized_signatory_label', e.target.value)}
                    placeholder="Authorized Signatory"
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  { field: 'society_logo_data', label: t('Society Logo'), icon: ImagePlus, maxDim: 500, acceptText: t('Header emblem') },
                  { field: 'signature_image_data', label: t('Authorized Signature'), icon: PenTool, maxDim: 600, acceptText: t('Treasurer / Chairman') },
                  { field: 'stamp_image_data', label: t('Society Stamp / Seal'), icon: Stamp, maxDim: 500, acceptText: t('Official seal') },
                ].map((item) => {
                  const Icon = item.icon;
                  const value = settings[item.field];
                  return (
                    <div key={item.field} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3">
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-sky-700" />
                        <span className="text-xs font-extrabold text-slate-800">{item.label}</span>
                      </div>
                      <div className="my-2.5 flex h-20 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2">
                        {value ? (
                          <img src={value} alt={item.label} className="max-h-full max-w-full object-contain" />
                        ) : (
                          <span className="text-center text-[11px] font-medium text-slate-400">{item.acceptText}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex min-h-9 flex-1 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2 text-xs font-bold text-slate-800 hover:bg-slate-100">
                          {value ? t('Replace') : t('Upload')}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => handleBrandingUpload(item.field, item.maxDim, e)}
                            className="hidden"
                          />
                        </label>
                        {value && (
                          <button
                            type="button"
                            onClick={() => updateSetting(item.field, '')}
                            title={t('Remove')}
                            aria-label={`${t('Remove')} ${item.label}`}
                            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-2 text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-slate-500">
                {t('When neither signature nor stamp is uploaded, receipts automatically print: "Digitally generated receipt. No physical signature or stamp is required."')}
              </p>
            </div>

            <fieldset>
              <legend className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700"><Palette className="h-4 w-4" /> {t('Receipt Theme Color')}</legend>
              <div className="flex flex-wrap gap-3">
                {themeColors.map((color) => (
                  <button
                    key={color.value}
                    type="button"
                    aria-label={`${t(color.name)} ${t('receipt theme')}`}
                    aria-pressed={(settings.receipt_theme_color || '#02AFF8') === color.value}
                    onClick={() => updateSetting('receipt_theme_color', color.value)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition ${
                      (settings.receipt_theme_color || '#02AFF8') === color.value ? 'border-slate-900 ring-2 ring-slate-300' : 'border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full border border-black/10" style={{ backgroundColor: color.value }} />
                    {t(color.name)}
                  </button>
                ))}
              </div>
            </fieldset>

            <button type="submit" disabled={savingSettings} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-sky-700 px-5 text-base font-bold text-white hover:bg-sky-800 disabled:cursor-wait disabled:opacity-60">
              {savingSettings ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}
              {savingSettings ? t('Saving…') : t('Save Society Settings')}
            </button>
          </form>

          <aside className="rounded-2xl border border-slate-200 bg-slate-100/80 p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t('Live Receipt Preview')}</h3>
                <p className="text-xs text-slate-600">{t('Updates instantaneously with sample data matching your PDF layout.')}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700">
                  {settings.receipt_paper_size || 'A4'}
                </span>
                <button
                  type="button"
                  onClick={handlePreviewActualPdf}
                  disabled={previewingPdf}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {previewingPdf ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                  {previewingPdf ? t('Generating…') : t('Preview Actual PDF')}
                </button>
              </div>
            </div>

            <ModernReceipt
              compact
              settings={settings}
              receipt={{
                receipt_number: `${settings.receipt_prefix || 'SOC/2026-27/'}${String(Number(settings.last_receipt_number || 0) + 1).padStart(4, '0')}`,
                payment_date: new Date().toISOString().slice(0, 10),
                flat_number: '1-101',
                resident_name: 'Rajeshbhai Patel',
                occupancy_status: 'SELF_OCCUPIED',
                payment_mode: 'UPI',
                upi_reference: 'UTR419283746512',
                cheque_status: 'CLEARED',
                created_by: 'Treasurer',
                amount_received: Number(settings.self_occupied_rate || 500) + (settings.late_fee_enabled === false ? 0 : Number(settings.late_fee_amount || 100)),
                remaining_due: 0,
                advance_balance: 0,
              }}
              lineItems={[
                {
                  description: 'Monthly Maintenance Charges',
                  detail: 'Dec 2026 (Self-Occupied)',
                  amount: Number(settings.self_occupied_rate || 500),
                },
                ...(settings.late_fee_enabled === false || Number(settings.late_fee_amount || 0) <= 0
                  ? []
                  : [{
                      description: 'Late Payment Fee',
                      detail: 'Dec 2026',
                      amount: Number(settings.late_fee_amount || 100),
                    }]),
              ]}
            />

            {isSuperAdmin && (
              <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <CalendarPlus className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
                  <div>
                    <h4 className="text-sm font-extrabold text-amber-950">{t('Financial Year Rollover')}</h4>
                    <p className="mt-1 text-xs leading-relaxed text-amber-900">
                      {t('Downloads a Year-End CA Excel backup first, advances your receipt prefix to the next financial year, and resets the receipt serial to 0001 while keeping pending dues and advances intact.')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleFinancialYearRollover}
                  disabled={rollingOverFy}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 text-sm font-bold text-white hover:bg-amber-800 disabled:opacity-60"
                >
                  {rollingOverFy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
                  {rollingOverFy ? t('Rolling over…') : t('Start New Financial Year')}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-amber-50 p-2.5 text-amber-700"><History className="h-5 w-5" /></span>
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">{t('Human-Readable Activity & Audit Log')}</h3>
              <p className="text-sm text-slate-600">{t('A clear history of who recorded payments, expenses, receipts, and settings changes.')}</p>
            </div>
          </div>
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-3 h-5 w-5 text-slate-400" />
            <input value={auditSearch} onChange={(e) => setAuditSearch(e.target.value)} placeholder={t('Search a person, payment, or activity…')} className="min-h-12 w-full rounded-xl border border-slate-300 pl-10 pr-3 text-sm outline-none focus:border-sky-500" />
          </div>
        </div>
        {logsLoadError ? (
          <p role="alert" className="p-5 text-sm font-semibold text-rose-700">{logsLoadError}</p>
        ) : filteredLogs.length === 0 ? (
          <p className="p-6 text-base text-slate-500">{t(auditSearch ? 'No activity matches your search.' : 'No activity has been recorded yet.')}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 p-3 md:grid-cols-2">
            {filteredLogs.map((log) => (
              <li key={log.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-100 bg-slate-50 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <p className="text-sm leading-relaxed text-slate-800">{getLogDescription(log, t)}</p>
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="rounded-full bg-sky-50 px-2.5 py-1 font-bold text-sky-800">{log.changed_by || t('System')}</span>
                  <time className="text-slate-500">{log.changed_at ? new Date(log.changed_at).toLocaleString('en-IN') : t('Time not recorded')}</time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
