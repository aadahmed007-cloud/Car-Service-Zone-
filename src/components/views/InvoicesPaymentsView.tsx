import React, { useEffect, useMemo, useState } from 'react';
import {
  Receipt, Printer, CheckCircle2, DollarSign, CreditCard, Building,
  Wallet, FileText, Trash2, Ban, MessageCircle, Copy, FileDown, Loader2, History, AlertCircle, Search,
  RotateCcw, X, PackageCheck
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { Invoice, PaymentMethod } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { PrintableInvoice } from '../shared/PrintableInvoice';
import { buildInvoiceWhatsAppMessage, buildSafeWhatsAppUrl } from '../../utils/whatsapp';
import { buildInvoiceDocumentHtml, exportStandalonePdf, PrintDocumentFormat } from '../../utils/printDocument';
import { getCairoDateString } from '../../utils/dateTime';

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
    invoicesPagination,
    loadInvoicesPage,
    fetchInvoiceById,
    payments,
    invoiceReturns,
    workOrders,
    customers,
    vehicles,
    recordPayment,
    createInvoiceReturn,
    updateInvoiceDiscount,
    updateWorkOrderStatus,
    cancelInvoice,
    deleteInvoice,
    cashBoxes,
    settings,
    currentRole,
  } = useWorkshop();

  const [filterStatus, setFilterStatus] = useState<'all' | 'paid' | 'pending' | 'cancelled'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isServerFiltered, setIsServerFiltered] = useState(false);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    externalSelectedInvoiceId || invoices[0]?.id || null,
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (externalSelectedInvoiceId) {
      setSelectedInvoiceId(externalSelectedInvoiceId);
      setFilterStatus('all');
      setSearchQuery('');
      if (!invoices.some((i) => i.id === externalSelectedInvoiceId)) {
        void fetchInvoiceById(externalSelectedInvoiceId);
      }
    }
  }, [externalSelectedInvoiceId, fetchInvoiceById, invoices]);

  const shouldUseServerQuery =
    invoicesPagination.total > invoicesPagination.limit ||
    invoicesPagination.page > 1 ||
    isServerFiltered;

  const isFirstFilterRunRef = React.useRef(true);
  useEffect(() => {
    if (isFirstFilterRunRef.current) {
      isFirstFilterRunRef.current = false;
      return;
    }
    if (!shouldUseServerQuery) return;
    const timer = window.setTimeout(() => {
      setIsServerFiltered(Boolean(searchQuery.trim()) || filterStatus !== 'all');
      setIsLoadingPage(true);
      void loadInvoicesPage(1, { status: filterStatus, q: searchQuery }).finally(() =>
        setIsLoadingPage(false),
      );
    }, 280);
    return () => window.clearTimeout(timer);
  }, [filterStatus, loadInvoicesPage, searchQuery, shouldUseServerQuery]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > invoicesPagination.totalPages || isLoadingPage) return;
    setIsLoadingPage(true);
    void loadInvoicesPage(nextPage, { status: filterStatus, q: searchQuery }).finally(() =>
      setIsLoadingPage(false),
    );
  };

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

  // Partial Return / Credit Note modal state
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [returnPartQtys, setReturnPartQtys] = useState<Record<string, number>>({});
  const [returnRestock, setReturnRestock] = useState(true);
  const [returnServiceCredit, setReturnServiceCredit] = useState<string>('');
  const [returnReason, setReturnReason] = useState<string>('');
  const [returnDate, setReturnDate] = useState<string>(() => getCairoDateString());
  const [returnRefundBox, setReturnRefundBox] = useState<string>('');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);

  // Invoice cancellation modal state
  const [cancelTargetInvoice, setCancelTargetInvoice] = useState<Invoice | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState<string>('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isCancellingInvoice, setIsCancellingInvoice] = useState(false);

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

  const invoiceCreditNotes = useMemo(
    () => (selectedInvoice ? invoiceReturns.filter((r) => r.invoiceId === selectedInvoice.id) : []),
    [invoiceReturns, selectedInvoice],
  );

  const returnableParts = useMemo(() => {
    if (!linkedWorkOrder || !selectedInvoice) return [];
    const returnedByPart = new Map<string, number>();
    for (const crn of invoiceCreditNotes) {
      for (const rp of crn.returnedParts) {
        returnedByPart.set(rp.partId, (returnedByPart.get(rp.partId) || 0) + rp.quantity);
      }
    }
    const grouped = new Map<string, { partId: string; partName: string; origQty: number; totalPrice: number }>();
    for (const wp of linkedWorkOrder.parts) {
      const existing = grouped.get(wp.partId);
      if (existing) {
        existing.origQty += wp.quantity;
        existing.totalPrice += wp.totalPrice;
      } else {
        grouped.set(wp.partId, {
          partId: wp.partId,
          partName: wp.partName,
          origQty: wp.quantity,
          totalPrice: wp.totalPrice,
        });
      }
    }
    return Array.from(grouped.values())
      .map((item) => {
        const alreadyReturned = returnedByPart.get(item.partId) || 0;
        const maxReturnable = Math.max(0, item.origQty - alreadyReturned);
        const unitPrice = item.origQty > 0 ? Math.round((item.totalPrice / item.origQty) * 100) / 100 : 0;
        return {
          ...item,
          alreadyReturned,
          maxReturnable,
          unitPrice,
        };
      })
      .filter((item) => item.maxReturnable > 0);
  }, [linkedWorkOrder, selectedInvoice, invoiceCreditNotes]);

  const canIssueReturn =
    Boolean(selectedInvoice) &&
    selectedInvoice?.status !== 'cancelled' &&
    (currentRole === 'owner' || currentRole === 'accountant') &&
    (selectedInvoice?.subtotal || 0) > 0;

  const openReturnModal = () => {
    if (!selectedInvoice) return;
    setReturnPartQtys({});
    setReturnRestock(true);
    setReturnServiceCredit('');
    setReturnReason('');
    setReturnDate(getCairoDateString());
    setReturnRefundBox(selectedInvoice.cashBox || cashBoxes[0]?.name || '');
    setReturnError(null);
    setIsReturnModalOpen(true);
  };

  const returnPreview = useMemo(() => {
    if (!selectedInvoice) {
      return {
        partsCredit: 0,
        serviceCredit: 0,
        subtotalCredit: 0,
        newSubtotal: 0,
        newTax: 0,
        newTotal: 0,
        taxCredit: 0,
        totalCredit: 0,
        refundNeeded: 0,
        newRemaining: 0,
      };
    }
    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const partsCredit = round2(
      returnableParts.reduce((sum, item) => {
        const q = Math.min(item.maxReturnable, Math.max(0, returnPartQtys[item.partId] || 0));
        return sum + q * item.unitPrice;
      }, 0),
    );
    const parsedService = parseFloat(returnServiceCredit);
    const serviceCredit = Number.isFinite(parsedService) && parsedService > 0 ? round2(parsedService) : 0;
    const subtotalCredit = round2(partsCredit + serviceCredit);
    const newSubtotal = round2(Math.max(0, selectedInvoice.subtotal - subtotalCredit));
    const newDiscount = round2(Math.min(selectedInvoice.discount, newSubtotal));
    const taxable = round2(newSubtotal - newDiscount);
    const vatRate = Math.max(0, Math.min(100, settings.vatPercentage || 0));
    const newTax = round2(taxable * (vatRate / 100));
    const newTotal = round2(taxable + newTax);
    const taxCredit = round2(Math.max(0, selectedInvoice.taxAmount - newTax));
    const totalCredit = round2(Math.max(0, selectedInvoice.totalAmount - newTotal));
    const refundNeeded = selectedInvoice.paidAmount > newTotal + 0.005 ? round2(selectedInvoice.paidAmount - newTotal) : 0;
    const effectivePaid = refundNeeded > 0 ? newTotal : selectedInvoice.paidAmount;
    const newRemaining = round2(Math.max(0, newTotal - effectivePaid));
    return {
      partsCredit,
      serviceCredit,
      subtotalCredit,
      newSubtotal,
      newTax,
      newTotal,
      taxCredit,
      totalCredit,
      refundNeeded,
      newRemaining,
    };
  }, [selectedInvoice, returnableParts, returnPartQtys, returnServiceCredit, settings.vatPercentage]);

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice || isSubmittingReturn) return;
    setReturnError(null);

    if (!returnReason.trim()) {
      setReturnError('يرجى كتابة سبب المرتجع أو إشعار الخصم.');
      return;
    }

    const returnedPartsPayload = returnableParts
      .map((item) => ({
        partId: item.partId,
        quantity: Math.min(item.maxReturnable, Math.max(0, returnPartQtys[item.partId] || 0)),
      }))
      .filter((p) => p.quantity > 0);

    if (returnedPartsPayload.length === 0 && returnPreview.serviceCredit <= 0) {
      setReturnError('يرجى تحديد كمية لقطعة مرتجعة أو إدخال قيمة خصم للخدمة.');
      return;
    }

    if (returnPreview.subtotalCredit > selectedInvoice.subtotal + 0.01) {
      setReturnError('قيمة المرتجع تتجاوز المجموع الفرعي المتاح في الفاتورة.');
      return;
    }

    if (returnPreview.refundNeeded > 0) {
      if (!returnRefundBox) {
        setReturnError('يرجى اختيار الخزينة لرد الفرق النقدي للعميل.');
        return;
      }
      const box = cashBoxes.find((cb) => cb.name === returnRefundBox);
      if (box && box.balance + 0.001 < returnPreview.refundNeeded) {
        setReturnError(`رصيد (${box.name}) غير كافٍ لرد الفرق للعميل (${returnPreview.refundNeeded.toLocaleString('ar-EG')} ${settings.currency}).`);
        return;
      }
    }

    setIsSubmittingReturn(true);
    try {
      const outcome = await createInvoiceReturn(selectedInvoice.id, {
        reason: returnReason.trim(),
        returnDate,
        restockParts: returnRestock,
        returnedParts: returnedPartsPayload,
        serviceCreditAmount: returnPreview.serviceCredit,
        refundCashBox: returnPreview.refundNeeded > 0 ? returnRefundBox : undefined,
      });
      if (outcome) {
        setIsReturnModalOpen(false);
        showToast(
          `تم إصدار إشعار الخصم (${outcome.invoiceReturn.id}) وتعديل رصيد الفاتورة تلقائياً.`,
        );
      }
    } finally {
      setIsSubmittingReturn(false);
    }
  };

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

  const hasFinancialActivity = (inv: Invoice) =>
    inv.status !== 'unpaid' ||
    inv.paidAmount > 0.005 ||
    payments.some((p) => p.invoiceId === inv.id) ||
    invoiceReturns.some((r) => r.invoiceId === inv.id);

  const openCancelModal = (e: React.MouseEvent, inv: Invoice) => {
    e.stopPropagation();
    setCancelTargetInvoice(inv);
    setCancelReasonInput('');
    setCancelError(null);
  };

  const handleSubmitCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTargetInvoice || isCancellingInvoice) return;
    const reason = cancelReasonInput.trim();
    if (!reason) {
      setCancelError('يرجى إدخال سبب إلغاء الفاتورة.');
      return;
    }
    setCancelError(null);
    setIsCancellingInvoice(true);
    try {
      const ok = await cancelInvoice(cancelTargetInvoice.id, reason);
      if (ok) {
        const cancelledId = cancelTargetInvoice.id;
        setCancelTargetInvoice(null);
        setCancelReasonInput('');
        showToast(`تم إلغاء الفاتورة (${cancelledId}) وتسجيل القيد العكسي بنجاح.`);
      }
    } finally {
      setIsCancellingInvoice(false);
    }
  };

  const handleDeleteInvoiceClick = (e: React.MouseEvent, inv: Invoice) => {
    e.stopPropagation();
    setConfirmConfig({
      isOpen: true,
      title: `حذف الفاتورة: ${inv.id}`,
      message: `هل أنت متأكد من رغبتك في حذف الفاتورة غير المدفوعة رقم (${inv.id}) الصادرة للعميل (${inv.customerName}) بقيمة (${inv.totalAmount} ${settings.currency})؟ الإجراء لا يمكن التراجع عنه.`,
      confirmText: 'تأكيد الحذف النهائي',
      cancelText: 'إلغاء',
      variant: 'danger',
      onConfirm: () => {
        void (async () => {
          const ok = await deleteInvoice(inv.id);
          if (ok) {
            if (selectedInvoiceId === inv.id) {
              const nextInv = invoices.find((i) => i.id !== inv.id);
              handleSelectInvoice(nextInv ? nextInv.id : null);
            }
            showToast(`تم حذف الفاتورة (${inv.id}) بنجاح.`);
          }
        })();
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
  const isInvoiceCancelled = selectedInvoice?.status === 'cancelled';
  const isInvoiceFullyPaid = selectedInvoice
    ? selectedInvoice.status === 'paid' && selectedInvoice.remainingAmount <= 0
    : false;
  const isInvoiceClosed = isInvoiceFullyPaid || isInvoiceCancelled;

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

  const handleApplyDiscount = async () => {
    if (selectedInvoice && !isInvoiceCancelled) {
      const ok = await updateInvoiceDiscount(selectedInvoice.id, discountAmount);
      if (ok) {
        showToast('تم تطبيق الخصم وإعادة احتساب الفاتورة');
      }
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredInvoices = invoices.filter((inv) => {
    const matchesStatus =
      filterStatus === 'all' ||
      (filterStatus === 'paid'
        ? inv.status === 'paid'
        : filterStatus === 'cancelled'
          ? inv.status === 'cancelled'
          : inv.status === 'unpaid' || inv.status === 'partial');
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
        returns: invoiceCreditNotes,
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
    if (!selectedInvoice || isInvoiceClosed || isRecordingPayment) return;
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
                {isInvoiceCancelled && (
                  <div className="bg-rose-500/10 border border-rose-500/35 rounded-2xl p-4 text-xs space-y-1">
                    <div className="font-extrabold text-rose-300 flex items-center gap-1.5">
                      <Ban className="w-4 h-4 shrink-0" />
                      <span>فاتورة ملغاة (تم تسجيل قيد عكسي)</span>
                    </div>
                    <p className="text-slate-200">السبب: {selectedInvoice.cancellationReason || '—'}</p>
                    <p className="text-[11px] text-slate-400">
                      بواسطة: {selectedInvoice.cancelledBy || '—'} · في: {selectedInvoice.cancelledAt || '—'}
                    </p>
                  </div>
                )}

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
                          disabled={isInvoiceCancelled}
                          value={discountAmount}
                          onChange={(e) => setDiscountAmount(parseFloat(e.target.value) || 0)}
                          className="w-20 bg-slate-800 border border-slate-700 disabled:opacity-50 rounded-lg px-2 py-1 text-center font-bold text-white focus:outline-none"
                        />
                        <span className="text-slate-400 text-[10px] ml-1">{settings.currency}</span>
                        <button
                          onClick={handleApplyDiscount}
                          disabled={isInvoiceCancelled || discountAmount === selectedInvoice.discount}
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
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <h4 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-orange-400" /> العمليات والقطع المشمولة بالفاتورة
                    </h4>
                    {canIssueReturn && (
                      <button
                        type="button"
                        onClick={openReturnModal}
                        className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>مرتجع / إشعار خصم</span>
                      </button>
                    )}
                  </div>
                  <div className="space-y-2 divide-y divide-slate-800">
                    {selectedInvoice.itemsSummary.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between pt-2 text-xs">
                        <span className={`font-medium ${item.amount < 0 ? 'text-rose-300' : 'text-slate-200'}`}>
                          {item.description}
                        </span>
                        <span className={`font-bold tabular-nums ${item.amount < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {item.amount.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Partial Payment / Deposit Box */}
                {!isInvoiceClosed && (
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
                    disabled={isInvoiceClosed || isRecordingPayment}
                    className="w-full flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-900/40 disabled:text-emerald-300 disabled:border disabled:border-emerald-500/30 text-white font-extrabold text-xs py-3.5 rounded-2xl shadow-xl shadow-emerald-600/20 cursor-pointer disabled:cursor-default transition-all active:scale-95 disabled:active:scale-100"
                  >
                    {isRecordingPayment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      {isInvoiceCancelled
                        ? 'فاتورة ملغاة'
                        : isInvoiceFullyPaid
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
                      aria-label="نسخ نص الفاتورة"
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
                              <td
                                className={`py-2.5 px-2 font-extrabold tabular-nums ${
                                  pay.amount < 0 ? 'text-rose-400' : 'text-emerald-400'
                                }`}
                              >
                                {pay.amount.toLocaleString('ar-EG')} {settings.currency}
                              </td>
                              <td className="py-2.5 px-2 text-slate-200">
                                {PAYMENT_METHOD_LABELS[pay.paymentMethod] || pay.paymentMethod}
                                {pay.amount < 0 && (
                                  <span className="mr-1.5 px-1.5 py-0.5 rounded-md bg-rose-500/15 text-rose-300 text-[10px] font-bold">
                                    قيد عكسي
                                  </span>
                                )}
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

                {/* Credit Notes & Partial Returns History */}
                {invoiceCreditNotes.length > 0 && (
                  <div className="bg-slate-900/80 p-4 rounded-2xl border border-rose-500/30 space-y-3">
                    <h4 className="text-xs font-bold text-rose-200 flex items-center justify-between border-b border-slate-800 pb-2">
                      <span className="flex items-center gap-1.5">
                        <RotateCcw className="w-4 h-4 text-rose-400" /> إشعارات الخصم والمرتجعات ({invoiceCreditNotes.length})
                      </span>
                      <span className="text-[11px] font-bold text-rose-400 tabular-nums">
                        إجمالي المخصوم:{' '}
                        {invoiceCreditNotes.reduce((s, r) => s + r.totalCredit, 0).toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </h4>

                    <div className="space-y-2.5">
                      {invoiceCreditNotes.map((ret) => (
                        <div key={ret.id} className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-rose-400">{ret.id}</span>
                              <span className="text-slate-400 tabular-nums">{ret.returnDate}</span>
                              {ret.returnedParts.length > 0 && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    ret.restockParts
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {ret.restockParts ? 'تم رد القطع للمخزون' : 'بدون رد للمخزون'}
                                </span>
                              )}
                            </div>
                            <span className="font-extrabold text-rose-400 tabular-nums">
                              -{ret.totalCredit.toLocaleString('ar-EG')} {settings.currency}
                            </span>
                          </div>

                          <p className="text-slate-200 font-medium">السبب: {ret.reason}</p>

                          {ret.returnedParts.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {ret.returnedParts.map((rp, i) => (
                                <span
                                  key={i}
                                  className="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                                >
                                  {rp.partName} × {rp.quantity} ({rp.totalAmount.toLocaleString('ar-EG')} {settings.currency})
                                </span>
                              ))}
                            </div>
                          )}

                          {ret.refundAmount > 0 && (
                            <p className="text-[11px] text-amber-300 font-bold">
                              تم رد فرق نقدي للعميل: {ret.refundAmount.toLocaleString('ar-EG')} {settings.currency} من خزينة ({ret.refundCashBox})
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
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
              <h3 className="text-sm font-bold text-white">
                قائمة الفواتير ({shouldUseServerQuery ? invoicesPagination.total : filteredInvoices.length})
              </h3>
              <div className="flex items-center gap-1">
                {([
                  { key: 'all', label: 'الكل' },
                  { key: 'paid', label: 'مدفوعة' },
                  { key: 'pending', label: 'معلقة' },
                  { key: 'cancelled', label: 'ملغاة' },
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
              {filteredInvoices.map((inv) => {
                const needsCancelInsteadOfDelete = hasFinancialActivity(inv);
                const canCancelThisInvoice = currentRole === 'owner' || currentRole === 'accountant';
                return (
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
                                : inv.status === 'cancelled'
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : 'bg-amber-500/20 text-amber-400'
                          }`}
                        >
                          {inv.status === 'paid'
                            ? 'مدفوعة'
                            : inv.status === 'partial'
                              ? 'دفعة جزئية'
                              : inv.status === 'cancelled'
                                ? 'ملغاة'
                                : 'غير مدفوعة'}
                        </span>
                        {inv.status !== 'cancelled' && !needsCancelInsteadOfDelete && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteInvoiceClick(e, inv)}
                            title="حذف الفاتورة"
                            aria-label="حذف الفاتورة"
                            className="p-1 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {inv.status !== 'cancelled' && needsCancelInsteadOfDelete && canCancelThisInvoice && (
                          <button
                            type="button"
                            onClick={(e) => openCancelModal(e, inv)}
                            title="إلغاء الفاتورة مع قيد عكسي"
                            aria-label="إلغاء الفاتورة مع قيد عكسي"
                            className="p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-slate-200 font-bold mt-1">{inv.customerName}</div>
                    <div className="text-[10px] text-slate-400">{inv.vehicleName}</div>
                    <div className="flex items-center justify-between mt-2">
                      {inv.status === 'cancelled' ? (
                        <span className="text-[10px] font-bold text-rose-400">ملغاة (قيد عكسي)</span>
                      ) : inv.remainingAmount > 0 ? (
                        <span className="text-[10px] font-bold text-amber-300">
                          متبقي: {inv.remainingAmount.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-emerald-400/80">مسددة</span>
                      )}
                      <span
                        className={`font-extrabold ${
                          inv.status === 'cancelled' ? 'text-slate-500 line-through' : 'text-emerald-400'
                        }`}
                      >
                        {inv.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  </div>
                );
              })}
              {filteredInvoices.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">لا توجد فواتير مطابقة للبحث</div>
              )}
            </div>

            {invoicesPagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => handlePageChange(invoicesPagination.page - 1)}
                  disabled={invoicesPagination.page <= 1 || isLoadingPage}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 font-bold cursor-pointer"
                >
                  السابق
                </button>
                <span className="text-slate-400 font-mono tabular-nums">
                  صفحة {invoicesPagination.page} من {invoicesPagination.totalPages} ({invoicesPagination.total})
                </span>
                <button
                  type="button"
                  onClick={() => handlePageChange(invoicesPagination.page + 1)}
                  disabled={invoicesPagination.page >= invoicesPagination.totalPages || isLoadingPage}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 font-bold cursor-pointer"
                >
                  التالي
                </button>
              </div>
            )}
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

      {/* Partial Return / Credit Note Modal */}
      {isReturnModalOpen && selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-slate-800 bg-slate-900/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-white text-sm">إصدار إشعار خصم ومرتجع جزئي ({selectedInvoice.id})</h3>
                  <p className="text-[11px] text-slate-400">
                    إرجاع قطع للمخزون أو خصم خدمة مع إعادة احتساب الضريبة والرصيد تلقائياً
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReturnModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitReturn} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {returnableParts.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-200 flex items-center gap-1.5">
                      <PackageCheck className="w-4 h-4 text-orange-400" /> قطع الغيار القابلة للإرجاع
                    </label>
                    <label className="flex items-center gap-2 text-[11px] font-bold text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={returnRestock}
                        onChange={(e) => setReturnRestock(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-0"
                      />
                      <span>إعادة الكميات المرتجعة إلى المخزون</span>
                    </label>
                  </div>

                  <div className="space-y-2 bg-slate-900/90 border border-slate-800 rounded-2xl p-3">
                    {returnableParts.map((item) => {
                      const currentQty = returnPartQtys[item.partId] || 0;
                      return (
                        <div
                          key={item.partId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 last:pb-0 border-b last:border-b-0 border-slate-800"
                        >
                          <div>
                            <div className="font-bold text-white">{item.partName}</div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              سعر القطعة: {item.unitPrice.toLocaleString('ar-EG')} {settings.currency} · متاح للإرجاع:{' '}
                              {item.maxReturnable}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setReturnPartQtys((prev) => ({
                                  ...prev,
                                  [item.partId]: Math.max(0, (prev[item.partId] || 0) - 1),
                                }))
                              }
                              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={item.maxReturnable}
                              value={currentQty}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(item.maxReturnable, parseInt(e.target.value, 10) || 0));
                                setReturnPartQtys((prev) => ({ ...prev, [item.partId]: val }));
                              }}
                              className="w-14 bg-slate-950 border border-slate-700 rounded-lg py-1 text-center font-extrabold text-white tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setReturnPartQtys((prev) => ({
                                  ...prev,
                                  [item.partId]: Math.min(item.maxReturnable, (prev[item.partId] || 0) + 1),
                                }))
                              }
                              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                            >
                              +
                            </button>
                            <span className="w-24 text-left font-bold text-rose-400 tabular-nums">
                              {(currentQty * item.unitPrice).toLocaleString('ar-EG')} {settings.currency}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-300 mb-1.5">
                    مبلغ إشعار خصم خدمة / تسوية (قبل الضريبة)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={returnServiceCredit}
                    onChange={(e) => setReturnServiceCredit(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white font-extrabold tabular-nums focus:border-rose-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-300 mb-1.5">تاريخ الإشعار</label>
                  <input
                    type="date"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white tabular-nums focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">سبب المرتجع / إشعار الخصم *</label>
                <input
                  type="text"
                  required
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="مثال: إرجاع قطعة غير مطابقة أو تسوية خصم مصنعية..."
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:border-rose-500 focus:outline-none"
                />
              </div>

              {/* Automatic balance impact preview */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between text-slate-300">
                  <span>قيمة الخصم قبل الضريبة:</span>
                  <span className="font-bold text-rose-400 tabular-nums">
                    -{returnPreview.subtotalCredit.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>الضريبة المستردة ({settings.vatPercentage}%):</span>
                  <span className="font-bold text-rose-400 tabular-nums">
                    -{returnPreview.taxCredit.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
                <div className="flex items-center justify-between text-white font-extrabold border-t border-slate-800 pt-2">
                  <span>إجمالي إشعار الخصم:</span>
                  <span className="text-rose-400 tabular-nums">
                    -{returnPreview.totalCredit.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>صافي الفاتورة الجديد:</span>
                  <span className="font-extrabold text-emerald-400 tabular-nums">
                    {returnPreview.newTotal.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>المتبقي الجديد على العميل:</span>
                  <span className="font-extrabold text-amber-300 tabular-nums">
                    {returnPreview.newRemaining.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
              </div>

              {returnPreview.refundNeeded > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-4 space-y-2.5">
                  <div className="font-extrabold text-amber-300">
                    مبلغ مستحق الرد نقدياً للعميل: {returnPreview.refundNeeded.toLocaleString('ar-EG')} {settings.currency}
                  </div>
                  <p className="text-[11px] text-slate-300">
                    لأن المدفوع مسبقاً يتجاوز صافي الفاتورة الجديد، يرجى تحديد الخزينة التي سيتم رد الفرق منها:
                  </p>
                  <select
                    value={returnRefundBox}
                    onChange={(e) => setReturnRefundBox(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                  >
                    {cashBoxes.map((cb) => (
                      <option key={cb.id} value={cb.name}>
                        {cb.name} — الرصيد المتاح: {cb.balance.toLocaleString('ar-EG')} {settings.currency}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {returnError && (
                <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 px-3.5 py-2.5 rounded-xl font-bold">
                  {returnError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsReturnModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReturn}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-extrabold cursor-pointer shadow-lg shadow-rose-600/20"
                >
                  {isSubmittingReturn ? 'جاري التنفيذ...' : 'اعتماد إشعار الخصم وتعديل الرصيد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Invoice Modal (with Reversal Entry) */}
      {cancelTargetInvoice && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-slate-800 bg-slate-900/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-white text-sm">إلغاء الفاتورة ({cancelTargetInvoice.id})</h3>
                  <p className="text-[11px] text-slate-400">
                    سيتم إنشاء قيد عكسي ورد المبالغ المحصلة من الخزائن المعنية
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelTargetInvoice(null)}
                aria-label="إغلاق النافذة"
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitCancelInvoice} className="p-5 space-y-4 text-xs">
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">العميل:</span>
                  <span className="font-bold text-white">{cancelTargetInvoice.customerName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">المبلغ المحصل المراد عكسه:</span>
                  <span className="font-extrabold text-rose-400 tabular-nums">
                    {cancelTargetInvoice.paidAmount.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">سبب إلغاء الفاتورة *</label>
                <textarea
                  rows={3}
                  required
                  maxLength={400}
                  value={cancelReasonInput}
                  onChange={(e) => {
                    setCancelReasonInput(e.target.value);
                    setCancelError(null);
                  }}
                  placeholder="اكتب سبب الإلغاء بوضوح للتوثيق في سجل الأمان..."
                  className="w-full bg-slate-900 border border-slate-800 focus:border-rose-500 rounded-xl px-3 py-2.5 text-white focus:outline-none resize-none"
                />
              </div>

              {cancelError && (
                <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 px-3.5 py-2.5 rounded-xl font-bold">
                  {cancelError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCancelTargetInvoice(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold cursor-pointer"
                >
                  تراجع
                </button>
                <button
                  type="submit"
                  disabled={isCancellingInvoice}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-extrabold cursor-pointer shadow-lg shadow-rose-600/20"
                >
                  {isCancellingInvoice ? 'جاري الإلغاء...' : 'تأكيد إلغاء الفاتورة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
