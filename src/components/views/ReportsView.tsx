import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  TrendingUp,
  Users,
  FileSpreadsheet,
  Wrench,
  Wallet,
  Calendar,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  PieChart as RechartsPie,
  Pie,
  Cell,
} from 'recharts';
import { buildSafeCsv } from '../../utils/urlSecurity';
import { useWorkshop } from '../../context/WorkshopContext';

type TimeRangeKey = 'day' | 'week' | 'month' | 'all' | 'custom';

function toIsoDate(value?: string | null): string {
  if (!value) return '';
  return value.substring(0, 10);
}

function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month) return monthKey;
  try {
    return new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric' }).format(
      new Date(year, month - 1, 1),
    );
  } catch {
    return monthKey;
  }
}

export const ReportsView: React.FC = () => {
  const { workOrders, parts, invoices, expenses, users, settings } = useWorkshop();

  const [timeRange, setTimeRange] = useState<TimeRangeKey>('month');
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().substring(0, 10);
  });
  const [customTo, setCustomTo] = useState<string>(() => new Date().toISOString().substring(0, 10));

  const dateBounds = useMemo(() => {
    const now = new Date();
    const today = now.toISOString().substring(0, 10);
    if (timeRange === 'day') {
      return { from: today, to: today };
    }
    if (timeRange === 'week') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      return { from: start.toISOString().substring(0, 10), to: today };
    }
    if (timeRange === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: start.toISOString().substring(0, 10), to: today };
    }
    if (timeRange === 'custom') {
      return { from: customFrom || '', to: customTo || '' };
    }
    return { from: '', to: '' };
  }, [timeRange, customFrom, customTo]);

  const inRange = (rawDate?: string | null) => {
    const d = toIsoDate(rawDate);
    if (!d) return timeRange === 'all';
    if (dateBounds.from && d < dateBounds.from) return false;
    if (dateBounds.to && d > dateBounds.to) return false;
    return true;
  };

  const filteredInvoices = useMemo(
    () => invoices.filter((i) => inRange(i.issueDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [invoices, dateBounds.from, dateBounds.to, timeRange],
  );

  const filteredExpenses = useMemo(
    () => expenses.filter((e) => inRange(e.expenseDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expenses, dateBounds.from, dateBounds.to, timeRange],
  );

  const filteredWorkOrders = useMemo(
    () => workOrders.filter((w) => inRange(w.checkInDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workOrders, dateBounds.from, dateBounds.to, timeRange],
  );

  // Dynamic KPIs for selected period
  const totalRevenue = filteredInvoices.reduce((sum, i) => sum + (i.paidAmount || 0), 0);
  const totalPendingAmount = filteredInvoices.reduce((sum, i) => sum + Math.max(0, i.remainingAmount || 0), 0);
  const totalExpenses = filteredExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const netProfit = totalRevenue - totalExpenses;
  const profitMargin = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;
  const paidInvoicesCount = filteredInvoices.filter((i) => i.status === 'paid').length;
  const avgInvoiceValue =
    filteredInvoices.length > 0 ? Math.round(totalRevenue / filteredInvoices.length) : 0;

  // Monthly breakdown across ALL records (always visible for quick comparison)
  const monthlySummary = useMemo(() => {
    const map: Record<
      string,
      { month: string; revenue: number; expenses: number; pending: number; invoiceCount: number; expenseCount: number }
    > = {};

    const ensure = (monthKey: string) => {
      if (!map[monthKey]) {
        map[monthKey] = {
          month: monthKey,
          revenue: 0,
          expenses: 0,
          pending: 0,
          invoiceCount: 0,
          expenseCount: 0,
        };
      }
      return map[monthKey];
    };

    invoices.forEach((inv) => {
      const m = toIsoDate(inv.issueDate).substring(0, 7);
      if (!m) return;
      const row = ensure(m);
      row.revenue += inv.paidAmount || 0;
      row.pending += Math.max(0, inv.remainingAmount || 0);
      row.invoiceCount += 1;
    });

    expenses.forEach((exp) => {
      const m = toIsoDate(exp.expenseDate).substring(0, 7);
      if (!m) return;
      const row = ensure(m);
      row.expenses += exp.amount || 0;
      row.expenseCount += 1;
    });

    return Object.values(map)
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((row) => ({
        ...row,
        netProfit: row.revenue - row.expenses,
        margin: row.revenue > 0 ? Math.round(((row.revenue - row.expenses) / row.revenue) * 100) : 0,
      }));
  }, [invoices, expenses]);

  // Expenses breakdown by category for the active filter period
  const expensesByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    filteredExpenses.forEach((exp) => {
      const key = exp.category || 'أخرى';
      map[key] = (map[key] || 0) + (exp.amount || 0);
    });
    return Object.entries(map)
      .map(([category, amount]) => ({
        category,
        amount,
        pct: totalExpenses > 0 ? Math.round((amount / totalExpenses) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [filteredExpenses, totalExpenses]);

  // Revenue vs Expenses chart data (groups by month for 'all', by YYYY-MM-DD otherwise)
  const chartData = useMemo(() => {
    if (timeRange === 'all') {
      if (monthlySummary.length === 0) {
        return [{ label: 'لا توجد بيانات', revenue: 0, expenses: 0 }];
      }
      return [...monthlySummary]
        .reverse()
        .map((row) => ({
          label: row.month,
          revenue: row.revenue,
          expenses: row.expenses,
        }));
    }

    if (filteredInvoices.length === 0 && filteredExpenses.length === 0) {
      return [{ label: 'لا توجد بيانات', revenue: 0, expenses: 0 }];
    }

    const daysMap: Record<string, { revenue: number; expenses: number }> = {};
    filteredInvoices.forEach((inv) => {
      const day = toIsoDate(inv.issueDate);
      if (!day) return;
      if (!daysMap[day]) daysMap[day] = { revenue: 0, expenses: 0 };
      daysMap[day].revenue += inv.paidAmount || 0;
    });
    filteredExpenses.forEach((exp) => {
      const day = toIsoDate(exp.expenseDate);
      if (!day) return;
      if (!daysMap[day]) daysMap[day] = { revenue: 0, expenses: 0 };
      daysMap[day].expenses += exp.amount || 0;
    });

    return Object.keys(daysMap)
      .sort()
      .map((day) => ({
        label: day.substring(5), // MM-DD
        revenue: daysMap[day].revenue,
        expenses: daysMap[day].expenses,
      }));
  }, [timeRange, monthlySummary, filteredInvoices, filteredExpenses]);

  // Donut Chart Data generated dynamically for selected period
  const serviceDistribution = useMemo(() => {
    if (filteredWorkOrders.length === 0) {
      return [{ name: 'لا توجد خدمات منفذة', value: 100, color: '#475569' }];
    }
    const categories: Record<string, number> = {
      'ميكانيكا وعفشة': 0,
      'كهرباء وكومبيوتر': 0,
      'تغيير زيت وصيانة': 0,
    };
    let totalServices = 0;
    filteredWorkOrders.forEach((w) => {
      w.services?.forEach((s) => {
        totalServices++;
        if (s.serviceName.includes('زيت') || s.serviceName.includes('صيانة') || s.serviceName.includes('فلتر')) {
          categories['تغيير زيت وصيانة']++;
        } else if (s.serviceName.includes('كهرباء') || s.serviceName.includes('فحص') || s.serviceName.includes('كمبيوتر')) {
          categories['كهرباء وكومبيوتر']++;
        } else {
          categories['ميكانيكا وعفشة']++;
        }
      });
    });

    if (totalServices === 0) {
      return [{ name: 'لا توجد خدمات منفذة', value: 100, color: '#475569' }];
    }

    const colors = ['#3B82F6', '#F97316', '#22C55E'];
    return Object.entries(categories)
      .filter(([, val]) => val > 0)
      .map(([name, val], idx) => ({
        name,
        value: Math.round((val / totalServices) * 100),
        color: colors[idx % colors.length],
      }));
  }, [filteredWorkOrders]);

  const downloadCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const csv = buildSafeCsv(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const exportInvoicesCsv = () => {
    const headers = [
      'رقم الفاتورة',
      'تاريخ الإصدار',
      'اسم العميل',
      'المركبة واللوحة',
      'الإجمالي الفرعي',
      'الخصم',
      'الإجمالي النهائي',
      'المدفوع',
      'المتبقي',
      'طريقة الدفع',
      'حالة السداد',
    ];
    const rows = filteredInvoices.map((inv) => [
      inv.id,
      inv.issueDate,
      inv.customerName,
      inv.vehicleName,
      inv.subtotal,
      inv.discount,
      inv.totalAmount,
      inv.paidAmount,
      inv.remainingAmount,
      inv.paymentMethod || 'نقدي',
      inv.status === 'paid' ? 'مدفوعة بالكامل' : inv.status === 'partial' ? 'مدفوعة جزئياً' : 'معلقة',
    ]);
    downloadCsv(`فواتير_ورشة_${new Date().toISOString().substring(0, 10)}.csv`, headers, rows);
  };

  const exportMonthlyCsv = () => {
    const headers = [
      'الشهر',
      'الإيرادات المحصلة',
      'إجمالي المصروفات',
      'صافي الربح',
      'هامش الربح %',
      'المبالغ المعلقة',
      'عدد الفواتير',
      'عدد المصروفات',
    ];
    const rows = monthlySummary.map((r) => [
      r.month,
      r.revenue,
      r.expenses,
      r.netProfit,
      r.margin,
      r.pending,
      r.invoiceCount,
      r.expenseCount,
    ]);
    downloadCsv(`ملخص_ربحية_شهري_${new Date().toISOString().substring(0, 10)}.csv`, headers, rows);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Export Buttons */}
      <div className="flex flex-col gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-orange-400" /> التقارير وصافي الربح الشهري
            </h2>
            <p className="text-xs text-slate-400">
              متابعة الإيرادات المحصلة، المصروفات، صافي الربح والمبالغ المعلقة حسب الفترة
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-2xl border border-slate-800 overflow-x-auto">
              {[
                { key: 'day', label: 'اليوم' },
                { key: 'week', label: '7 أيام' },
                { key: 'month', label: 'هذا الشهر' },
                { key: 'all', label: 'كل الشهور' },
                { key: 'custom', label: 'مخصص' },
              ].map((t) => (
                <button
                  key={t.key}
                  onClick={() => setTimeRange(t.key as TimeRangeKey)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    timeRange === t.key ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <button
              onClick={exportInvoicesCsv}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>تصدير الفواتير CSV</span>
            </button>
          </div>
        </div>

        {timeRange === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-800 text-xs">
            <span className="text-slate-400 font-bold flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-blue-400" /> الفترة المخصصة:
            </span>
            <label className="flex items-center gap-2 text-slate-300">
              <span>من</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-bold"
              />
            </label>
            <label className="flex items-center gap-2 text-slate-300">
              <span>إلى</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-bold"
              />
            </label>
          </div>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">صافي الربح (للفترة)</span>
          <div className={`text-2xl font-extrabold ${netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {netProfit >= 0 ? `+ ${netProfit.toLocaleString('ar-EG')}` : netProfit.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 font-bold mt-1 block">
            هامش الربح: <strong className={netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}>{profitMargin}%</strong>
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">الإيرادات المحصلة</span>
          <div className="text-2xl font-extrabold text-blue-400">
            {totalRevenue.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            {paidInvoicesCount} فاتورة مسددة / متوسط {avgInvoiceValue.toLocaleString('ar-EG')}
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">إجمالي المصروفات</span>
          <div className="text-2xl font-extrabold text-orange-400">
            {totalExpenses.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            {filteredExpenses.length} حركة مصروف مسجلة
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">مبالغ معلقة (غير محصلة)</span>
          <div className="text-2xl font-extrabold text-amber-300">
            {totalPendingAmount.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            من إجمالي {filteredInvoices.length} فاتورة بالفترة
          </span>
        </div>
      </div>

      {/* Monthly Net Profit & Expenses Summary Table */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-400" /> ملخص صافي الربح والمصروفات الشهري
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">مقارنة واضحة بين الإيرادات المحصلة والمصروفات لكل شهر</p>
          </div>
          <button
            type="button"
            onClick={exportMonthlyCsv}
            disabled={monthlySummary.length === 0}
            className="flex items-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 text-emerald-300 border border-emerald-500/30 font-bold text-xs px-3.5 py-2 rounded-xl cursor-pointer transition-all"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>تصدير الملخص الشهري CSV</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                <th className="py-2.5 px-3">الشهر</th>
                <th className="py-2.5 px-3">الإيرادات المحصلة</th>
                <th className="py-2.5 px-3">المصروفات</th>
                <th className="py-2.5 px-3">صافي الربح</th>
                <th className="py-2.5 px-3">هامش الربح</th>
                <th className="py-2.5 px-3">المعلق</th>
                <th className="py-2.5 px-3">عدد الفواتير</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {monthlySummary.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    لا توجد فواتير أو مصروفات مسجلة لعرض الملخص الشهري.
                  </td>
                </tr>
              ) : (
                monthlySummary.map((row) => (
                  <tr key={row.month} className="hover:bg-slate-800/30">
                    <td className="py-3 px-3 font-bold text-white whitespace-nowrap">
                      {formatMonthLabel(row.month)}
                    </td>
                    <td className="py-3 px-3 font-bold text-blue-400 whitespace-nowrap">
                      {row.revenue.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3 px-3 font-bold text-orange-400 whitespace-nowrap">
                      {row.expenses.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td
                      className={`py-3 px-3 font-extrabold whitespace-nowrap ${
                        row.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {row.netProfit >= 0
                        ? `+ ${row.netProfit.toLocaleString('ar-EG')}`
                        : row.netProfit.toLocaleString('ar-EG')}{' '}
                      {settings.currency}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          row.netProfit >= 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {row.margin}%
                      </span>
                    </td>
                    <td className="py-3 px-3 font-bold text-amber-300 whitespace-nowrap">
                      {row.pending.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3 px-3 text-slate-300">{row.invoiceCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Main Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Revenue vs Expenses Chart (2 Cols) */}
        <div className="lg:col-span-2 bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-blue-400" /> الإيرادات مقابل المصروفات
            </h3>
            <div className="flex items-center gap-4 text-xs font-bold">
              <span className="flex items-center gap-1.5 text-blue-400">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> الإيرادات
              </span>
              <span className="flex items-center gap-1.5 text-orange-400">
                <span className="w-2.5 h-2.5 rounded-full bg-orange-500" /> المصروفات
              </span>
            </div>
          </div>

          <div className="h-64 w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorExpenses" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F97316" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#F97316" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', borderRadius: '12px' }}
                  itemStyle={{ color: '#F8FAFC', fontSize: '12px' }}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="الإيرادات"
                  stroke="#3B82F6"
                  strokeWidth={3}
                  fillOpacity={1}
                  fill="url(#colorRevenue)"
                />
                <Area
                  type="monotone"
                  dataKey="expenses"
                  name="المصروفات"
                  stroke="#F97316"
                  strokeWidth={3}
                  fillOpacity={1}
                  fill="url(#colorExpenses)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Expenses Breakdown by Category (1 Col) */}
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-3 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-orange-400" /> توزيع المصروفات حسب البند
          </h3>
          <div className="space-y-3 text-xs">
            {expensesByCategory.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">لا توجد مصروفات في هذه الفترة.</p>
            ) : (
              expensesByCategory.map((item, idx) => {
                const colors = ['bg-orange-500', 'bg-blue-500', 'bg-amber-500', 'bg-purple-500', 'bg-emerald-500', 'bg-rose-500'];
                return (
                  <div key={item.category} className="space-y-1.5">
                    <div className="flex items-center justify-between font-bold text-slate-200">
                      <span>{item.category}</span>
                      <span className="text-slate-300">
                        {item.amount.toLocaleString('ar-EG')} {settings.currency}{' '}
                        <span className="text-slate-500 font-normal">({item.pct}%)</span>
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${colors[idx % colors.length]}`}
                        style={{ width: `${Math.max(item.pct, 4)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Service Distribution, Tech Productivity & Top Parts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Donut Chart: Revenue by Service Type */}
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-3">
            الخدمات حسب النوع
          </h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RechartsPie>
                <Pie
                  data={serviceDistribution}
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={70}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {serviceDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </RechartsPie>
            </ResponsiveContainer>
          </div>
          <div className="space-y-2 text-xs">
            {serviceDistribution.map((s, idx) => (
              <div key={idx} className="flex items-center justify-between text-slate-300">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                  {s.name}
                </span>
                <span className="font-bold">{s.value}%</span>
              </div>
            ))}
          </div>
        </div>

        {/* Tech Productivity */}
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-3">
            <Users className="w-4 h-4 text-orange-400" /> إنتاجية الفنيين (للفترة)
          </h3>
          <div className="space-y-3 text-xs">
            {users.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">لا يوجد فنيين أو موظفين مسجلين حالياً.</p>
            ) : (
              users.map((u, idx) => {
                const assignedCount = filteredWorkOrders.filter(
                  (w) => w.technicianName === u.name || w.technicianId === u.id,
                ).length;
                const totalWO = filteredWorkOrders.length || 1;
                const pct = Math.round((assignedCount / totalWO) * 100);
                const colors = ['bg-emerald-500', 'bg-blue-500', 'bg-amber-500', 'bg-purple-500'];
                return (
                  <div key={u.id} className="space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-200">
                      <span>{u.name}</span>
                      <span className="text-slate-400">
                        {pct}% - {assignedCount} مهمة
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${colors[idx % colors.length]}`}
                        style={{ width: `${Math.max(pct, filteredWorkOrders.length > 0 && assignedCount > 0 ? 5 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Top Selling Parts */}
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-3">
            <Wrench className="w-4 h-4 text-emerald-400" /> قائمة قطع الغيار بأسعارها
          </h3>
          <div className="space-y-3 text-xs">
            {parts.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">لا توجد قطع غيار مسجلة بالمخزون حالياً.</p>
            ) : (
              parts.slice(0, 4).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between p-3 bg-slate-900 rounded-2xl border border-slate-800"
                >
                  <div>
                    <span className="font-bold text-white block">{p.name}</span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {p.sku} • المتبقي: {p.quantityInStock}
                    </span>
                  </div>
                  <span className="font-extrabold text-orange-400">
                    {(p.salePrice || p.purchasePrice || 0).toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
