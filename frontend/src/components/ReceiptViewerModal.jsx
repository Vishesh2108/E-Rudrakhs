import { useEffect } from 'react';
import { Download, Printer, Send, X } from 'lucide-react';
import { useLang } from '../context/LanguageContext';
import ModernReceipt, { buildLineItemsFromPayment } from './ModernReceipt';

export default function ReceiptViewerModal({
  receipt,
  settings = {},
  onClose,
  onDownloadPdf,
  onShareWhatsApp,
}) {
  const { t } = useLang();

  useEffect(() => {
    if (!receipt) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [receipt, onClose]);

  if (!receipt) return null;

  const { lineItems, waivedNote } = buildLineItemsFromPayment(receipt);

  const handlePrint = () => {
    document.body.classList.add('printing-receipt');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-receipt');
    }, 500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Maintenance Receipt')}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="my-4 w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{t('Official Maintenance Receipt')}</p>
            <h3 className="font-mono text-base font-extrabold text-slate-900">{receipt.receipt_number}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <Printer className="h-4 w-4" />
              {t('Print Receipt')}
            </button>
            {onDownloadPdf && (
              <button
                type="button"
                onClick={() => onDownloadPdf(receipt)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Download className="h-4 w-4" />
                {t('Download PDF')}
              </button>
            )}
            {onShareWhatsApp && !receipt.is_void && (
              <button
                type="button"
                onClick={() => onShareWhatsApp(receipt)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800"
              >
                <Send className="h-4 w-4" />
                {t('Send on WhatsApp')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="receipt-print-area p-3 sm:p-6">
          <ModernReceipt
            settings={settings}
            receipt={receipt}
            lineItems={lineItems}
            waivedNote={waivedNote}
          />
        </div>
      </div>
    </div>
  );
}
