import { z } from 'zod';
import { sanitizeLogoUrl } from '../utils/urlSecurity.ts';

export const USER_ROLES = ['owner', 'accountant', 'receptionist', 'technician'] as const;
export type AppUserRole = (typeof USER_ROLES)[number];

export const WORK_ORDER_STATUSES = [
  'pending',
  'in_progress',
  'waiting_parts',
  'waiting_invoice',
  'ready',
  'delivered',
  'cancelled',
] as const;

export const PAYMENT_METHODS = ['cash', 'card', 'transfer'] as const;

export const EXPENSE_CATEGORIES = [
  'إيجار',
  'قطع غيار',
  'رواتب',
  'فواتير خدمات',
  'صيانة دورية',
  'نثريات',
] as const;

const safeText = (max = 200) => z.string().trim().max(max);
const nonEmptyText = (max = 200) => z.string().trim().min(1).max(max);
const safeId = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9._-]+$/, 'معرّف غير صالح');
const safeDate = z
  .string()
  .trim()
  .min(4)
  .max(40)
  .regex(/^[0-9T:\-.\s/Z+]+$/, 'تاريخ غير صالح');
const money = z.number().finite().min(0).max(100_000_000);
const optionalEmail = z
  .union([z.string().trim().email().max(160), z.literal(''), z.undefined()])
  .transform((v) => v || undefined);

export const safeLogoUrlSchema = z
  .string()
  .trim()
  .max(2_800_000)
  .refine((val) => val === '' || sanitizeLogoUrl(val) !== '', {
    message: 'رابط الشعار غير آمن أو غير مدعوم (يسمح بـ https/http أو صور PNG/JPEG/WEBP/GIF فقط)',
  });

export const settingsUpdateSchema = z
  .object({
    name: nonEmptyText(120).optional(),
    tagline: safeText(180).optional(),
    phone: safeText(40).optional(),
    email: optionalEmail,
    address: safeText(300).optional(),
    vatNumber: safeText(60).optional(),
    vatPercentage: z.number().finite().min(0).max(100).optional(),
    currency: nonEmptyText(12).optional(),
    invoicePrefix: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
    workOrderPrefix: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
    footerNote: safeText(500).optional(),
    logoUrl: safeLogoUrlSchema.optional(),
  })
  .strict();

export const customerCreateSchema = z
  .object({
    name: nonEmptyText(120),
    phone: nonEmptyText(30),
    email: optionalEmail,
    address: safeText(250).optional(),
    notes: safeText(1000).optional(),
  })
  .strict();

export const customerUpdateSchema = customerCreateSchema.partial();

export const vehicleCreateSchema = z
  .object({
    customerId: safeId,
    customerName: safeText(120).optional(),
    plateNumber: nonEmptyText(40),
    make: nonEmptyText(80),
    model: nonEmptyText(80),
    year: z.number().int().min(1950).max(2035),
    chassisNumber: safeText(60).optional().default(''),
    color: safeText(40).optional().default(''),
    currentMileage: z.number().int().min(0).max(5_000_000).optional().default(0),
  })
  .strict();

export const vehicleUpdateSchema = vehicleCreateSchema.partial();

export const partCreateSchema = z
  .object({
    sku: nonEmptyText(60),
    name: nonEmptyText(150),
    category: nonEmptyText(80),
    quantityInStock: z.number().int().min(0).max(1_000_000),
    reorderLevel: z.number().int().min(0).max(1_000_000),
    purchasePrice: money,
    salePrice: money,
    supplierId: safeId.optional(),
    supplierName: safeText(120).optional(),
  })
  .strict();

export const partUpdateSchema = partCreateSchema.partial();

export const stockAdjustSchema = z
  .object({
    newQty: z.number().int().min(0).max(1_000_000),
    reason: nonEmptyText(300),
  })
  .strict();

export const supplierCreateSchema = z
  .object({
    name: nonEmptyText(150),
    phone: nonEmptyText(30),
    email: optionalEmail,
    address: safeText(250).optional(),
  })
  .strict();

export const purchaseOrderCreateSchema = z
  .object({
    supplierId: safeId,
    orderDate: safeDate.optional(),
    items: z
      .array(
        z
          .object({
            partId: safeId,
            quantity: z.number().int().min(1).max(100_000),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

export const workOrderServiceInputSchema = z
  .object({
    serviceId: safeText(80).optional().default('srv-custom'),
    serviceName: nonEmptyText(180),
    cost: money,
    technicianId: safeText(80).optional().default(''),
    technicianName: safeText(120).optional().default(''),
    status: z.enum(['pending', 'in_progress', 'completed']).optional().default('pending'),
  })
  .strict();

export const workOrderCreateSchema = z
  .object({
    vehicleId: safeId,
    customerId: safeId,
    currentMileage: z.number().int().min(0).max(5_000_000).optional().default(0),
    technicianId: safeText(80).optional().default(''),
    technicianName: safeText(120).optional().default(''),
    status: z.enum(WORK_ORDER_STATUSES).optional().default('pending'),
    reportedIssues: safeText(2000).optional().default(''),
    inspectionNotes: safeText(2000).optional(),
    checkInDate: safeDate.optional(),
    estimatedCompletionDate: safeDate.optional(),
    estimatedCost: money.optional().default(0),
    services: z.array(workOrderServiceInputSchema).max(100).optional().default([]),
    parts: z
      .array(
        z
          .object({
            partId: safeId,
            quantity: z.number().int().min(1).max(1000),
          })
          .strict(),
      )
      .max(100)
      .optional()
      .default([]),
  })
  .strict();

export const workOrderUpdateSchema = z
  .object({
    status: z.enum(WORK_ORDER_STATUSES).optional(),
    technicianId: safeText(80).optional(),
    technicianName: safeText(120).optional(),
    reportedIssues: safeText(2000).optional(),
    inspectionNotes: safeText(2000).optional(),
    currentMileage: z.number().int().min(0).max(5_000_000).optional(),
    estimatedCompletionDate: safeDate.optional(),
    estimatedCost: money.optional(),
  })
  .strict();

export const workOrderPartAddSchema = z
  .object({
    partId: safeId,
    quantity: z.number().int().min(1).max(1000),
  })
  .strict();

export const workOrderStatusSchema = z
  .object({
    status: z.enum(WORK_ORDER_STATUSES),
  })
  .strict();

export const convertInvoiceSchema = z
  .object({
    discount: money.optional().default(0),
  })
  .strict();

export const invoiceDiscountSchema = z
  .object({
    discount: money,
  })
  .strict();

export const invoiceCancelSchema = z
  .object({
    reason: nonEmptyText(400),
  })
  .strict();

export const recordPaymentSchema = z
  .object({
    amount: z.number().finite().positive().max(100_000_000),
    paymentMethod: z.enum(PAYMENT_METHODS),
    cashBoxName: nonEmptyText(120),
  })
  .strict();

export const expenseCreateSchema = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES),
    amount: z.number().finite().positive().max(100_000_000),
    expenseDate: safeDate.optional(),
    description: nonEmptyText(500),
    cashBox: nonEmptyText(120),
  })
  .strict();

export const cashBoxTransferCreateSchema = z
  .object({
    fromCashBox: nonEmptyText(120),
    toCashBox: nonEmptyText(120),
    amount: z.number().finite().positive().max(100_000_000),
    transferDate: safeDate.optional(),
    notes: safeText(500).optional(),
  })
  .strict();

export const shiftClosureCreateSchema = z
  .object({
    cashBox: nonEmptyText(120),
    shiftDate: safeDate.optional(),
    countedBalance: z.number().finite().min(0).max(100_000_000),
    notes: safeText(500).optional(),
  })
  .strict();

export const supplierPaymentCreateSchema = z
  .object({
    supplierId: safeId,
    purchaseOrderId: safeId.optional(),
    amount: z.number().finite().positive().max(100_000_000),
    paymentMethod: z.enum(PAYMENT_METHODS),
    cashBox: nonEmptyText(120),
    paymentDate: safeDate.optional(),
    notes: safeText(500).optional(),
  })
  .strict();

export const invoiceReturnCreateSchema = z
  .object({
    reason: nonEmptyText(400),
    returnDate: safeDate.optional(),
    restockParts: z.boolean().optional().default(true),
    returnedParts: z
      .array(
        z
          .object({
            partId: safeId,
            quantity: z.number().int().min(1).max(1000),
          })
          .strict(),
      )
      .max(100)
      .optional()
      .default([]),
    serviceCreditAmount: money.optional().default(0),
    refundCashBox: nonEmptyText(120).optional(),
  })
  .strict();

export const BOOKING_KINDS = ['appointment', 'quote'] as const;
export const BOOKING_MUTABLE_STATUSES = ['scheduled', 'quoted', 'cancelled'] as const;

export const serviceBookingCreateSchema = z
  .object({
    kind: z.enum(BOOKING_KINDS).default('appointment'),
    customerId: safeId,
    vehicleId: safeId,
    scheduledDate: safeDate,
    scheduledTime: z
      .string()
      .trim()
      .regex(/^\d{2}:\d{2}$/)
      .optional(),
    requestedServices: nonEmptyText(1000),
    estimatedCost: z.number().finite().min(0).max(100_000_000).optional().default(0),
    notes: safeText(1000).optional(),
  })
  .strict();

export const serviceBookingUpdateSchema = z
  .object({
    scheduledDate: safeDate.optional(),
    scheduledTime: z
      .string()
      .trim()
      .regex(/^\d{2}:\d{2}$/)
      .optional(),
    requestedServices: nonEmptyText(1000).optional(),
    estimatedCost: z.number().finite().min(0).max(100_000_000).optional(),
    notes: safeText(1000).optional(),
    status: z.enum(BOOKING_MUTABLE_STATUSES).optional(),
  })
  .strict();

export const staffCreateSchema = z
  .object({
    name: nonEmptyText(120),
    username: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[A-Za-z0-9._-]+$/),
    role: z.enum(USER_ROLES).default('technician'),
    phone: nonEmptyText(30),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

export const staffUpdateSchema = staffCreateSchema.partial();

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل')
  .max(40, 'اسم المستخدم يجب ألا يتجاوز 40 حرفاً')
  .regex(/^[A-Za-z0-9._-]+$/, 'اسم المستخدم يقبل أحرف إنجليزية وأرقام والنقطة والشرطة فقط');

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'admin123',
  'admin1234',
  'letmein1',
  'welcome1',
  'abcdefgh',
  '00000000',
  '11111111',
]);

export const passwordSchema = z
  .string()
  .min(8, 'كلمة المرور يجب أن تكون 8 أحرف على الأقل')
  .max(128, 'كلمة المرور طويلة جداً')
  .refine((val) => /[A-Za-z]/.test(val) && /\d/.test(val), {
    message: 'كلمة المرور يجب أن تحتوي على أحرف إنجليزية وأرقام معاً',
  })
  .refine((val) => !COMMON_WEAK_PASSWORDS.has(val.trim().toLowerCase()), {
    message: 'كلمة المرور شائعة وضعيفة جداً. يرجى اختيار كلمة مرور أقوى',
  });

export const authLoginSchema = z
  .object({
    username: usernameSchema,
    password: z.string().min(1, 'يرجى إدخال كلمة المرور').max(128),
  })
  .strict();

export const authOwnerSetupSchema = z
  .object({
    username: usernameSchema,
    password: passwordSchema,
    displayName: nonEmptyText(120).optional(),
    setupToken: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

export const authOwnerResetSchema = z
  .object({
    username: usernameSchema,
    newPassword: passwordSchema,
    setupToken: z.string().trim().min(1, 'يرجى إدخال رمز الإعداد الأولي').max(256),
  })
  .strict();

export const adminUserCreateSchema = z
  .object({
    username: usernameSchema,
    password: passwordSchema,
    displayName: nonEmptyText(120),
    role: z.enum(USER_ROLES).default('technician'),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

export const adminUserUpdateSchema = z
  .object({
    username: usernameSchema.optional(),
    displayName: nonEmptyText(120).optional(),
    role: z.enum(USER_ROLES).optional(),
    isActive: z.boolean().optional(),
    newPassword: passwordSchema.optional(),
  })
  .strict();

export const appUserRoleUpdateSchema = z
  .object({
    role: z.enum(USER_ROLES),
    isActive: z.boolean().optional(),
  })
  .strict();

export const logoUploadSchema = z
  .object({
    dataUrl: z.string().trim().min(20).max(3_200_000),
  })
  .strict();

// Strict schema for JSON backup import (point 17)
export const backupImportSchema = z.object({
  appName: z.string().max(120).optional(),
  version: z.string().max(40).optional(),
  exportedAt: z.string().max(60).optional(),
  settings: settingsUpdateSchema.optional(),
  customers: z
    .array(
      z.object({
        id: safeId,
        name: nonEmptyText(120),
        phone: nonEmptyText(30),
        email: optionalEmail,
        address: safeText(250).optional(),
        notes: safeText(1000).optional(),
        createdAt: safeDate,
      }),
    )
    .max(5000)
    .optional(),
  vehicles: z
    .array(
      z.object({
        id: safeId,
        customerId: safeId,
        customerName: safeText(120),
        plateNumber: nonEmptyText(40),
        make: nonEmptyText(80),
        model: nonEmptyText(80),
        year: z.number().int().min(1950).max(2035),
        chassisNumber: safeText(60).optional().default(''),
        color: safeText(40).optional().default(''),
        currentMileage: z.number().int().min(0).max(5_000_000).optional().default(0),
      }),
    )
    .max(5000)
    .optional(),
  suppliers: z
    .array(
      z.object({
        id: safeId,
        name: nonEmptyText(150),
        phone: nonEmptyText(30),
        email: optionalEmail,
        address: safeText(250).optional(),
        totalOrders: z.number().int().min(0).max(1_000_000).optional().default(0),
      }),
    )
    .max(2000)
    .optional(),
  parts: z
    .array(
      z.object({
        id: safeId,
        sku: nonEmptyText(60),
        name: nonEmptyText(150),
        category: nonEmptyText(80),
        quantityInStock: z.number().int().min(0).max(1_000_000),
        reorderLevel: z.number().int().min(0).max(1_000_000),
        purchasePrice: money,
        salePrice: money,
        supplierId: safeId.optional(),
        supplierName: safeText(120).optional(),
      }),
    )
    .max(10_000)
    .optional(),
  cashBoxes: z
    .array(
      z.object({
        id: safeId,
        name: nonEmptyText(120),
        balance: z.number().finite().min(-100_000_000).max(100_000_000),
      }),
    )
    .max(100)
    .optional(),
  expenses: z
    .array(
      z.object({
        id: safeId,
        category: z.enum(EXPENSE_CATEGORIES),
        amount: z.number().finite().positive().max(100_000_000),
        expenseDate: safeDate,
        description: nonEmptyText(500),
        cashBox: nonEmptyText(120),
        paidBy: safeText(120).optional().default('المستورد'),
      }),
    )
    .max(10_000)
    .optional(),
});

export interface ValidatedImage {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  extension: 'png' | 'jpg' | 'webp' | 'gif';
}

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Validates raster image bytes strictly by magic bytes (ignores untrusted extensions and blocks SVG/HTML).
 */
export function validateImageDataUrl(dataUrl: string): ValidatedImage {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('صيغة الصورة غير مدعومة. يسمح فقط بصور PNG أو JPEG أو WEBP أو GIF.');
  }
  const declaredMime = match[1].toLowerCase().replace('image/jpg', 'image/jpeg');
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length === 0 || buffer.length > MAX_LOGO_BYTES) {
    throw new Error('حجم الصورة يجب أن يكون بين 1 بايت و 2 ميجابايت.');
  }

  // Magic-byte signature detection
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

  const isGif =
    buffer.length >= 6 &&
    buffer.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null;

  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  let detected: ValidatedImage | null = null;
  if (isPng) detected = { buffer, mimeType: 'image/png', extension: 'png' };
  else if (isJpeg) detected = { buffer, mimeType: 'image/jpeg', extension: 'jpg' };
  else if (isGif) detected = { buffer, mimeType: 'image/gif', extension: 'gif' };
  else if (isWebp) detected = { buffer, mimeType: 'image/webp', extension: 'webp' };

  if (!detected || detected.mimeType !== declaredMime) {
    throw new Error('محتوى الملف لا يطابق نوع الصورة المعلن (تم رفض الملف لحماية النظام).');
  }

  // Extra guard: reject files embedding obvious SVG/HTML payloads
  const headText = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf8').toLowerCase();
  if (headText.includes('<svg') || headText.includes('<script') || headText.includes('<!doctype html')) {
    throw new Error('تم رفض الملف لاحتوائه على محتوى تنفيذي غير مسموح.');
  }

  return detected;
}

export { safeId };
