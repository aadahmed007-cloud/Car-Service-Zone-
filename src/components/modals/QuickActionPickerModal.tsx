import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  Receipt,
  CreditCard,
  Wrench,
  Car,
  CheckCircle2,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { Invoice, PaymentMethod } from '../../types';

export type QuickActionPickerMode = 'invoice' | 'payment' | null;

interface QuickActionPickerModalProps {
  mode: QuickActionPickerMode;
  onClose: () => void;
  onSelectWorkOrderForInvoice: (workOrderId: string) => void;
}

export const QuickActionPickerModal: React.FC<QuickActionPickerModalProps> = ({
  mode,
  onClose,
  onSelectWorkOrderForInvoice,
}) => {
  const { workOrders, invoices, cashBoxes, settings, recordPayment } = useWorkshop();

  const [query, setQuery] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [cashBoxName, setCashBoxName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  useEffect(() => {
    setQuery('');
    setSelectedInvoice(null);
    setAmountInput('');
    setMethod('cash');
    setCashBoxName(cashBoxes[0]?.name || 'الخزينة الرئيسية');
    setDoneMessage(null);
  }, [mode, cashBoxes]);

  const unbilledWorkOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workOrders
      .filter((w) => !w.invoiceId && w.status !== 'cancelled')
      .filter((w) => {
        if (!q) return true;
        return (
          w.id.toLowerCase().includes(q) ||
          w.customerName.toLowerCase().includes(q) ||
          w.plateNumber.toLowerCase().includes(q) ||
          w.vehicleName.toLowerCase().includes(q)
        );
      });
  }, [workOrders, query]);

  const payableInvoices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices
      .filter((inv) => inv.remainingAmount > 0)
      .filter((inv) => {
        if (!q) return true;
        return (
          inv.id.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          inv.plateNumber.toLowerCase().includes(q) ||
          inv.vehicleName.toLowerCase().includes(q)
        );
      });
  }, [invoices, query]);

  if (!mode) return null;

  const handleSelectInvoiceForPayment = (inv: Invoice) => {
    setSelectedInvoice(inv);
    setAmountInput(String(inv.remainingAmount));
    setCashBoxName(cashBoxes[0]?.name || 'الخزينة الرئيسية');
  };

  const handleQuickPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    const numericAmount = parseFloat(amountInput);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return;

    const clampedAmount = Math.min(numericAmount, selectedInvoice.remainingAmount);
    setIsSubmitting(true);
    try {
      const ok = await recordPayment(
        selectedInvoice.id,
        clampedAmount,
        method,
        cashBoxName || cashBoxes[0]?.name || 'الخزينة الرئيسية',
      );
      if (ok) {
        setDoneMessage(
          `تم تحصيل ${clampedAmount.toLocaleString('ar-EG')} ${settings.currency} من الفاتورة (${selectedInvoice.id}) بنجاح.`,
        );
        setTimeout(() => {
          onClose();
        }, 900);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-lg w-full p-6 space-y-4 text-xs text-slate-200 shadow-2xl max-h-[88vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 shrink-0">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            {mode === 'invoice' ? (
              <>
                <Receipt className="w-5 h-5 text-orange-400" />
                <span>إصدار فاتورة سريعة من أمر شغل</span>
              </>
            ) : (
              <>
                <CreditCard className="w-5 h-5 text-emerald-400" />
                <span>{selectedInvoice ? `تحصيل دفعة (${selectedInvoice.id})` : 'تحصيل دفعة سريعة من فاتورة'}</span>
              </>
            )}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {doneMessage && (
          <div className="p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{doneMessage}</span>
          </div>
        )}

        {/* Mode 1: Unbilled Work Orders List */}
        {mode === 'invoice' && (
          <>
            <div className="relative shrink-0">
              <Search className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث برقم الكارت، اللوحة، أو اسم العميل..."
                className="w-full bg-slate-900 border border-slate-700 focus:border-orange-500/60 rounded-xl pr-10 pl-4 py-2.5 text-white focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {unbilledWorkOrders.length === 0 ? (
                <div className="py-10 text-center text-slate-500">
                  لا توجد بطاقات خدمة مفتوحة بدون فاتورة حالياً.
                </div>
              ) : (
                unbilledWorkOrders.map((wo) => (
                  <button
                    key={wo.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectWorkOrderForInvoice(wo.id);
                    }}
                    className="w-full text-right p-3.5 rounded-2xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-orange-500/40 flex items-center justify-between gap-3 transition-all cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-extrabold text-orange-400">{wo.id}</span>
                        <span className="font-bold text-white truncate">{wo.customerName}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2">
                        <Car className="w-3.5 h-3.5 text-slate-500" />
                        <span>{wo.vehicleName}</span>
                        <span className="font-mono text-amber-300 font-bold">{wo.plateNumber}</span>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <span className="block font-extrabold text-emerald-400 text-sm tabular-nums">
                        {wo.finalCost.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                      <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                        <Wrench className="w-3 h-3" /> إصدار الفاتورة
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </>
        )}

        {/* Mode 2: Quick Collect Payment */}
        {mode === 'payment' && !selectedInvoice && (
          <>
            <div className="relative shrink-0">
              <Search className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث برقم الفاتورة، اللوحة، أو العميل..."
                className="w-full bg-slate-900 border border-slate-700 focus:border-emerald-500/60 rounded-xl pr-10 pl-4 py-2.5 text-white focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {payableInvoices.length === 0 ? (
                <div className="py-10 text-center text-slate-500">
                  جميع الفواتير مسددة بالكامل! لا توجد مبالغ معلقة للتحصيل.
                </div>
              ) : (
                payableInvoices.map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => handleSelectInvoiceForPayment(inv)}
                    className="w-full text-right p-3.5 rounded-2xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/40 flex items-center justify-between gap-3 transition-all cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-extrabold text-blue-400">{inv.id}</span>
                        <span className="font-bold text-white truncate">{inv.customerName}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2">
                        <span>{inv.vehicleName}</span>
                        <span className="font-mono text-amber-300 font-bold">{inv.plateNumber}</span>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <span className="text-[10px] text-slate-500 block">المتبقي</span>
                      <span className="font-extrabold text-amber-300 text-sm tabular-nums">
                        {inv.remainingAmount.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </>
        )}

        {mode === 'payment' && selectedInvoice && (
          <form onSubmit={handleQuickPaymentSubmit} className="space-y-4">
            <button
              type="button"
              onClick={() => setSelectedInvoice(null)}
              className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white font-bold cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" /> العودة لقائمة الفواتير
            </button>

            <div className="bg-slate-900 p-3.5 rounded-2xl border border-slate-800 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-400">العميل / السيارة:</span>
                <strong className="text-white">
                  {selectedInvoice.customerName} ({selectedInvoice.plateNumber})
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">إجمالي الفاتورة:</span>
                <span className="font-bold text-slate-200 tabular-nums">
                  {selectedInvoice.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">المتبقي للتحصيل:</span>
                <strong className="text-amber-300 tabular-nums">
                  {selectedInvoice.remainingAmount.toLocaleString('ar-EG')} {settings.currency}
                </strong>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-400 font-bold">المبلغ المحصل ({settings.currency})</label>
                <div className="flex items-center gap-1.5">
                  {[
                    { label: '50%', val: Math.round((selectedInvoice.remainingAmount * 0.5) * 100) / 100 },
                    { label: 'كامل المتبقي', val: selectedInvoice.remainingAmount },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAmountInput(String(preset.val))}
                      className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-emerald-300 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min="0.01"
                max={selectedInvoice.remainingAmount}
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-white font-extrabold text-sm tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 font-bold mb-1">طريقة الدفع</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  <option value="cash">نقدي</option>
                  <option value="card">بطاقة / فيزا</option>
                  <option value="transfer">تحويل بنكي</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 font-bold mb-1">إيداع في خزينة</label>
                <select
                  value={cashBoxName}
                  onChange={(e) => setCashBoxName(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  {cashBoxes.map((cb) => (
                    <option key={cb.id} value={cb.name}>
                      {cb.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-slate-400 hover:text-white font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-extrabold px-5 py-2.5 rounded-xl cursor-pointer"
              >
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>تأكيد تحصيل الدفعة</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
