import { Customer, Invoice, InvoiceReturn, Payment, Vehicle, WorkOrder, WorkshopSettings } from '../../types';
import {
  escapeHtml,
  formatInvoiceAmount,
  formatInvoiceDate,
  formatPlainNumber,
  getBrandInitials,
  getInvoiceStatusLabel,
  getPaymentMethodLabel,
  sanitizeImageUrl,
} from './shared';

export interface InvoiceDocumentExtras {
  workOrder?: WorkOrder | null;
  customer?: Customer | null;
  vehicle?: Vehicle | null;
  payments?: Payment[];
  returns?: InvoiceReturn[];
}


const getClassicInvoiceStyles = (): string => `
  @page {
    size: A4 portrait;
    margin: 9mm 9mm 11mm 9mm;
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
    font-size: 9.5pt;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .inv-page {
    width: 100%;
    max-width: 210mm;
    min-height: 277mm;
    margin: 0 auto;
    padding: 7mm 8mm 6mm;
    background: #ffffff;
    border: 1px solid #cbd5e1;
    display: flex;
    flex-direction: column;
  }

  @media print {
    .inv-page {
      max-width: none;
      min-height: 275mm;
      border: 1px solid #94a3b8;
      padding: 6mm 7mm 5mm;
    }
  }

  .inv-num {
    font-variant-numeric: tabular-nums;
    unicode-bidi: isolate;
    direction: ltr;
    display: inline-block;
  }

  .inv-mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    unicode-bidi: isolate;
    direction: ltr;
    display: inline-block;
  }

  /* Header matching reference 3-column layout */
  .inv-header {
    display: grid;
    grid-template-columns: 1fr 2fr 1fr;
    align-items: center;
    gap: 12px;
    padding-bottom: 10px;
    border-bottom: 1.5px solid #94a3b8;
  }

  .inv-brand-right {
    text-align: right;
  }

  .inv-brand-name {
    margin: 0;
    font-size: 16pt;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.2;
  }

  .inv-center-block {
    text-align: center;
  }

  .inv-main-title {
    margin: 0 0 2px;
    font-size: 15pt;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.3;
  }

  .inv-subtitle {
    margin: 0;
    font-size: 9pt;
    font-weight: 700;
    color: #1e293b;
  }

  .inv-disclaimer {
    margin: 1px 0 0;
    font-size: 8pt;
    color: #334155;
  }

  .inv-logo-left {
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }

  .inv-logo-box {
    width: 112px;
    height: 66px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 4px 6px;
    overflow: hidden;
  }

  .inv-logo-box img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
  }

  .inv-logo-initials {
    font-size: 16pt;
    font-weight: 800;
    color: #1e3a5f;
    line-height: 1.1;
    letter-spacing: 0.04em;
  }

  .inv-logo-caption {
    font-size: 6.5pt;
    font-weight: 700;
    color: #475569;
    margin-top: 2px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Tax & Phone horizontal bar */
  .inv-tax-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 6px 18px;
    padding: 5px 8px;
    font-size: 8.2pt;
    color: #1e293b;
    border-bottom: 1.5px solid #94a3b8;
    font-weight: 600;
  }

  .inv-tax-item strong {
    color: #0f172a;
    font-weight: 700;
  }

  /* Signature soft steel-blue label blocks */
  .inv-label-chip {
    display: inline-block;
    background: #b1d1e5;
    color: #0f172a;
    font-weight: 800;
    font-size: 8.5pt;
    padding: 2px 10px;
    white-space: nowrap;
    line-height: 1.45;
  }

  .inv-meta-section {
    padding: 8px 4px 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .inv-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }

  .inv-meta-pair {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }

  .inv-meta-val {
    font-size: 9pt;
    font-weight: 800;
    color: #0f172a;
  }

  .inv-date-center {
    text-align: center;
    margin: -2px 0 2px;
  }

  .inv-date-center .inv-date-title {
    font-size: 8pt;
    color: #475569;
    font-weight: 600;
  }

  .inv-date-center .inv-date-val {
    font-size: 9.5pt;
    font-weight: 800;
    color: #0f172a;
  }

  /* Vehicle row mimicking reference layout */
  .inv-vehicle-grid {
    display: grid;
    grid-template-columns: 1.35fr 1.25fr 0.65fr 1.2fr 0.9fr;
    align-items: start;
    gap: 8px 12px;
    padding: 6px 4px 10px;
    border-bottom: 1.5px solid #cbd5e1;
  }

  .inv-veh-stack {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .inv-veh-col {
    text-align: center;
  }

  .inv-veh-col-label {
    font-size: 8pt;
    color: #475569;
    font-weight: 600;
    margin-bottom: 3px;
  }

  .inv-veh-col-val {
    font-size: 8.8pt;
    font-weight: 800;
    color: #0f172a;
    word-break: break-word;
  }

  /* Centerpiece Items Table with Steel-Blue Header Bar */
  .inv-table-wrap {
    flex: 1 1 auto;
    margin-top: 8px;
  }

  table.inv-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 8.8pt;
    table-layout: fixed;
  }

  table.inv-table thead {
    display: table-header-group;
  }

  table.inv-table th {
    background: #a9cbe0;
    color: #0f172a;
    font-weight: 800;
    font-size: 8.6pt;
    padding: 6px 8px;
    border-bottom: 1.5px solid #7ea9c4;
    border-left: 2px solid #ffffff;
    vertical-align: middle;
  }

  table.inv-table th:last-child {
    border-left: none;
  }

  table.inv-table th.right,
  table.inv-table td.right {
    text-align: right;
  }

  table.inv-table th.center,
  table.inv-table td.center {
    text-align: center;
  }

  table.inv-table th.left,
  table.inv-table td.left {
    text-align: left;
  }

  table.inv-table tbody tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }

  table.inv-table td {
    padding: 6.5px 8px;
    color: #0f172a;
    border-bottom: 1px solid #eef2f6;
    vertical-align: middle;
    word-wrap: break-word;
  }

  table.inv-table tbody tr:nth-child(even) td {
    background: #fafcfe;
  }

  table.inv-table tbody tr:last-child td {
    border-bottom: 1.5px solid #cbd5e1;
  }

  .inv-empty-row {
    text-align: center;
    color: #64748b;
    padding: 22px 8px !important;
    font-weight: 600;
  }

  /* Summary & Totals */
  .inv-summary {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    margin-top: 14px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .inv-summary-notes {
    flex: 1;
    font-size: 8.3pt;
    color: #334155;
    line-height: 1.65;
    padding: 6px 2px 0;
  }

  .inv-summary-notes div {
    margin-bottom: 3px;
  }

  .inv-summary-notes strong {
    color: #0f172a;
  }

  table.inv-totals {
    width: 285px;
    border-collapse: collapse;
    font-size: 8.8pt;
    flex-shrink: 0;
    border: 1px solid #cbd5e1;
  }

  table.inv-totals td {
    padding: 5.5px 10px;
    border-bottom: 1px solid #e2e8f0;
  }

  table.inv-totals td.t-label {
    text-align: right;
    color: #334155;
    font-weight: 700;
    background: #f8fafc;
    width: 58%;
  }

  table.inv-totals td.t-val {
    text-align: left;
    color: #0f172a;
    font-weight: 800;
    white-space: nowrap;
  }

  table.inv-totals tr.t-grand td {
    background: #a9cbe0;
    color: #0f172a;
    font-size: 9.8pt;
    font-weight: 800;
    border-top: 1.5px solid #7ea9c4;
    border-bottom: 1.5px solid #7ea9c4;
    padding: 7px 10px;
  }

  table.inv-totals tr.t-remaining td {
    border-bottom: none;
    background: #f8fafc;
    font-weight: 800;
  }

  /* Bottom Bar matching reference footer */
  .inv-footer {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1.5px solid #334155;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    font-size: 8.2pt;
    color: #1e293b;
    font-weight: 600;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .inv-footer-address {
    text-align: right;
  }

  .inv-footer-ref {
    text-align: left;
    color: #475569;
    white-space: nowrap;
    font-weight: 700;
  }
`;

const wrapClassicInvoiceDocument = (title: string, pageContent: string): string => `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: blob: 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:;" />
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>${getClassicInvoiceStyles()}</style>
</head>
<body>
  <main class="inv-page">${pageContent}</main>
</body>
</html>`;

export const buildInvoiceDocumentHtml = (
  invoice: Invoice,
  settings: WorkshopSettings,
  extras?: InvoiceDocumentExtras
): string => {
  const workOrder = extras?.workOrder ?? null;
  const customer = extras?.customer ?? null;
  const vehicle = extras?.vehicle ?? null;

  const safeLogoUrl = sanitizeImageUrl(settings.logoUrl);
  const currency = escapeHtml(settings.currency);
  const statusLabel = getInvoiceStatusLabel(invoice.status);
  const paymentMethodLabel = getPaymentMethodLabel(invoice.paymentMethod);

  const customerPhone = customer?.phone || '';
  const customerCode = customer?.id || workOrder?.customerId || '-';
  const rawVehicleName = workOrder?.vehicleName || invoice.vehicleName || '';
  const plateNumber = workOrder?.plateNumber || invoice.plateNumber || '-';
  // Strip duplicated trailing plate number if invoice.vehicleName already concatenates " - plate"
  const cleanVehicleName =
    plateNumber && plateNumber !== '-' && rawVehicleName.endsWith(` - ${plateNumber}`)
      ? rawVehicleName.slice(0, -(` - ${plateNumber}`.length))
      : rawVehicleName;

  const modelYear = vehicle?.year ? String(vehicle.year) : '-';
  const chassisNumber = workOrder?.chassisNumber || vehicle?.chassisNumber || '-';
  const mileageValue =
    typeof workOrder?.currentMileage === 'number' && workOrder.currentMileage > 0
      ? `${formatPlainNumber(workOrder.currentMileage)} كم`
      : typeof vehicle?.currentMileage === 'number' && vehicle.currentMileage > 0
        ? `${formatPlainNumber(vehicle.currentMileage)} كم`
        : '-';

  // Build itemized rows matching reference columns: PartNo | قطع الغيار | وصف الخدمة | السعر للوحدة | الكمية | القيمة
  const itemizedRows: Array<{
    partNo: string;
    partName: string;
    serviceDesc: string;
    unitPrice: number;
    qty: number;
    total: number;
  }> = [];

  if (workOrder && (workOrder.parts.length > 0 || workOrder.services.length > 0)) {
    workOrder.parts.forEach((p) => {
      itemizedRows.push({
        partNo: p.partSku || '-',
        partName: p.partName,
        serviceDesc: '',
        unitPrice: p.unitPrice,
        qty: p.quantity,
        total: p.totalPrice,
      });
    });
    workOrder.services.forEach((s) => {
      itemizedRows.push({
        partNo: '-',
        partName: '',
        serviceDesc: s.serviceName,
        unitPrice: s.cost,
        qty: 1,
        total: s.cost,
      });
    });
    (extras?.returns ?? []).forEach((ret) => {
      itemizedRows.push({
        partNo: ret.id,
        partName: 'إشعار خصم ومرتجع',
        serviceDesc: ret.reason,
        unitPrice: -ret.subtotalCredit,
        qty: 1,
        total: -ret.subtotalCredit,
      });
    });
  } else {
    invoice.itemsSummary.forEach((item) => {
      itemizedRows.push({
        partNo: '-',
        partName: '',
        serviceDesc: item.description,
        unitPrice: item.amount,
        qty: 1,
        total: item.amount,
      });
    });
  }

  const rowsHtml =
    itemizedRows.length > 0
      ? itemizedRows
          .map(
            (row) => `
        <tr>
          <td class="center"><span class="inv-mono">${escapeHtml(row.partNo)}</span></td>
          <td class="right">${escapeHtml(row.partName)}</td>
          <td class="right">${escapeHtml(row.serviceDesc)}</td>
          <td class="left"><span class="inv-num">${formatInvoiceAmount(row.unitPrice)}</span></td>
          <td class="center"><span class="inv-num">${formatPlainNumber(row.qty)}</span></td>
          <td class="left"><strong><span class="inv-num">${formatInvoiceAmount(row.total)}</span></strong></td>
        </tr>`
          )
          .join('')
      : `<tr><td colspan="6" class="inv-empty-row">لا توجد بنود مسجلة في هذه الفاتورة</td></tr>`;

  const taxBarItems = [
    settings.vatNumber
      ? `<span class="inv-tax-item"><strong>الرقم الضريبي:</strong> <span class="inv-mono">${escapeHtml(settings.vatNumber)}</span></span>`
      : '',
    settings.phone
      ? `<span class="inv-tax-item"><strong>تليفون:</strong> <span class="inv-num">${escapeHtml(settings.phone)}</span></span>`
      : '',
    settings.email
      ? `<span class="inv-tax-item"><strong>البريد:</strong> <span class="inv-mono">${escapeHtml(settings.email)}</span></span>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const pageContent = `
    <header class="inv-header">
      <div class="inv-brand-right">
        <h1 class="inv-brand-name">${escapeHtml(settings.name)}</h1>
      </div>

      <div class="inv-center-block">
        <h2 class="inv-main-title">${escapeHtml(settings.tagline || 'مركز خدمة وصيانة السيارات')}</h2>
        <p class="inv-subtitle">فاتورة أعمال صيانة وقطع غيار</p>
        <p class="inv-disclaimer">تشمل البنود المدرجة أدناه كافة المصنوعيات وقطع الغيار المعتمدة</p>
      </div>

      <div class="inv-logo-left">
        <div class="inv-logo-box">
          ${
            safeLogoUrl
              ? `<img src="${escapeHtml(safeLogoUrl)}" alt="${escapeHtml(settings.name)}" />`
              : `<span class="inv-logo-initials">${escapeHtml(getBrandInitials(settings.name))}</span><span class="inv-logo-caption">${escapeHtml(settings.name)}</span>`
          }
        </div>
      </div>
    </header>

    ${taxBarItems ? `<div class="inv-tax-bar">${taxBarItems}</div>` : ''}

    <section class="inv-meta-section">
      <div class="inv-date-center">
        <div class="inv-date-title">تاريخ إصدار الفاتورة</div>
        <div class="inv-date-val"><span class="inv-num">${escapeHtml(formatInvoiceDate(invoice.issueDate))}</span></div>
      </div>

      <div class="inv-meta-row">
        <div class="inv-meta-pair">
          <span class="inv-label-chip">فاتورة رقم :</span>
          <span class="inv-meta-val inv-mono">${escapeHtml(invoice.id)}</span>
        </div>

        <div class="inv-meta-pair">
          <span class="inv-label-chip">الحالة :</span>
          <span class="inv-meta-val">${escapeHtml(statusLabel)}</span>
        </div>
      </div>

      <div class="inv-meta-row">
        <div class="inv-meta-pair">
          <span class="inv-label-chip">المطلوب من السيد :</span>
          <span class="inv-meta-val">${escapeHtml(invoice.customerName)}</span>
        </div>

        <div class="inv-meta-pair">
          <span class="inv-label-chip">تليفون :</span>
          <span class="inv-meta-val inv-num">${escapeHtml(customerPhone || '-')}</span>
        </div>

        <div class="inv-meta-pair">
          <span class="inv-label-chip">رقم العميل :</span>
          <span class="inv-meta-val inv-mono">${escapeHtml(customerCode)}</span>
        </div>
      </div>
    </section>

    <section class="inv-vehicle-grid">
      <div class="inv-veh-stack">
        <div class="inv-meta-pair">
          <span class="inv-label-chip">بيانات السيارة :</span>
          <span class="inv-meta-val inv-mono">${escapeHtml(plateNumber)}</span>
        </div>
        <div class="inv-meta-pair">
          <span class="inv-label-chip">قراءة العداد :</span>
          <span class="inv-meta-val">${escapeHtml(mileageValue)}</span>
        </div>
      </div>

      <div class="inv-veh-col">
        <div class="inv-veh-col-label">السيارة</div>
        <div class="inv-veh-col-val">${escapeHtml(cleanVehicleName || '-')}</div>
      </div>

      <div class="inv-veh-col">
        <div class="inv-veh-col-label">موديل</div>
        <div class="inv-veh-col-val"><span class="inv-num">${escapeHtml(modelYear)}</span></div>
      </div>

      <div class="inv-veh-col">
        <div class="inv-veh-col-label">شاسيه</div>
        <div class="inv-veh-col-val"><span class="inv-mono">${escapeHtml(chassisNumber)}</span></div>
      </div>

      <div class="inv-veh-col">
        <div class="inv-veh-col-label">أمر شغل</div>
        <div class="inv-veh-col-val"><span class="inv-mono">${escapeHtml(invoice.workOrderId || '-')}</span></div>
      </div>
    </section>

    <section class="inv-table-wrap">
      <table class="inv-table">
        <thead>
          <tr>
            <th class="center" style="width: 122px;">PartNo</th>
            <th class="right" style="width: 24%;">قطع الغيار</th>
            <th class="right">وصف الخدمة</th>
            <th class="left" style="width: 96px;">السعر للوحدة</th>
            <th class="center" style="width: 56px;">الكمية</th>
            <th class="left" style="width: 108px;">القيمة ${currency}</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </section>

    <section class="inv-summary">
      <div class="inv-summary-notes">
        ${paymentMethodLabel ? `<div><strong>طريقة الدفع:</strong> ${escapeHtml(paymentMethodLabel)}</div>` : ''}
        ${invoice.cashBox ? `<div><strong>الخزينة المستلمة:</strong> ${escapeHtml(invoice.cashBox)}</div>` : ''}
        ${settings.footerNote ? `<div><strong>ملاحظة:</strong> ${escapeHtml(settings.footerNote)}</div>` : ''}
      </div>

      <table class="inv-totals">
        <tr>
          <td class="t-label">المجموع الفرعي</td>
          <td class="t-val"><span class="inv-num">${formatInvoiceAmount(invoice.subtotal)}</span> ${currency}</td>
        </tr>
        ${
          invoice.discount > 0
            ? `<tr>
          <td class="t-label">الخصم</td>
          <td class="t-val"><span class="inv-num">-${formatInvoiceAmount(invoice.discount)}</span> ${currency}</td>
        </tr>`
            : ''
        }
        <tr>
          <td class="t-label">ضريبة القيمة المضافة (<span class="inv-num">${formatPlainNumber(settings.vatPercentage)}%</span>)</td>
          <td class="t-val"><span class="inv-num">${formatInvoiceAmount(invoice.taxAmount)}</span> ${currency}</td>
        </tr>
        <tr class="t-grand">
          <td class="t-label" style="background:#a9cbe0; color:#0f172a;">الإجمالي النهائي</td>
          <td class="t-val"><span class="inv-num">${formatInvoiceAmount(invoice.totalAmount)}</span> ${currency}</td>
        </tr>
        <tr>
          <td class="t-label">المبلغ المدفوع</td>
          <td class="t-val"><span class="inv-num">${formatInvoiceAmount(invoice.paidAmount)}</span> ${currency}</td>
        </tr>
        <tr class="t-remaining">
          <td class="t-label">المبلغ المتبقي</td>
          <td class="t-val"><span class="inv-num">${formatInvoiceAmount(invoice.remainingAmount)}</span> ${currency}</td>
        </tr>
      </table>
    </section>

    <footer class="inv-footer">
      <div class="inv-footer-address">${escapeHtml(settings.address || settings.name)}</div>
      <div class="inv-footer-ref">فاتورة رقم <span class="inv-mono">${escapeHtml(invoice.id)}</span></div>
    </footer>
  `;

  return wrapClassicInvoiceDocument(`فاتورة ${invoice.id} - ${settings.name}`, pageContent);
};

export const buildThermalReceiptHtml = (
  invoice: Invoice,
  settings: WorkshopSettings,
  extras?: InvoiceDocumentExtras
): string => {
  const workOrder = extras?.workOrder ?? null;
  const customer = extras?.customer ?? null;
  const invoicePayments = extras?.payments ?? [];

  const currency = escapeHtml(settings.currency || 'ج.م');
  const statusLabel = getInvoiceStatusLabel(invoice.status);
  const paymentMethodLabel = getPaymentMethodLabel(invoice.paymentMethod);
  const customerPhone = customer?.phone || '';
  const plateNumber = workOrder?.plateNumber || invoice.plateNumber || '';

  const items: Array<{ desc: string; qty: number; total: number }> = [];
  if (workOrder && (workOrder.parts.length > 0 || workOrder.services.length > 0)) {
    workOrder.parts.forEach((p) => {
      items.push({ desc: p.partName, qty: p.quantity, total: p.totalPrice });
    });
    workOrder.services.forEach((s) => {
      items.push({ desc: s.serviceName, qty: 1, total: s.cost });
    });
    (extras?.returns ?? []).forEach((ret) => {
      items.push({ desc: `مرتجع (${ret.id}): ${ret.reason}`, qty: 1, total: -ret.subtotalCredit });
    });
  } else {
    invoice.itemsSummary.forEach((it) => {
      items.push({ desc: it.description, qty: 1, total: it.amount });
    });
  }

  const itemRowsHtml =
    items.length > 0
      ? items
          .map(
            (it) => `
          <tr>
            <td class="tr-desc">${escapeHtml(it.desc)}</td>
            <td class="tr-qty"><span class="tr-num">${formatPlainNumber(it.qty)}</span></td>
            <td class="tr-amt"><span class="tr-num">${formatInvoiceAmount(it.total)}</span></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="3" style="text-align:center;padding:8px 0;">لا توجد بنود مسجلة</td></tr>`;

  const paymentsBlockHtml =
    invoicePayments.length > 0
      ? `
      <div class="tr-divider"></div>
      <div class="tr-section-title">سجل الدفعات</div>
      <div class="tr-payments">
        ${invoicePayments
          .map(
            (p) => `
          <div class="tr-kv">
            <span>${escapeHtml(p.paymentDate)} (${escapeHtml(getPaymentMethodLabel(p.paymentMethod) || p.paymentMethod)})</span>
            <strong class="tr-num">${formatInvoiceAmount(p.amount)} ${currency}</strong>
          </div>`
          )
          .join('')}
      </div>`
      : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: blob: 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:;" />
  <title>${escapeHtml(`إيصال ${invoice.id} - ${settings.name}`)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: 80mm auto;
      margin: 2mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      direction: rtl;
      font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
      font-size: 9pt;
      line-height: 1.38;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .thermal-sheet {
      width: 76mm;
      max-width: 100%;
      margin: 0 auto;
      padding: 3mm 2.5mm 4mm;
      background: #ffffff;
      color: #000000;
    }
    @media print {
      .thermal-sheet {
        width: 100%;
        padding: 1mm 1.5mm 2mm;
      }
    }
    .tr-num {
      font-variant-numeric: tabular-nums;
      unicode-bidi: isolate;
      direction: ltr;
      display: inline-block;
    }
    .tr-header {
      text-align: center;
      padding-bottom: 6px;
    }
    .tr-brand {
      margin: 0;
      font-size: 13.5pt;
      font-weight: 800;
      line-height: 1.25;
    }
    .tr-sub {
      margin: 2px 0 0;
      font-size: 8pt;
      font-weight: 600;
    }
    .tr-title {
      margin: 6px 0 2px;
      font-size: 10pt;
      font-weight: 800;
      border: 1.5px solid #000000;
      padding: 2px 6px;
      display: inline-block;
    }
    .tr-divider {
      border-top: 1px dashed #000000;
      margin: 6px 0;
    }
    .tr-solid {
      border-top: 1.5px solid #000000;
      margin: 6px 0;
    }
    .tr-kv {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      font-size: 8.3pt;
      margin: 2px 0;
    }
    .tr-kv strong {
      font-weight: 800;
      text-align: left;
    }
    table.tr-items {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.1pt;
      margin: 4px 0;
    }
    table.tr-items th {
      border-bottom: 1.5px solid #000000;
      border-top: 1px solid #000000;
      padding: 4px 2px;
      font-weight: 800;
      text-align: right;
    }
    table.tr-items td {
      padding: 4px 2px;
      border-bottom: 1px dotted #64748b;
      vertical-align: top;
    }
    .tr-desc {
      text-align: right;
      word-break: break-word;
    }
    .tr-qty {
      text-align: center;
      width: 30px;
      white-space: nowrap;
    }
    .tr-amt {
      text-align: left;
      width: 62px;
      white-space: nowrap;
      font-weight: 700;
    }
    .tr-grand {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11pt;
      font-weight: 800;
      padding: 4px 0;
      border-top: 1.5px solid #000000;
      border-bottom: 1.5px solid #000000;
      margin: 4px 0;
    }
    .tr-section-title {
      font-size: 8.2pt;
      font-weight: 800;
      margin-bottom: 2px;
    }
    .tr-footer {
      text-align: center;
      font-size: 7.8pt;
      margin-top: 8px;
      font-weight: 600;
    }
    .tr-footer p {
      margin: 2px 0;
    }
  </style>
</head>
<body>
  <main class="thermal-sheet">
    <header class="tr-header">
      <h1 class="tr-brand">${escapeHtml(settings.name)}</h1>
      ${settings.tagline ? `<p class="tr-sub">${escapeHtml(settings.tagline)}</p>` : ''}
      ${settings.address ? `<p class="tr-sub">${escapeHtml(settings.address)}</p>` : ''}
      ${settings.phone ? `<p class="tr-sub">ت: <span class="tr-num">${escapeHtml(settings.phone)}</span></p>` : ''}
      ${settings.vatNumber ? `<p class="tr-sub">ضريبي: <span class="tr-num">${escapeHtml(settings.vatNumber)}</span></p>` : ''}
      <div class="tr-title">إيصال فاتورة (${escapeHtml(statusLabel)})</div>
    </header>

    <div class="tr-divider"></div>

    <section>
      <div class="tr-kv"><span>رقم الفاتورة:</span><strong class="tr-num">${escapeHtml(invoice.id)}</strong></div>
      <div class="tr-kv"><span>التاريخ:</span><strong class="tr-num">${escapeHtml(formatInvoiceDate(invoice.issueDate))}</strong></div>
      <div class="tr-kv"><span>العميل:</span><strong>${escapeHtml(invoice.customerName)}</strong></div>
      ${customerPhone ? `<div class="tr-kv"><span>الهاتف:</span><strong class="tr-num">${escapeHtml(customerPhone)}</strong></div>` : ''}
      <div class="tr-kv"><span>السيارة:</span><strong>${escapeHtml(invoice.vehicleName)}</strong></div>
      ${plateNumber ? `<div class="tr-kv"><span>اللوحة:</span><strong class="tr-num">${escapeHtml(plateNumber)}</strong></div>` : ''}
      ${paymentMethodLabel ? `<div class="tr-kv"><span>طريقة الدفع:</span><strong>${escapeHtml(paymentMethodLabel)}</strong></div>` : ''}
    </section>

    <table class="tr-items">
      <thead>
        <tr>
          <th class="tr-desc">البند</th>
          <th class="tr-qty" style="text-align:center;">ك</th>
          <th class="tr-amt" style="text-align:left;">القيمة</th>
        </tr>
      </thead>
      <tbody>
        ${itemRowsHtml}
      </tbody>
    </table>

    <section>
      <div class="tr-kv"><span>المجموع الفرعي:</span><strong class="tr-num">${formatInvoiceAmount(invoice.subtotal)} ${currency}</strong></div>
      ${invoice.discount > 0 ? `<div class="tr-kv"><span>الخصم:</span><strong class="tr-num">-${formatInvoiceAmount(invoice.discount)} ${currency}</strong></div>` : ''}
      ${invoice.taxAmount > 0 ? `<div class="tr-kv"><span>الضريبة (${formatPlainNumber(settings.vatPercentage)}%):</span><strong class="tr-num">${formatInvoiceAmount(invoice.taxAmount)} ${currency}</strong></div>` : ''}
      <div class="tr-grand">
        <span>الإجمالي</span>
        <span class="tr-num">${formatInvoiceAmount(invoice.totalAmount)} ${currency}</span>
      </div>
      <div class="tr-kv"><span>المدفوع:</span><strong class="tr-num">${formatInvoiceAmount(invoice.paidAmount)} ${currency}</strong></div>
      <div class="tr-kv"><span>المتبقي:</span><strong class="tr-num">${formatInvoiceAmount(invoice.remainingAmount)} ${currency}</strong></div>
    </section>

    ${paymentsBlockHtml}

    <div class="tr-solid"></div>
    <footer class="tr-footer">
      ${settings.footerNote ? `<p><strong>${escapeHtml(settings.footerNote)}</strong></p>` : '<p><strong>شكراً لثقتكم بنا</strong></p>'}
      <p>احتفظ بالإيصال للمتابعة والضمان</p>
    </footer>
  </main>
</body>
</html>`;
};

