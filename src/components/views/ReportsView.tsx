import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  TrendingUp,
  Users,
  FileSpreadsheet,
  Wrench,
  Wallet,
  Calendar,
  Printer,
  FileDown,
  Loader2,
  Receipt,
  Package,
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
import { Invoice, InvoiceReturn, WorkOrder } from '../../types';
import {
  buildFinancialReportDocumentHtml,
  exportStandalonePdf,
  printStandaloneHtml,
} from '../../utils/printDocument';
import {
  getCairoDateOffsetString,
  getCairoDateString,
  getCairoMonthStartString,
  WORKSHOP_TIMEZONE,
} from '../../utils/dateTime';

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
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: WORKSHOP_TIMEZONE,
      month: 'long',
      year: 'numeric',
    }).format(new Date(Date.UTC(year, month - 1, 15)));
  } catch {
    return monthKey;
  }
}

export const ReportsView: React.FC = () => {
  const {
    workOrders,
    parts,
    reportsInvoices: invoices,
    reportsInvoiceReturns: invoiceReturns,
    reportsExpenses: expenses,
    ensureReportsData,
    users,
    settings,
  } = useWorkshop();

  React.useEffect(() => {
    void ensureReportsData();
  }, [ensureReportsData]);

  const [timeRange, setTimeRange] = useState<TimeRangeKey>('month');
  const [customFrom, setCustomFrom] = useState<string>(() => getCairoMonthStartString());
  const [customTo, setCustomTo] = useState<string>(() => getCairoDateString());
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const dateBounds = useMemo(() => {
    const today = getCairoDateString();
    if (timeRange === 'day') {
      return { from: today, to: today };
    }
    if (timeRange === 'week') {
      return { from: getCairoDateOffsetString(-6), to: today };
    }
    if (timeRange === 'month') {
      return { from: getCairoMonthStartString(), to: today };
    }
    if (timeRange === 'custom') {
      return { from: customFrom || '', to: customTo || '' };
    }
    return { from: '', to: '' };
  }, [timeRange, customFrom, customTo]);

  const periodLabel = useMemo(() => {
    if (timeRange === 'day') return `اليوم (${dateBounds.from})`;
    if (timeRange === 'week') return `آخر 7 أيام (${dateBounds.from} إلى ${dateBounds.to})`;
    if (timeRange === 'month') return `هذا الشهر (${dateBounds.from} إلى ${dateBounds.to})`;
    if (timeRange === 'custom') return `من ${dateBounds.from || '...'} إلى ${dateBounds.to || '...'}`;
    return 'كامل الفترات والشهور';
  }, [timeRange, dateBounds]);

  const inRange = (rawDate?: string | null) => {
    const d = toIsoDate(rawDate);
    if (!d) return timeRange === 'all';
    if (dateBounds.from && d < dateBounds.from) return false;
    if (dateBounds.to && d > dateBounds.to) return false;
    return true;
  };

  const partCostMap = useMemo(() => {
    const map = new Map<string, number>();
    parts.forEach((p) => map.set(p.id, Number(p.purchasePrice) || 0));
    return map;
  }, [parts]);

  const workOrderMap = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    workOrders.forEach((w) => map.set(w.id, w));
    return map;
  }, [workOrders]);

  const returnsByInvoiceMap = useMemo(() => {
    const map = new Map<string, InvoiceReturn[]>();
    invoiceReturns.forEach((r) => {
      const list = map.get(r.invoiceId) || [];
      list.push(r);
      map.set(r.invoiceId, list);
    });
    return map;
  }, [invoiceReturns]);

  const computeInvoiceFinancials = (inv: Invoice) => {
    const wo = inv.workOrderId ? workOrderMap.get(inv.workOrderId) : undefined;
    const returns = returnsByInvoiceMap.get(inv.id) || [];
    let returnedRestockedCogs = 0;
    let returnedPartsRev = 0;
    let returnedServiceCredit = 0;
    for (const ret of returns) {
      returnedServiceCredit += ret.serviceCreditAmount || 0;
      for (const rp of ret.returnedParts || []) {
        returnedPartsRev += rp.totalAmount || 0;
        if (ret.restockParts) {
          returnedRestockedCogs += (partCostMap.get(rp.partId) || 0) * (rp.quantity || 0);
        }
      }
    }
    const rawCogs = wo
      ? (wo.parts || []).reduce((sum, wp) => sum + (partCostMap.get(wp.partId) || 0) * (wp.quantity || 0), 0)
      : 0;
    const cogs = Math.max(0, rawCogs - returnedRestockedCogs);
    const laborRevenue = wo
      ? Math.max(0, (wo.laborTotal || 0) - returnedServiceCredit)
      : Math.max(0, (inv.subtotal || 0) - (inv.discount || 0));
    const partsRevenue = wo ? Math.max(0, (wo.partsTotal || 0) - returnedPartsRev) : 0;
    const vatCollected = inv.taxAmount || 0;
    return { cogs, laborRevenue, partsRevenue, vatCollected };
  };

  const filteredInvoices = useMemo(
    () => invoices.filter((i) => i.status !== 'cancelled' && inRange(i.issueDate)),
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

  // Dynamic KPIs for selected period (including COGS & VAT)
  const periodMetrics = useMemo(() => {
    let totalRevenue = 0;
    let totalPendingAmount = 0;
    let totalCogs = 0;
    let vatCollected = 0;
    let laborRevenue = 0;
    let partsRevenue = 0;
    let paidInvoicesCount = 0;

    filteredInvoices.forEach((inv) => {
      totalRevenue += inv.paidAmount || 0;
      totalPendingAmount += Math.max(0, inv.remainingAmount || 0);
      if (inv.status === 'paid') paidInvoicesCount += 1;

      const f = computeInvoiceFinancials(inv);
      totalCogs += f.cogs;
      vatCollected += f.vatCollected;
      laborRevenue += f.laborRevenue;
      partsRevenue += f.partsRevenue;
    });

    const totalExpenses = filteredExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const grossProfit = totalRevenue - totalCogs;
    const trueNetProfit = totalRevenue - totalCogs - totalExpenses;
    const trueProfitMargin = totalRevenue > 0 ? Math.round((trueNetProfit / totalRevenue) * 100) : 0;
    const avgInvoiceValue = filteredInvoices.length > 0 ? Math.round(totalRevenue / filteredInvoices.length) : 0;

    return {
      totalRevenue,
      totalPendingAmount,
      totalCogs,
      vatCollected,
      laborRevenue,
      partsRevenue,
      paidInvoicesCount,
      totalExpenses,
      grossProfit,
      trueNetProfit,
      trueProfitMargin,
      avgInvoiceValue,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredInvoices, filteredExpenses, partCostMap, workOrderMap]);

  // Monthly breakdown across ALL records
  const monthlySummary = useMemo(() => {
    const map: Record<
      string,
      {
        month: string;
        revenue: number;
        cogs: number;
        expenses: number;
        vatCollected: number;
        pending: number;
        invoiceCount: number;
        expenseCount: number;
      }
    > = {};

    const ensure = (monthKey: string) => {
      if (!map[monthKey]) {
        map[monthKey] = {
          month: monthKey,
          revenue: 0,
          cogs: 0,
          expenses: 0,
          vatCollected: 0,
          pending: 0,
          invoiceCount: 0,
          expenseCount: 0,
        };
      }
      return map[monthKey];
    };

    invoices.forEach((inv) => {
      if (inv.status === 'cancelled') return;
      const m = toIsoDate(inv.issueDate).substring(0, 7);
      if (!m) return;
      const row = ensure(m);
      const f = computeInvoiceFinancials(inv);
      row.revenue += inv.paidAmount || 0;
      row.cogs += f.cogs;
      row.vatCollected += f.vatCollected;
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
      .map((row) => {
        const grossProfit = row.revenue - row.cogs;
        const trueNetProfit = row.revenue - row.cogs - row.expenses;
        return {
          ...row,
          grossProfit,
          trueNetProfit,
          margin: row.revenue > 0 ? Math.round((trueNetProfit / row.revenue) * 100) : 0,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, expenses, partCostMap, workOrderMap]);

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
        pct: periodMetrics.totalExpenses > 0 ? Math.round((amount / periodMetrics.totalExpenses) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [filteredExpenses, periodMetrics.totalExpenses]);

  // Revenue vs Total Cost (COGS + Expenses) chart data
  const chartData = useMemo(() => {
    if (timeRange === 'all') {
      if (monthlySummary.length === 0) {
        return [{ label: 'لا توجد بيانات', revenue: 0, costs: 0 }];
      }
      return [...monthlySummary]
        .reverse()
        .map((row) => ({
          label: row.month,
          revenue: row.revenue,
          costs: row.cogs + row.expenses,
        }));
    }

    if (filteredInvoices.length === 0 && filteredExpenses.length === 0) {
      return [{ label: 'لا توجد بيانات', revenue: 0, costs: 0 }];
    }

    const daysMap: Record<string, { revenue: number; costs: number }> = {};
    filteredInvoices.forEach((inv) => {
      const day = toIsoDate(inv.issueDate);
      if (!day) return;
      if (!daysMap[day]) daysMap[day] = { revenue: 0, costs: 0 };
      const f = computeInvoiceFinancials(inv);
      daysMap[day].revenue += inv.paidAmount || 0;
      daysMap[day].costs += f.cogs;
    });
    filteredExpenses.forEach((exp) => {
      const day = toIsoDate(exp.expenseDate);
      if (!day) return;
      if (!daysMap[day]) daysMap[day] = { revenue: 0, costs: 0 };
      daysMap[day].costs += exp.amount || 0;
    });

    return Object.keys(daysMap)
      .sort()
      .map((day) => ({
        label: day.substring(5),
        revenue: daysMap[day].revenue,
        costs: daysMap[day].costs,
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      'الضريبة VAT',
      'تكلفة القطع COGS',
      'الإجمالي النهائي',
      'المدفوع',
      'المتبقي',
      'طريقة الدفع',
      'حالة السداد',
    ];
    const rows = filteredInvoices.map((inv) => {
      const f = computeInvoiceFinancials(inv);
      return [
        inv.id,
        inv.issueDate,
        inv.customerName,
        inv.vehicleName,
        inv.subtotal,
        inv.discount,
        inv.taxAmount,
        Math.round(f.cogs * 100) / 100,
        inv.totalAmount,
        inv.paidAmount,
        inv.remainingAmount,
        inv.paymentMethod || 'نقدي',
        inv.status === 'paid'
          ? 'مدفوعة بالكامل'
          : inv.status === 'partial'
            ? 'مدفوعة جزئياً'
            : inv.status === 'cancelled'
              ? 'ملغاة'
              : 'معلقة',
      ];
    });
    downloadCsv(`فواتير_ورشة_${getCairoDateString()}.csv`, headers, rows);
  };

  const exportMonthlyCsv = () => {
    const headers = [
      'الشهر',
      'الإيرادات المحصلة',
      'تكلفة القطع COGS',
      'مجمل الربح',
      'المصروفات التشغيلية',
      'ضريبة القيمة المضافة VAT',
      'صافي الربح الفعلي',
      'هامش الربح %',
      'المبالغ المعلقة',
      'عدد الفواتير',
      'عدد المصروفات',
    ];
    const rows = monthlySummary.map((r) => [
      r.month,
      r.revenue,
      Math.round(r.cogs * 100) / 100,
      Math.round(r.grossProfit * 100) / 100,
      r.expenses,
      Math.round(r.vatCollected * 100) / 100,
      Math.round(r.trueNetProfit * 100) / 100,
      r.margin,
      r.pending,
      r.invoiceCount,
      r.expenseCount,
    ]);
    downloadCsv(`ملخص_ربحية_شهري_${getCairoDateString()}.csv`, headers, rows);
  };

  const buildReportHtml = () =>
    buildFinancialReportDocumentHtml(
      {
        periodLabel,
        generatedAt: getCairoDateString(),
        totalRevenue: periodMetrics.totalRevenue,
        laborRevenue: periodMetrics.laborRevenue,
        partsRevenue: periodMetrics.partsRevenue,
        totalCogs: periodMetrics.totalCogs,
        grossProfit: periodMetrics.grossProfit,
        totalExpenses: periodMetrics.totalExpenses,
        trueNetProfit: periodMetrics.trueNetProfit,
        trueProfitMargin: periodMetrics.trueProfitMargin,
        vatCollected: periodMetrics.vatCollected,
        totalPendingAmount: periodMetrics.totalPendingAmount,
        invoiceCount: filteredInvoices.length,
        paidInvoicesCount: periodMetrics.paidInvoicesCount,
        expenseCount: filteredExpenses.length,
        monthlyRows: monthlySummary.map((r) => ({
          month: r.month,
          monthLabel: formatMonthLabel(r.month),
          revenue: r.revenue,
          cogs: r.cogs,
          expenses: r.expenses,
          vatCollected: r.vatCollected,
          trueNetProfit: r.trueNetProfit,
          margin: r.margin,
          pending: r.pending,
          invoiceCount: r.invoiceCount,
        })),
      },
      settings,
    );

  const handlePrintFinancialReport = async () => {
    const html = buildReportHtml();
    await printStandaloneHtml(html, `التقرير المالي - ${settings.name}`);
  };

  const handleDownloadFinancialPdf = async () => {
    setIsExportingPdf(true);
    try {
      const html = buildReportHtml();
      await exportStandalonePdf(
        html,
        `التقرير المالي - ${settings.name}`,
        `financial-report-${getCairoDateString()}.pdf`,
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const laborPlusParts = periodMetrics.laborRevenue + periodMetrics.partsRevenue;
  const laborSharePct = laborPlusParts > 0 ? Math.round((periodMetrics.laborRevenue / laborPlusParts) * 100) : 0;
  const partsSharePct = laborPlusParts > 0 ? 100 - laborSharePct : 0;

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Export Buttons */}
      <div className="flex flex-col gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-orange-400" /> التقارير المالية المتقدمة وصافي الربح الفعلي
            </h2>
            <p className="text-xs text-slate-400">
              صافي الربح الفعلي بعد خصم تكلفة شراء قطع الغيار (COGS) والمصروفات، مع حصر ضريبة القيمة المضافة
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
                  type="button"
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
              type="button"
              onClick={() => void handlePrintFinancialReport()}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3 py-2.5 rounded-2xl cursor-pointer transition-all shrink-0"
            >
              <Printer className="w-4 h-4 text-blue-400" />
              <span>طباعة التقرير</span>
            </button>

            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() => void handleDownloadFinancialPdf()}
              className="flex items-center gap-1.5 bg-orange-500/15 hover:bg-orange-500/25 disabled:opacity-60 text-orange-300 border border-orange-500/30 font-bold text-xs px-3 py-2.5 rounded-2xl cursor-pointer transition-all shrink-0"
            >
              {isExportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
              <span>تصدير PDF</span>
            </button>

            <button
              type="button"
              onClick={exportInvoicesCsv}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3 py-2.5 rounded-2xl cursor-pointer transition-all shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>فواتير CSV</span>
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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0F172A] border border-emerald-500/30 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">صافي الربح الفعلي (بعد القطع والمصروفات)</span>
          <div
            className={`text-2xl font-extrabold tabular-nums ${
              periodMetrics.trueNetProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {periodMetrics.trueNetProfit >= 0
              ? `+ ${periodMetrics.trueNetProfit.toLocaleString('ar-EG')}`
              : periodMetrics.trueNetProfit.toLocaleString('ar-EG')}{' '}
            {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 font-bold mt-1 block">
            هامش الصافي:{' '}
            <strong className={periodMetrics.trueNetProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}>
              {periodMetrics.trueProfitMargin}%
            </strong>{' '}
            · مجمل الربح {periodMetrics.grossProfit.toLocaleString('ar-EG')}
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">الإيرادات المحصلة</span>
          <div className="text-2xl font-extrabold text-blue-400 tabular-nums">
            {periodMetrics.totalRevenue.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            {periodMetrics.paidInvoicesCount} فاتورة مسددة · متوسط {periodMetrics.avgInvoiceValue.toLocaleString('ar-EG')}
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">تكلفة قطع الغيار + المصروفات</span>
          <div className="text-2xl font-extrabold text-orange-400 tabular-nums">
            {(periodMetrics.totalCogs + periodMetrics.totalExpenses).toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            قطع (COGS): <strong className="text-amber-300">{periodMetrics.totalCogs.toLocaleString('ar-EG')}</strong> ·
            مصروفات: <strong className="text-orange-300">{periodMetrics.totalExpenses.toLocaleString('ar-EG')}</strong>
          </span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">ضريبة القيمة المضافة ({settings.vatPercentage}%)</span>
          <div className="text-2xl font-extrabold text-purple-300 tabular-nums">
            {periodMetrics.vatCollected.toLocaleString('ar-EG')} {settings.currency}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            مبالغ آجلة معلقة:{' '}
            <strong className="text-amber-300">{periodMetrics.totalPendingAmount.toLocaleString('ar-EG')}</strong>{' '}
            {settings.currency}
          </span>
        </div>
      </div>

      {/* Labor vs Parts Revenue Breakdown Strip */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0">
            <Wrench className="w-5 h-5 text-blue-400" />
          </div>
          <div>
            <span className="text-[11px] text-slate-400 block">قيمة المصنوعيات والخدمات المفوترة</span>
            <strong className="text-base font-extrabold text-white tabular-nums">
              {periodMetrics.laborRevenue.toLocaleString('ar-EG')} {settings.currency}
            </strong>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Package className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <span className="text-[11px] text-slate-400 block">مبيعات قطع الغيار المفوترة (مقابل تكلفة {periodMetrics.totalCogs.toLocaleString('ar-EG')})</span>
            <strong className="text-base font-extrabold text-white tabular-nums">
              {periodMetrics.partsRevenue.toLocaleString('ar-EG')} {settings.currency}
            </strong>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span className="text-blue-400">المصنوعيات {laborSharePct}%</span>
            <span className="text-amber-300">قطع الغيار {partsSharePct}%</span>
          </div>
          <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden flex border border-slate-800">
            <div className="h-full bg-blue-500" style={{ width: `${laborSharePct}%` }} />
            <div className="h-full bg-amber-500" style={{ width: `${partsSharePct}%` }} />
          </div>
        </div>
      </div>

      {/* Monthly True Net Profit & Tax Summary Table */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-400" /> ملخص صافي الربح الفعلي وتكلفة القطع والضرائب الشهري
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              مقارنة شهرية بين الإيرادات المحصلة، تكلفة شراء قطع الغيار (COGS)، المصروفات التشغيلية والضريبة
            </p>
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
                <th className="py-2.5 px-3">تكلفة القطع (COGS)</th>
                <th className="py-2.5 px-3">المصروفات</th>
                <th className="py-2.5 px-3">الضريبة VAT</th>
                <th className="py-2.5 px-3">صافي الربح الفعلي</th>
                <th className="py-2.5 px-3">الهامش</th>
                <th className="py-2.5 px-3">المعلق</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {monthlySummary.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    لا توجد فواتير أو مصروفات مسجلة لعرض الملخص الشهري.
                  </td>
                </tr>
              ) : (
                monthlySummary.map((row) => (
                  <tr key={row.month} className="hover:bg-slate-800/30">
                    <td className="py-3 px-3 font-bold text-white whitespace-nowrap">
                      {formatMonthLabel(row.month)}
                    </td>
                    <td className="py-3 px-3 font-bold text-blue-400 whitespace-nowrap tabular-nums">
                      {row.revenue.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3 px-3 font-bold text-amber-300 whitespace-nowrap tabular-nums">
                      {row.cogs.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3 px-3 font-bold text-orange-400 whitespace-nowrap tabular-nums">
                      {row.expenses.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3 px-3 font-bold text-purple-300 whitespace-nowrap tabular-nums">
                      {row.vatCollected.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td
                      className={`py-3 px-3 font-extrabold whitespace-nowrap tabular-nums ${
                        row.trueNetProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {row.trueNetProfit >= 0
                        ? `+ ${row.trueNetProfit.toLocaleString('ar-EG')}`
                        : row.trueNetProfit.toLocaleString('ar-EG')}{' '}
                      {settings.currency}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                          row.trueNetProfit >= 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {row.margin}%
                      </span>
                    </td>
                    <td className="py-3 px-3 font-bold text-slate-300 whitespace-nowrap tabular-nums">
                      {row.pending.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Main Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Revenue vs Total Costs Chart (2 Cols) */}
        <div className="lg:col-span-2 bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-blue-400" /> الإيرادات مقابل التكاليف (قطع + مصروفات)
            </h3>
            <div className="flex items-center gap-4 text-xs font-bold">
              <span className="flex items-center gap-1.5 text-blue-400">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> الإيرادات
              </span>
              <span className="flex items-center gap-1.5 text-orange-400">
                <span className="w-2.5 h-2.5 rounded-full bg-orange-500" /> التكاليف والمصروفات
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
                  <linearGradient id="colorCosts" x1="0" y1="0" x2="0" y2="1">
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
                  dataKey="costs"
                  name="التكاليف والمصروفات"
                  stroke="#F97316"
                  strokeWidth={3}
                  fillOpacity={1}
                  fill="url(#colorCosts)"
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
                      <span className="text-slate-300 tabular-nums">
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
                  <span className="font-extrabold text-orange-400 tabular-nums">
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
