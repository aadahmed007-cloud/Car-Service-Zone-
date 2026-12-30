import { Invoice } from '../../types';

export type PrintDocumentFormat = 'a4' | 'thermal80';

export const escapeHtml = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const sanitizeImageUrl = (rawUrl?: string): string | null => {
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

export const formatAmount = (amount: number): string => {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('ar-EG', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
};

export const formatInvoiceAmount = (amount: number): string => {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

export const formatPlainNumber = (value: number): string => {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US');
};

export const formatInvoiceDate = (dateStr: string): string => {
  if (!dateStr) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return dateStr;
};

export const getBrandInitials = (name: string): string => {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'CS';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
};

export const getInvoiceStatusLabel = (status: Invoice['status']): string => {
  if (status === 'paid') return 'مدفوعة بالكامل';
  if (status === 'partial') return 'مدفوعة جزئياً';
  if (status === 'cancelled') return 'ملغاة';
  return 'غير مدفوعة';
};

export const getPaymentMethodLabel = (method?: Invoice['paymentMethod']): string => {
  if (method === 'cash') return 'نقدي';
  if (method === 'card') return 'بطاقة ائتمان';
  if (method === 'transfer') return 'تحويل بنكي';
  return '';
};

export const getBaseDocumentStyles = (): string => `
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

export const wrapHtmlDocument = (title: string, bodyContent: string): string => `<!doctype html>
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

