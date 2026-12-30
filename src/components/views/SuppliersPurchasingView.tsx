import React, { useMemo, useState } from 'react';
import {
  ShoppingBag,
  Plus,
  Search,
  Truck,
  Phone,
  Mail,
  MapPin,
  Trash2,
  Wallet,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  X,
  CreditCard,
  Banknote,
  Building2,
  ArrowUpRight,
  ArrowDownLeft,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { PaymentMethod, Supplier } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { buildSafeCsv } from '../../utils/urlSecurity';
import { getCairoDateString } from '../../utils/dateTime';

interface SuppliersPurchasingViewProps {
  onOpenNewSupplier: () => void;
  onOpenNewPO: () => void;
}

const triggerCsvDownload = (csvContent: string, filename: string) => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const roundMoney = (val: number): number => Math.round((val + Number.EPSILON) * 100) / 100;

const paymentMethodLabel = (m: PaymentMethod): string => {
  if (m === 'cash') return 'نقدي';
  if (m === 'card') return 'بطاقة / شبكة';
  return 'تحويل بنكي';
};

export const SuppliersPurchasingView: React.FC<SuppliersPurchasingViewProps> = ({
  onOpenNewSupplier,
  onOpenNewPO,
}) => {
  const {
    suppliers,
    deleteSupplier,
    purchaseOrders,
    receivePurchaseOrder,
    supplierPayments,
    recordSupplierPayment,
    deleteSupplierPayment,
    cashBoxes,
    settings,
    currentRole,
  } = useWorkshop();

  const [activeTab, setActiveTab] = useState<'pos' | 'suppliers' | 'payments'>('pos');
  const [searchQuery, setSearchQuery] = useState('');
  const [poStatusFilter, setPoStatusFilter] = useState<'all' | 'pending' | 'received'>('all');

  // Statement modal state
  const [statementSupplierId, setStatementSupplierId] = useState<string | null>(null);

  // Payment modal state
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState('');
  const [payPoId, setPayPoId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payCashBox, setPayCashBox] = useState('');
  const [payDate, setPayDate] = useState(() => getCairoDateString());
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 4000);
  };

  // Confirmation modal state
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    variant?: 'danger' | 'warning' | 'info' | 'success';
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const handleDeleteSupplierClick = (supId: string, supName: string) => {
    setConfirmConfig({
      isOpen: true,
      title: `حذف المورد: ${supName}`,
      message: `هل أنت متأكد من رغبتك في حذف المورد (${supName}) من دليل الموردين؟`,
      variant: 'danger',
      onConfirm: () => deleteSupplier(supId),
    });
  };

  const handleDeleteSupplierPaymentClick = (spId: string, supName: string, amount: number, cashBox: string) => {
    setConfirmConfig({
      isOpen: true,
      title: `إلغاء سند سداد: ${spId}`,
      message: `سيتم إلغاء دفعة (${amount.toLocaleString('ar-EG')} ${settings.currency}) للمورد (${supName}) ورد المبلغ إلى خزينة (${cashBox}). هل تريد المتابعة؟`,
      variant: 'warning',
      onConfirm: () => {
        void (async () => {
          const ok = await deleteSupplierPayment(spId);
          if (ok) showToast(`تم إلغاء السند (${spId}) ورد المبلغ إلى ${cashBox}.`);
        })();
      },
    });
  };

  // Paid per PO
  const paidByPoMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const sp of supplierPayments) {
      if (sp.purchaseOrderId) {
        map.set(sp.purchaseOrderId, roundMoney((map.get(sp.purchaseOrderId) || 0) + sp.amount));
      }
    }
    return map;
  }, [supplierPayments]);

  // Ledger stats per supplier
  const supplierBalanceMap = useMemo(() => {
    const map = new Map<
      string,
      {
        receivedTotal: number;
        pendingTotal: number;
        paidTotal: number;
        balanceDue: number;
        receivedCount: number;
      }
    >();

    for (const s of suppliers) {
      map.set(s.id, {
        receivedTotal: 0,
        pendingTotal: 0,
        paidTotal: 0,
        balanceDue: 0,
        receivedCount: 0,
      });
    }

    for (const po of purchaseOrders) {
      const entry = map.get(po.supplierId) || {
        receivedTotal: 0,
        pendingTotal: 0,
        paidTotal: 0,
        balanceDue: 0,
        receivedCount: 0,
      };
      if (po.status === 'received') {
        entry.receivedTotal = roundMoney(entry.receivedTotal + po.totalAmount);
        entry.receivedCount += 1;
      } else if (po.status === 'pending') {
        entry.pendingTotal = roundMoney(entry.pendingTotal + po.totalAmount);
      }
      map.set(po.supplierId, entry);
    }

    for (const sp of supplierPayments) {
      const entry = map.get(sp.supplierId) || {
        receivedTotal: 0,
        pendingTotal: 0,
        paidTotal: 0,
        balanceDue: 0,
        receivedCount: 0,
      };
      entry.paidTotal = roundMoney(entry.paidTotal + sp.amount);
      map.set(sp.supplierId, entry);
    }

    for (const [id, entry] of map.entries()) {
      entry.balanceDue = roundMoney(entry.receivedTotal - entry.paidTotal);
      map.set(id, entry);
    }

    return map;
  }, [suppliers, purchaseOrders, supplierPayments]);

  const summary = useMemo(() => {
    const pendingPOs = purchaseOrders.filter((po) => po.status === 'pending');
    const receivedPOs = purchaseOrders.filter((po) => po.status === 'received');
    const pendingAmount = roundMoney(pendingPOs.reduce((s, po) => s + po.totalAmount, 0));
    const receivedAmount = roundMoney(receivedPOs.reduce((s, po) => s + po.totalAmount, 0));
    const paidTotal = roundMoney(supplierPayments.reduce((s, p) => s + p.amount, 0));
    const netDebt = roundMoney(receivedAmount - paidTotal);
    return {
      totalCount: purchaseOrders.length,
      pendingCount: pendingPOs.length,
      receivedCount: receivedPOs.length,
      pendingAmount,
      receivedAmount,
      paidTotal,
      netDebt,
    };
  }, [purchaseOrders, supplierPayments]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPOs = useMemo(
    () =>
      purchaseOrders.filter((po) => {
        const matchesStatus = poStatusFilter === 'all' || po.status === poStatusFilter;
        const matchesSearch =
          !normalizedQuery ||
          po.id.toLowerCase().includes(normalizedQuery) ||
          po.supplierName.toLowerCase().includes(normalizedQuery) ||
          po.items.some((item) => item.partName.toLowerCase().includes(normalizedQuery));
        return matchesStatus && matchesSearch;
      }),
    [purchaseOrders, poStatusFilter, normalizedQuery],
  );

  const filteredSuppliers = useMemo(
    () =>
      suppliers.filter(
        (sup) =>
          !normalizedQuery ||
          sup.name.toLowerCase().includes(normalizedQuery) ||
          (sup.phone || '').toLowerCase().includes(normalizedQuery) ||
          (sup.address || '').toLowerCase().includes(normalizedQuery),
      ),
    [suppliers, normalizedQuery],
  );

  const filteredPayments = useMemo(
    () =>
      supplierPayments.filter(
        (sp) =>
          !normalizedQuery ||
          sp.id.toLowerCase().includes(normalizedQuery) ||
          sp.supplierName.toLowerCase().includes(normalizedQuery) ||
          (sp.purchaseOrderId || '').toLowerCase().includes(normalizedQuery) ||
          sp.cashBox.toLowerCase().includes(normalizedQuery) ||
          (sp.notes || '').toLowerCase().includes(normalizedQuery),
      ),
    [supplierPayments, normalizedQuery],
  );

  const openPaymentModal = (opts?: { supplierId?: string; purchaseOrderId?: string; suggestedAmount?: number }) => {
    const defaultSupId = opts?.supplierId || suppliers[0]?.id || '';
    const defaultBox = cashBoxes[0]?.name || '';
    const defaultDebt =
      opts?.suggestedAmount !== undefined
        ? opts.suggestedAmount
        : Math.max(0, supplierBalanceMap.get(defaultSupId)?.balanceDue || 0);

    setPaySupplierId(defaultSupId);
    setPayPoId(opts?.purchaseOrderId || '');
    setPayAmount(defaultDebt > 0 ? String(defaultDebt) : '');
    setPayMethod('cash');
    setPayCashBox(defaultBox);
    setPayDate(getCairoDateString());
    setPayNotes('');
    setPayError(null);
    setIsPaymentModalOpen(true);
  };

  const selectedSupplierReceivablePOs = useMemo(() => {
    if (!paySupplierId) return [];
    return purchaseOrders
      .filter((po) => po.supplierId === paySupplierId && po.status === 'received')
      .map((po) => {
        const paidOnPo = paidByPoMap.get(po.id) || 0;
        const remaining = roundMoney(Math.max(0, po.totalAmount - paidOnPo));
        return { ...po, paidOnPo, remaining };
      })
      .filter((po) => po.remaining > 0.01);
  }, [paySupplierId, purchaseOrders, paidByPoMap]);

  const activeSupplierDue = useMemo(() => {
    if (payPoId) {
      const poMatch = selectedSupplierReceivablePOs.find((p) => p.id === payPoId);
      return poMatch ? poMatch.remaining : 0;
    }
    return Math.max(0, supplierBalanceMap.get(paySupplierId)?.balanceDue || 0);
  }, [payPoId, paySupplierId, selectedSupplierReceivablePOs, supplierBalanceMap]);

  const selectedCashBoxObj = cashBoxes.find((cb) => cb.name === payCashBox) || null;

  const handleSubmitSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError(null);
    if (!paySupplierId) {
      setPayError('يرجى اختيار المورد.');
      return;
    }
    if (!payCashBox) {
      setPayError('يرجى اختيار الخزينة التي سيتم السداد منها.');
      return;
    }
    const numAmount = roundMoney(Number(payAmount));
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setPayError('يرجى إدخال مبلغ سداد صحيح أكبر من صفر.');
      return;
    }
    if (selectedCashBoxObj && roundMoney(selectedCashBoxObj.balance) + 0.001 < numAmount) {
      setPayError(
        `رصيد (${selectedCashBoxObj.name}) الحالي (${selectedCashBoxObj.balance.toLocaleString('ar-EG')} ${settings.currency}) لا يكفي لسداد هذا المبلغ.`,
      );
      return;
    }
    if (payPoId && numAmount > activeSupplierDue + 0.01) {
      setPayError(`المبلغ يتجاوز المتبقي على أمر الشراء (${activeSupplierDue.toLocaleString('ar-EG')} ${settings.currency}).`);
      return;
    }

    setIsSubmittingPayment(true);
    try {
      const created = await recordSupplierPayment({
        supplierId: paySupplierId,
        purchaseOrderId: payPoId || undefined,
        amount: numAmount,
        paymentMethod: payMethod,
        cashBox: payCashBox,
        paymentDate: payDate,
        notes: payNotes,
      });
      if (created) {
        setIsPaymentModalOpen(false);
        showToast(`تم تسجيل سداد ${created.amount.toLocaleString('ar-EG')} ${settings.currency} للمورد ${created.supplierName}.`);
      }
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  // Statement modal data
  const statementSupplier: Supplier | null = useMemo(
    () => suppliers.find((s) => s.id === statementSupplierId) || null,
    [suppliers, statementSupplierId],
  );

  const statementLedger = useMemo(() => {
    if (!statementSupplier) return [];
    type RawRow = {
      id: string;
      date: string;
      kind: 'po' | 'payment';
      title: string;
      subtitle: string;
      debit: number; // increases debt (purchase received)
      credit: number; // reduces debt (payment)
      orderWeight: number;
    };

    const rows: RawRow[] = [];

    purchaseOrders
      .filter((po) => po.supplierId === statementSupplier.id && po.status === 'received')
      .forEach((po) => {
        rows.push({
          id: po.id,
          date: po.receivedDate || po.orderDate,
          kind: 'po',
          title: `توريد أمر شراء #${po.id}`,
          subtitle: `${po.items.length} صنف مستلم`,
          debit: roundMoney(po.totalAmount),
          credit: 0,
          orderWeight: 0,
        });
      });

    supplierPayments
      .filter((sp) => sp.supplierId === statementSupplier.id)
      .forEach((sp) => {
        rows.push({
          id: sp.id,
          date: sp.paymentDate,
          kind: 'payment',
          title: `سند سداد #${sp.id}${sp.purchaseOrderId ? ` (${sp.purchaseOrderId})` : ''}`,
          subtitle: `${paymentMethodLabel(sp.paymentMethod)} · ${sp.cashBox}${sp.notes ? ` · ${sp.notes}` : ''}`,
          debit: 0,
          credit: roundMoney(sp.amount),
          orderWeight: 1,
        });
      });

    rows.sort((a, b) => {
      const cmp = a.date.localeCompare(b.date);
      if (cmp !== 0) return cmp;
      return a.orderWeight - b.orderWeight;
    });

    let running = 0;
    return rows.map((r) => {
      running = roundMoney(running + r.debit - r.credit);
      return { ...r, runningBalance: running };
    });
  }, [statementSupplier, purchaseOrders, supplierPayments]);

  const handleExportStatementCsv = () => {
    if (!statementSupplier) return;
    const headers = ['التاريخ', 'المرجع', 'البيان', 'التفاصيل', 'مدين (مشتريات)', 'دائن (مدفوعات)', 'الرصيد التراكمي'];
    const csvRows = statementLedger.map((r) => [
      r.date,
      r.id,
      r.title,
      r.subtitle,
      r.debit,
      r.credit,
      r.runningBalance,
    ]);
    const dateTag = getCairoDateString();
    triggerCsvDownload(buildSafeCsv(headers, csvRows), `supplier-statement-${statementSupplier.id}-${dateTag}.csv`);
    showToast(`تم تصدير كشف حساب (${statementSupplier.name}) بنجاح.`);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-orange-400" /> الموردون وحسابات الشراء
          </h2>
          <p className="text-xs text-slate-400">
            إدارة التوريدات، سداد فواتير الشراء من الخزائن، ومتابعة مديونية كل مورد بدقة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewPO}
            className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>أمر شراء جديد</span>
          </button>

          <button
            type="button"
            onClick={() => openPaymentModal()}
            disabled={suppliers.length === 0}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs px-3.5 py-2.5 rounded-2xl shadow-lg shadow-emerald-600/20 cursor-pointer whitespace-nowrap"
          >
            <Wallet className="w-4 h-4" />
            <span>سداد دفعة لمورد</span>
          </button>

          <button
            type="button"
            onClick={onOpenNewSupplier}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer whitespace-nowrap"
          >
            <Truck className="w-4 h-4 text-sky-400" />
            <span>إضافة مورد</span>
          </button>
        </div>
      </div>

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">المشتريات المستلمة</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-white tabular-nums">
              {summary.receivedAmount.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-slate-400">{summary.receivedCount} فاتورة</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">إجمالي المسدد للموردين</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-emerald-400 tabular-nums">
              {summary.paidTotal.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-emerald-300">{supplierPayments.length} دفعة</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">صافي مديونية الموردين</span>
          <div className="flex items-baseline justify-between">
            <span
              className={`text-xl font-extrabold tabular-nums ${
                summary.netDebt > 0.01 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {summary.netDebt.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-slate-400">
              {summary.netDebt > 0.01 ? 'مستحق للسداد' : summary.netDebt < -0.01 ? 'رصيد دائن لنا' : 'خالص'}
            </span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">طلبات بانتظار التوريد</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-amber-400 tabular-nums">
              {summary.pendingAmount.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-amber-300">{summary.pendingCount} معلق</span>
          </div>
        </div>
      </div>

      {/* Sub-Tabs, Filter & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#0F172A] p-3 rounded-2xl border border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'pos' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              طلبات الشراء ({purchaseOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('suppliers')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'suppliers' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              حسابات الموردين ({suppliers.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('payments')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'payments' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              سجل المدفوعات ({supplierPayments.length})
            </button>
          </div>

          {activeTab === 'pos' && (
            <select
              value={poStatusFilter}
              onChange={(e) => setPoStatusFilter(e.target.value as 'all' | 'pending' | 'received')}
              className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white"
            >
              <option value="all">كل الحالات</option>
              <option value="pending">بانتظار التوريد</option>
              <option value="received">تم الاستلام</option>
            </select>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeTab === 'pos'
                ? 'بحث برقم الطلب، المورد، أو الصنف...'
                : activeTab === 'suppliers'
                  ? 'بحث باسم المورد أو رقم الهاتف...'
                  : 'بحث برقم السند، المورد، أو الخزينة...'
            }
            className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {/* TAB 1: Purchase Orders */}
      {activeTab === 'pos' && (
        <div className="space-y-4">
          {filteredPOs.length === 0 ? (
            <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
              لا توجد أوامر شراء مطابقة للبحث أو الحالة المحددة.
            </div>
          ) : (
            filteredPOs.map((po) => {
              const paidOnPo = paidByPoMap.get(po.id) || 0;
              const poRemaining = roundMoney(Math.max(0, po.totalAmount - paidOnPo));
              const isPoPaid = po.status === 'received' && poRemaining <= 0.01;

              return (
                <div key={po.id} className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <span className="font-mono text-orange-400 font-bold text-xs">{po.id}</span>
                      <h3 className="font-extrabold text-white text-sm">{po.supplierName}</h3>
                      <p className="text-[10px] text-slate-400 tabular-nums">
                        تاريخ الطلب: {po.orderDate}
                        {po.receivedDate ? ` · تاريخ الاستلام: ${po.receivedDate}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${
                          po.status === 'received'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-amber-500/20 text-amber-400'
                        }`}
                      >
                        {po.status === 'received' ? 'تم الاستلام وإضافة البضاعة' : 'معلق / بانتظار التوريد'}
                      </span>

                      {po.status === 'received' && (
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                            isPoPaid
                              ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                              : paidOnPo > 0
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          }`}
                        >
                          {isPoPaid ? 'مسددة بالكامل' : paidOnPo > 0 ? 'مسددة جزئياً' : 'غير مسددة'}
                        </span>
                      )}

                      {po.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => receivePurchaseOrder(po.id)}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-1.5 rounded-xl shadow-lg cursor-pointer"
                        >
                          استلام البضاعة وتحديث المخزون
                        </button>
                      )}

                      {po.status === 'received' && poRemaining > 0.01 && (
                        <button
                          type="button"
                          onClick={() =>
                            openPaymentModal({
                              supplierId: po.supplierId,
                              purchaseOrderId: po.id,
                              suggestedAmount: poRemaining,
                            })
                          }
                          className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-1.5 rounded-xl shadow-lg cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>سداد من الخزينة</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Items List */}
                  <div className="bg-slate-900/80 p-3 rounded-2xl border border-slate-800 text-xs space-y-2">
                    <div className="font-bold text-slate-400 border-b border-slate-800 pb-1">الأصناف المشتراة:</div>
                    {po.items.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between text-slate-200">
                        <span>
                          {item.partName} (<span className="tabular-nums">{item.quantity}</span> قطعة)
                        </span>
                        <span className="font-bold text-emerald-400 tabular-nums">
                          {item.totalCost.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    {po.status === 'received' ? (
                      <div className="flex flex-wrap items-center gap-4 text-slate-300">
                        <span>
                          المدفوع المباشر على الفاتورة:{' '}
                          <strong className="text-emerald-400 tabular-nums">
                            {paidOnPo.toLocaleString('ar-EG')} {settings.currency}
                          </strong>
                        </span>
                        <span>
                          المتبقي:{' '}
                          <strong className={`tabular-nums ${poRemaining > 0.01 ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {poRemaining.toLocaleString('ar-EG')} {settings.currency}
                          </strong>
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-500">يستحق السداد بعد الاستلام الفعلي للبضاعة</span>
                    )}

                    <div className="font-extrabold text-sm text-white">
                      إجمالي أمر الشراء:{' '}
                      <span className="text-orange-400 tabular-nums">
                        {po.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: Suppliers Directory & Debt Accounts */}
      {activeTab === 'suppliers' && (
        filteredSuppliers.length === 0 ? (
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
            لا يوجد موردون مطابقون للبحث الحالي.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSuppliers.map((sup) => {
              const bal = supplierBalanceMap.get(sup.id) || {
                receivedTotal: 0,
                pendingTotal: 0,
                paidTotal: 0,
                balanceDue: 0,
                receivedCount: 0,
              };

              return (
                <div key={sup.id} className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                      <div>
                        <h3 className="font-extrabold text-white text-sm">{sup.name}</h3>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {sup.totalOrders} طلب شراء ({bal.receivedCount} مستلم)
                        </span>
                      </div>
                      {currentRole === 'owner' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSupplierClick(sup.id, sup.name)}
                          title="حذف المورد"
                          aria-label="حذف المورد"
                          className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="space-y-1 text-xs text-slate-300">
                      <p className="flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-slate-500" /> <span dir="ltr">{sup.phone}</span>
                      </p>
                      {sup.email && (
                        <p className="flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-slate-500" /> {sup.email}
                        </p>
                      )}
                      {sup.address && (
                        <p className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-500" /> {sup.address}
                        </p>
                      )}
                    </div>

                    {/* Supplier Ledger Summary */}
                    <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between text-slate-400">
                        <span>إجمالي المشتريات المستلمة:</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {bal.receivedTotal.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-400">
                        <span>إجمالي المدفوعات:</span>
                        <span className="font-bold text-emerald-400 tabular-nums">
                          {bal.paidTotal.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-800">
                        <span className="font-bold text-slate-300">الرصيد المتبقي (المديونية):</span>
                        <span
                          className={`font-extrabold tabular-nums ${
                            bal.balanceDue > 0.01
                              ? 'text-rose-400'
                              : bal.balanceDue < -0.01
                                ? 'text-sky-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {bal.balanceDue.toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setStatementSupplierId(sup.id)}
                      className="flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs py-2 rounded-xl cursor-pointer transition-colors"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-orange-400" />
                      <span>كشف الحساب</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openPaymentModal({
                          supplierId: sup.id,
                          suggestedAmount: Math.max(0, bal.balanceDue),
                        })
                      }
                      className="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2 rounded-xl cursor-pointer transition-colors"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>سداد دفعة</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* TAB 3: Supplier Payments History */}
      {activeTab === 'payments' && (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl overflow-hidden">
          {filteredPayments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              لا توجد دفعات مسجلة للموردين حتى الآن.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-900/90 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4 font-bold">رقم السند</th>
                    <th className="py-3.5 px-4 font-bold">التاريخ</th>
                    <th className="py-3.5 px-4 font-bold">المورد</th>
                    <th className="py-3.5 px-4 font-bold">أمر الشراء</th>
                    <th className="py-3.5 px-4 font-bold">الطريقة / الخزينة</th>
                    <th className="py-3.5 px-4 font-bold">المبلغ المدفوع</th>
                    <th className="py-3.5 px-4 font-bold">ملاحظات / القائم بالسداد</th>
                    {currentRole === 'owner' && <th className="py-3.5 px-4 font-bold text-center">إجراء</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredPayments.map((sp) => (
                    <tr key={sp.id} className="hover:bg-slate-900/50">
                      <td className="py-3 px-4 font-mono font-bold text-orange-400">{sp.id}</td>
                      <td className="py-3 px-4 text-slate-300 tabular-nums">{sp.paymentDate}</td>
                      <td className="py-3 px-4 font-bold text-white">{sp.supplierName}</td>
                      <td className="py-3 px-4 font-mono text-slate-300">
                        {sp.purchaseOrderId || <span className="text-slate-500">دفعة عامة</span>}
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        <div>{paymentMethodLabel(sp.paymentMethod)}</div>
                        <div className="text-[10px] text-slate-400">{sp.cashBox}</div>
                      </td>
                      <td className="py-3 px-4 font-extrabold text-emerald-400 tabular-nums">
                        {sp.amount.toLocaleString('ar-EG')} {settings.currency}
                      </td>
                      <td className="py-3 px-4 text-slate-400">
                        <div>{sp.notes || '-'}</div>
                        <div className="text-[10px] text-slate-500">بواسطة: {sp.paidBy}</div>
                      </td>
                      {currentRole === 'owner' && (
                        <td className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteSupplierPaymentClick(sp.id, sp.supplierName, sp.amount, sp.cashBox)}
                            title="إلغاء السند ورد المبلغ للخزينة"
                            aria-label="إلغاء السند ورد المبلغ للخزينة"
                            className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Supplier Payment Modal */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-white text-sm">سداد دفعة لمورد من الخزينة</h3>
                  <p className="text-[11px] text-slate-400">يتم خصم المبلغ تلقائياً من الخزينة وتحديث مديونية المورد</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPaymentModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitSupplierPayment} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-300 mb-1.5">المورد *</label>
                <select
                  value={paySupplierId}
                  onChange={(e) => {
                    const nextSupId = e.target.value;
                    setPaySupplierId(nextSupId);
                    setPayPoId('');
                    const nextDue = Math.max(0, supplierBalanceMap.get(nextSupId)?.balanceDue || 0);
                    setPayAmount(nextDue > 0 ? String(nextDue) : '');
                  }}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:border-emerald-500 focus:outline-none"
                >
                  {suppliers.map((s) => {
                    const due = supplierBalanceMap.get(s.id)?.balanceDue || 0;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name} (المديونية: {due.toLocaleString('ar-EG')} {settings.currency})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">ربط بفاتورة / أمر شراء مستلم (اختياري)</label>
                <select
                  value={payPoId}
                  onChange={(e) => {
                    const nextPoId = e.target.value;
                    setPayPoId(nextPoId);
                    if (nextPoId) {
                      const poMatch = selectedSupplierReceivablePOs.find((p) => p.id === nextPoId);
                      if (poMatch) setPayAmount(String(poMatch.remaining));
                    } else {
                      const due = Math.max(0, supplierBalanceMap.get(paySupplierId)?.balanceDue || 0);
                      setPayAmount(due > 0 ? String(due) : '');
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">دفعة عامة على حساب المورد</option>
                  {selectedSupplierReceivablePOs.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.id} — المتبقي: {po.remaining.toLocaleString('ar-EG')} {settings.currency} (من{' '}
                      {po.totalAmount.toLocaleString('ar-EG')})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-bold text-slate-300">المبلغ المدفوع ({settings.currency}) *</label>
                    {activeSupplierDue > 0 && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(roundMoney(activeSupplierDue / 2)))}
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(activeSupplierDue))}
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                        >
                          كامل المتبقي
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white font-extrabold tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-300 mb-1.5">تاريخ السداد</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">طريقة السداد</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: 'cash' as const, label: 'نقدي', Icon: Banknote },
                    { key: 'card' as const, label: 'بطاقة / شبكة', Icon: CreditCard },
                    { key: 'transfer' as const, label: 'تحويل بنكي', Icon: Building2 },
                  ].map(({ key, label, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPayMethod(key)}
                      className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl border font-bold cursor-pointer transition-all ${
                        payMethod === key
                          ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">السداد من خزينة *</label>
                <select
                  value={payCashBox}
                  onChange={(e) => setPayCashBox(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:border-emerald-500 focus:outline-none"
                >
                  {cashBoxes.map((cb) => (
                    <option key={cb.id} value={cb.name}>
                      {cb.name} — الرصيد: {cb.balance.toLocaleString('ar-EG')} {settings.currency}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1.5">ملاحظات السند (اختياري)</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="رقم التحويل البنكي أو رقم إيصال المورد..."
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {payError && (
                <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 px-3.5 py-2.5 rounded-xl font-bold">
                  {payError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsPaymentModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPayment}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold cursor-pointer shadow-lg shadow-emerald-600/20"
                >
                  {isSubmittingPayment ? 'جاري التسجيل...' : 'تأكيد السداد والخصم من الخزينة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Account Statement Drawer / Modal */}
      {statementSupplier && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 border-b border-slate-800 bg-slate-900/70">
              <div>
                <h3 className="font-extrabold text-white text-base flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-orange-400" />
                  <span>كشف حساب المورد: {statementSupplier.name}</span>
                </h3>
                <p className="text-xs text-slate-400">
                  هاتف: <span dir="ltr">{statementSupplier.phone}</span>
                  {statementSupplier.address ? ` · ${statementSupplier.address}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportStatementCsv}
                  className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3 py-2 rounded-xl cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-sky-400" />
                  <span>تصدير CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const bal = supplierBalanceMap.get(statementSupplier.id)?.balanceDue || 0;
                    setStatementSupplierId(null);
                    openPaymentModal({
                      supplierId: statementSupplier.id,
                      suggestedAmount: Math.max(0, bal),
                    });
                  }}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-2 rounded-xl cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>سداد دفعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStatementSupplierId(null)}
                  aria-label="إغلاق النافذة"
                  className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Balance strip */}
            {(() => {
              const bal = supplierBalanceMap.get(statementSupplier.id) || {
                receivedTotal: 0,
                pendingTotal: 0,
                paidTotal: 0,
                balanceDue: 0,
                receivedCount: 0,
              };
              return (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 bg-slate-900/40 border-b border-slate-800 text-xs">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
                    <span className="text-slate-400 block mb-1">إجمالي المشتريات المستلمة</span>
                    <span className="text-base font-extrabold text-white tabular-nums">
                      {bal.receivedTotal.toLocaleString('ar-EG')} {settings.currency}
                    </span>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
                    <span className="text-slate-400 block mb-1">إجمالي المسدد للمورد</span>
                    <span className="text-base font-extrabold text-emerald-400 tabular-nums">
                      {bal.paidTotal.toLocaleString('ar-EG')} {settings.currency}
                    </span>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
                    <span className="text-slate-400 block mb-1">الرصيد المتبقي الحالي</span>
                    <span
                      className={`text-base font-extrabold tabular-nums ${
                        bal.balanceDue > 0.01 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {bal.balanceDue.toLocaleString('ar-EG')} {settings.currency}
                    </span>
                  </div>
                </div>
              );
            })()}

            <div className="flex-1 overflow-y-auto p-4">
              {statementLedger.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  لا توجد فواتير شراء مستلمة أو دفعات مسجلة لهذا المورد حتى الآن.
                </div>
              ) : (
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-900 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-3 font-bold">التاريخ</th>
                      <th className="py-3 px-3 font-bold">الحركة والبيان</th>
                      <th className="py-3 px-3 font-bold">مدين (للمورد)</th>
                      <th className="py-3 px-3 font-bold">دائن (مسدد)</th>
                      <th className="py-3 px-3 font-bold">الرصيد التراكمي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {statementLedger.map((row) => (
                      <tr key={`${row.kind}-${row.id}`} className="hover:bg-slate-900/50">
                        <td className="py-3 px-3 text-slate-300 tabular-nums whitespace-nowrap">{row.date}</td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5 font-bold text-white">
                            {row.kind === 'po' ? (
                              <ArrowUpRight className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            ) : (
                              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            )}
                            <span>{row.title}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 pr-5">{row.subtitle}</div>
                        </td>
                        <td className="py-3 px-3 font-bold text-rose-400 tabular-nums whitespace-nowrap">
                          {row.debit > 0 ? `+${row.debit.toLocaleString('ar-EG')} ${settings.currency}` : '-'}
                        </td>
                        <td className="py-3 px-3 font-bold text-emerald-400 tabular-nums whitespace-nowrap">
                          {row.credit > 0 ? `-${row.credit.toLocaleString('ar-EG')} ${settings.currency}` : '-'}
                        </td>
                        <td
                          className={`py-3 px-3 font-extrabold tabular-nums whitespace-nowrap ${
                            row.runningBalance > 0.01 ? 'text-amber-300' : 'text-emerald-400'
                          }`}
                        >
                          {row.runningBalance.toLocaleString('ar-EG')} {settings.currency}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmModal
        isOpen={confirmConfig.isOpen}
        onClose={() => setConfirmConfig((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmConfig.onConfirm}
        title={confirmConfig.title}
        message={confirmConfig.message}
        variant={confirmConfig.variant}
      />

      {toastMsg && (
        <div className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white font-bold text-xs px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2 border border-emerald-500/40">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Floating Action Button (Mobile) */}
      <button
        type="button"
        onClick={activeTab === 'suppliers' ? onOpenNewSupplier : onOpenNewPO}
        className="fixed bottom-20 left-6 z-40 bg-gradient-to-r from-orange-500 to-amber-500 text-white p-4 rounded-full shadow-lg shadow-orange-500/30 flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95 transition-all"
        title={activeTab === 'suppliers' ? 'إضافة مورد جديد' : 'إنشاء أمر شراء'}
        aria-label={activeTab === 'suppliers' ? 'إضافة مورد جديد' : 'إنشاء أمر شراء'}
      >
        <Plus className="w-6 h-6" />
      </button>
    </div>
  );
};
