import { ShiftClosure, WorkshopSettings } from '../../types';
import { escapeHtml, formatAmount, sanitizeImageUrl, wrapHtmlDocument } from './shared';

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

