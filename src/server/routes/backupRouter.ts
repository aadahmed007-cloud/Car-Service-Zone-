import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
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
  supplierPayments,
  suppliers,
  vehicles,
  workOrders,
} from '../../db/schema.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import {
  BackupHttpError,
  createPreRestoreSnapshot,
  exportWorkspaceBackup,
  normalizeRestoreRequestBody,
  restoreWorkspaceBackup,
  validateAndPreviewBackup,
} from '../backupService.ts';
import { sensitiveMutationLimiter } from './routeHelpers.ts';

export const backupRouter = Router();

// ---- NOTIFICATIONS ----
backupRouter.post('/notifications/mark-all-read', async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.workspaceId, user.workspaceId));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- BACKUP EXPORT / PREVIEW / PRE-RESTORE / RESTORE (OWNER ONLY) ----
backupRouter.get('/backup/export', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const backup = await exportWorkspaceBackup(db, user.workspaceId);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تصدير نسخة احتياطية',
      details: `تم تصدير نسخة احتياطية كاملة (الإصدار ${backup.metadata.backupVersion}) تحتوي على ${backup.metadata.recordCounts.customers} عميل و ${backup.metadata.recordCounts.workOrders} أمر شغل و ${backup.metadata.recordCounts.invoices} فاتورة`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json(backup);
  } catch (err) {
    if (err instanceof BackupHttpError) {
      res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

backupRouter.post('/backup/preview', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const rawPayload =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) && 'backup' in req.body
        ? (req.body as { backup: unknown }).backup
        : req.body;
    const preview = await validateAndPreviewBackup(db, user.workspaceId, rawPayload);
    res.json(preview);
  } catch (err) {
    if (err instanceof BackupHttpError) {
      res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err, 'تعذّر فحص ملف النسخة الاحتياطية.') });
  }
});

backupRouter.post('/backup/pre-restore-backup', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const snapshot = await createPreRestoreSnapshot(db, user.workspaceId, user.id);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إنشاء نسخة أمان قبل الاستعادة',
      details: `تم إنشاء وتوثيق نسخة أمان مسبقة (Checksum: ${snapshot.checksum.slice(0, 12)}...) قبل تنفيذ الاستبدال`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json(snapshot);
  } catch (err) {
    if (err instanceof BackupHttpError) {
      res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err, 'تعذّر إنشاء نسخة الأمان المسبقة.') });
  }
});

backupRouter.post('/backup/import', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const normalized = normalizeRestoreRequestBody(req.body);
    const result = await restoreWorkspaceBackup(db, {
      workspaceId: user.workspaceId,
      userId: user.id,
      userDisplayName: user.displayName,
      ipAddress: getClientIp(req),
      rawPayload: normalized.rawPayload,
      mode: normalized.mode,
      preRestoreToken: normalized.preRestoreToken,
      confirmReplace: normalized.confirmReplace,
      confirmationPhrase: normalized.confirmationPhrase,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof BackupHttpError) {
      res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err, 'تعذّر استيراد النسخة الاحتياطية.') });
  }
});

backupRouter.post('/admin/clear-all-data', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      await tx.delete(payments).where(eq(payments.workspaceId, user.workspaceId));
      await tx.delete(invoiceReturns).where(eq(invoiceReturns.workspaceId, user.workspaceId));
      await tx.delete(invoices).where(eq(invoices.workspaceId, user.workspaceId));
      await tx.delete(workOrders).where(eq(workOrders.workspaceId, user.workspaceId));
      await tx.delete(supplierPayments).where(eq(supplierPayments.workspaceId, user.workspaceId));
      await tx.delete(purchaseOrders).where(eq(purchaseOrders.workspaceId, user.workspaceId));
      await tx.delete(expenses).where(eq(expenses.workspaceId, user.workspaceId));
      await tx.delete(cashBoxTransfers).where(eq(cashBoxTransfers.workspaceId, user.workspaceId));
      await tx.delete(shiftClosures).where(eq(shiftClosures.workspaceId, user.workspaceId));
      await tx.delete(serviceBookings).where(eq(serviceBookings.workspaceId, user.workspaceId));
      await tx.delete(vehicles).where(eq(vehicles.workspaceId, user.workspaceId));
      await tx.delete(customers).where(eq(customers.workspaceId, user.workspaceId));
      await tx.delete(parts).where(eq(parts.workspaceId, user.workspaceId));
      await tx.delete(suppliers).where(eq(suppliers.workspaceId, user.workspaceId));
      await tx.delete(notifications).where(eq(notifications.workspaceId, user.workspaceId));
      await tx.delete(cashBoxes).where(eq(cashBoxes.workspaceId, user.workspaceId));
      await tx.insert(cashBoxes).values([
        { workspaceId: user.workspaceId, id: 'cb-1', name: 'الخزينة الرئيسية', balance: 0 },
        { workspaceId: user.workspaceId, id: 'cb-2', name: 'الحساب البنكي / شبكة', balance: 0 },
      ]);
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تصفير النظام بالكامل',
      details: 'تم مسح كافة السجلات التشغيلية للورشة مع الإبقاء على حساب المالك',
      severity: 'critical',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});
