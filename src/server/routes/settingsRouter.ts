import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { uploadedFiles, workshopSettings } from '../../db/schema.ts';
import { getPaginatedActivityLogs } from '../../db/queries.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  logoUploadSchema,
  settingsUpdateSchema,
  validateImageDataUrl,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import { UPLOAD_ROOT, parseBody, sensitiveMutationLimiter } from './routeHelpers.ts';

export const settingsRouter = Router();

settingsRouter.get('/activity-logs', requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const pageRaw = Number(req.query.page ?? 1);
    const limitRaw = Number(req.query.limit ?? 50);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(150, Math.floor(limitRaw)) : 50;
    const result = await getPaginatedActivityLogs(user.workspaceId, { page, limit });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- SETTINGS (OWNER ONLY) ----
settingsRouter.put('/settings', requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(settingsUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [existing] = await db
      .select()
      .from(workshopSettings)
      .where(eq(workshopSettings.workspaceId, user.workspaceId))
      .limit(1);

    const updatedValues = {
      name: input.name ?? existing?.name ?? 'Car Service Zone',
      tagline: input.tagline ?? existing?.tagline ?? '',
      phone: input.phone ?? existing?.phone ?? '',
      email: input.email ?? existing?.email ?? '',
      address: input.address ?? existing?.address ?? '',
      vatNumber: input.vatNumber ?? existing?.vatNumber ?? '',
      vatPercentage: input.vatPercentage ?? existing?.vatPercentage ?? 14,
      currency: input.currency ?? existing?.currency ?? 'ج.م',
      invoicePrefix: input.invoicePrefix ?? existing?.invoicePrefix ?? 'INV-2026-',
      workOrderPrefix: input.workOrderPrefix ?? existing?.workOrderPrefix ?? 'JC-2026-',
      footerNote: input.footerNote ?? existing?.footerNote ?? '',
      logoUrl: input.logoUrl !== undefined ? input.logoUrl : existing?.logoUrl ?? '',
      updatedAt: new Date(),
    };

    await db
      .insert(workshopSettings)
      .values({ workspaceId: user.workspaceId, ...updatedValues })
      .onConflictDoUpdate({
        target: workshopSettings.workspaceId,
        set: updatedValues,
      });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تحديث الإعدادات',
      details: 'تم تعديل إعدادات الورشة والضريبة',
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.json({ settings: updatedValues });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- SECURE LOGO UPLOAD (MAGIC BYTES + OUTSIDE PUBLIC) ----
settingsRouter.post('/upload/logo', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(logoUploadSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const validated = validateImageDataUrl(input.dataUrl);
    await fs.mkdir(UPLOAD_ROOT, { recursive: true });
    const fileId = crypto.randomUUID();
    const storageName = `${crypto.randomUUID()}.${validated.extension}`;
    const fullPath = path.resolve(UPLOAD_ROOT, storageName);
    if (!fullPath.startsWith(UPLOAD_ROOT + path.sep)) {
      res.status(400).json({ error: 'مسار حفظ غير صالح.' });
      return;
    }
    await fs.writeFile(fullPath, validated.buffer, { mode: 0o600 });

    const logoUrl = `/api/public/logo/${fileId}`;
    await db.transaction(async (tx) => {
      await tx.insert(uploadedFiles).values({
        id: fileId,
        workspaceId: user.workspaceId,
        storageName,
        mimeType: validated.mimeType,
        sizeBytes: validated.buffer.length,
      });
      await tx
        .update(workshopSettings)
        .set({ logoUrl, updatedAt: new Date() })
        .where(eq(workshopSettings.workspaceId, user.workspaceId));
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'رفع شعار الورشة',
      details: `تم رفع صورة شعار موثقة (${validated.mimeType} - ${validated.buffer.length} بايت)`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ logoUrl, id: fileId });
  } catch (err) {
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'رفض ملف مرفوع',
      details: err instanceof Error ? err.message : 'ملف غير صالح',
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(400).json({ error: sanitizeHttpError(err, 'تم رفض الملف لعدم مطابقته معايير الأمان.') });
  }
});
