import { WorkshopSettings } from '../../types';
import { escapeHtml, formatAmount, formatPlainNumber, sanitizeImageUrl, wrapHtmlDocument } from './shared';

export interface FinancialReportMonthlyRow {
  month: string;
  monthLabel: string;
  revenue: number;
  cogs: number;
  expenses: number;
  vatCollected: number;
  trueNetProfit: number;
  margin: number;
  pending: number;
  invoiceCount: number;
}

export interface FinancialReportPrintData {
  periodLabel: string;
  generatedAt: string;
  totalRevenue: number;
  laborRevenue: number;
  partsRevenue: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  trueNetProfit: number;
  trueProfitMargin: number;
  vatCollected: number;
  totalPendingAmount: number;
  invoiceCount: number;
  paidInvoicesCount: number;
  expenseCount: number;
  monthlyRows: FinancialReportMonthlyRow[];
}

export const buildFinancialReportDocumentHtml = (
  report: FinancialReportPrintData,
  settings: WorkshopSettings
): string => {
  const safeLogoUrl = sanitizeImageUrl(settings.logoUrl);
  const currency = escapeHtml(settings.currency);

  const contactLines = [
    settings.address ? `<div><span>العنوان:</span> ${escapeHtml(settings.address)}</div>` : '',
    settings.phone ? `<div><span>الهاتف:</span> <span class="num">${escapeHtml(settings.phone)}</span></div>` : '',
    settings.vatNumber ? `<div><span>الرقم الضريبي:</span> <span class="mono">${escapeHtml(settings.vatNumber)}</span></div>` : '',
  ]
    .filter(Boolean)
    .join('');

  const monthlyTableRows =
    report.monthlyRows.length > 0
      ? report.monthlyRows
          .map(
            (r) => `
          <tr>
            <td><strong>${escapeHtml(r.monthLabel)}</strong></td>
            <td class="end"><span class="num">${formatAmount(r.revenue)}</span></td>
            <td class="end"><span class="num">${formatAmount(r.cogs)}</span></td>
            <td class="end"><span class="num">${formatAmount(r.expenses)}</span></td>
            <td class="end"><span class="num">${formatAmount(r.vatCollected)}</span></td>
            <td class="end"><strong><span class="num">${formatAmount(r.trueNetProfit)}</span></strong></td>
            <td class="center"><span class="num">${formatPlainNumber(r.margin)}%</span></td>
            <td class="end"><span class="num">${formatAmount(r.pending)}</span></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="8" class="empty-row">لا توجد بيانات شهرية مسجلة</td></tr>`;

  const body = `
    <header class="doc-header">
      <div class="brand-block">
        ${safeLogoUrl ? `<img class="brand-logo" src="${escapeHtml(safeLogoUrl)}" alt="${escapeHtml(settings.name)}" />` : ''}
        <div>
          <h1 class="brand-name">${escapeHtml(settings.name)}</h1>
          ${settings.tagline ? `<p class="brand-tagline">${escapeHtml(settings.tagline)}</p>` : ''}
          <div class="brand-meta">${contactLines}</div>
        </div>
      </div>

      <div class="doc-title-block">
        <h2 class="doc-type">التقرير المالي وصافي الربح</h2>
        <table class="doc-meta-table">
          <tr>
            <td class="doc-meta-label">الفترة المحددة</td>
            <td class="doc-meta-value">${escapeHtml(report.periodLabel)}</td>
          </tr>
          <tr>
            <td class="doc-meta-label">تاريخ الإصدار</td>
            <td class="doc-meta-value"><span class="num">${escapeHtml(report.generatedAt)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">نسبة الضريبة</td>
            <td class="doc-meta-value"><span class="num">${formatPlainNumber(settings.vatPercentage)}%</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">العملة</td>
            <td class="doc-meta-value">${currency}</td>
          </tr>
        </table>
      </div>
    </header>

    <section class="section-block">
      <h3 class="section-title">ملخص الأداء المالي وصافي الربح الفعلي (${escapeHtml(report.periodLabel)})</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th>البند المالي / المحاسبي</th>
            <th class="end" style="width:190px;">القيمة (${currency})</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>إجمالي الإيرادات المحصلة (${formatPlainNumber(report.paidInvoicesCount)} فاتورة مسددة من أصل ${formatPlainNumber(report.invoiceCount)})</td>
            <td class="end"><strong><span class="num">${formatAmount(report.totalRevenue)}</span> ${currency}</strong></td>
          </tr>
          <tr>
            <td>توزيع قيمة الأعمال المفوترة: مصنوعيات وخدمات / قطع غيار</td>
            <td class="end"><span class="num">${formatAmount(report.laborRevenue)}</span> / <span class="num">${formatAmount(report.partsRevenue)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>تكلفة شراء قطع الغيار المصروفة على الفواتير (COGS)</td>
            <td class="end"><span class="num">-${formatAmount(report.totalCogs)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>مجمل الربح (قبل المصروفات التشغيلية)</td>
            <td class="end"><strong><span class="num">${formatAmount(report.grossProfit)}</span> ${currency}</strong></td>
          </tr>
          <tr>
            <td>المصروفات التشغيلية (${formatPlainNumber(report.expenseCount)} حركة مصروف)</td>
            <td class="end"><span class="num">-${formatAmount(report.totalExpenses)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>ضريبة القيمة المضافة المحسوبة بالفواتير (VAT)</td>
            <td class="end"><span class="num">${formatAmount(report.vatCollected)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>المبالغ الآجلة المعلقة لدى العملاء</td>
            <td class="end"><span class="num">${formatAmount(report.totalPendingAmount)}</span> ${currency}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="summary-wrap" style="justify-content:flex-end;">
      <table class="totals-table">
        <tr>
          <td class="label">إجمالي التكاليف (قطع + مصروفات)</td>
          <td class="value"><span class="num">${formatAmount(report.totalCogs + report.totalExpenses)}</span> ${currency}</td>
        </tr>
        <tr>
          <td class="label">هامش صافي الربح الفعلي</td>
          <td class="value"><span class="num">${formatPlainNumber(report.trueProfitMargin)}%</span></td>
        </tr>
        <tr class="grand-total">
          <td class="label" style="color:#ffffff;">صافي الربح الفعلي</td>
          <td class="value" style="color:#ffffff;"><span class="num">${formatAmount(report.trueNetProfit)}</span> ${currency}</td>
        </tr>
      </table>
    </section>

    <section class="section-block" style="margin-top:22px;">
      <h3 class="section-title">المقارنة الشهرية التفصيلية (${currency})</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th>الشهر</th>
            <th class="end">الإيراد المحصل</th>
            <th class="end">تكلفة القطع</th>
            <th class="end">المصروفات</th>
            <th class="end">الضريبة</th>
            <th class="end">صافي الربح</th>
            <th class="center">الهامش</th>
            <th class="end">المعلق</th>
          </tr>
        </thead>
        <tbody>
          ${monthlyTableRows}
        </tbody>
      </table>
    </section>

    <footer class="doc-footer">
      <p>تم إعداد التقرير المالي إلكترونياً من نظام إدارة الورشة</p>
    </footer>
  `;

  return wrapHtmlDocument(`التقرير المالي - ${settings.name}`, body);
};

