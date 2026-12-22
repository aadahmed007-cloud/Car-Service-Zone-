import React, { useEffect, useMemo, useState } from 'react';
import {
  Receipt, Printer, CheckCircle2, DollarSign, CreditCard, Building,
  Wallet, FileText, Trash2, MessageCircle, Copy, FileDown, Loader2, History, AlertCircle, Search
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { Invoice, PaymentMethod } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { PrintableInvoice } from '../shared/PrintableInvoice';
import { buildInvoiceWhatsAppMessage, buildSafeWhatsAppUrl } from '../../utils/whatsapp';
import { buildInvoiceDocumentHtml, exportStandalonePdf, PrintDocumentFormat } from '../../utils/printDocument';

interface InvoicesPaymentsViewProps {
  onOpenInvoiceModal: (workOrderId: string) => void;
  selectedInvoiceId?: string | null;
  onSelectInvoice?: (id: string | null) => void;
}

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدي',
  card: 'بطاقة ائتمان',
  transfer: 'تحويل بنكي',
};

export const InvoicesPaymentsView: React.FC<InvoicesPaymentsViewProps> = ({
  onOpenInvoiceModal: _onOpenInvoiceModal,
  selectedInvoiceId: externalSelectedInvoiceId,
  onSelectInvoice,
}) => {
  const {
    invoices,
    payments,
    workOrders,
    customers,
    vehicles,
    recordPayment,
    updateInvoiceDiscount,
    updateWorkOrderStatus,
    deleteInvoice,
    cashBoxes,
    settings,
  } = useWorkshop();

  const [filterStatus, setFilterStatus] = useState<'all' | 'paid' | 'pending'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    externalSelectedInvoiceId || invoices[0]?.id || null,
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (externalSelectedInvoiceId) {
      setSelectedInvoiceId(externalSelectedInvoiceId);
      setFilterStatus('all');
      setSearchQuery('');
    }
  }, [externalSelectedInvoiceId]);

  const handleSelectInvoice = (id: string | null) => {
    setSelectedInvoiceId(id);
    onSelectInvoice?.(id);
  };

  // Payment form state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [selectedCashBox, setSelectedCashBox] = useState<string>(cashBoxes[0]?.name || 'الخزينة الرئيسية');
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);
  const [discountAmount, setDiscountAmount] = useState<number>(0);

  // Print preview state
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [printInitialFormat, setPrintInitialFormat] = useState<PrintDocumentFormat>('a4');
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  // Confirmation Modal state
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    variant?: 'danger' | 'warning' | 'info' | 'success';
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  useEffect(() => {
    if (cashBoxes.length > 0 && !cashBoxes.some((cb) => cb.name === selectedCashBox)) {
      setSelectedCashBox(cashBoxes[0].name);
    }
  }, [cashBoxes, selectedCashBox]);

  const selectedInvoice = invoices.find((i) => i.id === selectedInvoiceId) || invoices[0] || null;
  const linkedWorkOrder = selectedInvoice?.workOrderId
    ? workOrders.find((w) => w.id === selectedInvoice.workOrderId)
    : null;

  const invoicePayments = useMemo(
    () => (selectedInvoice ? payments.filter((p) => p.invoiceId === selectedInvoice.id) : []),
    [payments, selectedInvoice],
  );

  // Sync discount & default payment amount when selected invoice changes or balance updates
  useEffect(() => {
    if (selectedInvoice) {
      setDiscountAmount(selectedInvoice.discount);
      setPaymentAmountInput(selectedInvoice.remainingAmount > 0 ? String(selectedInvoice.remainingAmount) : '');
      setPaymentError(null);
    } else {
      setPaymentAmountInput('');
      setPaymentError(null);
    }
  }, [selectedInvoice?.id, selectedInvoice?.remainingAmount]);

  const handleDeleteInvoiceClick = (e: React.MouseEvent, inv: Invoice) => {
    e.stopPropagation();
    setConfirmConfig({
      isOpen: true,
      title: `حذف الفاتورة: ${inv.id}`,
      message: `هل أنت متأكد من رغبتك في حذف الفاتورة رقم (${inv.id}) الصادرة للعميل (${inv.customerName}) بقيمة (${inv.totalAmount} ${settings.currency})؟ الإجراء لا يمكن التراجع عنه.`,
      confirmText: 'تأكيد الحذف النهائي',
      cancelText: 'إلغاء',
      variant: 'danger',
      onConfirm: () => {
        deleteInvoice(inv.id);
        if (selectedInvoiceId === inv.id) {
          const nextInv = invoices.find((i) => i.id !== inv.id);
          handleSelectInvoice(nextInv ? nextInv.id : null);
        }
        showToast(`تم حذف الفاتورة (${inv.id}) بنجاح.`);
      },
    });
  };

  const invoiceCustomerPhone = selectedInvoice
    ? (linkedWorkOrder ? customers.find((c) => c.id === linkedWorkOrder.customerId)?.phone : undefined) ||
      customers.find((c) => c.name === selectedInvoice.customerName)?.phone ||
      ''
    : '';
  const invoiceWaMessage = selectedInvoice ? buildInvoiceWhatsAppMessage(selectedInvoice, settings) : '';
  const invoiceWaUrl = selectedInvoice ? buildSafeWhatsAppUrl(invoiceCustomerPhone, invoiceWaMessage) : '';
  const isInvoiceFullyPaid = selectedInvoice
    ? selectedInvoice.status === 'paid' && selectedInvoice.remainingAmount <= 0
    : false;

  const paidPercent =
    selectedInvoice && selectedInvoice.totalAmount > 0
      ? Math.min(100, Math.round((selectedInvoice.paidAmount / selectedInvoice.totalAmount) * 100))
      : 0;

  const parsedPaymentAmount = parseFloat(paymentAmountInput);
  const willFullySettle =
    Boolean(selectedInvoice) &&
    Number.isFinite(parsedPaymentAmount) &&
    parsedPaymentAmount >= (selectedInvoice?.remainingAmount || 0) - 0.01;

  const handleCopyInvoiceText = async () => {
    if (!invoiceWaMessage) return;
    try {
      await navigator.clipboard.writeText(invoiceWaMessage);
      showToast('تم نسخ ملخص الفاتورة بنجاح.');
    } catch {
      showToast('تعذر النسخ التلقائي — استخدم زر واتساب مباشرة.');
    }
  };

  const handleApplyDiscount = () => {
    if (selectedInvoice) {
      updateInvoiceDiscount(selectedInvoice.id, discountAmount);
      showToast('تم تطبيق الخصم وإعادة احتساب الفاتورة');
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredInvoices = invoices.filter((inv) => {
    const matchesStatus =
      filterStatus === 'all' ||
      (filterStatus === 'paid' ? inv.status === 'paid' : inv.status === 'unpaid' || inv.status === 'partial');
    if (!matchesStatus) return false;
    if (!normalizedQuery) return true;
    return (
      inv.id.toLowerCase().includes(normalizedQuery) ||
      inv.customerName.toLowerCase().includes(normalizedQuery) ||
      inv.plateNumber.toLowerCase().includes(normalizedQuery)
    );
  });

  const handleOpenPrintPreview = (format: PrintDocumentFormat) => {
    if (!selectedInvoice) return;
    setPrintInitialFormat(format);
    setShowPrintPreview(true);
  };

  const handleDownloadPdf = async () => {
    if (!selectedInvoice || isDownloadingPdf) return;
    setIsDownloadingPdf(true);
    try {
      const customer = linkedWorkOrder
        ? customers.find((c) => c.id === linkedWorkOrder.customerId) || null
        : customers.find((c) => c.name === selectedInvoice.customerName) || null;
      const vehicle = linkedWorkOrder
        ? vehicles.find((v) => v.id === linkedWorkOrder.vehicleId) || null
        : vehicles.find((v) => v.plateNumber === selectedInvoice.plateNumber) || null;
      const html = buildInvoiceDocumentHtml(selectedInvoice, settings, {
        workOrder: linkedWorkOrder,
        customer,
        vehicle,
        payments: invoicePayments,
      });
      const result = await exportStandalonePdf(
        html,
        `فاتورة ${selectedInvoice.id}`,
        `invoice-${selectedInvoice.id}.pdf`,
        'a4',
      );
      if (result.ok) {
        showToast(`تم تحميل ملف PDF للفاتورة (${selectedInvoice.id}) بنجاح.`);
      } else {
        showToast(result.error || 'تعذّر تحميل ملف PDF.');
      }
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleConfirmPrint = () => {
    if (selectedInvoice && linkedWorkOrder && linkedWorkOrder.status !== 'delivered') {
      setTimeout(() => {
        setConfirmConfig({
          isOpen: true,
          title: `تأكيد قفل كارت الصيانة وتسليم السيارة`,
          message: `تمت طباعة الفاتورة (${selectedInvoice.id}). هل ترغب في قفل أمر الشغل (${linkedWorkOrder.id}) وإنهاء صيانة سيارة العميل (${linkedWorkOrder.customerName} - ${linkedWorkOrder.plateNumber}) وتأكيد تسليمها للعميل الآن؟`,
          confirmText: 'نعم، إغلاق الصيانة والتسليم',
          cancelText: 'إبقاء أمر الشغل مفتوحاً',
          variant: 'success',
          onConfirm: () => {
            updateWorkOrderStatus(linkedWorkOrder.id, 'delivered');
            showToast(`تم قفل كارت الصيانة (${linkedWorkOrder.id}) وتسليم السيارة للعميل بنجاح.`);
          },
        });
      }, 300);
    }
  };

  const handleSetPresetAmount = (ratio: number) => {
    if (!selectedInvoice) return;
    const raw = ratio === 1 ? selectedInvoice.remainingAmount : selectedInvoice.remainingAmount * ratio;
    const rounded = Math.round(raw * 100) / 100;
    setPaymentAmountInput(String(rounded));
    setPaymentError(null);
  };

  const handleRecordPayment = async () => {
    if (!selectedInvoice || isInvoiceFullyPaid || isRecordingPayment) return;
    const amount = parseFloat(paymentAmountInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setPaymentError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (amount > selectedInvoice.remainingAmount + 0.01) {
      setPaymentError(
        `المبلغ المدخل يتجاوز المتبقي (${selectedInvoice.remainingAmount.toLocaleString('ar-EG')} ${settings.currency}).`,
      );
      return;
    }

    const safeAmount = Math.min(amount, selectedInvoice.remainingAmount);
    setPaymentError(null);
    setIsRecordingPayment(true);
    try {
      const ok = await recordPayment(selectedInvoice.id, safeAmount, paymentMethod, selectedCashBox);
      if (!ok) return;

      const settledNow = safeAmount >= selectedInvoice.remainingAmount - 0.01;
      if (settledNow && linkedWorkOrder && linkedWorkOrder.status !== 'delivered') {
        updateWorkOrderStatus(linkedWorkOrder.id, 'delivered');
        showToast(`تم سداد الفاتورة بالكامل وإغلاق أمر الشغل (${linkedWorkOrder.id}) بنجاح!`);
      } else if (settledNow) {
        showToast(
          `تم تحصيل المبلغ المتبقي (${safeAmount.toLocaleString('ar-EG')} ${settings.currency}) بالكامل وإيداعه في ${selectedCashBox}.`,
        );
      } else {
        const leftAfter = Math.max(0, Math.round((selectedInvoice.remainingAmount - safeAmount) * 100) / 100);
        showToast(
          `تم تسجيل دفعة (${safeAmount.toLocaleString('ar-EG')} ${settings.currency}) — المتبقي: ${leftAfter.toLocaleString('ar-EG')} ${settings.currency}.`,
        );
      }
    } finally {
      setIsRecordingPayment(false);
    }
  };

  return (
    <>
      <div className="space-y-6 pb-12">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <Receipt className="w-5 h-5 text-orange-400" /> الفواتير والتحصيل والمدفوعات
            </h2>
            <p className="text-xs text-slate-400">
              تسجيل الدفعات الجزئية والعربون، متابعة سجل التحصيلات، وطباعة فاتورة A4 أو إيصال حراري 80mm
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Active Invoice Checkout View (2 Cols) */}
          <div className="lg:col-span-2 space-y-6">
            {selectedInvoice ? (
              <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
                {/* Invoice Top Info Box */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-900/90 p-4 rounded-2xl border border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                      <span className="font-mono font-bold text-orange-400">{selectedInvoice.id}</span>
                      <span className="text-slate-400">{selectedInvoice.issueDate}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">العميل:</span>
                      <span className="font-bold text-white text-sm">{selectedInvoice.customerName}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">السيارة:</span>
                      <span className="font-bold text-slate-200">
                        {selectedInvoice.vehicleName}
                        {selectedInvoice.plateNumber ? ` • ${selectedInvoice.plateNumber}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-900/90 p-4 rounded-2xl border border-slate-800 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 font-bold">المجموع الفرعي</span>
                      <span className="font-bold text-slate-200 text-sm">
                        {selectedInvoice.subtotal.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-800 pt-2">
                      <span className="text-slate-400 font-bold">الخصم</span>
                      <div className="flex items-center justify-end gap-1">
                        <input
                          type="number"
                          min="0"
                          value={discountAmount}
                          onChange={(e) => setDiscountAmount(parseFloat(e.target.value) || 0)}
                          className="w-20 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-center font-bold text-white focus:outline-none"
                        />
                        <span className="text-slate-400 text-[10px] ml-1">{settings.currency}</span>
                        <button
                          onClick={handleApplyDiscount}
                          disabled={discountAmount === selectedInvoice.discount}
                          className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition-colors"
                        >
                          تطبيق
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-orange-400">
                      <span className="font-extrabold text-sm">الإجمالي النهائي</span>
                      <span className="text-2xl font-extrabold">
                        {selectedInvoice.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Paid vs Remaining Progress Bar */}
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-4">
                      <span>
                        <span className="text-slate-400">المدفوع: </span>
                        <strong className="text-emerald-400 font-extrabold">
                          {selectedInvoice.paidAmount.toLocaleString('ar-EG')} {settings.currency}
                        </strong>
                      </span>
                      <span>
                        <span className="text-slate-400">المتبقي: </span>
                        <strong
                          className={`font-extrabold ${
                            selectedInvoice.remainingAmount > 0 ? 'text-amber-300' : 'text-emerald-400'
                          }`}
                        >
                          {selectedInvoice.remainingAmount.toLocaleString('ar-EG')} {settings.currency}
                        </strong>
                      </span>
                    </div>
                    <span className="font-bold text-slate-300">{paidPercent}% محصّل</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isInvoiceFullyPaid ? 'bg-emerald-500' : 'bg-gradient-to-l from-orange-500 to-emerald-500'
                      }`}
                      style={{ width: `${paidPercent}%` }}
                    />
                  </div>
                </div>

                {/* Items Summary Table */}
                <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold text-slate-300 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                    <FileText className="w-4 h-4 text-orange-400" /> العمليات والقطع المشمولة بالفاتورة
                  </h4>
                  <div className="space-y-2 divide-y divide-slate-800">
                    {selectedInvoice.itemsSummary.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between pt-2 text-xs">
                        <span className="font-medium text-slate-200">{item.description}</span>
                        <span className="font-bold text-emerald-400">
                          {item.amount.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Partial Payment / Deposit Box */}
                {!isInvoiceFullyPaid && (
                  <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-200">تسجيل دفعة جزئية / عربون أو تحصيل كامل</h4>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSetPresetAmount(0.25)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold cursor-pointer"
                        >
                          25%
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetPresetAmount(0.5)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold cursor-pointer"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetPresetAmount(1)}
                          className="px-2.5 py-1 rounded-lg bg-orange-500/20 hover:bg-orange-500/30 text-orange-300 border border-orange-500/30 text-[10px] font-bold cursor-pointer"
                        >
                          المتبقي بالكامل
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="relative flex-1">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          max={selectedInvoice.remainingAmount}
                          value={paymentAmountInput}
                          onChange={(e) => {
                            setPaymentAmountInput(e.target.value);
                            setPaymentError(null);
                          }}
                          placeholder="أدخل مبلغ الدفعة أو العربون"
                          className="w-full bg-slate-800 border border-slate-700 focus:border-emerald-500 rounded-xl px-4 py-2.5 text-sm font-extrabold text-white focus:outline-none"
                        />
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                          {settings.currency}
                        </span>
                      </div>
                    </div>

                    {paymentError && (
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{paymentError}</span>
                      </div>
                    )}

                    {/* Payment Methods Options */}
                    <div className="grid grid-cols-3 gap-2.5 pt-1">
                      {[
                        { key: 'cash', label: 'نقدي', icon: DollarSign },
                        { key: 'card', label: 'بطاقة ائتمان', icon: CreditCard },
                        { key: 'transfer', label: 'تحويل بنكي', icon: Building },
                      ].map((m) => {
                        const Icon = m.icon;
                        const isSelected = paymentMethod === m.key;
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => setPaymentMethod(m.key as PaymentMethod)}
                            className={`flex items-center justify-center gap-1.5 p-2.5 rounded-2xl border font-bold text-xs cursor-pointer transition-all ${
                              isSelected
                                ? 'bg-orange-500/20 border-orange-500 text-orange-400 shadow-md'
                                : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                            <span>{m.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Cash Box Selection */}
                    <div className="bg-slate-900 p-3 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-300 flex items-center gap-1.5">
                        <Wallet className="w-4 h-4 text-emerald-400" /> الخزينة المستلمة:
                      </span>
                      <select
                        value={selectedCashBox}
                        onChange={(e) => setSelectedCashBox(e.target.value)}
                        className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-bold"
                      >
                        {cashBoxes.map((cb) => (
                          <option key={cb.id} value={cb.name}>
                            {cb.name} (رصيد: {cb.balance.toLocaleString('ar-EG')} {settings.currency})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Bottom Action Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleRecordPayment}
                    disabled={isInvoiceFullyPaid || isRecordingPayment}
                    className="w-full flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-900/40 disabled:text-emerald-300 disabled:border disabled:border-emerald-500/30 text-white font-extrabold text-xs py-3.5 rounded-2xl shadow-xl shadow-emerald-600/20 cursor-pointer disabled:cursor-default transition-all active:scale-95 disabled:active:scale-100"
                  >
                    {isRecordingPayment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      {isInvoiceFullyPaid
                        ? 'تم السداد بالكامل'
                        : willFullySettle
                          ? 'تحصيل وإغلاق'
                          : 'تسجيل دفعة / عربون'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    disabled={isDownloadingPdf}
                    className="w-full flex items-center justify-center gap-1.5 bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-white font-extrabold text-xs py-3.5 rounded-2xl shadow-xl shadow-orange-500/20 cursor-pointer transition-all active:scale-95"
                  >
                    {isDownloadingPdf ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileDown className="w-4 h-4" />
                    )}
                    <span>{isDownloadingPdf ? 'جاري التجهيز...' : 'تحميل PDF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenPrintPreview('a4')}
                    className="w-full flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white font-extrabold text-xs py-3.5 rounded-2xl shadow-xl shadow-blue-600/20 cursor-pointer transition-all active:scale-95"
                  >
                    <Printer className="w-4 h-4" />
                    <span>فاتورة A4</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenPrintPreview('thermal80')}
                    className="w-full flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-orange-300 border border-orange-500/35 font-extrabold text-xs py-3.5 rounded-2xl cursor-pointer transition-all active:scale-95"
                  >
                    <Receipt className="w-4 h-4" />
                    <span>إيصال 80mm</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <a
                      href={invoiceWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={
                        invoiceCustomerPhone ? `إرسال الفاتورة إلى ${invoiceCustomerPhone}` : 'فتح واتساب مع الفاتورة جاهزة'
                      }
                      className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 font-extrabold text-xs py-3.5 rounded-2xl cursor-pointer transition-all"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>واتساب</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyInvoiceText}
                      title="نسخ نص الفاتورة"
                      className="p-3.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-2xl cursor-pointer"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Payment History Log */}
                <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold text-slate-200 flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="flex items-center gap-1.5">
                      <History className="w-4 h-4 text-emerald-400" /> سجل الدفعات والتحصيلات ({invoicePayments.length})
                    </span>
                    <span className="text-[11px] font-bold text-emerald-400">
                      إجمالي المحصّل: {selectedInvoice.paidAmount.toLocaleString('ar-EG')} {settings.currency}
                    </span>
                  </h4>

                  {invoicePayments.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead>
                          <tr className="text-slate-400 border-b border-slate-800">
                            <th className="py-2 px-2">التاريخ</th>
                            <th className="py-2 px-2">المبلغ</th>
                            <th className="py-2 px-2">طريقة الدفع</th>
                            <th className="py-2 px-2">الخزينة</th>
                            <th className="py-2 px-2">المستلم</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {invoicePayments.map((pay) => (
                            <tr key={pay.id}>
                              <td className="py-2.5 px-2 text-slate-300 font-mono">{pay.paymentDate}</td>
                              <td className="py-2.5 px-2 font-extrabold text-emerald-400">
                                {pay.amount.toLocaleString('ar-EG')} {settings.currency}
                              </td>
                              <td className="py-2.5 px-2 text-slate-200">
                                {PAYMENT_METHOD_LABELS[pay.paymentMethod] || pay.paymentMethod}
                              </td>
                              <td className="py-2.5 px-2 text-slate-300">{pay.cashBox}</td>
                              <td className="py-2.5 px-2 text-slate-400">{pay.receivedBy}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 text-center py-4">
                      لا توجد دفعات مسجلة بعد لهذه الفاتورة. يمكنك تسجيل عربون أو دفعة جزئية من الأعلى.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-12 text-center text-xs text-slate-500">
                اختر فاتورة من القائمة لعرض تفاصيل التحصيل وسجل المدفوعات
              </div>
            )}
          </div>

          {/* Left Side (1 Col): Invoices Catalog List */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">قائمة الفواتير ({filteredInvoices.length})</h3>
              <div className="flex items-center gap-1">
                {([
                  { key: 'all', label: 'الكل' },
                  { key: 'paid', label: 'مدفوعة' },
                  { key: 'pending', label: 'معلقة' },
                ] as const).map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setFilterStatus(st.key)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                      filterStatus === st.key ? 'bg-orange-500 text-white' : 'text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث برقم الفاتورة / العميل / اللوحة..."
                className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-8 pl-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {filteredInvoices.map((inv) => (
                <div
                  key={inv.id}
                  onClick={() => handleSelectInvoice(inv.id)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer text-xs ${
                    selectedInvoiceId === inv.id
                      ? 'bg-slate-800 border-orange-500 shadow-md'
                      : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="text-orange-400 font-mono">{inv.id}</span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] ${
                          inv.status === 'paid'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : inv.status === 'partial'
                              ? 'bg-blue-500/20 text-blue-300'
                              : 'bg-amber-500/20 text-amber-400'
                        }`}
                      >
                        {inv.status === 'paid' ? 'مدفوعة' : inv.status === 'partial' ? 'دفعة جزئية' : 'غير مدفوعة'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteInvoiceClick(e, inv)}
                        title="حذف الفاتورة"
                        className="p-1 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="text-slate-200 font-bold mt-1">{inv.customerName}</div>
                  <div className="text-[10px] text-slate-400">{inv.vehicleName}</div>
                  <div className="flex items-center justify-between mt-2">
                    {inv.remainingAmount > 0 ? (
                      <span className="text-[10px] font-bold text-amber-300">
                        متبقي: {inv.remainingAmount.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-emerald-400/80">مسددة</span>
                    )}
                    <span className="font-extrabold text-emerald-400">
                      {inv.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                    </span>
                  </div>
                </div>
              ))}
              {filteredInvoices.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">لا توجد فواتير مطابقة للبحث</div>
              )}
            </div>
          </div>
        </div>

        {/* Success Toast Notification */}
        {toastMessage && (
          <div className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white font-bold text-xs px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2 border border-emerald-500/40">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-slate-100">{toastMessage}</span>
          </div>
        )}

        {/* Confirmation Dialog */}
        <ConfirmModal
          isOpen={confirmConfig.isOpen}
          onClose={() => setConfirmConfig((prev) => ({ ...prev, isOpen: false }))}
          onConfirm={confirmConfig.onConfirm}
          title={confirmConfig.title}
          message={confirmConfig.message}
          confirmText={confirmConfig.confirmText}
          cancelText={confirmConfig.cancelText}
          variant={confirmConfig.variant}
        />
      </div>
      {selectedInvoice && (
        <PrintableInvoice
          invoice={selectedInvoice}
          isOpen={showPrintPreview}
          onClose={() => setShowPrintPreview(false)}
          onConfirmPrint={handleConfirmPrint}
          initialFormat={printInitialFormat}
        />
      )}
    </>
  );
};
