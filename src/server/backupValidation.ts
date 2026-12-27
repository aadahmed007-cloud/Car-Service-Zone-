import crypto from 'node:crypto';
import { z } from 'zod';
import {
  BACKUP_APPLICATION_NAME,
  BACKUP_FORMAT_VERSION,
  BACKUP_SCHEMA_VERSION,
  type BackupActivityLogRecord,
  type BackupDataPayload,
  type BackupExcludedEntityInfo,
  type BackupFinancialSummary,
  type BackupRecordCollectionKey,
  type BackupRecordCounts,
  type BackupV2Document,
} from '../types/backup.ts';
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  USER_ROLES,
  WORK_ORDER_STATUSES,
  safeId,
  safeLogoUrlSchema,
} from './validation.ts';

export const REQUIRED_BACKUP_COLLECTIONS: ReadonlyArray<BackupRecordCollectionKey> = [
  'customers',
  'vehicles',
  'staffMembers',
  'suppliers',
  'parts',
  'purchaseOrders',
  'workOrders',
  'invoices',
  'payments',
  'expenses',
  'cashBoxes',
  'cashBoxTransfers',
  'shiftClosures',
  'supplierPayments',
  'invoiceReturns',
  'serviceBookings',
  'notifications',
  'historicalActivityLogs',
  'uploadedLogoFiles',
] as const;

export const CORE_LEGACY_REQUIRED_COLLECTIONS: ReadonlyArray<BackupRecordCollectionKey> = [
  'customers',
  'vehicles',
  'staffMembers',
  'suppliers',
  'parts',
  'purchaseOrders',
  'workOrders',
  'invoices',
  'payments',
  'expenses',
  'cashBoxes',
  'cashBoxTransfers',
  'shiftClosures',
  'supplierPayments',
  'invoiceReturns',
  'serviceBookings',
  'notifications',
  'historicalActivityLogs',
] as const;

export const COLLECTION_LABELS_AR: Record<BackupRecordCollectionKey | 'settings', string> = {
  settings: 'إعدادات الورشة',
  customers: 'العملاء',
  vehicles: 'السيارات',
  staffMembers: 'طاقم العمل والفنيون',
  suppliers: 'الموردون',
  parts: 'أصناف المخزون وقطع الغيار',
  purchaseOrders: 'أوامر الشراء',
  workOrders: 'أوامر الشغل (كروت الصيانة)',
  invoices: 'الفواتير',
  payments: 'مدفوعات الفواتير',
  expenses: 'المصروفات',
  cashBoxes: 'الخزائن النقدية والبنكية',
  cashBoxTransfers: 'التحويلات بين الخزائن',
  shiftClosures: 'إغلاقات الوردية اليومية',
  supplierPayments: 'مدفوعات الموردين',
  invoiceReturns: 'مرتجعات الفواتير وإشعارات الخصم',
  serviceBookings: 'الحجوزات وعروض الأسعار',
  notifications: 'الإشعارات',
  historicalActivityLogs: 'سجلات النشاط التاريخية',
  uploadedLogoFiles: 'البيانات الوصفية لملفات الشعار المرفوعة',
};

export const EXCLUDED_ENTITIES_INFO: BackupExcludedEntityInfo[] = [
  {
    entity: 'users',
    labelAr: 'حسابات الدخول وكلمات المرور (users)',
    reasonAr: 'تحتوي على معرّفات المصادقة وبيانات الدخول المشفرة (passwordHash) والبريد الإلكتروني ولا تُنقل حفاظاً على الأمان وهوية المالك.',
  },
  {
    entity: 'user_sessions',
    labelAr: 'جلسات الدخول النشطة (user_sessions)',
    reasonAr: 'توكنات جلسات مؤقتة مرتبطة بالمستخدم الحالي ولا تصلح للنقل.',
  },
  {
    entity: 'workspaces',
    labelAr: 'هوية مساحة العمل بالبنية التحتية (workspaces)',
    reasonAr: 'يتم ربط البيانات المستعادة دائماً بمساحة عمل المالك المصادق عليه حالياً دون الوثوق بأي معرّف مساحة قادم من الملف.',
  },
  {
    entity: 'rate_limits',
    labelAr: 'حدود معدل الطلبات (rate_limits)',
    reasonAr: 'بيانات حماية مؤقتة تخص الخادم.',
  },
  {
    entity: 'auth_lockouts',
    labelAr: 'حظر محاولات الدخول الفاشلة (auth_lockouts)',
    reasonAr: 'بيانات أمان تشغيلية مؤقتة خاصة بعناوين IP.',
  },
  {
    entity: 'uploaded_logo_binary_files',
    labelAr: 'الملفات الثنائية للشعار المرفوع على قرص الخادم (storage/uploads)',
    reasonAr: 'ملف JSON يحفظ البيانات الوصفية للشعار ورابطه فقط؛ الصورة المرفوعة محلياً على القرص غير مدمجة ثنائياً وقد تحتاج لإعادة رفع عند النقل لخادم آخر.',
  },
];

function roundMoneyValue(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isValidCalendarOrIsoDate(raw: string): boolean {
  const trimmed = raw.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
    const probe = new Date(Date.UTC(year, month - 1, day));
    return (
      probe.getUTCFullYear() === year &&
      probe.getUTCMonth() === month - 1 &&
      probe.getUTCDate() === day
    );
  }

  const dateTimeMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
    trimmed,
  );
  if (!dateTimeMatch) return false;

  const year = Number(dateTimeMatch[1]);
  const month = Number(dateTimeMatch[2]);
  const day = Number(dateTimeMatch[3]);
  const hour = Number(dateTimeMatch[4]);
  const minute = Number(dateTimeMatch[5]);
  const second = dateTimeMatch[6] !== undefined ? Number(dateTimeMatch[6]) : 0;

  if (
    year < 1970 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return false;
  }

  const calProbe = new Date(Date.UTC(year, month - 1, day));
  if (
    calProbe.getUTCFullYear() !== year ||
    calProbe.getUTCMonth() !== month - 1 ||
    calProbe.getUTCDate() !== day
  ) {
    return false;
  }

  const normalizedIso = trimmed.includes(' ') ? trimmed.replace(' ', 'T') + (dateTimeMatch[8] ? '' : 'Z') : trimmed;
  return !Number.isNaN(Date.parse(normalizedIso));
}

const safeText = (max = 200) => z.string().trim().max(max);
const nonEmptyText = (max = 200) => z.string().trim().min(1).max(max);
const validDateString = z
  .string()
  .trim()
  .min(8)
  .max(60)
  .refine(isValidCalendarOrIsoDate, { message: 'صيغة التاريخ غير صالحة' });
const optionalValidDateString = z
  .union([validDateString, z.null(), z.undefined(), z.literal('')])
  .optional()
  .transform((v) => (v === null || v === '' ? undefined : v));
const optionalText = (max = 500) =>
  z
    .union([z.string().trim().max(max), z.null(), z.undefined()])
    .optional()
    .transform((v) => (v === null || v === '' ? undefined : v));
const optionalEmail = z
  .union([z.string().trim().email().max(160), z.literal(''), z.null(), z.undefined()])
  .optional()
  .transform((v) => (v === null || v === '' ? undefined : v));
const optionalSafeId = z
  .union([safeId, z.literal(''), z.null(), z.undefined()])
  .optional()
  .transform((v) => (v === null || v === '' ? undefined : v));
const moneyNonNeg = z.number().finite().min(0).max(100_000_000);
const moneyPositive = z.number().finite().positive().max(100_000_000);
const finiteMoney = z.number().finite().min(-100_000_000).max(100_000_000);

const backupSettingsSchema = z.object({
  name: nonEmptyText(120),
  tagline: safeText(180).optional().default(''),
  phone: safeText(40).optional().default(''),
  email: z.union([z.string().trim().email().max(160), z.literal('')]).optional().default(''),
  address: safeText(300).optional().default(''),
  vatNumber: safeText(60).optional().default(''),
  vatPercentage: z.number().finite().min(0).max(100),
  currency: nonEmptyText(12),
  invoicePrefix: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/),
  workOrderPrefix: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/),
  footerNote: safeText(500).optional().default(''),
  logoUrl: z
    .union([safeLogoUrlSchema, z.null(), z.undefined()])
    .optional()
    .transform((v) => v ?? ''),
  updatedAt: optionalValidDateString,
});

const backupCustomerSchema = z.object({
  id: safeId,
  name: nonEmptyText(120),
  phone: nonEmptyText(40),
  email: optionalEmail,
  address: optionalText(250),
  notes: optionalText(1000),
  createdAt: validDateString,
});

const backupVehicleSchema = z.object({
  id: safeId,
  customerId: safeId,
  customerName: nonEmptyText(120),
  plateNumber: nonEmptyText(40),
  make: nonEmptyText(80),
  model: nonEmptyText(80),
  year: z.number().int().min(1950).max(2035),
  chassisNumber: safeText(60).optional().default(''),
  color: safeText(40).optional().default(''),
  currentMileage: z.number().int().min(0).max(5_000_000).optional().default(0),
});

const backupStaffSchema = z.object({
  id: safeId,
  name: nonEmptyText(120),
  username: nonEmptyText(60),
  role: z.enum(USER_ROLES),
  phone: safeText(40).optional().default(''),
  avatar: optionalText(500),
  isActive: z.boolean(),
  createdAt: optionalValidDateString,
});

const backupSupplierSchema = z.object({
  id: safeId,
  name: nonEmptyText(150),
  phone: nonEmptyText(40),
  email: optionalEmail,
  address: optionalText(250),
  totalOrders: z.number().int().min(0).max(1_000_000),
});

const backupPartSchema = z.object({
  id: safeId,
  sku: nonEmptyText(60),
  name: nonEmptyText(150),
  category: nonEmptyText(80),
  quantityInStock: z.number().int().min(0).max(1_000_000),
  reorderLevel: z.number().int().min(0).max(1_000_000),
  purchasePrice: moneyNonNeg,
  salePrice: moneyNonNeg,
  supplierId: optionalSafeId,
  supplierName: optionalText(150),
  status: z.enum(['in_stock', 'low_stock', 'out_of_stock']),
});

const backupPurchaseOrderItemSchema = z.object({
  partId: safeId,
  partName: nonEmptyText(150),
  quantity: z.number().int().min(1).max(1_000_000),
  unitCost: moneyNonNeg,
  totalCost: moneyNonNeg,
});

const backupPurchaseOrderSchema = z.object({
  id: safeId,
  supplierId: safeId,
  supplierName: nonEmptyText(150),
  orderDate: validDateString,
  status: z.enum(['pending', 'received', 'cancelled']),
  items: z.array(backupPurchaseOrderItemSchema).max(500),
  totalAmount: moneyNonNeg,
  receivedDate: optionalValidDateString,
});

const backupWorkOrderServiceSchema = z.object({
  id: safeId,
  serviceId: safeText(80),
  serviceName: nonEmptyText(180),
  cost: moneyNonNeg,
  technicianId: z.union([z.literal(''), safeId]).optional().default(''),
  technicianName: safeText(120).optional().default(''),
  status: z.enum(['pending', 'in_progress', 'completed']),
});

const backupWorkOrderPartSchema = z.object({
  id: safeId,
  partId: safeId,
  partName: nonEmptyText(150),
  partSku: safeText(60).optional().default(''),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: moneyNonNeg,
  totalPrice: moneyNonNeg,
});

const backupWorkOrderSchema = z.object({
  id: safeId,
  vehicleId: safeId,
  customerId: safeId,
  customerName: nonEmptyText(120),
  vehicleName: nonEmptyText(180),
  plateNumber: nonEmptyText(40),
  chassisNumber: safeText(60).optional().default(''),
  currentMileage: z.number().int().min(0).max(5_000_000).optional().default(0),
  technicianId: z.union([z.literal(''), safeId]).optional().default(''),
  technicianName: safeText(120).optional().default(''),
  status: z.enum(WORK_ORDER_STATUSES),
  reportedIssues: safeText(2000).optional().default(''),
  inspectionNotes: optionalText(2000),
  checkInDate: validDateString,
  estimatedCompletionDate: optionalValidDateString,
  completionDate: optionalValidDateString,
  services: z.array(backupWorkOrderServiceSchema).max(300),
  parts: z.array(backupWorkOrderPartSchema).max(300),
  laborTotal: moneyNonNeg,
  partsTotal: moneyNonNeg,
  estimatedCost: moneyNonNeg,
  finalCost: moneyNonNeg,
  invoiceId: optionalSafeId,
  createdBy: safeText(120).optional().default(''),
  createdAt: optionalValidDateString,
});

const backupInvoiceItemSummarySchema = z.object({
  description: nonEmptyText(300),
  amount: finiteMoney,
});

const backupInvoiceSchema = z.object({
  id: safeId,
  workOrderId: safeId,
  customerName: nonEmptyText(120),
  vehicleName: nonEmptyText(180),
  plateNumber: nonEmptyText(40),
  issueDate: validDateString,
  subtotal: moneyNonNeg,
  discount: moneyNonNeg,
  taxAmount: moneyNonNeg,
  totalAmount: moneyNonNeg,
  paidAmount: moneyNonNeg,
  remainingAmount: moneyNonNeg,
  status: z.enum(['unpaid', 'partial', 'paid', 'cancelled']),
  paymentMethod: z
    .union([z.enum(PAYMENT_METHODS), z.null(), z.undefined()])
    .optional()
    .transform((v) => v ?? undefined),
  cashBox: optionalText(120),
  itemsSummary: z.array(backupInvoiceItemSummarySchema).max(500),
  cancelledAt: optionalValidDateString,
  cancelledBy: optionalText(120),
  cancellationReason: optionalText(400),
  createdAt: optionalValidDateString,
});

const backupPaymentSchema = z.object({
  id: safeId,
  invoiceId: safeId,
  amount: finiteMoney.refine((v) => Math.abs(v) > 0, {
    message: 'قيمة السند المالي لا يمكن أن تساوي صفراً',
  }),
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentDate: validDateString,
  cashBox: nonEmptyText(120),
  receivedBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupExpenseSchema = z.object({
  id: safeId,
  category: z.enum(EXPENSE_CATEGORIES),
  amount: moneyPositive,
  expenseDate: validDateString,
  description: nonEmptyText(500),
  cashBox: nonEmptyText(120),
  paidBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupCashBoxSchema = z.object({
  id: safeId,
  name: nonEmptyText(120),
  balance: finiteMoney,
});

const backupCashBoxTransferSchema = z.object({
  id: safeId,
  fromCashBox: nonEmptyText(120),
  toCashBox: nonEmptyText(120),
  amount: moneyPositive,
  transferDate: validDateString,
  notes: optionalText(500),
  createdBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupShiftClosureSchema = z.object({
  id: safeId,
  cashBox: nonEmptyText(120),
  shiftDate: validDateString,
  expectedBalance: finiteMoney,
  countedBalance: moneyNonNeg,
  difference: finiteMoney,
  cashCollected: moneyNonNeg,
  cardCollected: moneyNonNeg,
  transferCollected: moneyNonNeg,
  expensesTotal: moneyNonNeg,
  notes: optionalText(500),
  closedBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupSupplierPaymentSchema = z.object({
  id: safeId,
  supplierId: safeId,
  supplierName: nonEmptyText(150),
  purchaseOrderId: optionalSafeId,
  amount: moneyPositive,
  paymentMethod: z.enum(PAYMENT_METHODS),
  cashBox: nonEmptyText(120),
  paymentDate: validDateString,
  notes: optionalText(500),
  paidBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupInvoiceReturnItemSchema = z.object({
  partId: safeId,
  partName: nonEmptyText(150),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: moneyNonNeg,
  totalAmount: moneyNonNeg,
});

const backupInvoiceReturnSchema = z.object({
  id: safeId,
  invoiceId: safeId,
  workOrderId: optionalSafeId,
  customerName: nonEmptyText(120),
  plateNumber: nonEmptyText(40),
  returnDate: validDateString,
  reason: nonEmptyText(400),
  restockParts: z.boolean(),
  returnedParts: z.array(backupInvoiceReturnItemSchema).max(200),
  serviceCreditAmount: moneyNonNeg,
  subtotalCredit: moneyNonNeg,
  taxCredit: moneyNonNeg,
  totalCredit: moneyNonNeg,
  refundAmount: moneyNonNeg,
  refundCashBox: optionalText(120),
  createdBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupServiceBookingSchema = z.object({
  id: safeId,
  kind: z.enum(['appointment', 'quote']),
  customerId: safeId,
  customerName: nonEmptyText(120),
  vehicleId: safeId,
  vehicleName: nonEmptyText(180),
  plateNumber: nonEmptyText(40),
  scheduledDate: validDateString,
  scheduledTime: z
    .union([z.string().trim().regex(/^\d{2}:\d{2}$/), z.null(), z.undefined(), z.literal('')])
    .optional()
    .transform((v) => (v === null || v === '' ? undefined : v)),
  requestedServices: nonEmptyText(1000),
  estimatedCost: moneyNonNeg,
  notes: optionalText(1000),
  status: z.enum(['scheduled', 'quoted', 'converted', 'cancelled']),
  workOrderId: optionalSafeId,
  createdBy: safeText(120),
  createdAt: optionalValidDateString,
});

const backupNotificationSchema = z.object({
  id: safeId,
  title: nonEmptyText(200),
  message: nonEmptyText(1000),
  type: z.enum(['stock', 'invoice', 'workorder', 'info']),
  date: validDateString,
  isRead: z.boolean(),
  createdAt: optionalValidDateString,
});

const backupHistoricalActivityLogSchema = z.object({
  id: safeId,
  userName: safeText(120),
  action: nonEmptyText(150),
  details: safeText(1000),
  severity: z.enum(['info', 'warning', 'critical']).optional().default('info'),
  timestamp: validDateString,
  createdAt: optionalValidDateString,
});

const backupUploadedLogoMetaSchema = z.object({
  id: safeId,
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  sizeBytes: z.number().int().min(1).max(10 * 1024 * 1024),
  createdAt: validDateString,
});

export function computeRecordCounts(data: BackupDataPayload): BackupRecordCounts {
  return {
    customers: data.customers.length,
    vehicles: data.vehicles.length,
    staffMembers: data.staffMembers.length,
    suppliers: data.suppliers.length,
    parts: data.parts.length,
    purchaseOrders: data.purchaseOrders.length,
    workOrders: data.workOrders.length,
    invoices: data.invoices.length,
    payments: data.payments.length,
    expenses: data.expenses.length,
    cashBoxes: data.cashBoxes.length,
    cashBoxTransfers: data.cashBoxTransfers.length,
    shiftClosures: data.shiftClosures.length,
    supplierPayments: data.supplierPayments.length,
    invoiceReturns: data.invoiceReturns.length,
    serviceBookings: data.serviceBookings.length,
    notifications: data.notifications.length,
    historicalActivityLogs: data.historicalActivityLogs.length,
    uploadedLogoFiles: data.uploadedLogoFiles.length,
  };
}

export function computeFinancialSummary(data: BackupDataPayload): BackupFinancialSummary {
  return {
    totalCashBoxBalance: roundMoneyValue(data.cashBoxes.reduce((s, r) => s + r.balance, 0)),
    totalInvoicesAmount: roundMoneyValue(data.invoices.reduce((s, r) => s + r.totalAmount, 0)),
    totalInvoicesPaid: roundMoneyValue(data.invoices.reduce((s, r) => s + r.paidAmount, 0)),
    totalInvoicesRemaining: roundMoneyValue(data.invoices.reduce((s, r) => s + r.remainingAmount, 0)),
    totalPaymentsAmount: roundMoneyValue(data.payments.reduce((s, r) => s + r.amount, 0)),
    totalExpensesAmount: roundMoneyValue(data.expenses.reduce((s, r) => s + r.amount, 0)),
    totalSupplierPaymentsAmount: roundMoneyValue(data.supplierPayments.reduce((s, r) => s + r.amount, 0)),
    totalInvoiceReturnsCredit: roundMoneyValue(data.invoiceReturns.reduce((s, r) => s + r.totalCredit, 0)),
    totalInvoiceReturnsRefund: roundMoneyValue(data.invoiceReturns.reduce((s, r) => s + r.refundAmount, 0)),
    totalPurchaseOrdersAmount: roundMoneyValue(data.purchaseOrders.reduce((s, r) => s + r.totalAmount, 0)),
    totalCashBoxTransfersAmount: roundMoneyValue(data.cashBoxTransfers.reduce((s, r) => s + r.amount, 0)),
    totalInventoryQuantity: data.parts.reduce((s, r) => s + r.quantityInStock, 0),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export interface ParsedBackupAnalysis {
  isValidForRestore: boolean;
  formatKind: 'v2' | 'legacy_complete' | 'legacy_incomplete' | 'unsupported' | 'invalid';
  application: string;
  backupVersion: string;
  schemaVersion: string;
  exportedAt: string | null;
  missingCollections: string[];
  errors: string[];
  warnings: string[];
  normalizedData: BackupDataPayload | null;
  recordCounts: BackupRecordCounts;
  financialSummary: BackupFinancialSummary;
}

const EMPTY_COUNTS: BackupRecordCounts = {
  customers: 0,
  vehicles: 0,
  staffMembers: 0,
  suppliers: 0,
  parts: 0,
  purchaseOrders: 0,
  workOrders: 0,
  invoices: 0,
  payments: 0,
  expenses: 0,
  cashBoxes: 0,
  cashBoxTransfers: 0,
  shiftClosures: 0,
  supplierPayments: 0,
  invoiceReturns: 0,
  serviceBookings: 0,
  notifications: 0,
  historicalActivityLogs: 0,
  uploadedLogoFiles: 0,
};

const EMPTY_FIN_SUMMARY: BackupFinancialSummary = {
  totalCashBoxBalance: 0,
  totalInvoicesAmount: 0,
  totalInvoicesPaid: 0,
  totalInvoicesRemaining: 0,
  totalPaymentsAmount: 0,
  totalExpensesAmount: 0,
  totalSupplierPaymentsAmount: 0,
  totalInvoiceReturnsCredit: 0,
  totalInvoiceReturnsRefund: 0,
  totalPurchaseOrdersAmount: 0,
  totalCashBoxTransfersAmount: 0,
  totalInventoryQuantity: 0,
};

function checkDuplicates<T extends { id: string }>(
  items: T[],
  collectionLabel: string,
  errors: string[],
): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      duplicates.add(item.id);
    } else {
      seen.add(item.id);
    }
  }
  if (duplicates.size > 0) {
    errors.push(`توجد معرّفات مكررة في (${collectionLabel}): ${[...duplicates].slice(0, 5).join('، ')}`);
  }
  return seen;
}

export function analyzeAndValidateBackupPayload(rawPayload: unknown): ParsedBackupAnalysis {
  const errors: string[] = [];
  const warnings: string[] = [];
  const missingCollections: string[] = [];

  if (!isPlainObject(rawPayload)) {
    return {
      isValidForRestore: false,
      formatKind: 'invalid',
      application: 'غير معروف',
      backupVersion: 'غير معروف',
      schemaVersion: 'غير معروف',
      exportedAt: null,
      missingCollections: [],
      errors: ['ملف النسخة الاحتياطية غير صالح: يجب أن يكون كائن JSON صحيحاً.'],
      warnings: [],
      normalizedData: null,
      recordCounts: { ...EMPTY_COUNTS },
      financialSummary: { ...EMPTY_FIN_SUMMARY },
    };
  }

  let formatKind: ParsedBackupAnalysis['formatKind'] = 'invalid';
  let application = 'غير معروف';
  let backupVersion = 'غير معروف';
  let schemaVersion = 'غير معروف';
  let exportedAt: string | null = null;
  let rawDataObj: Record<string, unknown> | null = null;
  let declaredRecordCounts: Record<string, unknown> | null = null;

  // Detect v2.0 structured backup vs legacy flat backup
  if ('metadata' in rawPayload || 'data' in rawPayload) {
    if (!isPlainObject(rawPayload.metadata) || !isPlainObject(rawPayload.data)) {
      return {
        isValidForRestore: false,
        formatKind: 'invalid',
        application,
        backupVersion,
        schemaVersion,
        exportedAt,
        missingCollections: [],
        errors: ['بنية النسخة الاحتياطية غير مكتملة: يجب وجود الحقلين metadata و data ككائنات صالحة.'],
        warnings: [],
        normalizedData: null,
        recordCounts: { ...EMPTY_COUNTS },
        financialSummary: { ...EMPTY_FIN_SUMMARY },
      };
    }

    const meta = rawPayload.metadata;
    application = typeof meta.application === 'string' ? meta.application.trim() : '';
    backupVersion = typeof meta.backupVersion === 'string' ? meta.backupVersion.trim() : '';
    schemaVersion = typeof meta.schemaVersion === 'string' ? meta.schemaVersion.trim() : '';
    exportedAt = typeof meta.exportedAt === 'string' ? meta.exportedAt.trim() : null;

    if (application !== BACKUP_APPLICATION_NAME) {
      errors.push(`اسم التطبيق في النسخة (${application || 'فارغ'}) لا يطابق "${BACKUP_APPLICATION_NAME}".`);
    }

    if (backupVersion !== BACKUP_FORMAT_VERSION) {
      return {
        isValidForRestore: false,
        formatKind: 'unsupported',
        application: application || 'غير معروف',
        backupVersion: backupVersion || 'غير معروف',
        schemaVersion: schemaVersion || 'غير معروف',
        exportedAt,
        missingCollections: [],
        errors: [`إصدار النسخة الاحتياطية (${backupVersion || 'غير محدد'}) غير مدعوم في هذا الإصدار.`],
        warnings: [],
        normalizedData: null,
        recordCounts: { ...EMPTY_COUNTS },
        financialSummary: { ...EMPTY_FIN_SUMMARY },
      };
    }

    if (schemaVersion !== BACKUP_SCHEMA_VERSION) {
      return {
        isValidForRestore: false,
        formatKind: 'unsupported',
        application: application || BACKUP_APPLICATION_NAME,
        backupVersion,
        schemaVersion: schemaVersion || 'غير معروف',
        exportedAt,
        missingCollections: [],
        errors: [`إصدار المخطط (schemaVersion: ${schemaVersion || 'غير محدد'}) غير متوافق مع التطبيق الحالي (${BACKUP_SCHEMA_VERSION}).`],
        warnings: [],
        normalizedData: null,
        recordCounts: { ...EMPTY_COUNTS },
        financialSummary: { ...EMPTY_FIN_SUMMARY },
      };
    }

    if (!exportedAt || !isValidCalendarOrIsoDate(exportedAt)) {
      errors.push('تاريخ إنشاء النسخة الاحتياطية (metadata.exportedAt) مفقود أو بصيغة غير صالحة.');
    }

    if (!isPlainObject(meta.recordCounts)) {
      errors.push('بيانات عدّاد السجلات (metadata.recordCounts) مفقودة أو غير صالحة.');
    } else {
      declaredRecordCounts = meta.recordCounts;
    }

    formatKind = 'v2';
    rawDataObj = rawPayload.data;
  } else {
    // Legacy flat format detection
    const legacyApp = typeof rawPayload.appName === 'string' ? rawPayload.appName.trim() : '';
    const legacyVersion = typeof rawPayload.version === 'string' ? rawPayload.version.trim() : '';
    exportedAt = typeof rawPayload.exportedAt === 'string' ? rawPayload.exportedAt.trim() : null;

    const SUPPORTED_LEGACY_VERSIONS = new Set(['1.0', '1.0.0', '2.0.0', '']);
    if (!SUPPORTED_LEGACY_VERSIONS.has(legacyVersion)) {
      return {
        isValidForRestore: false,
        formatKind: 'unsupported',
        application: legacyApp || BACKUP_APPLICATION_NAME,
        backupVersion: legacyVersion,
        schemaVersion: 'legacy',
        exportedAt,
        missingCollections: [],
        errors: [`إصدار النسخة الاحتياطية (${legacyVersion}) غير مدعوم.`],
        warnings: [],
        normalizedData: null,
        recordCounts: { ...EMPTY_COUNTS },
        financialSummary: { ...EMPTY_FIN_SUMMARY },
      };
    }

    const hasAnyLegacyKey =
      'settings' in rawPayload ||
      'customers' in rawPayload ||
      'vehicles' in rawPayload ||
      'parts' in rawPayload ||
      'cashBoxes' in rawPayload ||
      'workOrders' in rawPayload ||
      'invoices' in rawPayload;

    if (!hasAnyLegacyKey) {
      return {
        isValidForRestore: false,
        formatKind: 'invalid',
        application: legacyApp || 'غير معروف',
        backupVersion: legacyVersion || 'غير معروف',
        schemaVersion: 'غير معروف',
        exportedAt,
        missingCollections: [],
        errors: ['تنسيق ملف النسخة الاحتياطية غير معروف ولا يحتوي على أقسام بيانات صالحة.'],
        warnings: [],
        normalizedData: null,
        recordCounts: { ...EMPTY_COUNTS },
        financialSummary: { ...EMPTY_FIN_SUMMARY },
      };
    }

    application = legacyApp || BACKUP_APPLICATION_NAME;
    backupVersion = legacyVersion || '1.0-legacy';
    schemaVersion = 'legacy';
    if (exportedAt && !isValidCalendarOrIsoDate(exportedAt)) {
      errors.push('تاريخ التصدير (exportedAt) في النسخة القديمة بصيغة غير صالحة.');
    }

    // Build canonical rawDataObj from legacy keys WITHOUT silently inventing missing collections!
    rawDataObj = {
      settings: rawPayload.settings,
      customers: rawPayload.customers,
      vehicles: rawPayload.vehicles,
      staffMembers: 'staffMembers' in rawPayload ? rawPayload.staffMembers : rawPayload.users,
      suppliers: rawPayload.suppliers,
      parts: rawPayload.parts,
      purchaseOrders: rawPayload.purchaseOrders,
      workOrders: rawPayload.workOrders,
      invoices: rawPayload.invoices,
      payments: rawPayload.payments,
      expenses: rawPayload.expenses,
      cashBoxes: rawPayload.cashBoxes,
      cashBoxTransfers: rawPayload.cashBoxTransfers,
      shiftClosures: rawPayload.shiftClosures,
      supplierPayments: rawPayload.supplierPayments,
      invoiceReturns: rawPayload.invoiceReturns,
      serviceBookings: rawPayload.serviceBookings,
      notifications: rawPayload.notifications,
      historicalActivityLogs:
        'historicalActivityLogs' in rawPayload ? rawPayload.historicalActivityLogs : rawPayload.activityLogs,
      uploadedLogoFiles: 'uploadedLogoFiles' in rawPayload ? rawPayload.uploadedLogoFiles : [],
    };
    formatKind = 'legacy_complete';
  }

  // Verify presence of settings & required collections (never silently fill missing collections!)
  const requiredList =
    formatKind === 'v2' ? REQUIRED_BACKUP_COLLECTIONS : CORE_LEGACY_REQUIRED_COLLECTIONS;

  if (!isPlainObject(rawDataObj.settings)) {
    missingCollections.push(COLLECTION_LABELS_AR.settings);
    errors.push(`القسم المطلوب مفقود أو غير صالح: ${COLLECTION_LABELS_AR.settings}.`);
  }

  for (const key of requiredList) {
    const val = rawDataObj[key];
    if (val === undefined || val === null) {
      missingCollections.push(COLLECTION_LABELS_AR[key]);
      errors.push(`المجموعة المطلوبة مفقودة: ${COLLECTION_LABELS_AR[key]} (${key}).`);
    } else if (!Array.isArray(val)) {
      errors.push(`المجموعة (${COLLECTION_LABELS_AR[key]}) يجب أن تكون مصفوفة.`);
    }
  }

  if (formatKind === 'legacy_complete') {
    if (missingCollections.length > 0) {
      formatKind = 'legacy_incomplete';
      warnings.push(
        `هذه نسخة احتياطية بالتنسيق القديم (${backupVersion}) وهي غير مكتملة؛ تنقصها الأقسام التالية: ${missingCollections.join('، ')}.`,
      );
      errors.push(
        'تم رفض الاستعادة الكاملة لأن النسخة الاحتياطية القديمة ناقصة ولا تحتوي على جميع السجلات المالية والتشغيلية المطلوبة.',
      );
    } else {
      warnings.push(
        `تم اكتشاف نسخة احتياطية مكتملة بالتنسيق القديم (${backupVersion}). سيتم تحويلها للتنسيق الموحد، مع ملاحظة غياب طوابع الإنشاء التفصيلية (createdAt) لبعض السجلات القديمة وغياب البيانات الوصفية للشعار المرفوع.`,
      );
    }
  }

  // Helper to validate each array item cleanly with Zod
  const parseCollection = <T>(
    key: BackupRecordCollectionKey,
    schema: z.ZodType<T>,
  ): T[] => {
    const raw = rawDataObj?.[key];
    if (!Array.isArray(raw)) return [];
    const parsedItems: T[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const res = schema.safeParse(raw[i]);
      if (!res.success) {
        const issue = res.error.issues[0];
        const pathTxt = issue?.path?.length ? ` (${issue.path.join('.')})` : '';
        errors.push(
          `خطأ في (${COLLECTION_LABELS_AR[key]}) سجل رقم ${i + 1}${pathTxt}: ${issue?.message || 'بيانات غير صالحة'}`,
        );
        if (errors.length >= 25) break;
      } else {
        parsedItems.push(res.data);
      }
    }
    return parsedItems;
  };

  const settingsParse = isPlainObject(rawDataObj.settings)
    ? backupSettingsSchema.safeParse(rawDataObj.settings)
    : null;
  if (settingsParse && !settingsParse.success) {
    const issue = settingsParse.error.issues[0];
    errors.push(
      `خطأ في (${COLLECTION_LABELS_AR.settings})${issue?.path?.length ? ` (${issue.path.join('.')})` : ''}: ${issue?.message || 'بيانات غير صالحة'}`,
    );
  }

  const parsedSettings = settingsParse?.success
    ? settingsParse.data
    : {
        name: 'Car Service Zone',
        tagline: '',
        phone: '',
        email: '',
        address: '',
        vatNumber: '',
        vatPercentage: 14,
        currency: 'ج.م',
        invoicePrefix: 'INV-2026-',
        workOrderPrefix: 'JC-2026-',
        footerNote: '',
        logoUrl: '',
        updatedAt: undefined,
      };

  const normalizedData: BackupDataPayload = {
    settings: parsedSettings,
    customers: parseCollection('customers', backupCustomerSchema),
    vehicles: parseCollection('vehicles', backupVehicleSchema),
    staffMembers: parseCollection('staffMembers', backupStaffSchema),
    suppliers: parseCollection('suppliers', backupSupplierSchema),
    parts: parseCollection('parts', backupPartSchema),
    purchaseOrders: parseCollection('purchaseOrders', backupPurchaseOrderSchema),
    workOrders: parseCollection('workOrders', backupWorkOrderSchema),
    invoices: parseCollection('invoices', backupInvoiceSchema),
    payments: parseCollection('payments', backupPaymentSchema),
    expenses: parseCollection('expenses', backupExpenseSchema),
    cashBoxes: parseCollection('cashBoxes', backupCashBoxSchema),
    cashBoxTransfers: parseCollection('cashBoxTransfers', backupCashBoxTransferSchema),
    shiftClosures: parseCollection('shiftClosures', backupShiftClosureSchema),
    supplierPayments: parseCollection('supplierPayments', backupSupplierPaymentSchema),
    invoiceReturns: parseCollection('invoiceReturns', backupInvoiceReturnSchema),
    serviceBookings: parseCollection('serviceBookings', backupServiceBookingSchema),
    notifications: parseCollection('notifications', backupNotificationSchema),
    historicalActivityLogs: parseCollection('historicalActivityLogs', backupHistoricalActivityLogSchema),
    uploadedLogoFiles: parseCollection('uploadedLogoFiles', backupUploadedLogoMetaSchema),
  };

  const actualCounts = computeRecordCounts(normalizedData);
  const financialSummary = computeFinancialSummary(normalizedData);

  // Verify metadata.recordCounts matches actual lengths in v2.0
  if (formatKind === 'v2' && declaredRecordCounts) {
    for (const key of REQUIRED_BACKUP_COLLECTIONS) {
      const declared = declaredRecordCounts[key];
      if (typeof declared !== 'number' || !Number.isInteger(declared) || declared < 0) {
        errors.push(`عدّاد السجلات غير صالح للمجموعة (${COLLECTION_LABELS_AR[key]}) في metadata.recordCounts.`);
      } else if (Array.isArray(rawDataObj[key]) && declared !== (rawDataObj[key] as unknown[]).length) {
        errors.push(
          `عدم تطابق عدد السجلات في (${COLLECTION_LABELS_AR[key]}): المسجل في البيانات الوصفية (${declared}) لا يطابق العدد الفعلي (${(rawDataObj[key] as unknown[]).length}).`,
        );
      }
    }
  }

  // Only run duplicate & referential checks if all required collections exist cleanly
  if (missingCollections.length === 0) {
    const customerIds = checkDuplicates(normalizedData.customers, COLLECTION_LABELS_AR.customers, errors);
    const vehicleIds = checkDuplicates(normalizedData.vehicles, COLLECTION_LABELS_AR.vehicles, errors);
    checkDuplicates(normalizedData.staffMembers, COLLECTION_LABELS_AR.staffMembers, errors);
    const supplierIds = checkDuplicates(normalizedData.suppliers, COLLECTION_LABELS_AR.suppliers, errors);
    const partIds = checkDuplicates(normalizedData.parts, COLLECTION_LABELS_AR.parts, errors);
    const poIds = checkDuplicates(normalizedData.purchaseOrders, COLLECTION_LABELS_AR.purchaseOrders, errors);
    const woIds = checkDuplicates(normalizedData.workOrders, COLLECTION_LABELS_AR.workOrders, errors);
    const invoiceIds = checkDuplicates(normalizedData.invoices, COLLECTION_LABELS_AR.invoices, errors);
    checkDuplicates(normalizedData.payments, COLLECTION_LABELS_AR.payments, errors);
    checkDuplicates(normalizedData.expenses, COLLECTION_LABELS_AR.expenses, errors);
    checkDuplicates(normalizedData.cashBoxes, COLLECTION_LABELS_AR.cashBoxes, errors);
    checkDuplicates(normalizedData.cashBoxTransfers, COLLECTION_LABELS_AR.cashBoxTransfers, errors);
    checkDuplicates(normalizedData.shiftClosures, COLLECTION_LABELS_AR.shiftClosures, errors);
    checkDuplicates(normalizedData.supplierPayments, COLLECTION_LABELS_AR.supplierPayments, errors);
    checkDuplicates(normalizedData.invoiceReturns, COLLECTION_LABELS_AR.invoiceReturns, errors);
    checkDuplicates(normalizedData.serviceBookings, COLLECTION_LABELS_AR.serviceBookings, errors);
    checkDuplicates(normalizedData.notifications, COLLECTION_LABELS_AR.notifications, errors);
    checkDuplicates(normalizedData.historicalActivityLogs, COLLECTION_LABELS_AR.historicalActivityLogs, errors);
    checkDuplicates(normalizedData.uploadedLogoFiles, COLLECTION_LABELS_AR.uploadedLogoFiles, errors);

    // Unique SKU in parts
    const seenSkus = new Set<string>();
    for (const part of normalizedData.parts) {
      const skuKey = part.sku.trim().toLowerCase();
      if (seenSkus.has(skuKey)) {
        errors.push(`رمز القطعة (SKU) مكرر في المخزون: ${part.sku}`);
      } else {
        seenSkus.add(skuKey);
      }
    }

    // Unique cashBox names
    const cashBoxNames = new Set<string>();
    for (const cb of normalizedData.cashBoxes) {
      if (cashBoxNames.has(cb.name)) {
        errors.push(`اسم الخزينة مكرر: ${cb.name}`);
      } else {
        cashBoxNames.add(cb.name);
      }
      if (cb.balance < 0) {
        warnings.push(`الخزينة "${cb.name}" تحتوي على رصيد سالب (${cb.balance}).`);
      }
    }

    // Relationship & financial integrity checks
    for (const v of normalizedData.vehicles) {
      if (!customerIds.has(v.customerId)) {
        errors.push(`المركبة (${v.id} - ${v.plateNumber}) تشير إلى عميل غير موجود (${v.customerId}).`);
      }
    }

    for (const part of normalizedData.parts) {
      if (part.supplierId && !supplierIds.has(part.supplierId)) {
        errors.push(`قطعة الغيار (${part.id} - ${part.name}) تشير إلى مورد غير موجود (${part.supplierId}).`);
      }
    }

    for (const po of normalizedData.purchaseOrders) {
      if (!supplierIds.has(po.supplierId)) {
        errors.push(`أمر الشراء (${po.id}) يشير إلى مورد غير موجود (${po.supplierId}).`);
      }
      for (const item of po.items) {
        if (!partIds.has(item.partId)) {
          errors.push(`أمر الشراء (${po.id}) يشير إلى قطعة غير موجودة (${item.partId}).`);
        }
      }
    }

    for (const wo of normalizedData.workOrders) {
      if (!customerIds.has(wo.customerId)) {
        errors.push(`أمر الشغل (${wo.id}) يشير إلى عميل غير موجود (${wo.customerId}).`);
      }
      if (!vehicleIds.has(wo.vehicleId)) {
        errors.push(`أمر الشغل (${wo.id}) يشير إلى مركبة غير موجودة (${wo.vehicleId}).`);
      }
      if (wo.invoiceId && !invoiceIds.has(wo.invoiceId)) {
        errors.push(`أمر الشغل (${wo.id}) يشير إلى فاتورة غير موجودة (${wo.invoiceId}).`);
      }
      const svcIds = new Set<string>();
      for (const svc of wo.services) {
        if (svcIds.has(svc.id)) {
          errors.push(`أمر الشغل (${wo.id}) يحتوي على معرّف خدمة مكرر (${svc.id}).`);
        }
        svcIds.add(svc.id);
      }
      const woPartRowIds = new Set<string>();
      for (const wp of wo.parts) {
        if (woPartRowIds.has(wp.id)) {
          errors.push(`أمر الشغل (${wo.id}) يحتوي على معرّف سطر قطعة مكرر (${wp.id}).`);
        }
        woPartRowIds.add(wp.id);
        if (!partIds.has(wp.partId)) {
          errors.push(`أمر الشغل (${wo.id}) يشير إلى قطعة غير موجودة (${wp.partId}).`);
        }
      }
    }

    for (const inv of normalizedData.invoices) {
      if (!woIds.has(inv.workOrderId)) {
        errors.push(`الفاتورة (${inv.id}) تشير إلى أمر شغل غير موجود (${inv.workOrderId}).`);
      }
      if (inv.discount > inv.subtotal + 0.01) {
        errors.push(`الفاتورة (${inv.id}) تحتوي على خصم (${inv.discount}) يتجاوز المجموع الفرعي (${inv.subtotal}).`);
      }
      if (inv.paidAmount > inv.totalAmount + 0.01) {
        errors.push(`الفاتورة (${inv.id}) تحتوي على مبلغ مدفوع (${inv.paidAmount}) يتجاوز الإجمالي (${inv.totalAmount}).`);
      }
      if (inv.cashBox && !cashBoxNames.has(inv.cashBox)) {
        warnings.push(`الفاتورة (${inv.id}) تشير إلى خزينة غير مدرجة (${inv.cashBox}).`);
      }
    }

    for (const p of normalizedData.payments) {
      if (!invoiceIds.has(p.invoiceId)) {
        errors.push(`سند الدفع (${p.id}) يشير إلى فاتورة غير موجودة (${p.invoiceId}).`);
      }
      if (!cashBoxNames.has(p.cashBox)) {
        errors.push(`سند الدفع (${p.id}) يشير إلى خزينة غير موجودة (${p.cashBox}).`);
      }
    }

    for (const exp of normalizedData.expenses) {
      if (!cashBoxNames.has(exp.cashBox)) {
        errors.push(`المصروف (${exp.id}) يشير إلى خزينة غير موجودة (${exp.cashBox}).`);
      }
    }

    for (const tr of normalizedData.cashBoxTransfers) {
      if (!cashBoxNames.has(tr.fromCashBox)) {
        errors.push(`التحويل (${tr.id}) يشير إلى خزينة مصدر غير موجودة (${tr.fromCashBox}).`);
      }
      if (!cashBoxNames.has(tr.toCashBox)) {
        errors.push(`التحويل (${tr.id}) يشير إلى خزينة وجهة غير موجودة (${tr.toCashBox}).`);
      }
      if (tr.fromCashBox === tr.toCashBox) {
        errors.push(`التحويل (${tr.id}) لا يمكن أن يكون من وإلى نفس الخزينة (${tr.fromCashBox}).`);
      }
    }

    for (const sc of normalizedData.shiftClosures) {
      if (!cashBoxNames.has(sc.cashBox)) {
        errors.push(`تقفيل الوردية (${sc.id}) يشير إلى خزينة غير موجودة (${sc.cashBox}).`);
      }
    }

    for (const sp of normalizedData.supplierPayments) {
      if (!supplierIds.has(sp.supplierId)) {
        errors.push(`دفعة المورد (${sp.id}) تشير إلى مورد غير موجود (${sp.supplierId}).`);
      }
      if (sp.purchaseOrderId && !poIds.has(sp.purchaseOrderId)) {
        errors.push(`دفعة المورد (${sp.id}) تشير إلى أمر شراء غير موجود (${sp.purchaseOrderId}).`);
      }
      if (!cashBoxNames.has(sp.cashBox)) {
        errors.push(`دفعة المورد (${sp.id}) تشير إلى خزينة غير موجودة (${sp.cashBox}).`);
      }
    }

    for (const ret of normalizedData.invoiceReturns) {
      if (!invoiceIds.has(ret.invoiceId)) {
        errors.push(`إشعار المرتجع (${ret.id}) يشير إلى فاتورة غير موجودة (${ret.invoiceId}).`);
      }
      if (ret.workOrderId && !woIds.has(ret.workOrderId)) {
        errors.push(`إشعار المرتجع (${ret.id}) يشير إلى أمر شغل غير موجود (${ret.workOrderId}).`);
      }
      for (const rp of ret.returnedParts) {
        if (!partIds.has(rp.partId)) {
          errors.push(`إشعار المرتجع (${ret.id}) يشير إلى قطعة غير موجودة (${rp.partId}).`);
        }
      }
      if (ret.refundCashBox && !cashBoxNames.has(ret.refundCashBox)) {
        errors.push(`إشعار المرتجع (${ret.id}) يشير إلى خزينة استرداد غير موجودة (${ret.refundCashBox}).`);
      }
    }

    for (const bk of normalizedData.serviceBookings) {
      if (!customerIds.has(bk.customerId)) {
        errors.push(`الحجز (${bk.id}) يشير إلى عميل غير موجود (${bk.customerId}).`);
      }
      if (!vehicleIds.has(bk.vehicleId)) {
        errors.push(`الحجز (${bk.id}) يشير إلى مركبة غير موجودة (${bk.vehicleId}).`);
      }
      if (bk.workOrderId && !woIds.has(bk.workOrderId)) {
        errors.push(`الحجز (${bk.id}) يشير إلى أمر شغل غير موجود (${bk.workOrderId}).`);
      }
    }
  }

  // Logo limitation warning
  if (parsedSettings.logoUrl && parsedSettings.logoUrl.startsWith('/api/public/logo/')) {
    warnings.push(
      'شعار الورشة المرفوع محفوظ كبيانات وصفية فقط (logoUrl و uploadedLogoFiles)؛ الصورة الفعلية على قرص الخادم غير مضمنة في ملف JSON وقد يلزم إعادة رفعها بعد الاستعادة على خادم مختلف.',
    );
  }

  const isValidForRestore =
    errors.length === 0 &&
    missingCollections.length === 0 &&
    (formatKind === 'v2' || formatKind === 'legacy_complete');

  return {
    isValidForRestore,
    formatKind,
    application,
    backupVersion,
    schemaVersion,
    exportedAt,
    missingCollections,
    errors,
    warnings,
    normalizedData: errors.length === 0 && missingCollections.length === 0 ? normalizedData : null,
    recordCounts: actualCounts,
    financialSummary,
  };
}

function sortById<T extends { id: string }>(arr: T[]): T[] {
  return [...arr].sort((a, b) => a.id.localeCompare(b.id));
}

function normalizeLogKey(log: BackupActivityLogRecord): string {
  return `${log.timestamp}|${log.userName}|${log.action}|${log.details}|${log.severity ?? 'info'}`;
}

/**
 * Produces a deterministic canonical business snapshot for round-trip comparison.
 * Explicitly ignores only export timestamps (metadata.exportedAt / settings.updatedAt)
 * and newly generated restore audit events (action === 'استعادة نسخة احتياطية').
 */
export function canonicalizeBackupForComparison(doc: BackupV2Document) {
  const { updatedAt: _settingsUpdatedAt, ...canonicalSettings } = doc.data.settings;
  const canonicalLogs = doc.data.historicalActivityLogs
    .filter((log) => log.action !== 'استعادة نسخة احتياطية')
    .map(({ id: _id, createdAt: _c, ...rest }) => ({
      userName: rest.userName,
      action: rest.action,
      details: rest.details,
      severity: rest.severity ?? 'info',
      timestamp: rest.timestamp,
    }))
    .sort((a, b) => normalizeLogKey(a as BackupActivityLogRecord).localeCompare(normalizeLogKey(b as BackupActivityLogRecord)));

  const canonicalData = {
    settings: canonicalSettings,
    customers: sortById(doc.data.customers),
    vehicles: sortById(doc.data.vehicles),
    staffMembers: sortById(doc.data.staffMembers),
    suppliers: sortById(doc.data.suppliers),
    parts: sortById(doc.data.parts),
    purchaseOrders: sortById(doc.data.purchaseOrders),
    workOrders: sortById(doc.data.workOrders),
    invoices: sortById(doc.data.invoices),
    payments: sortById(doc.data.payments),
    expenses: sortById(doc.data.expenses),
    cashBoxes: sortById(doc.data.cashBoxes),
    cashBoxTransfers: sortById(doc.data.cashBoxTransfers),
    shiftClosures: sortById(doc.data.shiftClosures),
    supplierPayments: sortById(doc.data.supplierPayments),
    invoiceReturns: sortById(doc.data.invoiceReturns),
    serviceBookings: sortById(doc.data.serviceBookings),
    notifications: sortById(doc.data.notifications),
    historicalActivityLogs: canonicalLogs,
  };

  return {
    application: doc.metadata.application,
    backupVersion: doc.metadata.backupVersion,
    schemaVersion: doc.metadata.schemaVersion,
    financialSummary: doc.metadata.financialSummary,
    data: canonicalData,
  };
}

function stableNormalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableNormalizeValue);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const prop = record[key];
      if (prop !== undefined) {
        normalized[key] = stableNormalizeValue(prop);
      }
    }
    return normalized;
  }
  return value;
}

/**
 * Computes a deterministic SHA-256 fingerprint of a workshop's full business state
 * across workshop settings and all 17 replaced operational entities.
 * Intentionally excludes volatile metadata (exportedAt, settings.updatedAt) and live
 * audit log actions so generating an export or pre-restore safety backup never invalidates
 * the state fingerprint, while ANY single field modification, addition, deletion, or
 * financially offsetting pair of edits immediately changes the hash.
 */
export function computeWorkspaceBusinessStateChecksum(data: BackupDataPayload): string {
  const { updatedAt: _settingsUpdatedAt, ...businessSettings } = data.settings;
  const canonicalBusinessSnapshot = {
    settings: stableNormalizeValue(businessSettings),
    customers: sortById(data.customers).map(stableNormalizeValue),
    vehicles: sortById(data.vehicles).map(stableNormalizeValue),
    staffMembers: sortById(data.staffMembers).map(stableNormalizeValue),
    suppliers: sortById(data.suppliers).map(stableNormalizeValue),
    parts: sortById(data.parts).map(stableNormalizeValue),
    purchaseOrders: sortById(data.purchaseOrders).map(stableNormalizeValue),
    workOrders: sortById(data.workOrders).map(stableNormalizeValue),
    invoices: sortById(data.invoices).map(stableNormalizeValue),
    payments: sortById(data.payments).map(stableNormalizeValue),
    expenses: sortById(data.expenses).map(stableNormalizeValue),
    cashBoxes: sortById(data.cashBoxes).map(stableNormalizeValue),
    cashBoxTransfers: sortById(data.cashBoxTransfers).map(stableNormalizeValue),
    shiftClosures: sortById(data.shiftClosures).map(stableNormalizeValue),
    supplierPayments: sortById(data.supplierPayments).map(stableNormalizeValue),
    invoiceReturns: sortById(data.invoiceReturns).map(stableNormalizeValue),
    serviceBookings: sortById(data.serviceBookings).map(stableNormalizeValue),
    notifications: sortById(data.notifications).map(stableNormalizeValue),
  };

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalBusinessSnapshot))
    .digest('hex');
}
