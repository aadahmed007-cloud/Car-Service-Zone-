import { Invoice, WorkOrder, WorkshopSettings } from '../types';
import { PrintHtmlResult } from '../types/electron';

const escapeHtml = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const sanitizeImageUrl = (rawUrl?: string): string | null => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
};

const formatAmount = (amount: number): string => {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('ar-EG', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
};

const getInvoiceStatusLabel = (status: Invoice['status']): string => {
  if (status === 'paid') return 'مدفوعة بالكامل';
  if (status === 'partial') return 'مدفوعة جزئياً';
  return 'غير مدفوعة';
};

const getPaymentMethodLabel = (method?: Invoice['paymentMethod']): string => {
  if (method === 'cash') return 'نقدي';
  if (method === 'card') return 'بطاقة ائتمان';
  if (method === 'transfer') return 'تحويل بنكي';
  return '';
};

const getBaseDocumentStyles = (): string => `
  @page {
    size: A4 portrait;
    margin: 12mm 14mm;
  }

  * {
    box-sizing: border-box;
  }

  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #0f172a;
    direction: rtl;
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 10.5pt;
    line-height: 1.5;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .sheet {
    width: 100%;
    max-width: 210mm;
    margin: 0 auto;
    background: #ffffff;
    color: #0f172a;
    padding: 12mm 14mm;
  }

  @media print {
    .sheet {
      max-width: none;
      padding: 0;
      margin: 0;
    }
  }

  .num {
    font-variant-numeric: tabular-nums;
    unicode-bidi: isolate;
    direction: ltr;
    display: inline-block;
  }

  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 24px;
    padding-bottom: 16px;
    border-bottom: 2px solid #0f172a;
    margin-bottom: 20px;
  }

  .brand-block {
    display: flex;
    align-items: flex-start;
    gap: 14px;
  }

  .brand-logo {
    width: 56px;
    height: 56px;
    object-fit: contain;
    border-radius: 6px;
    border: 1px solid #e2e8f0;
    background: #ffffff;
    padding: 3px;
    flex-shrink: 0;
  }

  .brand-name {
    margin: 0;
    font-size: 18pt;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.25;
  }

  .brand-tagline {
    margin: 2px 0 8px;
    font-size: 9.5pt;
    font-weight: 600;
    color: #475569;
  }

  .brand-meta {
    margin: 0;
    font-size: 8.8pt;
    color: #334155;
    line-height: 1.65;
  }

  .brand-meta span {
    color: #64748b;
    font-weight: 600;
  }

  .doc-title-block {
    text-align: left;
    min-width: 195px;
    flex-shrink: 0;
  }

  .doc-type {
    margin: 0 0 10px;
    font-size: 16pt;
    font-weight: 800;
    color: #0f172a;
    letter-spacing: 0;
  }

  .doc-meta-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9pt;
  }

  .doc-meta-table td {
    padding: 3px 0;
    border-bottom: 1px solid #f1f5f9;
  }

  .doc-meta-table tr:last-child td {
    border-bottom: none;
  }

  .doc-meta-label {
    color: #64748b;
    font-weight: 600;
    text-align: right;
    padding-left: 12px !important;
    white-space: nowrap;
  }

  .doc-meta-value {
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    white-space: nowrap;
  }

  .info-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 18px;
    padding: 14px 16px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    margin-bottom: 22px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .info-strip.two-col {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .info-heading {
    margin: 0 0 6px;
    font-size: 8.5pt;
    font-weight: 700;
    color: #64748b;
    border-bottom: 1px solid #e2e8f0;
    padding-bottom: 4px;
  }

  .info-primary {
    margin: 0 0 2px;
    font-size: 11pt;
    font-weight: 800;
    color: #0f172a;
  }

  .info-line {
    margin: 2px 0 0;
    font-size: 9pt;
    color: #334155;
  }

  .section-block {
    margin-bottom: 20px;
  }

  .section-title {
    margin: 0 0 8px;
    font-size: 10pt;
    font-weight: 800;
    color: #0f172a;
  }

  .notes-box {
    margin: 0;
    padding: 11px 14px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    font-size: 9.5pt;
    color: #1e293b;
    white-space: pre-wrap;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  table.data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9.5pt;
    margin-bottom: 4px;
  }

  table.data-table thead {
    display: table-header-group;
  }

  table.data-table th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 700;
    text-align: right;
    padding: 9px 11px;
    border-top: 1.5px solid #cbd5e1;
    border-bottom: 1.5px solid #cbd5e1;
    white-space: nowrap;
  }

  table.data-table th.center,
  table.data-table td.center {
    text-align: center;
  }

  table.data-table th.end,
  table.data-table td.end {
    text-align: left;
  }

  table.data-table tbody tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }

  table.data-table td {
    padding: 9px 11px;
    border-bottom: 1px solid #e2e8f0;
    color: #1e293b;
    vertical-align: top;
  }

  table.data-table tbody tr:last-child td {
    border-bottom: 1.5px solid #cbd5e1;
  }

  .row-index {
    color: #64748b;
    font-weight: 600;
    width: 38px;
    text-align: center;
  }

  .empty-row {
    text-align: center;
    color: #64748b;
    padding: 18px !important;
  }

  .summary-wrap {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 24px;
    margin-top: 20px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .summary-note {
    flex: 1;
    font-size: 8.8pt;
    color: #475569;
    line-height: 1.7;
    padding-top: 6px;
  }

  .summary-note strong {
    color: #0f172a;
  }

  .totals-table {
    width: 300px;
    border-collapse: collapse;
    font-size: 9.5pt;
    flex-shrink: 0;
  }

  .totals-table td {
    padding: 7px 10px;
    border-bottom: 1px solid #e2e8f0;
  }

  .totals-table td.label {
    color: #475569;
    font-weight: 600;
    text-align: right;
  }

  .totals-table td.value {
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    white-space: nowrap;
  }

  .totals-table tr.grand-total td {
    background: #0f172a;
    color: #ffffff;
    font-size: 11pt;
    font-weight: 800;
    padding: 10px 12px;
    border-bottom: none;
  }

  .totals-table tr.remaining-row td {
    border-top: 1px solid #cbd5e1;
    border-bottom: 1.5px solid #0f172a;
    font-weight: 800;
  }

  .signatures {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 48px;
    margin-top: 44px;
    padding: 0 18px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .signature-box {
    text-align: center;
  }

  .signature-label {
    margin: 0 0 38px;
    font-size: 9.5pt;
    font-weight: 700;
    color: #334155;
  }

  .signature-line {
    border-bottom: 1px solid #64748b;
    width: 80%;
    margin: 0 auto;
  }

  .doc-footer {
    margin-top: 32px;
    padding-top: 12px;
    border-top: 1px solid #cbd5e1;
    text-align: center;
    font-size: 8.5pt;
    color: #64748b;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .doc-footer p {
    margin: 3px 0;
  }

  .doc-footer strong {
    color: #334155;
  }

  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    unicode-bidi: isolate;
    direction: ltr;
    display: inline-block;
  }

  .subtotal-bar {
    text-align: left;
    font-size: 9pt;
    font-weight: 700;
    color: #334155;
    padding: 5px 11px 0;
  }
`;

const wrapHtmlDocument = (title: string, bodyContent: string): string => `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>${getBaseDocumentStyles()}</style>
</head>
<body>
  <main class="sheet">${bodyContent}</main>
</body>
</html>`;

export const buildInvoiceDocumentHtml = (
  invoice: Invoice,
  settings: WorkshopSettings
): string => {
  const safeLogoUrl = sanitizeImageUrl(settings.logoUrl);
  const currency = escapeHtml(settings.currency);
  const statusLabel = getInvoiceStatusLabel(invoice.status);
  const paymentMethodLabel = getPaymentMethodLabel(invoice.paymentMethod);

  const itemsRows =
    invoice.itemsSummary.length > 0
      ? invoice.itemsSummary
          .map(
            (item, idx) => `
        <tr>
          <td class="row-index"><span class="num">${idx + 1}</span></td>
          <td>${escapeHtml(item.description)}</td>
          <td class="end"><span class="num">${formatAmount(item.amount)}</span> ${currency}</td>
        </tr>`
          )
          .join('')
      : `<tr><td colspan="3" class="empty-row">لا توجد بنود مسجلة في هذه الفاتورة</td></tr>`;

  const contactLines = [
    settings.address ? `<div><span>العنوان:</span> ${escapeHtml(settings.address)}</div>` : '',
    settings.phone ? `<div><span>الهاتف:</span> <span class="num">${escapeHtml(settings.phone)}</span></div>` : '',
    settings.email ? `<div><span>البريد:</span> <span class="mono">${escapeHtml(settings.email)}</span></div>` : '',
    settings.vatNumber ? `<div><span>الرقم الضريبي:</span> <span class="mono">${escapeHtml(settings.vatNumber)}</span></div>` : '',
  ]
    .filter(Boolean)
    .join('');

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
        <h2 class="doc-type">فاتورة ضريبية</h2>
        <table class="doc-meta-table">
          <tr>
            <td class="doc-meta-label">رقم الفاتورة</td>
            <td class="doc-meta-value"><span class="mono">${escapeHtml(invoice.id)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">تاريخ الإصدار</td>
            <td class="doc-meta-value"><span class="num">${escapeHtml(invoice.issueDate)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">الحالة</td>
            <td class="doc-meta-value">${escapeHtml(statusLabel)}</td>
          </tr>
        </table>
      </div>
    </header>

    <section class="info-strip">
      <div>
        <h3 class="info-heading">بيانات العميل</h3>
        <p class="info-primary">${escapeHtml(invoice.customerName)}</p>
      </div>
      <div>
        <h3 class="info-heading">بيانات المركبة</h3>
        <p class="info-primary">${escapeHtml(invoice.vehicleName)}</p>
        <p class="info-line">رقم اللوحة: <strong class="mono">${escapeHtml(invoice.plateNumber)}</strong></p>
      </div>
      <div>
        <h3 class="info-heading">مرجع الصيانة</h3>
        <p class="info-primary"><span class="mono">${escapeHtml(invoice.workOrderId || '-')}</span></p>
        ${paymentMethodLabel ? `<p class="info-line">طريقة الدفع: <strong>${escapeHtml(paymentMethodLabel)}</strong></p>` : ''}
      </div>
    </section>

    <section class="section-block">
      <h3 class="section-title">تفاصيل الخدمات وقطع الغيار</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th class="center" style="width:42px;">م</th>
            <th>البيان / الوصف</th>
            <th class="end" style="width:150px;">القيمة (${currency})</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>
    </section>

    <section class="summary-wrap">
      <div class="summary-note">
        ${invoice.cashBox ? `<div><strong>الخزينة المستلمة:</strong> ${escapeHtml(invoice.cashBox)}</div>` : ''}
        <div>تُعد هذه الفاتورة مستنداً مالياً رسمياً صادراً من ${escapeHtml(settings.name)}.</div>
      </div>

      <table class="totals-table">
        <tr>
          <td class="label">المجموع الفرعي</td>
          <td class="value"><span class="num">${formatAmount(invoice.subtotal)}</span> ${currency}</td>
        </tr>
        ${invoice.discount > 0 ? `
        <tr>
          <td class="label">الخصم</td>
          <td class="value"><span class="num">-${formatAmount(invoice.discount)}</span> ${currency}</td>
        </tr>` : ''}
        <tr>
          <td class="label">ضريبة القيمة المضافة (<span class="num">${formatAmount(settings.vatPercentage)}%</span>)</td>
          <td class="value"><span class="num">${formatAmount(invoice.taxAmount)}</span> ${currency}</td>
        </tr>
        <tr class="grand-total">
          <td class="label" style="color:#ffffff;">الإجمالي النهائي</td>
          <td class="value" style="color:#ffffff;"><span class="num">${formatAmount(invoice.totalAmount)}</span> ${currency}</td>
        </tr>
        <tr>
          <td class="label">المبلغ المدفوع</td>
          <td class="value"><span class="num">${formatAmount(invoice.paidAmount)}</span> ${currency}</td>
        </tr>
        <tr class="remaining-row">
          <td class="label">المبلغ المتبقي</td>
          <td class="value"><span class="num">${formatAmount(invoice.remainingAmount)}</span> ${currency}</td>
        </tr>
      </table>
    </section>

    <footer class="doc-footer">
      ${settings.footerNote ? `<p><strong>${escapeHtml(settings.footerNote)}</strong></p>` : ''}
      <p>تم إصدار هذه الفاتورة إلكترونياً عبر نظام إدارة الورشة</p>
    </footer>
  `;

  return wrapHtmlDocument(`فاتورة ${invoice.id} - ${settings.name}`, body);
};

export const buildWorkOrderDocumentHtml = (
  workOrder: WorkOrder,
  settings: WorkshopSettings
): string => {
  const safeLogoUrl = sanitizeImageUrl(settings.logoUrl);
  const currency = escapeHtml(settings.currency);

  const contactLines = [
    settings.address ? `<div><span>العنوان:</span> ${escapeHtml(settings.address)}</div>` : '',
    settings.phone ? `<div><span>الهاتف:</span> <span class="num">${escapeHtml(settings.phone)}</span></div>` : '',
    settings.email ? `<div><span>البريد:</span> <span class="mono">${escapeHtml(settings.email)}</span></div>` : '',
  ]
    .filter(Boolean)
    .join('');

  const servicesSection =
    workOrder.services.length > 0
      ? `
    <section class="section-block">
      <h3 class="section-title">الخدمات والمصنوعيات</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th class="center" style="width:42px;">م</th>
            <th>اسم الخدمة / العمل المطلوب</th>
            <th style="width:140px;">الفني المسؤول</th>
            <th class="end" style="width:135px;">التكلفة (${currency})</th>
          </tr>
        </thead>
        <tbody>
          ${workOrder.services
            .map(
              (s, idx) => `
          <tr>
            <td class="row-index"><span class="num">${idx + 1}</span></td>
            <td>${escapeHtml(s.serviceName)}</td>
            <td>${escapeHtml(s.technicianName || '-')}</td>
            <td class="end"><span class="num">${formatAmount(s.cost)}</span> ${currency}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>
      <div class="subtotal-bar">إجمالي المصنوعيات: <span class="num">${formatAmount(workOrder.laborTotal)}</span> ${currency}</div>
    </section>`
      : '';

  const partsSection =
    workOrder.parts.length > 0
      ? `
    <section class="section-block">
      <h3 class="section-title">قطع الغيار المصروفة للسيارة</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th class="center" style="width:42px;">م</th>
            <th style="width:105px;">رمز القطعة</th>
            <th>اسم القطعة</th>
            <th class="center" style="width:65px;">الكمية</th>
            <th class="end" style="width:105px;">السعر (${currency})</th>
            <th class="end" style="width:115px;">الإجمالي (${currency})</th>
          </tr>
        </thead>
        <tbody>
          ${workOrder.parts
            .map(
              (p, idx) => `
          <tr>
            <td class="row-index"><span class="num">${idx + 1}</span></td>
            <td><span class="mono">${escapeHtml(p.partSku)}</span></td>
            <td>${escapeHtml(p.partName)}</td>
            <td class="center"><span class="num">${formatAmount(p.quantity)}</span></td>
            <td class="end"><span class="num">${formatAmount(p.unitPrice)}</span></td>
            <td class="end"><strong><span class="num">${formatAmount(p.totalPrice)}</span></strong></td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>
      <div class="subtotal-bar">إجمالي قطع الغيار: <span class="num">${formatAmount(workOrder.partsTotal)}</span> ${currency}</div>
    </section>`
      : '';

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
        <h2 class="doc-type">كارت صيانة / أمر شغل</h2>
        <table class="doc-meta-table">
          <tr>
            <td class="doc-meta-label">رقم الكارت</td>
            <td class="doc-meta-value"><span class="mono">${escapeHtml(workOrder.id)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">تاريخ الاستلام</td>
            <td class="doc-meta-value"><span class="num">${escapeHtml(workOrder.checkInDate)}</span></td>
          </tr>
          ${workOrder.technicianName ? `
          <tr>
            <td class="doc-meta-label">المشرف / الفني</td>
            <td class="doc-meta-value">${escapeHtml(workOrder.technicianName)}</td>
          </tr>` : ''}
        </table>
      </div>
    </header>

    <section class="info-strip two-col">
      <div>
        <h3 class="info-heading">بيانات العميل</h3>
        <p class="info-primary">${escapeHtml(workOrder.customerName)}</p>
      </div>
      <div>
        <h3 class="info-heading">بيانات المركبة</h3>
        <p class="info-primary">${escapeHtml(workOrder.vehicleName)}</p>
        <p class="info-line">رقم اللوحة: <strong class="mono">${escapeHtml(workOrder.plateNumber)}</strong></p>
        <p class="info-line">الممشى الحالي: <strong class="num">${formatAmount(workOrder.currentMileage)}</strong> كم</p>
        ${workOrder.chassisNumber ? `<p class="info-line">رقم الشاسيه: <strong class="mono">${escapeHtml(workOrder.chassisNumber)}</strong></p>` : ''}
      </div>
    </section>

    <section class="section-block">
      <h3 class="section-title">الأعطال والملاحظات المطلوبة</h3>
      <p class="notes-box">${escapeHtml(workOrder.reportedIssues || 'لا توجد أعطال مسجلة')}</p>
    </section>

    ${workOrder.inspectionNotes ? `
    <section class="section-block">
      <h3 class="section-title">ملاحظات الفحص الفني</h3>
      <p class="notes-box">${escapeHtml(workOrder.inspectionNotes)}</p>
    </section>` : ''}

    ${servicesSection}
    ${partsSection}

    ${workOrder.finalCost > 0 ? `
    <section class="summary-wrap" style="justify-content:flex-end;">
      <table class="totals-table">
        <tr>
          <td class="label">إجمالي المصنوعيات</td>
          <td class="value"><span class="num">${formatAmount(workOrder.laborTotal)}</span> ${currency}</td>
        </tr>
        <tr>
          <td class="label">إجمالي قطع الغيار</td>
          <td class="value"><span class="num">${formatAmount(workOrder.partsTotal)}</span> ${currency}</td>
        </tr>
        <tr class="grand-total">
          <td class="label" style="color:#ffffff;">الإجمالي التقديري / النهائي</td>
          <td class="value" style="color:#ffffff;"><span class="num">${formatAmount(workOrder.finalCost)}</span> ${currency}</td>
        </tr>
      </table>
    </section>` : ''}

    <section class="signatures">
      <div class="signature-box">
        <p class="signature-label">توقيع مهندس الاستقبال</p>
        <div class="signature-line"></div>
      </div>
      <div class="signature-box">
        <p class="signature-label">توقيع العميل بالموافقة والاستلام</p>
        <div class="signature-line"></div>
      </div>
    </section>

    <footer class="doc-footer">
      ${settings.footerNote ? `<p><strong>${escapeHtml(settings.footerNote)}</strong></p>` : ''}
      <p>تم استخراج أمر الشغل إلكترونياً عبر نظام إدارة الورشة</p>
    </footer>
  `;

  return wrapHtmlDocument(`كارت صيانة ${workOrder.id} - ${settings.name}`, body);
};

export const printStandaloneHtml = async (
  html: string,
  title: string
): Promise<PrintHtmlResult> => {
  // Desktop Electron path: print via a dedicated hidden BrowserWindow
  if (typeof window !== 'undefined' && window.electronAPI?.printHtml) {
    return window.electronAPI.printHtml({ html, title });
  }

  // Web browser path: print via an isolated hidden iframe so the app UI is never printed
  return new Promise<PrintHtmlResult>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.top = '-9999px';
    iframe.style.left = '-9999px';
    iframe.style.width = '210mm';
    iframe.style.height = '297mm';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1500);
    };

    const finish = (result: PrintHtmlResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    iframe.onload = () => {
      const frameWindow = iframe.contentWindow;
      if (!frameWindow) {
        finish({ ok: false, error: 'تعذّر إنشاء إطار الطباعة المعزول.' });
        return;
      }

      const triggerPrint = () => {
        try {
          frameWindow.addEventListener('afterprint', () => finish({ ok: true }), { once: true });
          frameWindow.focus();
          frameWindow.print();
          // Fallback resolve in browsers that skip afterprint inside iframes
          setTimeout(() => finish({ ok: true }), 1200);
        } catch (err) {
          finish({
            ok: false,
            error: err instanceof Error ? err.message : 'تعذّرت عملية الطباعة في المتصفح.',
          });
        }
      };

      const fontsReady = (frameWindow.document as Document & { fonts?: FontFaceSet }).fonts?.ready;
      if (fontsReady) {
        Promise.race([
          fontsReady,
          new Promise((r) => setTimeout(r, 800)),
        ]).then(triggerPrint);
      } else {
        setTimeout(triggerPrint, 200);
      }
    };

    iframe.onerror = () => {
      finish({ ok: false, error: 'حدث خطأ أثناء تحميل نموذج الطباعة.' });
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
};

export const exportStandalonePdf = async (
  html: string,
  title: string,
  fileName: string
): Promise<PrintHtmlResult> => {
  // Desktop Electron path: generates a real binary vector A4 PDF file (mPDF equivalent)
  if (typeof window !== 'undefined' && window.electronAPI?.savePdf) {
    return window.electronAPI.savePdf({ html, title, fileName });
  }

  // Web browser path: open native Print dialog on the isolated document ("Save as PDF" produces crisp vector Arabic text)
  return printStandaloneHtml(html, title);
};

