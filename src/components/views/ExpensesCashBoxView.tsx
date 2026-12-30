import React, { useEffect, useMemo, useState } from 'react';
import {
  Wallet,
  Plus,
  Search,
  Trash2,
  ArrowLeftRight,
  ClipboardCheck,
  Download,
  Printer,
  CheckCircle2,
  X,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { ShiftClosure } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { buildSafeCsv } from '../../utils/urlSecurity';
import { buildShiftClosureDocumentHtml, printStandaloneHtml } from '../../utils/printDocument';
import { getCairoDateString } from '../../utils/dateTime';

interface ExpensesCashBoxViewProps {
  onOpenNewExpense: () => void;
}

type LedgerTab = 'expenses' | 'transfers' | 'shifts';

const triggerCsvDownload = (csvContent: string, fileName: string) => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const ExpensesCashBoxView: React.FC<ExpensesCashBoxViewProps> = ({ onOpenNewExpense }) => {
  const {
    expenses,
    deleteExpense,
    cashBoxes,
    cashBoxTransfers,
    shiftClosures,
    payments,
    settings,
    transferBetweenCashBoxes,
    closeDailyShift,
  } = useWorkshop();

  const todayIso = useMemo(() => getCairoDateString(), []);

  const [activeLedgerTab, setActiveLedgerTab] = useState<LedgerTab>('expenses');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Transfer Modal State
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [fromBox, setFromBox] = useState<string>(cashBoxes[0]?.name || '');
  const [toBox, setToBox] = useState<string>(cashBoxes[1]?.name || '');
  const [transferAmount, setTransferAmount] = useState<string>('');
  const [transferDate, setTransferDate] = useState<string>(todayIso);
  const [transferNotes, setTransferNotes] = useState<string>('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [isTransferSaving, setIsTransferSaving] = useState(false);

  // Daily Shift Closeout Modal State
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [shiftBox, setShiftBox] = useState<string>(cashBoxes[0]?.name || '');
  const [shiftDate, setShiftDate] = useState<string>(todayIso);
  const [countedCash, setCountedCash] = useState<string>('');
  const [shiftNotes, setShiftNotes] = useState<string>('');
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [isShiftSaving, setIsShiftSaving] = useState(false);

  // Confirmation modal state
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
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
    if (cashBoxes.length > 0 && !cashBoxes.some((b) => b.name === fromBox)) {
      setFromBox(cashBoxes[0].name);
    }
    if (cashBoxes.length > 1 && (!toBox || toBox === fromBox || !cashBoxes.some((b) => b.name === toBox))) {
      const alt = cashBoxes.find((b) => b.name !== (fromBox || cashBoxes[0].name));
      if (alt) setToBox(alt.name);
    }
    if (cashBoxes.length > 0 && !cashBoxes.some((b) => b.name === shiftBox)) {
      setShiftBox(cashBoxes[0].name);
    }
  }, [cashBoxes, fromBox, toBox, shiftBox]);

  const handleDeleteExpenseClick = (expId: string, desc: string, amount: number) => {
    setConfirmConfig({
      isOpen: true,
      title: `حذف المصروف: ${expId}`,
      message: `هل أنت متأكد من حذف سجل المصروفات (${desc}) بقيمة (${amount} ${settings.currency})؟`,
      onConfirm: () => deleteExpense(expId),
    });
  };

  // KPI calculations
  const totalAllExpenses = useMemo(() => expenses.reduce((sum, e) => sum + e.amount, 0), [expenses]);
  const totalCashBalance = useMemo(() => cashBoxes.reduce((sum, b) => sum + b.balance, 0), [cashBoxes]);

  const topCategory = useMemo(() => {
    const totals: Record<string, number> = {};
    expenses.forEach((e) => {
      totals[e.category] = (totals[e.category] || 0) + e.amount;
    });
    let best = 'لا توجد مصروفات';
    let bestAmt = 0;
    Object.entries(totals).forEach(([cat, amt]) => {
      if (amt > bestAmt) {
        bestAmt = amt;
        best = cat;
      }
    });
    return best;
  }, [expenses]);

  const categoryBadges: Record<string, string> = {
    'إيجار': 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    'قطع غيار': 'bg-red-500/15 text-red-400 border-red-500/30',
    'رواتب': 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    'فواتير خدمات': 'bg-blue-500/15 text-blue-400 border-blue-500/30',
    'صيانة دورية': 'bg-purple-500/15 text-purple-400 border-purple-500/30',
    'نثريات': 'bg-slate-700 text-slate-300 border-slate-600',
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredExpenses = useMemo(
    () =>
      expenses.filter((e) => {
        const matchesCategory = selectedCategory === 'all' || e.category === selectedCategory;
        const matchesSearch =
          !normalizedQuery ||
          e.description.toLowerCase().includes(normalizedQuery) ||
          e.id.toLowerCase().includes(normalizedQuery) ||
          e.cashBox.toLowerCase().includes(normalizedQuery);
        const matchesFrom = !dateFrom || e.expenseDate >= dateFrom;
        const matchesTo = !dateTo || e.expenseDate <= dateTo;
        return matchesCategory && matchesSearch && matchesFrom && matchesTo;
      }),
    [expenses, selectedCategory, normalizedQuery, dateFrom, dateTo],
  );

  const handleExportExpensesCsv = () => {
    if (filteredExpenses.length === 0) {
      showToast('لا توجد مصروفات مطابقة للتصدير.');
      return;
    }
    const headers = ['رقم العملية', 'التاريخ', 'الفئة', 'الوصف', `القيمة (${settings.currency})`, 'الخزينة', 'بواسطة'];
    const rows = filteredExpenses.map((e) => [
      e.id,
      e.expenseDate,
      e.category,
      e.description,
      e.amount,
      e.cashBox,
      e.paidBy || '',
    ]);
    const dateTag = getCairoDateString();
    triggerCsvDownload(buildSafeCsv(headers, rows), `expenses-${dateTag}.csv`);
    showToast(`تم تصدير سجل المصروفات (${filteredExpenses.length} عملية) بنجاح.`);
  };

  // Transfer Modal Logic
  const selectedFromBoxObj = cashBoxes.find((b) => b.name === fromBox) || null;
  const openTransferModal = () => {
    const first = cashBoxes[0]?.name || '';
    const second = cashBoxes.find((b) => b.name !== first)?.name || '';
    setFromBox(first);
    setToBox(second);
    setTransferAmount('');
    setTransferDate(todayIso);
    setTransferNotes('');
    setTransferError(null);
    setIsTransferOpen(true);
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(transferAmount);
    if (!fromBox || !toBox) {
      setTransferError('اختر الخزينة المحوّل منها وإليها.');
      return;
    }
    if (fromBox === toBox) {
      setTransferError('لا يمكن التحويل إلى نفس الخزينة.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setTransferError('أدخل مبلغ تحويل صحيح أكبر من صفر.');
      return;
    }
    if (selectedFromBoxObj && amt > selectedFromBoxObj.balance + 0.001) {
      setTransferError(`رصيد (${fromBox}) الحالي (${selectedFromBoxObj.balance.toLocaleString('ar-EG')} ${settings.currency}) لا يكفي.`);
      return;
    }

    setTransferError(null);
    setIsTransferSaving(true);
    const ok = await transferBetweenCashBoxes(fromBox, toBox, amt, transferDate, transferNotes);
    setIsTransferSaving(false);

    if (ok) {
      setIsTransferOpen(false);
      setActiveLedgerTab('transfers');
      showToast(`تم تحويل ${amt.toLocaleString('ar-EG')} ${settings.currency} من (${fromBox}) إلى (${toBox}).`);
    }
  };

  // Daily Shift Closeout Logic
  const selectedShiftBoxObj = cashBoxes.find((b) => b.name === shiftBox) || null;
  const shiftPreviewStats = useMemo(() => {
    const boxPayments = payments.filter((p) => p.cashBox === shiftBox && p.paymentDate === shiftDate);
    const cashCollected = boxPayments
      .filter((p) => p.paymentMethod === 'cash')
      .reduce((s, p) => s + p.amount, 0);
    const cardCollected = boxPayments
      .filter((p) => p.paymentMethod === 'card')
      .reduce((s, p) => s + p.amount, 0);
    const transferCollected = boxPayments
      .filter((p) => p.paymentMethod === 'transfer')
      .reduce((s, p) => s + p.amount, 0);
    const dayExpenses = expenses
      .filter((e) => e.cashBox === shiftBox && e.expenseDate === shiftDate)
      .reduce((s, e) => s + e.amount, 0);
    const transfersIn = cashBoxTransfers
      .filter((t) => t.toCashBox === shiftBox && t.transferDate === shiftDate)
      .reduce((s, t) => s + t.amount, 0);
    const transfersOut = cashBoxTransfers
      .filter((t) => t.fromCashBox === shiftBox && t.transferDate === shiftDate)
      .reduce((s, t) => s + t.amount, 0);
    const expectedBalance = selectedShiftBoxObj ? selectedShiftBoxObj.balance : 0;
    const countedNum = countedCash.trim() === '' ? NaN : Number(countedCash);
    const difference = Number.isFinite(countedNum) ? Math.round((countedNum - expectedBalance) * 100) / 100 : null;

    return {
      cashCollected,
      cardCollected,
      transferCollected,
      dayExpenses,
      transfersIn,
      transfersOut,
      expectedBalance,
      difference,
    };
  }, [payments, expenses, cashBoxTransfers, shiftBox, shiftDate, selectedShiftBoxObj, countedCash]);

  const openShiftModal = () => {
    const defaultBox = cashBoxes[0]?.name || '';
    const boxObj = cashBoxes.find((b) => b.name === defaultBox);
    setShiftBox(defaultBox);
    setShiftDate(todayIso);
    setCountedCash(boxObj ? String(boxObj.balance) : '');
    setShiftNotes('');
    setShiftError(null);
    setIsShiftModalOpen(true);
  };

  const handleShiftBoxChange = (nextBoxName: string) => {
    setShiftBox(nextBoxName);
    const boxObj = cashBoxes.find((b) => b.name === nextBoxName);
    if (boxObj) {
      setCountedCash(String(boxObj.balance));
    }
  };

  const handleShiftCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const countedNum = Number(countedCash);
    if (!shiftBox) {
      setShiftError('اختر الخزينة المراد تقفيلها.');
      return;
    }
    if (!Number.isFinite(countedNum) || countedNum < 0) {
      setShiftError('أدخل الرصيد الفعلي المعدود بشكل صحيح.');
      return;
    }

    setShiftError(null);
    setIsShiftSaving(true);
    const created = await closeDailyShift(shiftBox, shiftDate, countedNum, shiftNotes);
    setIsShiftSaving(false);

    if (created) {
      setIsShiftModalOpen(false);
      setActiveLedgerTab('shifts');
      showToast(`تم اعتماد تقفيل وردية (${shiftBox}) بتاريخ ${shiftDate}.`);
    }
  };

  const handlePrintShiftReport = async (closure: ShiftClosure) => {
    const html = buildShiftClosureDocumentHtml(closure, settings);
    const res = await printStandaloneHtml(html, `تقفيل وردية ${closure.id}`);
    if (!res.ok && res.error) {
      showToast(res.error);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Wallet className="w-5 h-5 text-orange-400" /> الخزائن والمصروفات وتقفيل الورديات
          </h2>
          <p className="text-xs text-slate-400">
            متابعة أرصدة الخزائن، التحويلات الداخلية، المصروفات التشغيلية، ومحاضر التقفيل اليومي
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openShiftModal}
            disabled={cashBoxes.length === 0}
            className="flex items-center gap-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 text-emerald-300 border border-emerald-500/40 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>تقفيل الوردية اليومية</span>
          </button>

          <button
            type="button"
            onClick={openTransferModal}
            disabled={cashBoxes.length < 2}
            className="flex items-center gap-1.5 bg-blue-600/20 hover:bg-blue-600/30 disabled:opacity-40 text-blue-300 border border-blue-500/40 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>تحويل بين الخزائن</span>
          </button>

          <button
            type="button"
            onClick={onOpenNewExpense}
            className="flex items-center justify-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل مصروف جديد</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5">
          <span className="text-xs font-bold text-slate-400 block mb-2">إجمالي السيولة بالخزائن</span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-400 tabular-nums">
              {totalCashBalance.toLocaleString('ar-EG')}
            </span>
            <span className="text-xs text-slate-400 font-bold">{settings.currency}</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5">
          <span className="text-xs font-bold text-slate-400 block mb-2">إجمالي المصروفات المسجلة</span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-white tabular-nums">
              {totalAllExpenses.toLocaleString('ar-EG')}
            </span>
            <span className="text-xs text-slate-400 font-bold">{settings.currency}</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5">
          <span className="text-xs font-bold text-slate-400 block mb-2">أعلى فئة مصروفات</span>
          <div className="text-xl font-extrabold text-orange-400">{topCategory}</div>
        </div>
      </div>

      {/* Cash Box Balances Ledger */}
      <div className="bg-[#0F172A] border border-slate-800 p-4 rounded-3xl">
        <h4 className="text-xs font-bold text-slate-400 mb-3">أرصدة الخزائن النقدية الحالية</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {cashBoxes.map((cb) => (
            <div
              key={cb.id}
              className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 flex items-center justify-between text-xs"
            >
              <span className="font-bold text-slate-200">{cb.name}</span>
              <span className="font-extrabold text-emerald-400 tabular-nums">
                {cb.balance.toLocaleString('ar-EG')} {settings.currency}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Ledger Segmented Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[#0F172A] p-1.5 rounded-2xl border border-slate-800 w-fit">
        <button
          type="button"
          onClick={() => setActiveLedgerTab('expenses')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
            activeLedgerTab === 'expenses' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          سجل المصروفات ({expenses.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveLedgerTab('transfers')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
            activeLedgerTab === 'transfers' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          التحويلات بين الخزائن ({cashBoxTransfers.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveLedgerTab('shifts')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
            activeLedgerTab === 'shifts' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          سجل تقفيل الورديات ({shiftClosures.length})
        </button>
      </div>

      {/* Tab 1: Expenses */}
      {activeLedgerTab === 'expenses' && (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white"
              >
                <option value="all">كل الفئات</option>
                <option value="إيجار">إيجار</option>
                <option value="قطع غيار">قطع غيار</option>
                <option value="رواتب">رواتب</option>
                <option value="فواتير خدمات">فواتير خدمات</option>
                <option value="صيانة دورية">صيانة دورية</option>
                <option value="نثريات">نثريات</option>
              </select>

              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>من</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                />
                <span>إلى</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                />
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                    }}
                    className="text-[11px] text-orange-400 hover:underline px-1.5 cursor-pointer"
                  >
                    مسح
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 w-full lg:w-auto">
              <div className="relative flex-1 lg:w-64">
                <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث بوصف المصروف أو الرقم..."
                  className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleExportExpensesCsv}
                className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span>تصدير CSV</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                  <th className="py-3 px-3">رقم العملية</th>
                  <th className="py-3 px-3">التاريخ</th>
                  <th className="py-3 px-3">الفئة</th>
                  <th className="py-3 px-3">الوصف</th>
                  <th className="py-3 px-3">القيمة</th>
                  <th className="py-3 px-3">الخزينة</th>
                  <th className="py-3 px-3 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      لا توجد مصروفات مطابقة للفلاتر الحالية
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 px-3 font-mono text-slate-400">{exp.id}</td>
                      <td className="py-3.5 px-3 text-slate-300 tabular-nums">{exp.expenseDate}</td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                            categoryBadges[exp.category] || 'bg-slate-800 text-slate-300 border-slate-700'
                          }`}
                        >
                          {exp.category}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 font-bold text-slate-200">{exp.description}</td>
                      <td className="py-3.5 px-3 font-extrabold text-red-400 tabular-nums">
                        {exp.amount.toLocaleString('ar-EG')} {settings.currency}
                      </td>
                      <td className="py-3.5 px-3 text-slate-400">{exp.cashBox}</td>
                      <td className="py-3.5 px-3 text-left">
                        <button
                          type="button"
                          onClick={() => handleDeleteExpenseClick(exp.id, exp.description, exp.amount)}
                          title="حذف المصروف"
                          aria-label="حذف المصروف"
                          className="p-1 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Cash Box Transfers */}
      {activeLedgerTab === 'transfers' && (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-blue-400" /> سجل التحويلات بين الخزائن
            </h3>
            <button
              type="button"
              onClick={openTransferModal}
              disabled={cashBoxes.length < 2}
              className="text-xs font-bold text-blue-300 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 px-3 py-1.5 rounded-xl cursor-pointer disabled:opacity-40"
            >
              + تحويل جديد
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                  <th className="py-3 px-3">رقم التحويل</th>
                  <th className="py-3 px-3">التاريخ</th>
                  <th className="py-3 px-3">من خزينة</th>
                  <th className="py-3 px-3">إلى خزينة</th>
                  <th className="py-3 px-3">المبلغ</th>
                  <th className="py-3 px-3">المسؤول</th>
                  <th className="py-3 px-3">ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {cashBoxTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      لا توجد تحويلات مسجلة بين الخزائن حتى الآن
                    </td>
                  </tr>
                ) : (
                  cashBoxTransfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 px-3 font-mono text-slate-400">{tr.id}</td>
                      <td className="py-3.5 px-3 text-slate-300 tabular-nums">{tr.transferDate}</td>
                      <td className="py-3.5 px-3 font-bold text-amber-300">{tr.fromCashBox}</td>
                      <td className="py-3.5 px-3 font-bold text-emerald-300">{tr.toCashBox}</td>
                      <td className="py-3.5 px-3 font-extrabold text-white tabular-nums">
                        {tr.amount.toLocaleString('ar-EG')} {settings.currency}
                      </td>
                      <td className="py-3.5 px-3 text-slate-300">{tr.createdBy}</td>
                      <td className="py-3.5 px-3 text-slate-400">{tr.notes || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Shift Closures */}
      {activeLedgerTab === 'shifts' && (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-emerald-400" /> سجل محاضر تقفيل الورديات اليومية
            </h3>
            <button
              type="button"
              onClick={openShiftModal}
              disabled={cashBoxes.length === 0}
              className="text-xs font-bold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 px-3 py-1.5 rounded-xl cursor-pointer disabled:opacity-40"
            >
              + تقفيل وردية الآن
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                  <th className="py-3 px-3">رقم المحضر</th>
                  <th className="py-3 px-3">التاريخ</th>
                  <th className="py-3 px-3">الخزينة</th>
                  <th className="py-3 px-3">التحصيلات (نقدي / شبكة / تحويل)</th>
                  <th className="py-3 px-3">المصروفات</th>
                  <th className="py-3 px-3">المتوقع</th>
                  <th className="py-3 px-3">الفعلي</th>
                  <th className="py-3 px-3">المطابقة</th>
                  <th className="py-3 px-3">المسؤول</th>
                  <th className="py-3 px-3 text-left">طباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {shiftClosures.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-500">
                      لا توجد محاضر تقفيل ورديات مسجلة بعد
                    </td>
                  </tr>
                ) : (
                  shiftClosures.map((sc) => {
                    const isMatched = Math.abs(sc.difference) < 0.01;
                    const isSurplus = sc.difference > 0;
                    return (
                      <tr key={sc.id} className="hover:bg-slate-800/40 transition-colors">
                        <td className="py-3.5 px-3 font-mono text-slate-400">{sc.id}</td>
                        <td className="py-3.5 px-3 text-slate-300 tabular-nums">{sc.shiftDate}</td>
                        <td className="py-3.5 px-3 font-bold text-white">{sc.cashBox}</td>
                        <td className="py-3.5 px-3 text-slate-300 tabular-nums">
                          {sc.cashCollected.toLocaleString('ar-EG')} / {sc.cardCollected.toLocaleString('ar-EG')} /{' '}
                          {sc.transferCollected.toLocaleString('ar-EG')}
                        </td>
                        <td className="py-3.5 px-3 text-red-400 font-bold tabular-nums">
                          {sc.expensesTotal.toLocaleString('ar-EG')}
                        </td>
                        <td className="py-3.5 px-3 text-slate-200 font-bold tabular-nums">
                          {sc.expectedBalance.toLocaleString('ar-EG')}
                        </td>
                        <td className="py-3.5 px-3 text-emerald-300 font-extrabold tabular-nums">
                          {sc.countedBalance.toLocaleString('ar-EG')}
                        </td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border tabular-nums ${
                              isMatched
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : isSurplus
                                  ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                  : 'bg-red-500/15 text-red-300 border-red-500/30'
                            }`}
                          >
                            {isMatched
                              ? 'مطابق'
                              : isSurplus
                                ? `زيادة +${sc.difference.toLocaleString('ar-EG')}`
                                : `عجز ${sc.difference.toLocaleString('ar-EG')}`}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-slate-300">{sc.closedBy}</td>
                        <td className="py-3.5 px-3 text-left">
                          <button
                            type="button"
                            onClick={() => void handlePrintShiftReport(sc)}
                            title="طباعة محضر التقفيل A4"
                            aria-label="طباعة محضر التقفيل A4"
                            className="p-1.5 text-slate-400 hover:text-orange-400 hover:bg-orange-500/10 rounded-lg transition-colors cursor-pointer"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal 1: Transfer Between Cash Boxes */}
      {isTransferOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ArrowLeftRight className="w-5 h-5 text-blue-400" /> تحويل رصيد بين الخزائن
              </h3>
              <button
                type="button"
                onClick={() => setIsTransferOpen(false)}
                aria-label="إغلاق النافذة"
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {transferError && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{transferError}</span>
              </div>
            )}

            <form onSubmit={handleTransferSubmit} className="space-y-3.5">
              <div>
                <label className="block text-slate-400 font-bold mb-1">من خزينة</label>
                <select
                  value={fromBox}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    setFromBox(nextFrom);
                    if (toBox === nextFrom) {
                      const alt = cashBoxes.find((b) => b.name !== nextFrom);
                      if (alt) setToBox(alt.name);
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  {cashBoxes.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name} ({b.balance.toLocaleString('ar-EG')} {settings.currency})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 font-bold mb-1">إلى خزينة</label>
                <select
                  value={toBox}
                  onChange={(e) => setToBox(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  {cashBoxes
                    .filter((b) => b.name !== fromBox)
                    .map((b) => (
                      <option key={b.id} value={b.name}>
                        {b.name} ({b.balance.toLocaleString('ar-EG')} {settings.currency})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-bold mb-1">المبلغ ({settings.currency})</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-extrabold tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-bold mb-1">تاريخ التحويل</label>
                  <input
                    type="date"
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-bold mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="مثلاً: ترحيل إيراد اليوم إلى الحساب البنكي..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsTransferOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isTransferSaving}
                  className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-extrabold px-5 py-2.5 rounded-xl cursor-pointer"
                >
                  {isTransferSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>تأكيد التحويل</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Daily Shift Closeout */}
      {isShiftModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl text-xs my-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-emerald-400" /> تقفيل الوردية اليومية
              </h3>
              <button
                type="button"
                onClick={() => setIsShiftModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {shiftError && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{shiftError}</span>
              </div>
            )}

            <form onSubmit={handleShiftCloseSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-bold mb-1">الخزينة</label>
                  <select
                    value={shiftBox}
                    onChange={(e) => handleShiftBoxChange(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                  >
                    {cashBoxes.map((b) => (
                      <option key={b.id} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 font-bold mb-1">تاريخ الوردية</label>
                  <input
                    type="date"
                    value={shiftDate}
                    onChange={(e) => setShiftDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                    required
                  />
                </div>
              </div>

              {/* Day Activity Summary */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                <div className="text-[11px] font-bold text-slate-400 border-b border-slate-800 pb-1.5">
                  ملخص حركة اليوم ({shiftDate}) - {shiftBox}
                </div>
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">تحصيل نقدي:</span>
                    <strong className="text-emerald-400 tabular-nums">
                      {shiftPreviewStats.cashCollected.toLocaleString('ar-EG')} {settings.currency}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">تحصيل بطاقة:</span>
                    <strong className="text-blue-400 tabular-nums">
                      {shiftPreviewStats.cardCollected.toLocaleString('ar-EG')} {settings.currency}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">تحويلات بنكية:</span>
                    <strong className="text-purple-400 tabular-nums">
                      {shiftPreviewStats.transferCollected.toLocaleString('ar-EG')} {settings.currency}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">مصروفات اليوم:</span>
                    <strong className="text-red-400 tabular-nums">
                      {shiftPreviewStats.dayExpenses.toLocaleString('ar-EG')} {settings.currency}
                    </strong>
                  </div>
                  {(shiftPreviewStats.transfersIn > 0 || shiftPreviewStats.transfersOut > 0) && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-400">تحويلات واردة:</span>
                        <strong className="text-emerald-300 tabular-nums">
                          +{shiftPreviewStats.transfersIn.toLocaleString('ar-EG')}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">تحويلات صادرة:</span>
                        <strong className="text-amber-300 tabular-nums">
                          -{shiftPreviewStats.transfersOut.toLocaleString('ar-EG')}
                        </strong>
                      </div>
                    </>
                  )}
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
                  <span className="font-bold text-slate-300">الرصيد الدفتري المتوقع بالخزينة:</span>
                  <span className="text-base font-extrabold text-white tabular-nums">
                    {shiftPreviewStats.expectedBalance.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  الجرد الفعلي المعدود في الدرج / الحساب ({settings.currency}) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  placeholder="أدخل المبلغ الفعلي بعد الجرد"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2.5 text-white font-extrabold text-sm tabular-nums"
                  required
                />
                {shiftPreviewStats.difference !== null && (
                  <div
                    className={`mt-2 px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between ${
                      Math.abs(shiftPreviewStats.difference) < 0.01
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : shiftPreviewStats.difference > 0
                          ? 'bg-blue-500/10 border-blue-500/30 text-blue-300'
                          : 'bg-red-500/10 border-red-500/30 text-red-300'
                    }`}
                  >
                    <span>حالة المطابقة:</span>
                    <span className="tabular-nums">
                      {Math.abs(shiftPreviewStats.difference) < 0.01
                        ? 'مطابق تماماً للرصيد الدفتري (0 فرق)'
                        : shiftPreviewStats.difference > 0
                          ? `زيادة بمقدار +${shiftPreviewStats.difference.toLocaleString('ar-EG')} ${settings.currency}`
                          : `عجز بمقدار ${shiftPreviewStats.difference.toLocaleString('ar-EG')} ${settings.currency}`}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-slate-400 font-bold mb-1">ملاحظات الوردية (اختياري)</label>
                <textarea
                  value={shiftNotes}
                  onChange={(e) => setShiftNotes(e.target.value)}
                  rows={2}
                  placeholder="أي ملاحظات على العجز/الزيادة أو العهدة المسلمة..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsShiftModalOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isShiftSaving}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold px-5 py-2.5 rounded-xl cursor-pointer"
                >
                  {isShiftSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>اعتماد وحفظ التقفيل</span>
                </button>
              </div>
            </form>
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
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white font-bold text-xs px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2 border border-emerald-500/40">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-slate-100">{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
