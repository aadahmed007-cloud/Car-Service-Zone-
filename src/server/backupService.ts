import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.ts';
import {
  activityLogs,
  cashBoxes,
  cashBoxTransfers,
  customers,
  expenses,
  invoiceReturns,
  invoices,
  notifications,
  parts,
  payments,
  purchaseOrders,
  serviceBookings,
  shiftClosures,
  staffMembers,
  supplierPayments,
  suppliers,
  uploadedFiles,
  vehicles,
  workOrders,
  workshopSettings,
  workspaceCounters,
  workspaces,
} from '../db/schema.ts';
import {
  BACKUP_APPLICATION_NAME,
  BACKUP_FORMAT_VERSION,
  BACKUP_MAX_FILE_BYTES,
  BACKUP_REPLACEMENT_CONFIRM_PHRASE,
  BACKUP_SCHEMA_VERSION,
  type BackupActivityLogRecord,
  type BackupDataPayload,
  type BackupPreviewResult,
  type BackupRecordCounts,
  type BackupRestoreMode,
  type BackupRestoreResult,
  type BackupV2Document,
  type DestinationWorkspaceState,
  type PreRestoreSnapshotResponse,
} from '../types/backup.ts';
import {
  COLLECTION_LABELS_AR,
  EXCLUDED_ENTITIES_INFO,
  analyzeAndValidateBackupPayload,
  computeFinancialSummary,
  computeRecordCounts,
  computeWorkspaceBusinessStateChecksum,
} from './backupValidation.ts';
import { getCairoDateString, getCairoTimestampString } from '../utils/dateTime.ts';

export type BackupDatabaseClient = NodePgDatabase<typeof schema>;

const UPLOAD_ROOT = path.resolve(process.cwd(), 'storage', 'uploads');
const DEV_FALLBACK_HMAC_KEY = crypto.randomBytes(32).toString('hex');
const PRE_RESTORE_TOKEN_TTL_MS = 30 * 60 * 1000;

export const STATE_CHANGED_CONFLICT_MESSAGE =
  'تم تعديل بيانات الورشة بعد إنشاء نسخة الأمان.\nيرجى إنشاء نسخة أمان جديدة قبل متابعة الاستعادة.';
export const FILE_SIZE_LIMIT_ERROR_MESSAGE =
  'حجم ملف النسخة الاحتياطية يتجاوز الحد الأقصى المسموح به (10 ميجابايت).';

export class BackupHttpError extends Error {
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(statusCode: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function assertBackupPayloadWithinLimit(
  rawPayload: unknown,
  maxBytes = BACKUP_MAX_FILE_BYTES,
): number {
  let serialized: string;
  try {
    serialized = typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload);
  } catch {
    throw new BackupHttpError(400, 'تعذّر قراءة ملف النسخة الاحتياطية أو تسلسله.');
  }
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > maxBytes) {
    throw new BackupHttpError(413, FILE_SIZE_LIMIT_ERROR_MESSAGE, {
      code: 'BACKUP_FILE_TOO_LARGE',
      byteLength,
      maxBytes,
    });
  }
  return byteLength;
}

function isPgConcurrencyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; cause?: unknown };
  if (rec.code === '40001' || rec.code === '40P01') return true;
  if (rec.cause && typeof rec.cause === 'object') {
    const causeCode = (rec.cause as { code?: unknown }).code;
    return causeCode === '40001' || causeCode === '40P01';
  }
  return false;
}

function getBackupHmacSecret(): string {
  const configured =
    process.env['BACKUP_TOKEN_SECRET']?.trim() ||
    process.env['SESSION_SECRET']?.trim() ||
    '';

  if (configured) {
    return configured;
  }

  if (process.env['NODE_ENV'] === 'production') {
    throw new BackupHttpError(
      503,
      'لم يتم ضبط سر التوقيع الآمن (BACKUP_TOKEN_SECRET أو SESSION_SECRET) في بيئة الإنتاج. يرجى إضافته في إعدادات الخادم قبل إنشاء أو التحقق من رمز الاستعادة.',
    );
  }

  return DEV_FALLBACK_HMAC_KEY;
}

function roundMoneyValue(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toIsoDate(value: Date | string | null | undefined, fallbackIso: string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallbackIso;
}

function parseTimestampOrNow(value: string | undefined, fallbackDate: Date): Date {
  if (!value) return fallbackDate;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return fallbackDate;
  return new Date(parsed);
}

function buildHistoricalLogId(workspaceId: number, originalId: string): string {
  const stripped = originalId.replace(/^hist-\d+-/, '');
  const candidate = `hist-${workspaceId}-${stripped}`;
  if (candidate.length <= 120 && /^[A-Za-z0-9._-]+$/.test(candidate)) {
    return candidate;
  }
  const digest = crypto.createHash('sha256').update(stripped).digest('hex').slice(0, 24);
  return `hist-${workspaceId}-${digest}`;
}

export async function inspectDestinationWorkspaceState(
  executor: Pick<BackupDatabaseClient, 'select'>,
  workspaceId: number,
): Promise<DestinationWorkspaceState> {
  const [
    custRows,
    vehRows,
    staffRows,
    supRows,
    partRows,
    poRows,
    woRows,
    invRows,
    payRows,
    expRows,
    cbRows,
    trRows,
    shiftRows,
    spRows,
    retRows,
    bookRows,
    notifRows,
    logRows,
  ] = await Promise.all([
    executor.select({ id: customers.id }).from(customers).where(eq(customers.workspaceId, workspaceId)),
    executor.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.workspaceId, workspaceId)),
    executor.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.workspaceId, workspaceId)),
    executor.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.workspaceId, workspaceId)),
    executor.select({ id: parts.id }).from(parts).where(eq(parts.workspaceId, workspaceId)),
    executor.select({ id: purchaseOrders.id }).from(purchaseOrders).where(eq(purchaseOrders.workspaceId, workspaceId)),
    executor.select({ id: workOrders.id }).from(workOrders).where(eq(workOrders.workspaceId, workspaceId)),
    executor.select({ id: invoices.id }).from(invoices).where(eq(invoices.workspaceId, workspaceId)),
    executor.select({ id: payments.id }).from(payments).where(eq(payments.workspaceId, workspaceId)),
    executor.select({ id: expenses.id }).from(expenses).where(eq(expenses.workspaceId, workspaceId)),
    executor.select({ id: cashBoxes.id, balance: cashBoxes.balance }).from(cashBoxes).where(eq(cashBoxes.workspaceId, workspaceId)),
    executor.select({ id: cashBoxTransfers.id }).from(cashBoxTransfers).where(eq(cashBoxTransfers.workspaceId, workspaceId)),
    executor.select({ id: shiftClosures.id }).from(shiftClosures).where(eq(shiftClosures.workspaceId, workspaceId)),
    executor.select({ id: supplierPayments.id }).from(supplierPayments).where(eq(supplierPayments.workspaceId, workspaceId)),
    executor.select({ id: invoiceReturns.id }).from(invoiceReturns).where(eq(invoiceReturns.workspaceId, workspaceId)),
    executor.select({ id: serviceBookings.id }).from(serviceBookings).where(eq(serviceBookings.workspaceId, workspaceId)),
    executor.select({ id: notifications.id }).from(notifications).where(eq(notifications.workspaceId, workspaceId)),
    executor.select({ id: activityLogs.id }).from(activityLogs).where(eq(activityLogs.workspaceId, workspaceId)),
  ]);

  const counts = {
    customers: custRows.length,
    vehicles: vehRows.length,
    staffMembers: staffRows.length,
    suppliers: supRows.length,
    parts: partRows.length,
    purchaseOrders: poRows.length,
    workOrders: woRows.length,
    invoices: invRows.length,
    payments: payRows.length,
    expenses: expRows.length,
    cashBoxes: cbRows.length,
    cashBoxTransfers: trRows.length,
    shiftClosures: shiftRows.length,
    supplierPayments: spRows.length,
    invoiceReturns: retRows.length,
    serviceBookings: bookRows.length,
    notifications: notifRows.length,
    activityLogs: logRows.length,
  };

  const nonZeroCashBoxes = cbRows.filter((cb) => Math.abs(cb.balance) > 0.001).length;
  const totalCashBalance = roundMoneyValue(cbRows.reduce((s, cb) => s + cb.balance, 0));

  const isEmptyOrPrepared =
    counts.customers === 0 &&
    counts.vehicles === 0 &&
    counts.suppliers === 0 &&
    counts.parts === 0 &&
    counts.purchaseOrders === 0 &&
    counts.workOrders === 0 &&
    counts.invoices === 0 &&
    counts.payments === 0 &&
    counts.expenses === 0 &&
    counts.cashBoxTransfers === 0 &&
    counts.shiftClosures === 0 &&
    counts.supplierPayments === 0 &&
    counts.invoiceReturns === 0 &&
    counts.serviceBookings === 0 &&
    counts.notifications === 0 &&
    nonZeroCashBoxes === 0;

  const willBeReplacedLabelsAr: string[] = [];
  const labelMap: Array<[keyof typeof counts, string]> = [
    ['customers', COLLECTION_LABELS_AR.customers],
    ['vehicles', COLLECTION_LABELS_AR.vehicles],
    ['staffMembers', COLLECTION_LABELS_AR.staffMembers],
    ['suppliers', COLLECTION_LABELS_AR.suppliers],
    ['parts', COLLECTION_LABELS_AR.parts],
    ['purchaseOrders', COLLECTION_LABELS_AR.purchaseOrders],
    ['workOrders', COLLECTION_LABELS_AR.workOrders],
    ['invoices', COLLECTION_LABELS_AR.invoices],
    ['payments', COLLECTION_LABELS_AR.payments],
    ['expenses', COLLECTION_LABELS_AR.expenses],
    ['cashBoxes', COLLECTION_LABELS_AR.cashBoxes],
    ['cashBoxTransfers', COLLECTION_LABELS_AR.cashBoxTransfers],
    ['shiftClosures', COLLECTION_LABELS_AR.shiftClosures],
    ['supplierPayments', COLLECTION_LABELS_AR.supplierPayments],
    ['invoiceReturns', COLLECTION_LABELS_AR.invoiceReturns],
    ['serviceBookings', COLLECTION_LABELS_AR.serviceBookings],
    ['notifications', COLLECTION_LABELS_AR.notifications],
  ];
  for (const [k, label] of labelMap) {
    if (counts[k] > 0) {
      willBeReplacedLabelsAr.push(`${label}: ${counts[k]}`);
    }
  }
  willBeReplacedLabelsAr.push(`${COLLECTION_LABELS_AR.settings} (الإعدادات الحالية)`);

  return {
    isEmptyOrPrepared,
    counts,
    nonZeroCashBoxes,
    totalCashBalance,
    willBeReplacedLabelsAr,
  };
}

async function readAndMapWorkspaceBusinessPayload(
  tx: BackupDatabaseClient,
  workspaceId: number,
  fallbackIso: string,
  options?: { lockBusinessRows?: boolean; includeLogsAndFiles?: boolean },
): Promise<{
  data: BackupDataPayload;
  hasSettingsRow: boolean;
  notes: string[];
}> {
  const lockBusinessRows = options?.lockBusinessRows === true;
  const includeLogsAndFiles = options?.includeLogsAndFiles !== false;

  const settingsQ = tx
    .select()
    .from(workshopSettings)
    .where(eq(workshopSettings.workspaceId, workspaceId))
    .limit(1);
  const custQ = tx
    .select()
    .from(customers)
    .where(eq(customers.workspaceId, workspaceId))
    .orderBy(asc(customers.id));
  const vehQ = tx
    .select()
    .from(vehicles)
    .where(eq(vehicles.workspaceId, workspaceId))
    .orderBy(asc(vehicles.id));
  const staffQ = tx
    .select()
    .from(staffMembers)
    .where(eq(staffMembers.workspaceId, workspaceId))
    .orderBy(asc(staffMembers.id));
  const supQ = tx
    .select()
    .from(suppliers)
    .where(eq(suppliers.workspaceId, workspaceId))
    .orderBy(asc(suppliers.id));
  const partQ = tx
    .select()
    .from(parts)
    .where(eq(parts.workspaceId, workspaceId))
    .orderBy(asc(parts.id));
  const poQ = tx
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.workspaceId, workspaceId))
    .orderBy(asc(purchaseOrders.id));
  const woQ = tx
    .select()
    .from(workOrders)
    .where(eq(workOrders.workspaceId, workspaceId))
    .orderBy(asc(workOrders.createdAt), asc(workOrders.id));
  const invQ = tx
    .select()
    .from(invoices)
    .where(eq(invoices.workspaceId, workspaceId))
    .orderBy(asc(invoices.createdAt), asc(invoices.id));
  const payQ = tx
    .select()
    .from(payments)
    .where(eq(payments.workspaceId, workspaceId))
    .orderBy(asc(payments.createdAt), asc(payments.id));
  const expQ = tx
    .select()
    .from(expenses)
    .where(eq(expenses.workspaceId, workspaceId))
    .orderBy(asc(expenses.createdAt), asc(expenses.id));
  const cbQ = tx
    .select()
    .from(cashBoxes)
    .where(eq(cashBoxes.workspaceId, workspaceId))
    .orderBy(asc(cashBoxes.id));
  const trQ = tx
    .select()
    .from(cashBoxTransfers)
    .where(eq(cashBoxTransfers.workspaceId, workspaceId))
    .orderBy(asc(cashBoxTransfers.createdAt), asc(cashBoxTransfers.id));
  const shiftQ = tx
    .select()
    .from(shiftClosures)
    .where(eq(shiftClosures.workspaceId, workspaceId))
    .orderBy(asc(shiftClosures.createdAt), asc(shiftClosures.id));
  const spQ = tx
    .select()
    .from(supplierPayments)
    .where(eq(supplierPayments.workspaceId, workspaceId))
    .orderBy(asc(supplierPayments.createdAt), asc(supplierPayments.id));
  const retQ = tx
    .select()
    .from(invoiceReturns)
    .where(eq(invoiceReturns.workspaceId, workspaceId))
    .orderBy(asc(invoiceReturns.createdAt), asc(invoiceReturns.id));
  const bookQ = tx
    .select()
    .from(serviceBookings)
    .where(eq(serviceBookings.workspaceId, workspaceId))
    .orderBy(asc(serviceBookings.createdAt), asc(serviceBookings.id));
  const notifQ = tx
    .select()
    .from(notifications)
    .where(eq(notifications.workspaceId, workspaceId))
    .orderBy(asc(notifications.createdAt), asc(notifications.id));

  const settingsRows = await (lockBusinessRows ? settingsQ.for('update') : settingsQ);
  const customerRows = await (lockBusinessRows ? custQ.for('update') : custQ);
  const vehicleRows = await (lockBusinessRows ? vehQ.for('update') : vehQ);
  const staffRows = await (lockBusinessRows ? staffQ.for('update') : staffQ);
  const supplierRows = await (lockBusinessRows ? supQ.for('update') : supQ);
  const partRows = await (lockBusinessRows ? partQ.for('update') : partQ);
  const poRows = await (lockBusinessRows ? poQ.for('update') : poQ);
  const woRows = await (lockBusinessRows ? woQ.for('update') : woQ);
  const invoiceRows = await (lockBusinessRows ? invQ.for('update') : invQ);
  const paymentRows = await (lockBusinessRows ? payQ.for('update') : payQ);
  const expenseRows = await (lockBusinessRows ? expQ.for('update') : expQ);
  const cashBoxRows = await (lockBusinessRows ? cbQ.for('update') : cbQ);
  const transferRows = await (lockBusinessRows ? trQ.for('update') : trQ);
  const shiftRows = await (lockBusinessRows ? shiftQ.for('update') : shiftQ);
  const supplierPaymentRows = await (lockBusinessRows ? spQ.for('update') : spQ);
  const invoiceReturnRows = await (lockBusinessRows ? retQ.for('update') : retQ);
  const bookingRows = await (lockBusinessRows ? bookQ.for('update') : bookQ);
  const notifRows = await (lockBusinessRows ? notifQ.for('update') : notifQ);

  const [logRows, uploadedLogoRows] = includeLogsAndFiles
    ? await Promise.all([
        tx
          .select({
            id: activityLogs.id,
            userName: activityLogs.userName,
            action: activityLogs.action,
            details: activityLogs.details,
            severity: activityLogs.severity,
            timestamp: activityLogs.timestamp,
            createdAt: activityLogs.createdAt,
          })
          .from(activityLogs)
          .where(eq(activityLogs.workspaceId, workspaceId))
          .orderBy(asc(activityLogs.createdAt), asc(activityLogs.id)),
        tx
          .select({
            id: uploadedFiles.id,
            mimeType: uploadedFiles.mimeType,
            sizeBytes: uploadedFiles.sizeBytes,
            createdAt: uploadedFiles.createdAt,
          })
          .from(uploadedFiles)
          .where(eq(uploadedFiles.workspaceId, workspaceId))
          .orderBy(asc(uploadedFiles.createdAt), asc(uploadedFiles.id)),
      ])
    : [[], []];

  const rawSettings = settingsRows[0];
  const notes: string[] = [];
  if (!rawSettings) {
    notes.push('لم يُعثر على سجل إعدادات مخصص للورشة؛ تم تضمين القيم الافتراضية.');
  }

  const settingsLogoUrl = rawSettings?.logoUrl || '';
  if (settingsLogoUrl.startsWith('/api/public/logo/')) {
    notes.push(
      'تم حفظ البيانات الوصفية لشعار الورشة المرفوع في (uploadedLogoFiles)، بينما ملف الصورة الثنائي على القرص غير مدمج داخل ملف JSON وقد يلزم إعادة رفعه عند الاستعادة لخادم مختلف.',
    );
  }

  const data: BackupDataPayload = {
    settings: rawSettings
      ? {
          name: rawSettings.name,
          tagline: rawSettings.tagline,
          phone: rawSettings.phone,
          email: rawSettings.email,
          address: rawSettings.address,
          vatNumber: rawSettings.vatNumber,
          vatPercentage: rawSettings.vatPercentage,
          currency: rawSettings.currency,
          invoicePrefix: rawSettings.invoicePrefix,
          workOrderPrefix: rawSettings.workOrderPrefix,
          footerNote: rawSettings.footerNote,
          logoUrl: rawSettings.logoUrl || '',
          updatedAt: toIsoDate(rawSettings.updatedAt, fallbackIso),
        }
      : {
          name: BACKUP_APPLICATION_NAME,
          tagline: 'مركز صيانة سيارات معتمد',
          phone: '',
          email: '',
          address: '',
          vatNumber: '',
          vatPercentage: 14,
          currency: 'ج.م',
          invoicePrefix: 'INV-2026-',
          workOrderPrefix: 'JC-2026-',
          footerNote: 'شكراً لتعاملكم معنا',
          logoUrl: '',
          updatedAt: fallbackIso,
        },
    customers: customerRows.map(({ workspaceId: _w, ...c }) => ({
      ...c,
      email: c.email ?? undefined,
      address: c.address ?? undefined,
      notes: c.notes ?? undefined,
    })),
    vehicles: vehicleRows.map(({ workspaceId: _w, ...v }) => v),
    staffMembers: staffRows.map(({ workspaceId: _w, createdAt, ...s }) => ({
      ...s,
      role: s.role as BackupDataPayload['staffMembers'][number]['role'],
      avatar: s.avatar ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    suppliers: supplierRows.map(({ workspaceId: _w, ...s }) => ({
      ...s,
      email: s.email ?? undefined,
      address: s.address ?? undefined,
    })),
    parts: partRows.map(({ workspaceId: _w, ...p }) => ({
      ...p,
      status: p.status as BackupDataPayload['parts'][number]['status'],
      supplierId: p.supplierId ?? undefined,
      supplierName: p.supplierName ?? undefined,
    })),
    purchaseOrders: poRows.map(({ workspaceId: _w, ...po }) => ({
      ...po,
      status: po.status as BackupDataPayload['purchaseOrders'][number]['status'],
      receivedDate: po.receivedDate ?? undefined,
    })),
    workOrders: woRows.map(({ workspaceId: _w, createdAt, ...w }) => ({
      ...w,
      status: w.status as BackupDataPayload['workOrders'][number]['status'],
      inspectionNotes: w.inspectionNotes ?? undefined,
      estimatedCompletionDate: w.estimatedCompletionDate ?? undefined,
      completionDate: w.completionDate ?? undefined,
      invoiceId: w.invoiceId ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    invoices: invoiceRows.map(({ workspaceId: _w, createdAt, ...inv }) => ({
      ...inv,
      status: inv.status as BackupDataPayload['invoices'][number]['status'],
      paymentMethod: (inv.paymentMethod ?? undefined) as BackupDataPayload['invoices'][number]['paymentMethod'],
      cashBox: inv.cashBox ?? undefined,
      cancelledAt: inv.cancelledAt ?? undefined,
      cancelledBy: inv.cancelledBy ?? undefined,
      cancellationReason: inv.cancellationReason ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    payments: paymentRows.map(({ workspaceId: _w, createdAt, ...p }) => ({
      ...p,
      paymentMethod: p.paymentMethod as BackupDataPayload['payments'][number]['paymentMethod'],
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    expenses: expenseRows.map(({ workspaceId: _w, createdAt, ...e }) => ({
      ...e,
      category: e.category as BackupDataPayload['expenses'][number]['category'],
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    cashBoxes: cashBoxRows.map(({ workspaceId: _w, ...cb }) => cb),
    cashBoxTransfers: transferRows.map(({ workspaceId: _w, createdAt, ...t }) => ({
      ...t,
      notes: t.notes ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    shiftClosures: shiftRows.map(({ workspaceId: _w, createdAt, ...s }) => ({
      ...s,
      notes: s.notes ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    supplierPayments: supplierPaymentRows.map(({ workspaceId: _w, createdAt, ...sp }) => ({
      ...sp,
      paymentMethod: sp.paymentMethod as BackupDataPayload['supplierPayments'][number]['paymentMethod'],
      purchaseOrderId: sp.purchaseOrderId ?? undefined,
      notes: sp.notes ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    invoiceReturns: invoiceReturnRows.map(({ workspaceId: _w, createdAt, ...ir }) => ({
      ...ir,
      workOrderId: ir.workOrderId ?? undefined,
      refundCashBox: ir.refundCashBox ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    serviceBookings: bookingRows.map(({ workspaceId: _w, createdAt, ...b }) => ({
      ...b,
      kind: b.kind as BackupDataPayload['serviceBookings'][number]['kind'],
      status: b.status as BackupDataPayload['serviceBookings'][number]['status'],
      scheduledTime: b.scheduledTime ?? undefined,
      notes: b.notes ?? undefined,
      workOrderId: b.workOrderId ?? undefined,
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    notifications: notifRows.map(({ workspaceId: _w, createdAt, ...n }) => ({
      ...n,
      type: n.type as BackupDataPayload['notifications'][number]['type'],
      createdAt: toIsoDate(createdAt, fallbackIso),
    })),
    historicalActivityLogs: logRows.map((log): BackupActivityLogRecord => ({
      id: log.id,
      userName: log.userName,
      action: log.action,
      details: log.details,
      severity: log.severity as BackupActivityLogRecord['severity'],
      timestamp: log.timestamp,
      createdAt: toIsoDate(log.createdAt, fallbackIso),
    })),
    uploadedLogoFiles: uploadedLogoRows.map((u) => ({
      id: u.id,
      mimeType: u.mimeType,
      sizeBytes: u.sizeBytes,
      createdAt: toIsoDate(u.createdAt, fallbackIso),
    })),
  };

  return { data, hasSettingsRow: Boolean(rawSettings), notes };
}

function buildDestinationStateFromPayload(
  data: BackupDataPayload,
  activityLogsCount: number,
): DestinationWorkspaceState {
  const counts = {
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
    activityLogs: activityLogsCount,
  };

  const nonZeroCashBoxes = data.cashBoxes.filter((cb) => Math.abs(cb.balance) > 0.001).length;
  const totalCashBalance = roundMoneyValue(data.cashBoxes.reduce((s, cb) => s + cb.balance, 0));

  const isEmptyOrPrepared =
    counts.customers === 0 &&
    counts.vehicles === 0 &&
    counts.suppliers === 0 &&
    counts.parts === 0 &&
    counts.purchaseOrders === 0 &&
    counts.workOrders === 0 &&
    counts.invoices === 0 &&
    counts.payments === 0 &&
    counts.expenses === 0 &&
    counts.cashBoxTransfers === 0 &&
    counts.shiftClosures === 0 &&
    counts.supplierPayments === 0 &&
    counts.invoiceReturns === 0 &&
    counts.serviceBookings === 0 &&
    counts.notifications === 0 &&
    nonZeroCashBoxes === 0;

  const willBeReplacedLabelsAr: string[] = [];
  const labelMap: Array<[keyof typeof counts, string]> = [
    ['customers', COLLECTION_LABELS_AR.customers],
    ['vehicles', COLLECTION_LABELS_AR.vehicles],
    ['staffMembers', COLLECTION_LABELS_AR.staffMembers],
    ['suppliers', COLLECTION_LABELS_AR.suppliers],
    ['parts', COLLECTION_LABELS_AR.parts],
    ['purchaseOrders', COLLECTION_LABELS_AR.purchaseOrders],
    ['workOrders', COLLECTION_LABELS_AR.workOrders],
    ['invoices', COLLECTION_LABELS_AR.invoices],
    ['payments', COLLECTION_LABELS_AR.payments],
    ['expenses', COLLECTION_LABELS_AR.expenses],
    ['cashBoxes', COLLECTION_LABELS_AR.cashBoxes],
    ['cashBoxTransfers', COLLECTION_LABELS_AR.cashBoxTransfers],
    ['shiftClosures', COLLECTION_LABELS_AR.shiftClosures],
    ['supplierPayments', COLLECTION_LABELS_AR.supplierPayments],
    ['invoiceReturns', COLLECTION_LABELS_AR.invoiceReturns],
    ['serviceBookings', COLLECTION_LABELS_AR.serviceBookings],
    ['notifications', COLLECTION_LABELS_AR.notifications],
  ];
  for (const [k, label] of labelMap) {
    if (counts[k] > 0) {
      willBeReplacedLabelsAr.push(`${label}: ${counts[k]}`);
    }
  }
  willBeReplacedLabelsAr.push(`${COLLECTION_LABELS_AR.settings} (الإعدادات الحالية)`);

  return {
    isEmptyOrPrepared,
    counts,
    nonZeroCashBoxes,
    totalCashBalance,
    willBeReplacedLabelsAr,
  };
}

export async function exportWorkspaceBackup(
  dbClient: BackupDatabaseClient,
  workspaceId: number,
  options?: { enforceMaxSize?: boolean },
): Promise<BackupV2Document> {
  const exportedAt = new Date().toISOString();

  const doc = await dbClient.transaction(
    async (tx) => {
      const { data, notes } = await readAndMapWorkspaceBusinessPayload(
        tx as unknown as BackupDatabaseClient,
        workspaceId,
        exportedAt,
        { lockBusinessRows: false, includeLogsAndFiles: true },
      );

      const recordCounts = computeRecordCounts(data);
      const financialSummary = computeFinancialSummary(data);

      return {
        metadata: {
          application: BACKUP_APPLICATION_NAME,
          backupVersion: BACKUP_FORMAT_VERSION,
          exportedAt,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          recordCounts,
          financialSummary,
          excludedEntities: EXCLUDED_ENTITIES_INFO,
          notes,
        },
        data,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );

  if (options?.enforceMaxSize !== false) {
    assertBackupPayloadWithinLimit(doc);
  }

  return doc;
}

async function checkUploadedLogoAvailability(
  dbClient: BackupDatabaseClient,
  workspaceId: number,
  logoUrl: string,
): Promise<string | null> {
  if (!logoUrl.startsWith('/api/public/logo/')) return null;
  const fileId = logoUrl.slice('/api/public/logo/'.length).trim();
  if (!fileId) return null;

  const [row] = await dbClient
    .select({ id: uploadedFiles.id, storageName: uploadedFiles.storageName })
    .from(uploadedFiles)
    .where(and(eq(uploadedFiles.workspaceId, workspaceId), eq(uploadedFiles.id, fileId)))
    .limit(1);

  if (!row) {
    return 'رابط الشعار يشير إلى ملف مرفوع غير موجود في قاعدة بيانات الورشة الهدف؛ قد تحتاج إلى إعادة رفع صورة الشعار بعد الاستعادة.';
  }
  const targetPath = path.resolve(UPLOAD_ROOT, row.storageName);
  if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
    return 'تعذّر التحقق من مسار صورة الشعار على الخادم.';
  }
  try {
    await fs.access(targetPath);
    return null;
  } catch {
    return 'البيانات الوصفية للشعار محفوظة لكن ملف الصورة الفعلي غير موجود على قرص الخادم الحالي؛ قد تحتاج لإعادة رفع الشعار.';
  }
}

export async function validateAndPreviewBackup(
  dbClient: BackupDatabaseClient,
  targetWorkspaceId: number,
  rawPayload: unknown,
): Promise<BackupPreviewResult> {
  assertBackupPayloadWithinLimit(rawPayload);
  const analysis = analyzeAndValidateBackupPayload(rawPayload);
  const destination = await inspectDestinationWorkspaceState(dbClient, targetWorkspaceId);

  const warnings = [...analysis.warnings];
  if (analysis.normalizedData?.settings.logoUrl) {
    const logoNote = await checkUploadedLogoAvailability(
      dbClient,
      targetWorkspaceId,
      analysis.normalizedData.settings.logoUrl,
    );
    if (logoNote && !warnings.includes(logoNote)) {
      warnings.push(logoNote);
    }
  }

  return {
    isValidForRestore: analysis.isValidForRestore,
    formatKind: analysis.formatKind,
    application: analysis.application,
    backupVersion: analysis.backupVersion,
    schemaVersion: analysis.schemaVersion,
    exportedAt: analysis.exportedAt,
    missingCollections: analysis.missingCollections,
    errors: analysis.errors,
    warnings,
    includedEntities: Object.values(COLLECTION_LABELS_AR),
    excludedEntities: EXCLUDED_ENTITIES_INFO,
    summary: { ...analysis.recordCounts },
    financialSummary: analysis.financialSummary,
    destination,
    requiresReplacementWorkflow: !destination.isEmptyOrPrepared,
  };
}

export function issuePreRestoreToken(params: {
  workspaceId: number;
  userId: number;
  checksum: string;
  nowMs?: number;
}): string {
  const now = params.nowMs ?? Date.now();
  const payload = {
    workspaceId: params.workspaceId,
    userId: params.userId,
    checksum: params.checksum,
    issuedAt: now,
    expiresAt: now + PRE_RESTORE_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getBackupHmacSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPreRestoreToken(
  token: string | undefined,
  expectedWorkspaceId: number,
  expectedUserId: number,
  nowMs = Date.now(),
): { valid: true; checksum: string } | { valid: false; reason: string } {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'رمز التحقق من نسخة الأمان السابقة مفقود.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'صيغة رمز التحقق من نسخة الأمان غير صالحة.' };
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getBackupHmacSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: 'توقيع رمز نسخة الأمان السابقة غير صالح.' };
  }

  let parsed: {
    workspaceId?: unknown;
    userId?: unknown;
    checksum?: unknown;
    expiresAt?: unknown;
  };
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as typeof parsed;
  } catch {
    return { valid: false, reason: 'تعذّر قراءة رمز نسخة الأمان السابقة.' };
  }

  if (parsed.workspaceId !== expectedWorkspaceId || parsed.userId !== expectedUserId) {
    return { valid: false, reason: 'رمز نسخة الأمان لا يخص الورشة أو الحساب الحالي.' };
  }
  if (typeof parsed.expiresAt !== 'number' || nowMs > parsed.expiresAt) {
    return { valid: false, reason: 'انتهت صلاحية نسخة الأمان السابقة. يرجى إنشاء نسخة أمان جديدة قبل الاستبدال.' };
  }
  if (typeof parsed.checksum !== 'string' || !parsed.checksum) {
    return { valid: false, reason: 'بصمة التحقق لنسخة الأمان غير مكتملة.' };
  }
  return { valid: true, checksum: parsed.checksum };
}

export async function createPreRestoreSnapshot(
  dbClient: BackupDatabaseClient,
  workspaceId: number,
  userId: number,
): Promise<PreRestoreSnapshotResponse> {
  const backup = await exportWorkspaceBackup(dbClient, workspaceId, { enforceMaxSize: false });
  const verification = analyzeAndValidateBackupPayload(backup);
  if (!verification.isValidForRestore) {
    throw new BackupHttpError(
      409,
      `تعذّر التحقق من سلامة نسخة الأمان الحالية للورشة: ${verification.errors[0] || 'بيانات غير متسقة'}.`,
    );
  }
  const checksum = computeWorkspaceBusinessStateChecksum(backup.data);
  const preRestoreToken = issuePreRestoreToken({ workspaceId, userId, checksum });
  return {
    backup,
    preRestoreToken,
    checksum,
    exportedAt: backup.metadata.exportedAt,
    recordCounts: backup.metadata.recordCounts,
  };
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

async function deleteAndVerifyLockedIds(
  tableLabel: string,
  expectedIds: string[],
  deletePromise: Promise<Array<{ id: string }>>,
): Promise<void> {
  const deletedRows = await deletePromise;
  const expectedSet = new Set(expectedIds);
  const deletedSet = new Set(deletedRows.map((row) => row.id));
  if (!setsEqual(expectedSet, deletedSet)) {
    throw new BackupHttpError(409, STATE_CHANGED_CONFLICT_MESSAGE, {
      code: 'WORKSPACE_STATE_CHANGED',
      requiresNewPreRestoreBackup: true,
      table: tableLabel,
    });
  }
}

export interface RestoreBackupOptions {
  workspaceId: number;
  userId: number | null;
  userDisplayName: string;
  ipAddress?: string | null;
  rawPayload: unknown;
  mode?: BackupRestoreMode;
  preRestoreToken?: string;
  confirmReplace?: boolean;
  confirmationPhrase?: string;
  onBeforeDeleteForTest?: (tx: BackupDatabaseClient) => Promise<void>;
  onBeforeCommitForTest?: (tx: BackupDatabaseClient) => Promise<void>;
}

export async function restoreWorkspaceBackup(
  dbClient: BackupDatabaseClient,
  options: RestoreBackupOptions,
): Promise<BackupRestoreResult> {
  assertBackupPayloadWithinLimit(options.rawPayload);

  const analysis = analyzeAndValidateBackupPayload(options.rawPayload);
  if (!analysis.isValidForRestore || !analysis.normalizedData) {
    throw new BackupHttpError(
      400,
      analysis.errors[0] || 'ملف النسخة الاحتياطية غير صالح أو غير مكتمل ولا يمكن استعادته.',
      {
        errors: analysis.errors,
        warnings: analysis.warnings,
        missingCollections: analysis.missingCollections,
        formatKind: analysis.formatKind,
      },
    );
  }

  const data = analysis.normalizedData;
  const requestedMode: BackupRestoreMode = options.mode ?? 'empty_workspace';
  const now = new Date();
  const restoredAtIso = now.toISOString();
  const warnings = [...analysis.warnings];

  let txOutcome: {
    restoredCounts: BackupRecordCounts;
    preservedExistingAuditLogsCount: number;
  };

  try {
    txOutcome = await dbClient.transaction(async (tx) => {
      // Serialize concurrent restore transactions on the same workspace and lock its root row.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${910000 + options.workspaceId}::bigint)`);
      await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, options.workspaceId))
        .for('update');

      const [lockedSnapshot, existingLogRows] = await Promise.all([
        readAndMapWorkspaceBusinessPayload(
          tx as unknown as BackupDatabaseClient,
          options.workspaceId,
          restoredAtIso,
          { lockBusinessRows: true, includeLogsAndFiles: false },
        ),
        tx
          .select({ id: activityLogs.id })
          .from(activityLogs)
          .where(eq(activityLogs.workspaceId, options.workspaceId)),
      ]);

      const destState = buildDestinationStateFromPayload(
        lockedSnapshot.data,
        existingLogRows.length,
      );

      if (requestedMode === 'empty_workspace') {
        if (!destState.isEmptyOrPrepared) {
          throw new BackupHttpError(
            409,
            'الورشة الحالية تحتوي بالفعل على بيانات تشغيلية أو أرصدة مالية، ولا يُسمح بالاستعادة المباشرة أو الدمج العشوائي. استخدم مسار الاستبدال الصريح مع تنزيل نسخة أمان أولاً.',
            { destination: destState },
          );
        }
      } else if (requestedMode === 'replace_existing') {
        if (options.confirmReplace !== true || options.confirmationPhrase !== BACKUP_REPLACEMENT_CONFIRM_PHRASE) {
          throw new BackupHttpError(
            400,
            `يتطلب استبدال البيانات الحالية تأكيداً صريحاً من المالك وكتابة عبارة "${BACKUP_REPLACEMENT_CONFIRM_PHRASE}".`,
          );
        }
        const tokenCheck = verifyPreRestoreToken(
          options.preRestoreToken,
          options.workspaceId,
          options.userId ?? 0,
        );
        if (!tokenCheck.valid) {
          const failReason = 'reason' in tokenCheck ? tokenCheck.reason : 'رمز غير صالح';
          throw new BackupHttpError(
            409,
            `تم رفض الاستبدال لأن نسخة الأمان المسبقة غير موثّقة أو منتهية: ${failReason}`,
            {
              code: 'PRE_RESTORE_TOKEN_INVALID',
              requiresNewPreRestoreBackup: true,
            },
          );
        }

        const currentChecksum = computeWorkspaceBusinessStateChecksum(lockedSnapshot.data);
        if (currentChecksum !== tokenCheck.checksum) {
          throw new BackupHttpError(409, STATE_CHANGED_CONFLICT_MESSAGE, {
            code: 'WORKSPACE_STATE_CHANGED',
            requiresNewPreRestoreBackup: true,
            expectedChecksum: tokenCheck.checksum,
            currentChecksum,
          });
        }
      } else {
        throw new BackupHttpError(400, 'وضع الاستعادة المطلوب غير مدعوم.');
      }

      if (options.onBeforeDeleteForTest) {
        await options.onBeforeDeleteForTest(tx as unknown as BackupDatabaseClient);
      }

      const preservedExistingAuditLogsCount = destState.counts.activityLogs;
      const lockedData = lockedSnapshot.data;

      // 1. Delete existing operational business records in reverse dependency order and assert exact locked ID sets.
      //    NEVER delete activity_logs, users, user_sessions, or workspaces.
      await deleteAndVerifyLockedIds(
        'payments',
        lockedData.payments.map((r) => r.id),
        tx.delete(payments).where(eq(payments.workspaceId, options.workspaceId)).returning({ id: payments.id }),
      );
      await deleteAndVerifyLockedIds(
        'invoiceReturns',
        lockedData.invoiceReturns.map((r) => r.id),
        tx.delete(invoiceReturns).where(eq(invoiceReturns.workspaceId, options.workspaceId)).returning({ id: invoiceReturns.id }),
      );
      await deleteAndVerifyLockedIds(
        'invoices',
        lockedData.invoices.map((r) => r.id),
        tx.delete(invoices).where(eq(invoices.workspaceId, options.workspaceId)).returning({ id: invoices.id }),
      );
      await deleteAndVerifyLockedIds(
        'workOrders',
        lockedData.workOrders.map((r) => r.id),
        tx.delete(workOrders).where(eq(workOrders.workspaceId, options.workspaceId)).returning({ id: workOrders.id }),
      );
      await deleteAndVerifyLockedIds(
        'supplierPayments',
        lockedData.supplierPayments.map((r) => r.id),
        tx.delete(supplierPayments).where(eq(supplierPayments.workspaceId, options.workspaceId)).returning({ id: supplierPayments.id }),
      );
      await deleteAndVerifyLockedIds(
        'purchaseOrders',
        lockedData.purchaseOrders.map((r) => r.id),
        tx.delete(purchaseOrders).where(eq(purchaseOrders.workspaceId, options.workspaceId)).returning({ id: purchaseOrders.id }),
      );
      await deleteAndVerifyLockedIds(
        'serviceBookings',
        lockedData.serviceBookings.map((r) => r.id),
        tx.delete(serviceBookings).where(eq(serviceBookings.workspaceId, options.workspaceId)).returning({ id: serviceBookings.id }),
      );
      await deleteAndVerifyLockedIds(
        'expenses',
        lockedData.expenses.map((r) => r.id),
        tx.delete(expenses).where(eq(expenses.workspaceId, options.workspaceId)).returning({ id: expenses.id }),
      );
      await deleteAndVerifyLockedIds(
        'cashBoxTransfers',
        lockedData.cashBoxTransfers.map((r) => r.id),
        tx.delete(cashBoxTransfers).where(eq(cashBoxTransfers.workspaceId, options.workspaceId)).returning({ id: cashBoxTransfers.id }),
      );
      await deleteAndVerifyLockedIds(
        'shiftClosures',
        lockedData.shiftClosures.map((r) => r.id),
        tx.delete(shiftClosures).where(eq(shiftClosures.workspaceId, options.workspaceId)).returning({ id: shiftClosures.id }),
      );
      await deleteAndVerifyLockedIds(
        'vehicles',
        lockedData.vehicles.map((r) => r.id),
        tx.delete(vehicles).where(eq(vehicles.workspaceId, options.workspaceId)).returning({ id: vehicles.id }),
      );
      await deleteAndVerifyLockedIds(
        'customers',
        lockedData.customers.map((r) => r.id),
        tx.delete(customers).where(eq(customers.workspaceId, options.workspaceId)).returning({ id: customers.id }),
      );
      await deleteAndVerifyLockedIds(
        'parts',
        lockedData.parts.map((r) => r.id),
        tx.delete(parts).where(eq(parts.workspaceId, options.workspaceId)).returning({ id: parts.id }),
      );
      await deleteAndVerifyLockedIds(
        'suppliers',
        lockedData.suppliers.map((r) => r.id),
        tx.delete(suppliers).where(eq(suppliers.workspaceId, options.workspaceId)).returning({ id: suppliers.id }),
      );
      await deleteAndVerifyLockedIds(
        'notifications',
        lockedData.notifications.map((r) => r.id),
        tx.delete(notifications).where(eq(notifications.workspaceId, options.workspaceId)).returning({ id: notifications.id }),
      );
      await deleteAndVerifyLockedIds(
        'staffMembers',
        lockedData.staffMembers.map((r) => r.id),
        tx.delete(staffMembers).where(eq(staffMembers.workspaceId, options.workspaceId)).returning({ id: staffMembers.id }),
      );
      await deleteAndVerifyLockedIds(
        'cashBoxes',
        lockedData.cashBoxes.map((r) => r.id),
        tx.delete(cashBoxes).where(eq(cashBoxes.workspaceId, options.workspaceId)).returning({ id: cashBoxes.id }),
      );

    // 2. Restore workshop settings without side effects
    const settingsValues = {
      name: data.settings.name,
      tagline: data.settings.tagline,
      phone: data.settings.phone,
      email: data.settings.email,
      address: data.settings.address,
      vatNumber: data.settings.vatNumber,
      vatPercentage: data.settings.vatPercentage,
      currency: data.settings.currency,
      invoicePrefix: data.settings.invoicePrefix,
      workOrderPrefix: data.settings.workOrderPrefix,
      footerNote: data.settings.footerNote,
      logoUrl: data.settings.logoUrl ?? '',
      updatedAt: parseTimestampOrNow(data.settings.updatedAt, now),
    };
    await tx
      .insert(workshopSettings)
      .values({ workspaceId: options.workspaceId, ...settingsValues })
      .onConflictDoUpdate({
        target: workshopSettings.workspaceId,
        set: settingsValues,
      });

    // 3. Insert records in strict forward dependency order with exact preserved values (ZERO side effects)
    if (data.cashBoxes.length > 0) {
      await tx.insert(cashBoxes).values(
        data.cashBoxes.map((cb) => ({
          workspaceId: options.workspaceId,
          id: cb.id,
          name: cb.name,
          balance: roundMoneyValue(cb.balance),
        })),
      );
    }

    if (data.staffMembers.length > 0) {
      await tx.insert(staffMembers).values(
        data.staffMembers.map((s) => ({
          workspaceId: options.workspaceId,
          id: s.id,
          name: s.name,
          username: s.username,
          role: s.role,
          phone: s.phone,
          avatar: s.avatar ?? null,
          isActive: s.isActive,
          createdAt: parseTimestampOrNow(s.createdAt, now),
        })),
      );
    }

    if (data.suppliers.length > 0) {
      await tx.insert(suppliers).values(
        data.suppliers.map((s) => ({
          workspaceId: options.workspaceId,
          id: s.id,
          name: s.name,
          phone: s.phone,
          email: s.email ?? null,
          address: s.address ?? null,
          totalOrders: s.totalOrders,
        })),
      );
    }

    if (data.parts.length > 0) {
      await tx.insert(parts).values(
        data.parts.map((p) => ({
          workspaceId: options.workspaceId,
          id: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          quantityInStock: p.quantityInStock,
          reorderLevel: p.reorderLevel,
          purchasePrice: roundMoneyValue(p.purchasePrice),
          salePrice: roundMoneyValue(p.salePrice),
          supplierId: p.supplierId ?? null,
          supplierName: p.supplierName ?? null,
          status: p.status,
        })),
      );
    }

    if (data.customers.length > 0) {
      await tx.insert(customers).values(
        data.customers.map((c) => ({
          workspaceId: options.workspaceId,
          id: c.id,
          name: c.name,
          phone: c.phone,
          email: c.email ?? null,
          address: c.address ?? null,
          notes: c.notes ?? null,
          createdAt: c.createdAt,
        })),
      );
    }

    if (data.vehicles.length > 0) {
      await tx.insert(vehicles).values(
        data.vehicles.map((v) => ({
          workspaceId: options.workspaceId,
          id: v.id,
          customerId: v.customerId,
          customerName: v.customerName,
          plateNumber: v.plateNumber,
          make: v.make,
          model: v.model,
          year: v.year,
          chassisNumber: v.chassisNumber,
          color: v.color,
          currentMileage: v.currentMileage,
        })),
      );
    }

    if (data.purchaseOrders.length > 0) {
      await tx.insert(purchaseOrders).values(
        data.purchaseOrders.map((po) => ({
          workspaceId: options.workspaceId,
          id: po.id,
          supplierId: po.supplierId,
          supplierName: po.supplierName,
          orderDate: po.orderDate,
          status: po.status,
          items: po.items.map((item) => ({
            partId: item.partId,
            partName: item.partName,
            quantity: item.quantity,
            unitCost: roundMoneyValue(item.unitCost),
            totalCost: roundMoneyValue(item.totalCost),
          })),
          totalAmount: roundMoneyValue(po.totalAmount),
          receivedDate: po.receivedDate ?? null,
        })),
      );
    }

    if (data.workOrders.length > 0) {
      await tx.insert(workOrders).values(
        data.workOrders.map((wo) => ({
          workspaceId: options.workspaceId,
          id: wo.id,
          vehicleId: wo.vehicleId,
          customerId: wo.customerId,
          customerName: wo.customerName,
          vehicleName: wo.vehicleName,
          plateNumber: wo.plateNumber,
          chassisNumber: wo.chassisNumber,
          currentMileage: wo.currentMileage,
          technicianId: wo.technicianId,
          technicianName: wo.technicianName,
          status: wo.status,
          reportedIssues: wo.reportedIssues,
          inspectionNotes: wo.inspectionNotes ?? null,
          checkInDate: wo.checkInDate,
          estimatedCompletionDate: wo.estimatedCompletionDate ?? null,
          completionDate: wo.completionDate ?? null,
          services: wo.services.map((s) => ({
            id: s.id,
            serviceId: s.serviceId,
            serviceName: s.serviceName,
            cost: roundMoneyValue(s.cost),
            technicianId: s.technicianId,
            technicianName: s.technicianName,
            status: s.status,
          })),
          parts: wo.parts.map((p) => ({
            id: p.id,
            partId: p.partId,
            partName: p.partName,
            partSku: p.partSku,
            quantity: p.quantity,
            unitPrice: roundMoneyValue(p.unitPrice),
            totalPrice: roundMoneyValue(p.totalPrice),
          })),
          laborTotal: roundMoneyValue(wo.laborTotal),
          partsTotal: roundMoneyValue(wo.partsTotal),
          estimatedCost: roundMoneyValue(wo.estimatedCost),
          finalCost: roundMoneyValue(wo.finalCost),
          invoiceId: wo.invoiceId ?? null,
          createdBy: wo.createdBy,
          createdAt: parseTimestampOrNow(wo.createdAt, now),
        })),
      );
    }

    if (data.invoices.length > 0) {
      await tx.insert(invoices).values(
        data.invoices.map((inv) => ({
          workspaceId: options.workspaceId,
          id: inv.id,
          workOrderId: inv.workOrderId,
          customerName: inv.customerName,
          vehicleName: inv.vehicleName,
          plateNumber: inv.plateNumber,
          issueDate: inv.issueDate,
          subtotal: roundMoneyValue(inv.subtotal),
          discount: roundMoneyValue(inv.discount),
          taxAmount: roundMoneyValue(inv.taxAmount),
          totalAmount: roundMoneyValue(inv.totalAmount),
          paidAmount: roundMoneyValue(inv.paidAmount),
          remainingAmount: roundMoneyValue(inv.remainingAmount),
          status: inv.status,
          paymentMethod: inv.paymentMethod ?? null,
          cashBox: inv.cashBox ?? null,
          itemsSummary: inv.itemsSummary.map((item) => ({
            description: item.description,
            amount: roundMoneyValue(item.amount),
          })),
          cancelledAt: inv.cancelledAt ?? null,
          cancelledBy: inv.cancelledBy ?? null,
          cancellationReason: inv.cancellationReason ?? null,
          createdAt: parseTimestampOrNow(inv.createdAt, now),
        })),
      );
    }

    if (data.payments.length > 0) {
      await tx.insert(payments).values(
        data.payments.map((p) => ({
          workspaceId: options.workspaceId,
          id: p.id,
          invoiceId: p.invoiceId,
          amount: roundMoneyValue(p.amount),
          paymentMethod: p.paymentMethod,
          paymentDate: p.paymentDate,
          cashBox: p.cashBox,
          receivedBy: p.receivedBy,
          createdAt: parseTimestampOrNow(p.createdAt, now),
        })),
      );
    }

    if (data.expenses.length > 0) {
      await tx.insert(expenses).values(
        data.expenses.map((e) => ({
          workspaceId: options.workspaceId,
          id: e.id,
          category: e.category,
          amount: roundMoneyValue(e.amount),
          expenseDate: e.expenseDate,
          description: e.description,
          cashBox: e.cashBox,
          paidBy: e.paidBy,
          createdAt: parseTimestampOrNow(e.createdAt, now),
        })),
      );
    }

    if (data.cashBoxTransfers.length > 0) {
      await tx.insert(cashBoxTransfers).values(
        data.cashBoxTransfers.map((tr) => ({
          workspaceId: options.workspaceId,
          id: tr.id,
          fromCashBox: tr.fromCashBox,
          toCashBox: tr.toCashBox,
          amount: roundMoneyValue(tr.amount),
          transferDate: tr.transferDate,
          notes: tr.notes ?? null,
          createdBy: tr.createdBy,
          createdAt: parseTimestampOrNow(tr.createdAt, now),
        })),
      );
    }

    if (data.shiftClosures.length > 0) {
      await tx.insert(shiftClosures).values(
        data.shiftClosures.map((sc) => ({
          workspaceId: options.workspaceId,
          id: sc.id,
          cashBox: sc.cashBox,
          shiftDate: sc.shiftDate,
          expectedBalance: roundMoneyValue(sc.expectedBalance),
          countedBalance: roundMoneyValue(sc.countedBalance),
          difference: roundMoneyValue(sc.difference),
          cashCollected: roundMoneyValue(sc.cashCollected),
          cardCollected: roundMoneyValue(sc.cardCollected),
          transferCollected: roundMoneyValue(sc.transferCollected),
          expensesTotal: roundMoneyValue(sc.expensesTotal),
          notes: sc.notes ?? null,
          closedBy: sc.closedBy,
          createdAt: parseTimestampOrNow(sc.createdAt, now),
        })),
      );
    }

    if (data.supplierPayments.length > 0) {
      await tx.insert(supplierPayments).values(
        data.supplierPayments.map((sp) => ({
          workspaceId: options.workspaceId,
          id: sp.id,
          supplierId: sp.supplierId,
          supplierName: sp.supplierName,
          purchaseOrderId: sp.purchaseOrderId ?? null,
          amount: roundMoneyValue(sp.amount),
          paymentMethod: sp.paymentMethod,
          cashBox: sp.cashBox,
          paymentDate: sp.paymentDate,
          notes: sp.notes ?? null,
          paidBy: sp.paidBy,
          createdAt: parseTimestampOrNow(sp.createdAt, now),
        })),
      );
    }

    if (data.invoiceReturns.length > 0) {
      await tx.insert(invoiceReturns).values(
        data.invoiceReturns.map((ret) => ({
          workspaceId: options.workspaceId,
          id: ret.id,
          invoiceId: ret.invoiceId,
          workOrderId: ret.workOrderId ?? null,
          customerName: ret.customerName,
          plateNumber: ret.plateNumber,
          returnDate: ret.returnDate,
          reason: ret.reason,
          restockParts: ret.restockParts,
          returnedParts: ret.returnedParts.map((rp) => ({
            partId: rp.partId,
            partName: rp.partName,
            quantity: rp.quantity,
            unitPrice: roundMoneyValue(rp.unitPrice),
            totalAmount: roundMoneyValue(rp.totalAmount),
          })),
          serviceCreditAmount: roundMoneyValue(ret.serviceCreditAmount),
          subtotalCredit: roundMoneyValue(ret.subtotalCredit),
          taxCredit: roundMoneyValue(ret.taxCredit),
          totalCredit: roundMoneyValue(ret.totalCredit),
          refundAmount: roundMoneyValue(ret.refundAmount),
          refundCashBox: ret.refundCashBox ?? null,
          createdBy: ret.createdBy,
          createdAt: parseTimestampOrNow(ret.createdAt, now),
        })),
      );
    }

    if (data.serviceBookings.length > 0) {
      await tx.insert(serviceBookings).values(
        data.serviceBookings.map((bk) => ({
          workspaceId: options.workspaceId,
          id: bk.id,
          kind: bk.kind,
          customerId: bk.customerId,
          customerName: bk.customerName,
          vehicleId: bk.vehicleId,
          vehicleName: bk.vehicleName,
          plateNumber: bk.plateNumber,
          scheduledDate: bk.scheduledDate,
          scheduledTime: bk.scheduledTime ?? null,
          requestedServices: bk.requestedServices,
          estimatedCost: roundMoneyValue(bk.estimatedCost),
          notes: bk.notes ?? null,
          status: bk.status,
          workOrderId: bk.workOrderId ?? null,
          createdBy: bk.createdBy,
          createdAt: parseTimestampOrNow(bk.createdAt, now),
        })),
      );
    }

    if (data.notifications.length > 0) {
      await tx.insert(notifications).values(
        data.notifications.map((n) => ({
          workspaceId: options.workspaceId,
          id: n.id,
          title: n.title,
          message: n.message,
          type: n.type,
          date: n.date,
          isRead: n.isRead,
          createdAt: parseTimestampOrNow(n.createdAt, now),
        })),
      );
    }

    // 4. Preserve historical activity records separately using workspace-scoped hist-* IDs
    //    without erasing or modifying any existing live activity_logs entries.
    const expectedHistoricalIds: string[] = [];
    if (data.historicalActivityLogs.length > 0) {
      const seenHistIds = new Set<string>();
      const historicalRows = data.historicalActivityLogs.map((log, idx) => {
        let histId = buildHistoricalLogId(options.workspaceId, log.id);
        if (seenHistIds.has(histId)) {
          histId = buildHistoricalLogId(options.workspaceId, `${log.id}-${idx}`);
        }
        seenHistIds.add(histId);
        expectedHistoricalIds.push(histId);
        return {
          id: histId,
          workspaceId: options.workspaceId,
          userId: null,
          userName: log.userName,
          action: log.action,
          details: log.details,
          severity: log.severity ?? 'info',
          ipAddress: null,
          timestamp: log.timestamp,
          createdAt: parseTimestampOrNow(log.createdAt, now),
        };
      });

      await tx.insert(activityLogs).values(historicalRows).onConflictDoNothing();
    }

    // Advance sequential workspace counters to reflect restored IDs without ever repeating deleted numbers
    const computeMaxSeq = (ids: string[], pattern: RegExp): number => {
      let maxVal = ids.length;
      for (const rawId of ids) {
        const m = rawId.match(pattern);
        if (m) {
          const n = Number.parseInt(m[1], 10);
          if (Number.isFinite(n) && n > 0 && n <= 1_000_000_000 && n > maxVal) {
            maxVal = n;
          }
        }
      }
      return maxVal;
    };

    const counterSeeds: Array<['invoice' | 'work_order' | 'purchase_order', number]> = [
      ['invoice', computeMaxSeq(data.invoices.map((x) => x.id), /(\d+)(?:-[0-9A-Za-z]{2})?$/)],
      ['work_order', computeMaxSeq(data.workOrders.map((x) => x.id), /(\d+)(?:-[0-9A-Za-z]{2})?$/)],
      ['purchase_order', computeMaxSeq(data.purchaseOrders.map((x) => x.id), /(\d+)$/)],
    ];
    for (const [counterKey, maxVal] of counterSeeds) {
      await tx
        .insert(workspaceCounters)
        .values({
          workspaceId: options.workspaceId,
          counterKey,
          lastValue: maxVal,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [workspaceCounters.workspaceId, workspaceCounters.counterKey],
          set: {
            lastValue: sql`GREATEST(${workspaceCounters.lastValue}, ${maxVal})`,
            updatedAt: now,
          },
        });
    }

    // Optional test hook to simulate a mid-transaction failure and verify full PostgreSQL rollback
    if (options.onBeforeCommitForTest) {
      await options.onBeforeCommitForTest(tx as unknown as BackupDatabaseClient);
    }

    // 5. Post-restore verification inside the SAME transaction before commit:
    //    Compare source vs destination record counts, identifiers, relationships, and financial totals.
    const [
      destCustomers,
      destVehicles,
      destStaff,
      destSuppliers,
      destParts,
      destPos,
      destWos,
      destInvoices,
      destPayments,
      destExpenses,
      destCashBoxes,
      destTransfers,
      destShifts,
      destSupplierPayments,
      destReturns,
      destBookings,
      destNotifs,
      destHistoricalLogs,
    ] = await Promise.all([
      tx.select({ id: customers.id }).from(customers).where(eq(customers.workspaceId, options.workspaceId)),
      tx.select({ id: vehicles.id, customerId: vehicles.customerId }).from(vehicles).where(eq(vehicles.workspaceId, options.workspaceId)),
      tx.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.workspaceId, options.workspaceId)),
      tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.workspaceId, options.workspaceId)),
      tx.select({ id: parts.id, sku: parts.sku, quantityInStock: parts.quantityInStock }).from(parts).where(eq(parts.workspaceId, options.workspaceId)),
      tx.select({ id: purchaseOrders.id, supplierId: purchaseOrders.supplierId, totalAmount: purchaseOrders.totalAmount }).from(purchaseOrders).where(eq(purchaseOrders.workspaceId, options.workspaceId)),
      tx.select({ id: workOrders.id, customerId: workOrders.customerId, vehicleId: workOrders.vehicleId }).from(workOrders).where(eq(workOrders.workspaceId, options.workspaceId)),
      tx.select({ id: invoices.id, workOrderId: invoices.workOrderId, totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, remainingAmount: invoices.remainingAmount }).from(invoices).where(eq(invoices.workspaceId, options.workspaceId)),
      tx.select({ id: payments.id, invoiceId: payments.invoiceId, cashBox: payments.cashBox, amount: payments.amount }).from(payments).where(eq(payments.workspaceId, options.workspaceId)),
      tx.select({ id: expenses.id, cashBox: expenses.cashBox, amount: expenses.amount }).from(expenses).where(eq(expenses.workspaceId, options.workspaceId)),
      tx.select({ id: cashBoxes.id, name: cashBoxes.name, balance: cashBoxes.balance }).from(cashBoxes).where(eq(cashBoxes.workspaceId, options.workspaceId)),
      tx.select({ id: cashBoxTransfers.id, fromCashBox: cashBoxTransfers.fromCashBox, toCashBox: cashBoxTransfers.toCashBox, amount: cashBoxTransfers.amount }).from(cashBoxTransfers).where(eq(cashBoxTransfers.workspaceId, options.workspaceId)),
      tx.select({ id: shiftClosures.id, cashBox: shiftClosures.cashBox }).from(shiftClosures).where(eq(shiftClosures.workspaceId, options.workspaceId)),
      tx.select({ id: supplierPayments.id, supplierId: supplierPayments.supplierId, cashBox: supplierPayments.cashBox, amount: supplierPayments.amount }).from(supplierPayments).where(eq(supplierPayments.workspaceId, options.workspaceId)),
      tx.select({ id: invoiceReturns.id, invoiceId: invoiceReturns.invoiceId, totalCredit: invoiceReturns.totalCredit, refundAmount: invoiceReturns.refundAmount }).from(invoiceReturns).where(eq(invoiceReturns.workspaceId, options.workspaceId)),
      tx.select({ id: serviceBookings.id, customerId: serviceBookings.customerId, vehicleId: serviceBookings.vehicleId }).from(serviceBookings).where(eq(serviceBookings.workspaceId, options.workspaceId)),
      tx.select({ id: notifications.id }).from(notifications).where(eq(notifications.workspaceId, options.workspaceId)),
      expectedHistoricalIds.length > 0
        ? tx
            .select({ id: activityLogs.id })
            .from(activityLogs)
            .where(and(eq(activityLogs.workspaceId, options.workspaceId), inArray(activityLogs.id, expectedHistoricalIds)))
        : Promise.resolve([]),
    ]);

    const sourceCounts = analysis.recordCounts;
    const countAssertions: Array<[string, number, number]> = [
      [COLLECTION_LABELS_AR.customers, sourceCounts.customers, destCustomers.length],
      [COLLECTION_LABELS_AR.vehicles, sourceCounts.vehicles, destVehicles.length],
      [COLLECTION_LABELS_AR.staffMembers, sourceCounts.staffMembers, destStaff.length],
      [COLLECTION_LABELS_AR.suppliers, sourceCounts.suppliers, destSuppliers.length],
      [COLLECTION_LABELS_AR.parts, sourceCounts.parts, destParts.length],
      [COLLECTION_LABELS_AR.purchaseOrders, sourceCounts.purchaseOrders, destPos.length],
      [COLLECTION_LABELS_AR.workOrders, sourceCounts.workOrders, destWos.length],
      [COLLECTION_LABELS_AR.invoices, sourceCounts.invoices, destInvoices.length],
      [COLLECTION_LABELS_AR.payments, sourceCounts.payments, destPayments.length],
      [COLLECTION_LABELS_AR.expenses, sourceCounts.expenses, destExpenses.length],
      [COLLECTION_LABELS_AR.cashBoxes, sourceCounts.cashBoxes, destCashBoxes.length],
      [COLLECTION_LABELS_AR.cashBoxTransfers, sourceCounts.cashBoxTransfers, destTransfers.length],
      [COLLECTION_LABELS_AR.shiftClosures, sourceCounts.shiftClosures, destShifts.length],
      [COLLECTION_LABELS_AR.supplierPayments, sourceCounts.supplierPayments, destSupplierPayments.length],
      [COLLECTION_LABELS_AR.invoiceReturns, sourceCounts.invoiceReturns, destReturns.length],
      [COLLECTION_LABELS_AR.serviceBookings, sourceCounts.serviceBookings, destBookings.length],
      [COLLECTION_LABELS_AR.notifications, sourceCounts.notifications, destNotifs.length],
      [COLLECTION_LABELS_AR.historicalActivityLogs, expectedHistoricalIds.length, destHistoricalLogs.length],
    ];

    for (const [label, expectedCount, actualCount] of countAssertions) {
      if (expectedCount !== actualCount) {
        throw new Error(`فشل التحقق بعد الاستعادة في (${label}): المتوقع ${expectedCount} والفعلي ${actualCount}.`);
      }
    }

    // Verify exact business identifiers match between source and destination
    const idChecks: Array<[string, string[], string[]]> = [
      ['customers', data.customers.map((x) => x.id), destCustomers.map((x) => x.id)],
      ['vehicles', data.vehicles.map((x) => x.id), destVehicles.map((x) => x.id)],
      ['staffMembers', data.staffMembers.map((x) => x.id), destStaff.map((x) => x.id)],
      ['suppliers', data.suppliers.map((x) => x.id), destSuppliers.map((x) => x.id)],
      ['parts', data.parts.map((x) => x.id), destParts.map((x) => x.id)],
      ['purchaseOrders', data.purchaseOrders.map((x) => x.id), destPos.map((x) => x.id)],
      ['workOrders', data.workOrders.map((x) => x.id), destWos.map((x) => x.id)],
      ['invoices', data.invoices.map((x) => x.id), destInvoices.map((x) => x.id)],
      ['payments', data.payments.map((x) => x.id), destPayments.map((x) => x.id)],
      ['expenses', data.expenses.map((x) => x.id), destExpenses.map((x) => x.id)],
      ['cashBoxes', data.cashBoxes.map((x) => x.id), destCashBoxes.map((x) => x.id)],
      ['cashBoxTransfers', data.cashBoxTransfers.map((x) => x.id), destTransfers.map((x) => x.id)],
      ['shiftClosures', data.shiftClosures.map((x) => x.id), destShifts.map((x) => x.id)],
      ['supplierPayments', data.supplierPayments.map((x) => x.id), destSupplierPayments.map((x) => x.id)],
      ['invoiceReturns', data.invoiceReturns.map((x) => x.id), destReturns.map((x) => x.id)],
      ['serviceBookings', data.serviceBookings.map((x) => x.id), destBookings.map((x) => x.id)],
      ['notifications', data.notifications.map((x) => x.id), destNotifs.map((x) => x.id)],
    ];
    for (const [label, srcIds, dstIds] of idChecks) {
      if (!setsEqual(new Set(srcIds), new Set(dstIds))) {
        throw new Error(`عدم تطابق المعرّفات المستعادة في (${label}).`);
      }
    }

    // Verify destination relationships
    const dCustIds = new Set(destCustomers.map((c) => c.id));
    const dVehIds = new Set(destVehicles.map((v) => v.id));
    const dSupIds = new Set(destSuppliers.map((s) => s.id));
    const dWoIds = new Set(destWos.map((w) => w.id));
    const dInvIds = new Set(destInvoices.map((i) => i.id));
    const dCbNames = new Set(destCashBoxes.map((cb) => cb.name));

    const brokenRel =
      destVehicles.some((v) => !dCustIds.has(v.customerId)) ||
      destPos.some((po) => !dSupIds.has(po.supplierId)) ||
      destWos.some((w) => !dCustIds.has(w.customerId) || !dVehIds.has(w.vehicleId)) ||
      destInvoices.some((i) => !dWoIds.has(i.workOrderId)) ||
      destPayments.some((p) => !dInvIds.has(p.invoiceId) || !dCbNames.has(p.cashBox)) ||
      destExpenses.some((e) => !dCbNames.has(e.cashBox)) ||
      destTransfers.some((t) => !dCbNames.has(t.fromCashBox) || !dCbNames.has(t.toCashBox)) ||
      destShifts.some((s) => !dCbNames.has(s.cashBox)) ||
      destSupplierPayments.some((sp) => !dSupIds.has(sp.supplierId) || !dCbNames.has(sp.cashBox)) ||
      destReturns.some((r) => !dInvIds.has(r.invoiceId)) ||
      destBookings.some((b) => !dCustIds.has(b.customerId) || !dVehIds.has(b.vehicleId));

    if (brokenRel) {
      throw new Error('فشل التحقق من تكامل العلاقات المرجعية بعد الاستعادة.');
    }

    // Verify financial totals & inventory quantities match exactly before commit
    const srcFin = analysis.financialSummary;
    const dstFin = {
      totalCashBoxBalance: roundMoneyValue(destCashBoxes.reduce((s, r) => s + r.balance, 0)),
      totalInvoicesAmount: roundMoneyValue(destInvoices.reduce((s, r) => s + r.totalAmount, 0)),
      totalInvoicesPaid: roundMoneyValue(destInvoices.reduce((s, r) => s + r.paidAmount, 0)),
      totalInvoicesRemaining: roundMoneyValue(destInvoices.reduce((s, r) => s + r.remainingAmount, 0)),
      totalPaymentsAmount: roundMoneyValue(destPayments.reduce((s, r) => s + r.amount, 0)),
      totalExpensesAmount: roundMoneyValue(destExpenses.reduce((s, r) => s + r.amount, 0)),
      totalSupplierPaymentsAmount: roundMoneyValue(destSupplierPayments.reduce((s, r) => s + r.amount, 0)),
      totalInvoiceReturnsCredit: roundMoneyValue(destReturns.reduce((s, r) => s + r.totalCredit, 0)),
      totalInvoiceReturnsRefund: roundMoneyValue(destReturns.reduce((s, r) => s + r.refundAmount, 0)),
      totalPurchaseOrdersAmount: roundMoneyValue(destPos.reduce((s, r) => s + r.totalAmount, 0)),
      totalCashBoxTransfersAmount: roundMoneyValue(destTransfers.reduce((s, r) => s + r.amount, 0)),
      totalInventoryQuantity: destParts.reduce((s, r) => s + r.quantityInStock, 0),
    };

    const finKeys = Object.keys(srcFin) as Array<keyof typeof srcFin>;
    for (const key of finKeys) {
      if (Math.abs(srcFin[key] - dstFin[key]) > 0.001) {
        throw new Error(`عدم تطابق الإجمالي (${key}) بعد الاستعادة: المتوقع ${srcFin[key]} والفعلي ${dstFin[key]}.`);
      }
    }

    // 6. Record a new system-generated restore audit event atomically upon verification success
    const countSummaryText = [
      `عملاء=${sourceCounts.customers}`,
      `سيارات=${sourceCounts.vehicles}`,
      `أوامر_شغل=${sourceCounts.workOrders}`,
      `فواتير=${sourceCounts.invoices}`,
      `مدفوعات=${sourceCounts.payments}`,
      `أصناف=${sourceCounts.parts}`,
      `مشتريات=${sourceCounts.purchaseOrders}`,
      `مرتجعات=${sourceCounts.invoiceReturns}`,
      `مصروفات=${sourceCounts.expenses}`,
      `خزائن=${sourceCounts.cashBoxes}`,
      `تحويلات=${sourceCounts.cashBoxTransfers}`,
      `ورديات=${sourceCounts.shiftClosures}`,
      `مدفوعات_موردين=${sourceCounts.supplierPayments}`,
      `حجوزات=${sourceCounts.serviceBookings}`,
      `سجل_تاريخي=${sourceCounts.historicalActivityLogs}`,
    ].join('، ');

    await tx.insert(activityLogs).values({
      id: `log-${crypto.randomUUID()}`,
      workspaceId: options.workspaceId,
      userId: options.userId,
      userName: options.userDisplayName,
      action: 'استعادة نسخة احتياطية',
      details: `النتيجة: نجاح | الوضع: ${requestedMode === 'replace_existing' ? 'استبدال صريح' : 'ورشة فارغة'} | وقت الاستعادة: ${restoredAtIso} | الإصدار: ${analysis.backupVersion} | الأعداد: ${countSummaryText}`,
      severity: 'warning',
      ipAddress: options.ipAddress ?? null,
      timestamp: getCairoTimestampString(now),
      createdAt: now,
    });

      return {
        restoredCounts: sourceCounts,
        preservedExistingAuditLogsCount,
      };
    });
  } catch (err) {
    if (isPgConcurrencyError(err)) {
      throw new BackupHttpError(409, STATE_CHANGED_CONFLICT_MESSAGE, {
        code: 'WORKSPACE_STATE_CHANGED',
        requiresNewPreRestoreBackup: true,
      });
    }
    throw err;
  }

  return {
    ok: true,
    mode: requestedMode,
    restoredAt: restoredAtIso,
    sourceVersion: analysis.backupVersion,
    formatKind: analysis.formatKind === 'legacy_complete' ? 'legacy_complete' : 'v2',
    restoredCounts: txOutcome.restoredCounts,
    preservedExistingAuditLogsCount: txOutcome.preservedExistingAuditLogsCount,
    verificationPassed: true,
    warnings,
    excludedEntities: EXCLUDED_ENTITIES_INFO,
  };
}

export function normalizeRestoreRequestBody(rawBody: unknown): {
  rawPayload: unknown;
  mode: BackupRestoreMode;
  preRestoreToken?: string;
  confirmReplace: boolean;
  confirmationPhrase?: string;
} {
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    !Array.isArray(rawBody) &&
    'backup' in rawBody
  ) {
    const obj = rawBody as Record<string, unknown>;
    return {
      rawPayload: obj.backup,
      mode: obj.mode === 'replace_existing' ? 'replace_existing' : 'empty_workspace',
      preRestoreToken: typeof obj.preRestoreToken === 'string' ? obj.preRestoreToken : undefined,
      confirmReplace: obj.confirmReplace === true,
      confirmationPhrase: typeof obj.confirmationPhrase === 'string' ? obj.confirmationPhrase : undefined,
    };
  }
  return {
    rawPayload: rawBody,
    mode: 'empty_workspace',
    confirmReplace: false,
  };
}

export function sanitizeBackupDownloadFilename(dateStr = getCairoDateString()): string {
  return `csz_backup_v2_${dateStr}.json`;
}

export const BACKUP_EXPORT_META = {
  application: BACKUP_APPLICATION_NAME,
  version: BACKUP_FORMAT_VERSION,
  schemaVersion: BACKUP_SCHEMA_VERSION,
};
