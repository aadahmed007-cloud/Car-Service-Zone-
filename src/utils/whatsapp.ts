import { Invoice, Vehicle, WorkOrder, WorkOrderStatus, WorkshopSettings } from '../types';

export const STATUS_AR_LABELS: Record<WorkOrderStatus, string> = {
  pending: 'تم الاستلام',
  in_progress: 'جاري الصيانة',
  waiting_parts: 'بانتظار قطع الغيار',
  waiting_invoice: 'بانتظار إصدار الفاتورة',
  ready: 'جاهز للتسليم',
  delivered: 'تم الفوترة والتسليم',
  cancelled: 'ملغي',
};

/**
 * Normalizes a phone number for WhatsApp `wa.me` links.
 * Handles Egyptian local numbers (01xxxxxxxxx -> 201xxxxxxxxx) and international numbers.
 */
export function normalizeWhatsAppPhone(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/[^\d]/g, '');
  if (!digits) return '';

  // Remove international 00 prefix if present
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Egyptian mobile numbers: 010/011/012/015 (11 digits) -> prepend 20
  if (/^01[0125]\d{8}$/.test(digits)) {
    return `20${digits.slice(1)}`;
  }

  // Egyptian landline or missing leading 0 mobile (10 digits starting with 1)
  if (/^1[0125]\d{8}$/.test(digits)) {
    return `20${digits}`;
  }

  return digits;
}

/**
 * Builds a safe WhatsApp click-to-chat URL.
 * Always returns an `https://wa.me/...` link (never `javascript:`).
 */
export function buildSafeWhatsAppUrl(phone: string | undefined | null, message: string): string {
  const normalizedPhone = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message);
  if (normalizedPhone) {
    return `https://wa.me/${normalizedPhone}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

export function buildWorkOrderWhatsAppMessage(
  workOrder: WorkOrder,
  settings: WorkshopSettings,
): string {
  const statusLabel = STATUS_AR_LABELS[workOrder.status] || workOrder.status;
  const currency = settings.currency || 'ج.م';
  const lines: string[] = [
    `مرحباً ${workOrder.customerName}،`,
    `تحديث بخصوص سيارتك من *${settings.name || 'مركز الصيانة'}*:`,
    '',
    `رقم الكارت: ${workOrder.id}`,
    `السيارة: ${workOrder.vehicleName}`,
    `رقم اللوحة: ${workOrder.plateNumber}`,
    `الحالة الحالية: *${statusLabel}*`,
  ];

  if (workOrder.status === 'ready') {
    lines.push('', 'سيارتك جاهزة الآن للاستلام في أي وقت يناسبك.');
  }

  if (workOrder.finalCost > 0) {
    lines.push(`إجمالي التكلفة التقديرية: ${workOrder.finalCost.toLocaleString('ar-EG')} ${currency}`);
  }

  if (settings.phone) {
    lines.push('', `للاستفسار: ${settings.phone}`);
  }
  if (settings.footerNote) {
    lines.push(settings.footerNote);
  }

  return lines.join('\n');
}

export function buildInvoiceWhatsAppMessage(
  invoice: Invoice,
  settings: WorkshopSettings,
): string {
  const currency = settings.currency || 'ج.م';
  const statusText =
    invoice.status === 'paid'
      ? 'مدفوعة بالكامل'
      : invoice.status === 'partial'
      ? 'مدفوعة جزئياً'
      : invoice.status === 'cancelled'
      ? 'ملغاة'
      : 'غير مدفوعة';

  const lines: string[] = [
    `مرحباً ${invoice.customerName}،`,
    `تفاصيل فاتورتك من *${settings.name || 'مركز الصيانة'}*:`,
    '',
    `رقم الفاتورة: ${invoice.id}`,
    `التاريخ: ${invoice.issueDate}`,
    `السيارة: ${invoice.vehicleName}${invoice.plateNumber ? ` (${invoice.plateNumber})` : ''}`,
    `حالة السداد: *${statusText}*`,
  ];

  if (invoice.itemsSummary && invoice.itemsSummary.length > 0) {
    lines.push('', 'البنود:');
    invoice.itemsSummary.slice(0, 12).forEach((item) => {
      lines.push(`- ${item.description}: ${item.amount.toLocaleString('ar-EG')} ${currency}`);
    });
    if (invoice.itemsSummary.length > 12) {
      lines.push(`... (+${invoice.itemsSummary.length - 12} بنود أخرى)`);
    }
  }

  lines.push('');
  if (invoice.discount > 0) {
    lines.push(`المجموع الفرعي: ${invoice.subtotal.toLocaleString('ar-EG')} ${currency}`);
    lines.push(`الخصم: ${invoice.discount.toLocaleString('ar-EG')} ${currency}`);
  }
  if (invoice.taxAmount > 0) {
    lines.push(`الضريبة: ${invoice.taxAmount.toLocaleString('ar-EG')} ${currency}`);
  }
  lines.push(`*الإجمالي النهائي: ${invoice.totalAmount.toLocaleString('ar-EG')} ${currency}*`);

  if (invoice.paidAmount > 0) {
    lines.push(`المدفوع: ${invoice.paidAmount.toLocaleString('ar-EG')} ${currency}`);
  }
  if (invoice.remainingAmount > 0) {
    lines.push(`المتبقي: ${invoice.remainingAmount.toLocaleString('ar-EG')} ${currency}`);
  }

  if (settings.phone) {
    lines.push('', `للاستفسار: ${settings.phone}`);
  }
  if (settings.footerNote) {
    lines.push(settings.footerNote);
  }

  return lines.join('\n');
}

export interface MaintenanceReminderInfo {
  lastServiceDate?: string | null;
  lastMileage?: number | null;
  nextDueDate?: string | null;
  nextDueMileage?: number | null;
  daysSinceLastService?: number | null;
}

export function buildSafeTelUrl(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const cleaned = String(rawPhone).replace(/[^\d+]/g, '');
  return cleaned ? `tel:${cleaned}` : '';
}

export function buildMaintenanceReminderMessage(
  customerName: string,
  vehicle: Pick<Vehicle, 'make' | 'model' | 'year' | 'plateNumber' | 'currentMileage'>,
  info: MaintenanceReminderInfo,
  settings: WorkshopSettings,
): string {
  const workshopName = settings.name || 'مركز الصيانة';
  const vehicleLabel = `${vehicle.make} ${vehicle.model}${vehicle.year ? ` (${vehicle.year})` : ''}`;
  const lines: string[] = [
    `مرحباً أ/ ${customerName}،`,
    `تذكير ودي من *${workshopName}* بخصوص موعد الصيانة الدورية وتغيير الزيت لسيارتك:`,
    '',
    `السيارة: ${vehicleLabel}`,
    `رقم اللوحة: ${vehicle.plateNumber}`,
  ];

  if (info.lastServiceDate) {
    lines.push(`تاريخ آخر زيارة: ${info.lastServiceDate}`);
  }
  if (typeof info.lastMileage === 'number' && info.lastMileage > 0) {
    lines.push(`قراءة العداد المسجلة: ${info.lastMileage.toLocaleString('ar-EG')} كم`);
  }
  if (typeof info.nextDueMileage === 'number' && info.nextDueMileage > 0) {
    lines.push(`موعد تغيير الزيت المقترح: عند ${info.nextDueMileage.toLocaleString('ar-EG')} كم`);
  }
  if (info.nextDueDate) {
    lines.push(`التاريخ المقترح للصيانة القادمة: ${info.nextDueDate}`);
  }

  lines.push(
    '',
    'ننصح بفحص الزيت والفلاتر والفرامل للحفاظ على أداء سيارتك وسلامتك.',
    'يسعدنا حجز موعد لك في أي وقت يناسبك!',
  );

  if (settings.phone) {
    lines.push('', `للحجز والاستفسار: ${settings.phone}`);
  }
  if (settings.address) {
    lines.push(`العنوان: ${settings.address}`);
  }

  return lines.join('\n');
}

