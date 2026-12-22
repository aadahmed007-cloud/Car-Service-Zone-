import React, { useEffect, useState } from 'react';
import { X, Printer, FileDown, Loader2, AlertCircle, CheckCircle2, Share2 } from 'lucide-react';
import {
  exportStandalonePdf,
  PrintDocumentFormat,
  printStandaloneHtml,
  shareStandalonePdf,
} from '../../utils/printDocument';

interface PrintPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  htmlDocument: string;
  pdfFileName?: string;
  shareText?: string;
  printFormat?: PrintDocumentFormat;
  onFormatChange?: (format: PrintDocumentFormat) => void;
  onConfirmPrint?: () => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  isOpen,
  onClose,
  title,
  htmlDocument,
  pdfFileName,
  shareText,
  printFormat = 'a4',
  onFormatChange,
  onConfirmPrint,
}) => {
  const activeFormat: PrintDocumentFormat = printFormat === 'thermal80' ? 'thermal80' : 'a4';
  const isThermal = activeFormat === 'thermal80';
  const [busyAction, setBusyAction] = useState<'print' | 'pdf' | 'share' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setBusyAction(null);
      setErrorMessage(null);
      setSuccessMessage(null);
    }
  }, [isOpen, htmlDocument]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, busyAction, onClose]);

  if (!isOpen) return null;

  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.savePdf);

  const handlePrint = async () => {
    if (busyAction) return;
    setBusyAction('print');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await printStandaloneHtml(htmlDocument, title);
      if (!result.ok) {
        setErrorMessage(result.error || 'تعذّرت عملية الطباعة، يرجى المحاولة مرة أخرى.');
        return;
      }
      if (!result.cancelled) {
        onClose();
        if (onConfirmPrint) {
          onConfirmPrint();
        }
      }
    } catch {
      setErrorMessage('حدث خطأ غير متوقع أثناء إرسال المستند للطباعة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePdf = async () => {
    if (busyAction) return;
    setBusyAction('pdf');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await exportStandalonePdf(
        htmlDocument,
        title,
        pdfFileName || `${title}.pdf`,
        activeFormat
      );
      if (!result.ok) {
        setErrorMessage(result.error || 'تعذّر حفظ ملف PDF.');
        return;
      }
      if (!result.cancelled) {
        setSuccessMessage(
          isElectron && !isThermal
            ? 'تم إنشاء ملف PDF النصي بنجاح وحفظه على جهازك.'
            : isThermal
              ? 'تم تحميل الإيصال الحراري (80mm) بصيغة PDF بنجاح.'
              : 'تم تحميل ملف الفاتورة بصيغة PDF بنجاح — جاهز للطباعة أو الإرسال للعميل.'
        );
      }
    } catch {
      setErrorMessage('حدث خطأ غير متوقع أثناء توليد ملف PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSharePdf = async () => {
    if (busyAction) return;
    setBusyAction('share');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await shareStandalonePdf(
        htmlDocument,
        title,
        pdfFileName || `${title}.pdf`,
        shareText,
        activeFormat
      );
      if (!result.ok) {
        setErrorMessage(result.error || 'تعذّر تجهيز ملف PDF للمشاركة.');
        return;
      }
      if (!result.cancelled) {
        setSuccessMessage(
          result.shared
            ? 'تم فتح نافذة مشاركة ملف PDF بنجاح.'
            : 'تم تحميل ملف PDF على جهازك — يمكنك الآن إرفاقه وإرساله مباشرة للعميل عبر واتساب.'
        );
      }
    } catch {
      setErrorMessage('حدث خطأ غير متوقع أثناء مشاركة ملف PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-sm flex flex-col p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0F172A] border border-slate-700 px-5 py-3.5 rounded-t-2xl max-w-5xl w-full mx-auto shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-extrabold text-white truncate">{title}</h2>
          <p className="text-[11px] text-slate-400">
            {isThermal
              ? 'معاينة إيصال حراري 80mm — مناسب لطابعات الكاشير الحرارية'
              : 'معاينة المستند المستقل A4 — مطابق تماماً للنسخة المطبوعة وملف PDF'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onFormatChange && (
            <div className="flex items-center bg-slate-900 border border-slate-700 rounded-xl p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => onFormatChange('a4')}
                disabled={busyAction !== null}
                className={`px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  !isThermal ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                A4
              </button>
              <button
                type="button"
                onClick={() => onFormatChange('thermal80')}
                disabled={busyAction !== null}
                className={`px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  isThermal ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                إيصال 80mm
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleSavePdf}
            disabled={busyAction !== null}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {busyAction === 'pdf' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>تحميل PDF</span>
          </button>

          {!isElectron && (
            <button
              type="button"
              onClick={handleSharePdf}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-600 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="مشاركة ملف PDF مباشرة أو تنزيله لإرساله للعميل"
            >
              {busyAction === 'share' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Share2 className="w-4 h-4 text-emerald-400" />
              )}
              <span>مشاركة / إرسال</span>
            </button>
          )}

          <button
            type="button"
            onClick={handlePrint}
            disabled={busyAction !== null}
            className="flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {busyAction === 'print' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            <span>تأكيد الطباعة</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            disabled={busyAction !== null}
            aria-label="إغلاق المعاينة"
            className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-300 hover:text-white rounded-xl transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inline Feedback */}
      {(errorMessage || successMessage) && (
        <div className="max-w-5xl w-full mx-auto bg-[#0F172A] border-x border-slate-700 px-5 py-2.5 shrink-0">
          {errorMessage && (
            <div className="flex items-center gap-2 text-xs font-bold text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}
          {successMessage && (
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* Isolated Paper Preview */}
      <div className="flex-1 overflow-y-auto bg-slate-900/95 p-4 sm:p-8 max-w-5xl w-full mx-auto border-x border-b border-slate-700 rounded-b-2xl">
        <div
          className="mx-auto bg-white shadow-2xl overflow-hidden"
          style={{
            width: '100%',
            maxWidth: isThermal ? '80mm' : '210mm',
          }}
        >
          <iframe
            title={title}
            srcDoc={htmlDocument}
            sandbox=""
            className="w-full bg-white border-0 block"
            style={{
              height: isThermal ? '620px' : '297mm',
              minHeight: isThermal ? '420px' : '720px',
            }}
          />
        </div>
      </div>
    </div>
  );
};
