import { WorkOrder, WorkshopSettings } from '../../types';
import { escapeHtml, formatAmount, sanitizeImageUrl, wrapHtmlDocument } from './shared';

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

