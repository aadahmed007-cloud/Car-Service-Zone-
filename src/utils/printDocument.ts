import { Customer, Invoice, InvoiceReturn, Payment, ShiftClosure, Vehicle, WorkOrder, WorkshopSettings } from '../types';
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
  if (/^\/(?:api\/public\/logo\/[A-Za-z0-9-]+|assets\/images\/[A-Za-z0-9._-]+)$/.test(trimmed)) {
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

const formatInvoiceAmount = (amount: number): string => {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatPlainNumber = (value: number): string => {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US');
};

const formatInvoiceDate = (dateStr: string): string => {
  if (!dateStr) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return dateStr;
};

const getBrandInitials = (name: string): string => {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'CS';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
};

const getInvoiceStatusLabel = (status: Invoice['status']): string => {
  if (status === 'paid') return 'مدفوعة بالكامل';
  if (status === 'partial') return 'مدفوعة جزئياً';
  if (status === 'cancelled') return 'ملغاة';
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
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: blob: 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:;" />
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

export interface InvoiceDocumentExtras {
  workOrder?: WorkOrder | null;
  customer?: Customer | null;
  vehicle?: Vehicle | null;
  payments?: Payment[];
  returns?: InvoiceReturn[];
}

export type PrintDocumentFormat = 'a4' | 'thermal80';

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

export const buildShiftClosureDocumentHtml = (
  closure: ShiftClosure,
  settings: WorkshopSettings
): string => {
  const safeLogoUrl = sanitizeImageUrl(settings.logoUrl);
  const currency = escapeHtml(settings.currency);
  const totalCollected = closure.cashCollected + closure.cardCollected + closure.transferCollected;
  const diffLabel =
    Math.abs(closure.difference) < 0.01
      ? 'مطابق تماماً'
      : closure.difference > 0
        ? `زيادة (+${formatAmount(closure.difference)} ${currency})`
        : `عجز (${formatAmount(closure.difference)} ${currency})`;

  const contactLines = [
    settings.address ? `<div><span>العنوان:</span> ${escapeHtml(settings.address)}</div>` : '',
    settings.phone ? `<div><span>الهاتف:</span> <span class="num">${escapeHtml(settings.phone)}</span></div>` : '',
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
        <h2 class="doc-type">تقرير تقفيل وردية يومية</h2>
        <table class="doc-meta-table">
          <tr>
            <td class="doc-meta-label">رقم التقفيل</td>
            <td class="doc-meta-value"><span class="mono">${escapeHtml(closure.id)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">تاريخ الوردية</td>
            <td class="doc-meta-value"><span class="num">${escapeHtml(closure.shiftDate)}</span></td>
          </tr>
          <tr>
            <td class="doc-meta-label">الخزينة</td>
            <td class="doc-meta-value">${escapeHtml(closure.cashBox)}</td>
          </tr>
          <tr>
            <td class="doc-meta-label">المسؤول عن التقفيل</td>
            <td class="doc-meta-value">${escapeHtml(closure.closedBy)}</td>
          </tr>
        </table>
      </div>
    </header>

    <section class="section-block">
      <h3 class="section-title">ملخص حركة الوردية (${escapeHtml(closure.shiftDate)})</h3>
      <table class="data-table">
        <thead>
          <tr>
            <th>البند المالي</th>
            <th class="end" style="width:180px;">القيمة (${currency})</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>التحصيلات النقدية (نقدي)</td>
            <td class="end"><span class="num">${formatAmount(closure.cashCollected)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>تحصيلات البطاقة (فيزا / شبكة)</td>
            <td class="end"><span class="num">${formatAmount(closure.cardCollected)}</span> ${currency}</td>
          </tr>
          <tr>
            <td>التحويلات البنكية</td>
            <td class="end"><span class="num">${formatAmount(closure.transferCollected)}</span> ${currency}</td>
          </tr>
          <tr>
            <td><strong>إجمالي التحصيلات خلال اليوم</strong></td>
            <td class="end"><strong><span class="num">${formatAmount(totalCollected)}</span> ${currency}</strong></td>
          </tr>
          <tr>
            <td>إجمالي المصروفات المسجلة من الخزينة</td>
            <td class="end"><span class="num">${formatAmount(closure.expensesTotal)}</span> ${currency}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="summary-wrap" style="justify-content:flex-end;">
      <table class="totals-table">
        <tr>
          <td class="label">الرصيد الدفتري المتوقع</td>
          <td class="value"><span class="num">${formatAmount(closure.expectedBalance)}</span> ${currency}</td>
        </tr>
        <tr>
          <td class="label">الرصيد الفعلي المعدود</td>
          <td class="value"><span class="num">${formatAmount(closure.countedBalance)}</span> ${currency}</td>
        </tr>
        <tr class="grand-total">
          <td class="label" style="color:#ffffff;">الفارق / المطابقة</td>
          <td class="value" style="color:#ffffff;">${escapeHtml(diffLabel)}</td>
        </tr>
      </table>
    </section>

    ${closure.notes ? `
    <section class="section-block" style="margin-top:20px;">
      <h3 class="section-title">ملاحظات الوردية</h3>
      <p class="notes-box">${escapeHtml(closure.notes)}</p>
    </section>` : ''}

    <section class="signatures">
      <div class="signature-box">
        <p class="signature-label">توقيع أمين الصندوق / المحاسب</p>
        <div class="signature-line"></div>
      </div>
      <div class="signature-box">
        <p class="signature-label">اعتماد مدير الورشة</p>
        <div class="signature-line"></div>
      </div>
    </section>

    <footer class="doc-footer">
      <p>تم استخراج محضر تقفيل الوردية إلكترونياً من نظام إدارة الورشة</p>
    </footer>
  `;

  return wrapHtmlDocument(`تقفيل وردية ${closure.id} - ${settings.name}`, body);
};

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
    iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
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

const sanitizePdfFileName = (rawName: string): string => {
  const cleaned = (rawName || 'document')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  const base = cleaned || 'document';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
};

const waitForImages = (doc: Document, timeoutMs = 2500): Promise<void> => {
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return Promise.resolve();

  const loaders = imgs.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => resolve(), { once: true });
    });
  });

  return Promise.race([
    Promise.all(loaders).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
};

export const renderHtmlToPdfBlob = async (
  html: string,
  options?: { format?: PrintDocumentFormat }
): Promise<Blob> => {
  const format: PrintDocumentFormat = options?.format || 'a4';
  const isThermal = format === 'thermal80';
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const RENDER_WIDTH_PX = isThermal ? 302 : 794; // 80mm or 210mm @ 96dpi
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.top = '0';
  iframe.style.left = '-12000px';
  iframe.style.width = `${RENDER_WIDTH_PX}px`;
  iframe.style.height = isThermal ? '700px' : '1123px';
  iframe.style.border = '0';
  iframe.style.background = '#ffffff';
  iframe.style.pointerEvents = 'none';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('انتهت مهلة تحميل نموذج الفاتورة.')), 8000);
      iframe.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      iframe.onerror = () => {
        clearTimeout(timer);
        reject(new Error('تعذّر تحميل نموذج الفاتورة لتصدير PDF.'));
      };
      iframe.srcdoc = html;
      document.body.appendChild(iframe);
    });

    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin || !frameDoc.body) {
      throw new Error('تعذّر قراءة محتوى المستند لإنشاء PDF.');
    }

    const fontsReady = (frameDoc as Document & { fonts?: FontFaceSet }).fonts?.ready;
    if (fontsReady) {
      await Promise.race([fontsReady, new Promise((r) => setTimeout(r, 2000))]);
    }
    await waitForImages(frameDoc, 2500);
    // Allow final layout pass after Arabic font shaping
    await new Promise((r) => setTimeout(r, 150));

    const targetEl =
      (frameDoc.querySelector('.thermal-sheet, .inv-page, .sheet') as HTMLElement | null) ||
      frameDoc.body;
    const fullHeight = Math.max(
      targetEl.scrollHeight,
      frameDoc.documentElement.scrollHeight,
      isThermal ? 260 : 1000
    );
    iframe.style.height = `${fullHeight + 40}px`;

    const canvas = await html2canvas(targetEl, {
      scale: isThermal ? 3 : 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      width: RENDER_WIDTH_PX,
      windowWidth: RENDER_WIDTH_PX,
      logging: false,
    });

    if (isThermal) {
      const receiptWidthMm = 80;
      const receiptHeightMm = Math.max(60, (canvas.height * receiptWidthMm) / canvas.width);
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [receiptWidthMm, receiptHeightMm],
        compress: true,
      });
      pdf.addImage(
        canvas.toDataURL('image/png'),
        'PNG',
        0,
        0,
        receiptWidthMm,
        receiptHeightMm,
        undefined,
        'FAST'
      );
      return pdf.output('blob');
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageWidthMm = pdf.internal.pageSize.getWidth(); // 210mm
    const pageHeightMm = pdf.internal.pageSize.getHeight(); // 297mm
    const imgWidthMm = pageWidthMm;
    const imgHeightMm = (canvas.height * imgWidthMm) / canvas.width;

    // Slight tolerance (1.5mm) prevents spawning a blank trailing page from rounding
    if (imgHeightMm <= pageHeightMm + 1.5) {
      const imgData = canvas.toDataURL('image/png');
      pdf.addImage(imgData, 'PNG', 0, 0, imgWidthMm, Math.min(imgHeightMm, pageHeightMm), undefined, 'FAST');
    } else {
      const pxPerMm = canvas.width / pageWidthMm;
      const sliceHeightPx = Math.floor(pageHeightMm * pxPerMm);
      let yOffsetPx = 0;
      let pageIndex = 0;

      while (yOffsetPx < canvas.height) {
        const remainingPx = canvas.height - yOffsetPx;
        const currentSlicePx = Math.min(sliceHeightPx, remainingPx);
        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = currentSlicePx;
        const ctx = sliceCanvas.getContext('2d');
        if (!ctx) break;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(canvas, 0, yOffsetPx, canvas.width, currentSlicePx, 0, 0, canvas.width, currentSlicePx);

        const sliceHeightMm = (currentSlicePx * pageWidthMm) / canvas.width;
        if (pageIndex > 0) pdf.addPage();
        pdf.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidthMm, sliceHeightMm, undefined, 'FAST');

        yOffsetPx += currentSlicePx;
        pageIndex += 1;
      }
    }

    return pdf.output('blob');
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
};

const triggerBlobDownload = (blob: Blob, safeFileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

export const exportStandalonePdf = async (
  html: string,
  title: string,
  fileName: string,
  format: PrintDocumentFormat = 'a4'
): Promise<PrintHtmlResult> => {
  const safeFileName = sanitizePdfFileName(fileName);

  // Desktop Electron path: generates a real binary vector A4 PDF file (mPDF equivalent)
  if (format === 'a4' && typeof window !== 'undefined' && window.electronAPI?.savePdf) {
    return window.electronAPI.savePdf({ html, title, fileName: safeFileName });
  }

  // Web browser path: render isolated Arabic RTL HTML to a real downloadable PDF file
  try {
    const blob = await renderHtmlToPdfBlob(html, { format });
    triggerBlobDownload(blob, safeFileName);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذّر إنشاء وتنزيل ملف PDF.',
    };
  }
};

export const shareStandalonePdf = async (
  html: string,
  title: string,
  fileName: string,
  shareText?: string,
  format: PrintDocumentFormat = 'a4'
): Promise<{ ok: boolean; shared?: boolean; cancelled?: boolean; error?: string }> => {
  const safeFileName = sanitizePdfFileName(fileName);

  try {
    const blob = await renderHtmlToPdfBlob(html, { format });
    const pdfFile = new File([blob], safeFileName, { type: 'application/pdf' });

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [pdfFile] })
    ) {
      try {
        await navigator.share({
          title,
          text: shareText || title,
          files: [pdfFile],
        });
        return { ok: true, shared: true };
      } catch (shareErr) {
        if (shareErr instanceof Error && shareErr.name === 'AbortError') {
          return { ok: true, cancelled: true };
        }
        // Fallback to direct download if native share sheet fails
      }
    }

    triggerBlobDownload(blob, safeFileName);
    return { ok: true, shared: false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذّر تجهيز ملف PDF للمشاركة.',
    };
  }
};


