import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { rateLimit } from 'express-rate-limit';
import { db } from '../db/index.ts';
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
  users,
  vehicles,
  workOrders,
  workshopSettings,
} from '../db/schema.ts';
import {
  getWorkspaceBootstrap,
  isWorkOrderFinanciallyLocked,
  recalculateStockStatus,
  roundMoney,
} from '../db/queries.ts';
import { requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';
import {
  adminUserCreateSchema,
  adminUserUpdateSchema,
  appUserRoleUpdateSchema,
  backupImportSchema,
  cashBoxTransferCreateSchema,
  convertInvoiceSchema,
  customerCreateSchema,
  customerUpdateSchema,
  expenseCreateSchema,
  invoiceDiscountSchema,
  invoiceReturnCreateSchema,
  logoUploadSchema,
  partCreateSchema,
  partUpdateSchema,
  purchaseOrderCreateSchema,
  recordPaymentSchema,
  safeId,
  serviceBookingCreateSchema,
  serviceBookingUpdateSchema,
  settingsUpdateSchema,
  shiftClosureCreateSchema,
  staffCreateSchema,
  staffUpdateSchema,
  stockAdjustSchema,
  supplierCreateSchema,
  supplierPaymentCreateSchema,
  validateImageDataUrl,
  vehicleCreateSchema,
  vehicleUpdateSchema,
  workOrderCreateSchema,
  workOrderPartAddSchema,
  workOrderServiceInputSchema,
  workOrderStatusSchema,
  workOrderUpdateSchema,
} from './validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from './security.ts';
import { PgRateLimitStore } from './pgRateLimitStore.ts';
import {
  hashPassword,
  normalizeUsername,
  revokeAllUserSessions,
} from './passwordAuth.ts';

const UPLOAD_ROOT = path.resolve(process.cwd(), 'storage', 'uploads');

function parseBody<T>(
  schema: { safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } },
  body: unknown,
  res: Response,
): T | null {
  const result = schema.safeParse(body);
  if (result.success) {
    return result.data;
  }
  const msg = ('error' in result && result.error.issues[0]?.message) || 'البيانات المدخلة غير صالحة.';
  res.status(400).json({ error: `بيانات غير صالحة: ${msg}` });
  return null;
}

function parseParamId(raw: unknown, res: Response): string | null {
  const result = safeId.safeParse(raw);
  if (!result.success) {
    res.status(400).json({ error: 'معرّف غير صالح.' });
    return null;
  }
  return result.data;
}

async function computeInvoiceValues(
  workspaceId: number,
  subtotal: number,
  requestedDiscount: number,
) {
  const [settingsRow] = await db
    .select({ vatPercentage: workshopSettings.vatPercentage })
    .from(workshopSettings)
    .where(eq(workshopSettings.workspaceId, workspaceId))
    .limit(1);
  const vatRate = settingsRow ? Math.max(0, Math.min(100, settingsRow.vatPercentage)) : 14;
  const safeSubtotal = roundMoney(Math.max(0, subtotal));
  const safeDiscount = roundMoney(Math.max(0, Math.min(requestedDiscount, safeSubtotal)));
  const taxable = roundMoney(safeSubtotal - safeDiscount);
  const taxAmount = roundMoney(taxable * (vatRate / 100));
  const totalAmount = roundMoney(taxable + taxAmount);
  return { subtotal: safeSubtotal, discount: safeDiscount, taxAmount, totalAmount };
}

export const publicLogoRouter = Router();

// Serves validated uploaded raster logos outside public/ with safe headers (no SVG/HTML execution)
publicLogoRouter.get('/logo/:id', async (req, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  try {
    const [row] = await db.select().from(uploadedFiles).where(eq(uploadedFiles.id, id)).limit(1);
    if (!row) {
      res.status(404).end();
      return;
    }
    if (path.basename(row.storageName) !== row.storageName) {
      res.status(400).end();
      return;
    }
    const targetPath = path.resolve(UPLOAD_ROOT, row.storageName);
    if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
      res.status(400).end();
      return;
    }
    const content = await fs.readFile(targetPath);
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(content);
  } catch {
    res.status(404).end();
  }
});

export const apiRouter = Router();

const sensitiveMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new PgRateLimitStore('sensitive:'),
  handler: (req, res) => {
    const authUser = (req as AuthRequest).authUser;
    void logSecurityEvent({
      workspaceId: authUser?.workspaceId ?? null,
      userId: authUser?.id ?? null,
      userName: authUser?.displayName || 'غير معروف',
      action: 'تجاوز حد الطلبات (429)',
      details: `تم حظر مؤقت لمسار حساس: ${req.method} ${req.path}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(429).json({ error: 'تم تجاوز الحد المسموح به من الطلبات. يرجى الانتظار قليلاً.' });
  },
});

// All routes below require verified Firebase Auth Bearer ID token
apiRouter.use(requireAuth);

apiRouter.get('/me', (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

apiRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const includeSecurityLogs = user.role === 'owner';
    const data = await getWorkspaceBootstrap(user.workspaceId, includeSecurityLogs);
    const scopedData = {
      ...data,
      invoices: user.role === 'technician' ? [] : data.invoices,
      payments: user.role === 'technician' ? [] : data.payments,
      expenses: user.role === 'owner' || user.role === 'accountant' ? data.expenses : [],
      cashBoxes: user.role === 'owner' || user.role === 'accountant' ? data.cashBoxes : [],
      cashBoxTransfers: user.role === 'owner' || user.role === 'accountant' ? data.cashBoxTransfers : [],
      shiftClosures: user.role === 'owner' || user.role === 'accountant' ? data.shiftClosures : [],
      supplierPayments: user.role === 'owner' || user.role === 'accountant' ? data.supplierPayments : [],
      invoiceReturns: user.role === 'technician' ? [] : data.invoiceReturns,
      serviceBookings: data.serviceBookings.map((b) => ({
        ...b,
        estimatedCost: user.role === 'technician' ? 0 : b.estimatedCost,
      })),
      activityLogs: user.role === 'owner' ? data.activityLogs : [],
    };
    res.json({ user, data: scopedData });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- SETTINGS (OWNER ONLY) ----
apiRouter.put('/settings', requireRole('owner'), async (req: AuthRequest, res) => {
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
apiRouter.post('/upload/logo', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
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

// ---- CUSTOMERS ----
apiRouter.post('/customers', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(customerCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newCust = {
      workspaceId: user.workspaceId,
      id: `cust-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      address: input.address ?? null,
      notes: input.notes ?? null,
      createdAt: new Date().toISOString().substring(0, 10),
    };
    await db.insert(customers).values(newCust);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إضافة عميل',
      details: `إضافة العميل: ${newCust.name}`,
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = newCust;
    res.status(201).json({ customer: { ...out, email: out.email ?? undefined, address: out.address ?? undefined, notes: out.notes ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/customers/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(customerUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const updatedCustomer = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, id)))
        .limit(1);
      if (!existing) return null;

      const nextName = input.name !== undefined ? input.name : existing.name;
      const isNameChanged = nextName !== existing.name;

      const [updated] = await tx
        .update(customers)
        .set({
          name: nextName,
          phone: input.phone ?? existing.phone,
          email: input.email !== undefined ? input.email ?? null : existing.email,
          address: input.address !== undefined ? input.address : existing.address,
          notes: input.notes !== undefined ? input.notes : existing.notes,
        })
        .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, id)))
        .returning();

      if (isNameChanged) {
        const linkedWos = await tx
          .select({ id: workOrders.id })
          .from(workOrders)
          .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.customerId, id)));

        await tx
          .update(vehicles)
          .set({ customerName: nextName })
          .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.customerId, id)));

        await tx
          .update(workOrders)
          .set({ customerName: nextName })
          .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.customerId, id)));

        // Sync only unpaid/partial invoices; fully paid invoices stay locked
        for (const wo of linkedWos) {
          const linkedInvs = await tx
            .select()
            .from(invoices)
            .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.workOrderId, wo.id)));
          for (const inv of linkedInvs) {
            if (inv.status !== 'paid') {
              await tx
                .update(invoices)
                .set({ customerName: nextName })
                .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, inv.id)));
            }
          }
        }
      }

      return { updated, oldName: existing.name, isNameChanged };
    });

    if (!updatedCustomer) {
      res.status(404).json({ error: 'العميل غير موجود.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تعديل بيانات عميل',
      details: updatedCustomer.isNameChanged
        ? `تم تعديل اسم العميل من "${updatedCustomer.oldName}" إلى "${updatedCustomer.updated.name}" ومزامنة السجلات غير المسددة`
        : `تم تحديث بيانات العميل "${updatedCustomer.updated.name}"`,
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _w, ...out } = updatedCustomer.updated;
    res.json({
      customer: {
        ...out,
        email: out.email ?? undefined,
        address: out.address ?? undefined,
        notes: out.notes ?? undefined,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/customers/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(customers)
      .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'العميل غير موجود.' });
      return;
    }
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف عميل',
      details: `حذف العميل: ${deleted[0].name}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- VEHICLES ----
apiRouter.post('/vehicles', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(vehicleCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [cust] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, input.customerId)))
      .limit(1);
    if (!cust) {
      res.status(400).json({ error: 'العميل المرتبط غير موجود.' });
      return;
    }
    const newVeh = {
      workspaceId: user.workspaceId,
      id: `veh-${crypto.randomUUID().slice(0, 8)}`,
      customerId: cust.id,
      customerName: cust.name,
      plateNumber: input.plateNumber,
      make: input.make,
      model: input.model,
      year: input.year,
      chassisNumber: input.chassisNumber || '',
      color: input.color || '',
      currentMileage: input.currentMileage || 0,
    };
    await db.insert(vehicles).values(newVeh);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إضافة مركبة',
      details: `إضافة المركبة ${newVeh.make} ${newVeh.model} (${newVeh.plateNumber})`,
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = newVeh;
    res.status(201).json({ vehicle: out });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/vehicles/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(vehicleUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [existing] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'المركبة غير موجودة.' });
      return;
    }
    const [updated] = await db
      .update(vehicles)
      .set({
        plateNumber: input.plateNumber ?? existing.plateNumber,
        make: input.make ?? existing.make,
        model: input.model ?? existing.model,
        year: input.year ?? existing.year,
        chassisNumber: input.chassisNumber ?? existing.chassisNumber,
        color: input.color ?? existing.color,
        currentMileage: input.currentMileage ?? existing.currentMileage,
      })
      .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, id)))
      .returning();
    const { workspaceId: _w, ...out } = updated;
    res.json({ vehicle: out });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/vehicles/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(vehicles)
      .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'المركبة غير موجودة.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- PARTS / INVENTORY ----
apiRouter.post('/parts', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(partCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newPart = {
      workspaceId: user.workspaceId,
      id: `prt-${crypto.randomUUID().slice(0, 8)}`,
      sku: input.sku,
      name: input.name,
      category: input.category,
      quantityInStock: input.quantityInStock,
      reorderLevel: input.reorderLevel,
      purchasePrice: roundMoney(input.purchasePrice),
      salePrice: roundMoney(input.salePrice),
      supplierId: input.supplierId ?? null,
      supplierName: input.supplierName ?? null,
      status: recalculateStockStatus(input.quantityInStock, input.reorderLevel),
    };
    await db.insert(parts).values(newPart);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إضافة قطعة غيار',
      details: `إضافة الصنف: ${newPart.name} (${newPart.sku})`,
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = newPart;
    res.status(201).json({ part: { ...out, supplierId: out.supplierId ?? undefined, supplierName: out.supplierName ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/parts/:id', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(partUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [existing] = await db
      .select()
      .from(parts)
      .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'الصنف غير موجود.' });
      return;
    }
    const nextQty = input.quantityInStock ?? existing.quantityInStock;
    const nextReorder = input.reorderLevel ?? existing.reorderLevel;
    const [updated] = await db
      .update(parts)
      .set({
        sku: input.sku ?? existing.sku,
        name: input.name ?? existing.name,
        category: input.category ?? existing.category,
        quantityInStock: nextQty,
        reorderLevel: nextReorder,
        purchasePrice: input.purchasePrice !== undefined ? roundMoney(input.purchasePrice) : existing.purchasePrice,
        salePrice: input.salePrice !== undefined ? roundMoney(input.salePrice) : existing.salePrice,
        supplierId: input.supplierId !== undefined ? input.supplierId ?? null : existing.supplierId,
        supplierName: input.supplierName !== undefined ? input.supplierName ?? null : existing.supplierName,
        status: recalculateStockStatus(nextQty, nextReorder),
      })
      .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, id)))
      .returning();
    const { workspaceId: _w, ...out } = updated;
    res.json({ part: { ...out, supplierId: out.supplierId ?? undefined, supplierName: out.supplierName ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/parts/:id/adjust', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(stockAdjustSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(parts)
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, id)))
        .limit(1)
        .for('update');
      if (!existing) {
        return null;
      }
      const [saved] = await tx
        .update(parts)
        .set({
          quantityInStock: input.newQty,
          status: recalculateStockStatus(input.newQty, existing.reorderLevel),
        })
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, id)))
        .returning();
      return saved;
    });
    if (!updated) {
      res.status(404).json({ error: 'الصنف غير موجود.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تعديل مخزون',
      details: `تعديل رصيد ${id} إلى ${input.newQty} - السبب: ${input.reason}`,
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = updated;
    res.json({ part: { ...out, supplierId: out.supplierId ?? undefined, supplierName: out.supplierName ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/parts/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(parts)
      .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'الصنف غير موجود.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- SUPPLIERS & PURCHASE ORDERS ----
apiRouter.post('/suppliers', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(supplierCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newSup = {
      workspaceId: user.workspaceId,
      id: `sup-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      address: input.address ?? null,
      totalOrders: 0,
    };
    await db.insert(suppliers).values(newSup);
    const { workspaceId: _w, ...out } = newSup;
    res.status(201).json({ supplier: { ...out, email: out.email ?? undefined, address: out.address ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/suppliers/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(suppliers)
      .where(and(eq(suppliers.workspaceId, user.workspaceId), eq(suppliers.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'المورد غير موجود.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/purchase-orders', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(purchaseOrderCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      const [sup] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.workspaceId, user.workspaceId), eq(suppliers.id, input.supplierId)))
        .limit(1);
      if (!sup) {
        throw new Error('المورد المحدد غير موجود.');
      }

      // Compute PO items and total on the SERVER from DB part prices
      const resolvedItems = [];
      let totalAmount = 0;
      for (const item of input.items) {
        const [partRow] = await tx
          .select()
          .from(parts)
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, item.partId)))
          .limit(1);
        if (!partRow) {
          throw new Error('إحدى قطع الغيار المطلوبة غير موجودة.');
        }
        const unitCost = roundMoney(partRow.purchasePrice);
        const totalCost = roundMoney(unitCost * item.quantity);
        totalAmount = roundMoney(totalAmount + totalCost);
        resolvedItems.push({
          partId: partRow.id,
          partName: partRow.name,
          quantity: item.quantity,
          unitCost,
          totalCost,
        });
      }

      const existingPos = await tx
        .select({ id: purchaseOrders.id })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.workspaceId, user.workspaceId));
      const poId = `PO-${new Date().getFullYear()}-${String(existingPos.length + 13).padStart(3, '0')}`;

      const newPo = {
        workspaceId: user.workspaceId,
        id: poId,
        supplierId: sup.id,
        supplierName: sup.name,
        orderDate: input.orderDate || new Date().toISOString().substring(0, 10),
        status: 'pending' as const,
        items: resolvedItems,
        totalAmount,
        receivedDate: null,
      };
      await tx.insert(purchaseOrders).values(newPo);
      await tx
        .update(suppliers)
        .set({ totalOrders: sup.totalOrders + 1 })
        .where(and(eq(suppliers.workspaceId, user.workspaceId), eq(suppliers.id, sup.id)));

      return newPo;
    });

    const { workspaceId: _w, ...out } = result;
    res.status(201).json({ purchaseOrder: { ...out, receivedDate: out.receivedDate ?? undefined } });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/purchase-orders/:id/receive', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const received = await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.workspaceId, user.workspaceId), eq(purchaseOrders.id, id)))
        .limit(1)
        .for('update');
      if (!po) throw new Error('أمر الشراء غير موجود.');
      if (po.status === 'received') throw new Error('تم استلام أمر الشراء مسبقاً.');

      for (const item of po.items) {
        const [partRow] = await tx
          .select()
          .from(parts)
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, item.partId)))
          .limit(1)
          .for('update');
        if (!partRow) continue;
        const newQty = partRow.quantityInStock + item.quantity;
        await tx
          .update(parts)
          .set({
            quantityInStock: newQty,
            status: recalculateStockStatus(newQty, partRow.reorderLevel),
          })
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, item.partId)));
      }

      const [updated] = await tx
        .update(purchaseOrders)
        .set({ status: 'received', receivedDate: new Date().toISOString().substring(0, 10) })
        .where(and(eq(purchaseOrders.workspaceId, user.workspaceId), eq(purchaseOrders.id, id)))
        .returning();
      return updated;
    });
    const { workspaceId: _w, ...out } = received;
    res.json({ purchaseOrder: { ...out, receivedDate: out.receivedDate ?? undefined } });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/suppliers/payments', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(supplierPaymentCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const inserted = await db.transaction(async (tx) => {
      const amount = roundMoney(input.amount);
      const [sup] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.workspaceId, user.workspaceId), eq(suppliers.id, input.supplierId)))
        .limit(1)
        .for('update');
      if (!sup) {
        throw new Error('المورد المحدد غير موجود.');
      }

      if (input.purchaseOrderId) {
        const [po] = await tx
          .select()
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.workspaceId, user.workspaceId), eq(purchaseOrders.id, input.purchaseOrderId)))
          .limit(1)
          .for('update');
        if (!po || po.supplierId !== sup.id) {
          throw new Error('أمر الشراء المحدد لا يتبع هذا المورد.');
        }
        if (po.status !== 'received') {
          throw new Error('يجب استلام أمر الشراء أولاً قبل ربط سداد نقدي به.');
        }
        const existingPoPayments = await tx
          .select({ amount: supplierPayments.amount })
          .from(supplierPayments)
          .where(
            and(
              eq(supplierPayments.workspaceId, user.workspaceId),
              eq(supplierPayments.purchaseOrderId, po.id),
            ),
          );
        const alreadyPaidOnPo = existingPoPayments.reduce((sum, r) => roundMoney(sum + r.amount), 0);
        const poRemaining = roundMoney(Math.max(0, po.totalAmount - alreadyPaidOnPo));
        if (amount > poRemaining + 0.01) {
          throw new Error(`المبلغ يتجاوز المتبقي على أمر الشراء (${poRemaining}).`);
        }
      }

      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.cashBox)))
        .limit(1)
        .for('update');
      if (!cb) {
        throw new Error('الخزينة المحددة غير موجودة.');
      }
      if (roundMoney(cb.balance) + 0.001 < amount) {
        throw new Error(`رصيد (${cb.name}) غير كافٍ لسداد الدفعة (${cb.balance}).`);
      }

      await tx
        .update(cashBoxes)
        .set({ balance: roundMoney(cb.balance - amount) })
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));

      const [row] = await tx
        .insert(supplierPayments)
        .values({
          workspaceId: user.workspaceId,
          id: `SPAY-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          supplierId: sup.id,
          supplierName: sup.name,
          purchaseOrderId: input.purchaseOrderId || null,
          amount,
          paymentMethod: input.paymentMethod,
          cashBox: cb.name,
          paymentDate: input.paymentDate || new Date().toISOString().substring(0, 10),
          notes: input.notes || null,
          paidBy: user.displayName,
        })
        .returning();

      return row;
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'سداد دفعة مورد',
      details: `سداد ${inserted.amount} للمورد ${inserted.supplierName} من ${inserted.cashBox}${inserted.purchaseOrderId ? ` (أمر شراء ${inserted.purchaseOrderId})` : ''}`,
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _w, createdAt: _c, ...out } = inserted;
    res.status(201).json({
      supplierPayment: {
        ...out,
        purchaseOrderId: out.purchaseOrderId ?? undefined,
        notes: out.notes ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/suppliers/payments/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db.transaction(async (tx) => {
      const [sp] = await tx
        .select()
        .from(supplierPayments)
        .where(and(eq(supplierPayments.workspaceId, user.workspaceId), eq(supplierPayments.id, id)))
        .limit(1)
        .for('update');
      if (!sp) {
        throw new Error('سند سداد المورد غير موجود.');
      }

      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, sp.cashBox)))
        .limit(1)
        .for('update');
      if (cb) {
        await tx
          .update(cashBoxes)
          .set({ balance: roundMoney(cb.balance + sp.amount) })
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
      }

      await tx
        .delete(supplierPayments)
        .where(and(eq(supplierPayments.workspaceId, user.workspaceId), eq(supplierPayments.id, id)));

      return sp;
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إلغاء سداد مورد',
      details: `إلغاء دفعة ${deleted.id} بمبلغ ${deleted.amount} للمورد ${deleted.supplierName} وردها إلى ${deleted.cashBox}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- WORK ORDERS ----
apiRouter.post('/work-orders', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(workOrderCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const created = await db.transaction(async (tx) => {
      const [cust] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, input.customerId)))
        .limit(1);
      const [veh] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, input.vehicleId)))
        .limit(1);
      if (!cust || !veh) {
        throw new Error('بيانات العميل أو المركبة غير موجودة.');
      }
      if (veh.customerId !== cust.id) {
        throw new Error('المركبة المحددة غير مسجلة باسم هذا العميل.');
      }

      const [settingsRow] = await tx
        .select({ workOrderPrefix: workshopSettings.workOrderPrefix })
        .from(workshopSettings)
        .where(eq(workshopSettings.workspaceId, user.workspaceId))
        .limit(1);
      const prefix = settingsRow?.workOrderPrefix || 'JC-2026-';

      const existingWos = await tx
        .select({ id: workOrders.id })
        .from(workOrders)
        .where(eq(workOrders.workspaceId, user.workspaceId));
      const newId = `${prefix}${String(existingWos.length + 90).padStart(3, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;

      const services = input.services.map((s) => ({
        ...s,
        id: `wos-${crypto.randomUUID().slice(0, 8)}`,
        cost: roundMoney(s.cost),
      }));

      // Resolve parts and deduct stock using SERVER DB salePrice (sorted by partId to prevent deadlocks)
      const woParts = [];
      const sortedParts = [...input.parts].sort((a, b) => a.partId.localeCompare(b.partId));
      for (const reqPart of sortedParts) {
        const [partRow] = await tx
          .select()
          .from(parts)
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, reqPart.partId)))
          .limit(1)
          .for('update');
        if (!partRow) throw new Error('إحدى قطع الغيار غير موجودة.');
        if (partRow.quantityInStock < reqPart.quantity) {
          throw new Error(`الكمية المتاحة من ${partRow.name} غير كافية.`);
        }
        const newQty = partRow.quantityInStock - reqPart.quantity;
        await tx
          .update(parts)
          .set({
            quantityInStock: newQty,
            status: recalculateStockStatus(newQty, partRow.reorderLevel),
          })
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, reqPart.partId)));

        woParts.push({
          id: `wop-${crypto.randomUUID().slice(0, 8)}`,
          partId: partRow.id,
          partName: partRow.name,
          partSku: partRow.sku,
          quantity: reqPart.quantity,
          unitPrice: roundMoney(partRow.salePrice),
          totalPrice: roundMoney(partRow.salePrice * reqPart.quantity),
        });
      }

      const laborTotal = roundMoney(services.reduce((s, x) => s + x.cost, 0));
      const partsTotal = roundMoney(woParts.reduce((s, x) => s + x.totalPrice, 0));
      const finalCost = roundMoney(laborTotal + partsTotal);

      const newWo = {
        workspaceId: user.workspaceId,
        id: newId,
        vehicleId: veh.id,
        customerId: cust.id,
        customerName: cust.name,
        vehicleName: `${veh.make} ${veh.model} (${veh.year})`,
        plateNumber: veh.plateNumber,
        chassisNumber: veh.chassisNumber,
        currentMileage: input.currentMileage || veh.currentMileage,
        technicianId: input.technicianId || 'usr-owner',
        technicianName: input.technicianName || user.displayName,
        status: input.status,
        reportedIssues: input.reportedIssues,
        inspectionNotes: input.inspectionNotes ?? null,
        checkInDate: input.checkInDate || new Date().toISOString().substring(0, 10),
        estimatedCompletionDate: input.estimatedCompletionDate ?? null,
        completionDate: null,
        services,
        parts: woParts,
        laborTotal,
        partsTotal,
        estimatedCost: roundMoney(input.estimatedCost),
        finalCost,
        invoiceId: null,
        createdBy: user.displayName,
      };
      await tx.insert(workOrders).values(newWo);
      return newWo;
    });

    const { workspaceId: _w, ...out } = created;
    res.status(201).json({
      workOrder: {
        ...out,
        inspectionNotes: out.inspectionNotes ?? undefined,
        estimatedCompletionDate: out.estimatedCompletionDate ?? undefined,
        completionDate: out.completionDate ?? undefined,
        invoiceId: out.invoiceId ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/work-orders/:id', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(workOrderUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  if (user.role === 'technician') {
    const forbiddenFields =
      input.estimatedCost !== undefined ||
      input.technicianId !== undefined ||
      input.technicianName !== undefined ||
      input.currentMileage !== undefined ||
      input.estimatedCompletionDate !== undefined ||
      input.status === 'delivered' ||
      input.status === 'cancelled';
    if (forbiddenFields) {
      await logSecurityEvent({
        workspaceId: user.workspaceId,
        userId: user.id,
        userName: user.displayName,
        action: 'رفض صلاحية',
        details: `محاولة الفني تعديل حقول غير مسموح بها في كارت الصيانة ${id}`,
        severity: 'warning',
        ipAddress: getClientIp(req),
      });
      res.status(403).json({ error: 'لا يملك الفني صلاحية تعديل التكلفة أو تعيين الفنيين أو إغلاق/إلغاء أمر الشغل.' });
      return;
    }
  }
  try {
    const outcome = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!existing) {
        return { kind: 'not_found' as const };
      }
      const linkedInvs = await tx
        .select({ status: invoices.status })
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.workOrderId, id)));
      const locked = linkedInvs.some((inv) => inv.status === 'paid');
      if (locked) {
        return { kind: 'locked' as const };
      }
      const [saved] = await tx
        .update(workOrders)
        .set({
          status: input.status ?? existing.status,
          technicianId: input.technicianId ?? existing.technicianId,
          technicianName: input.technicianName ?? existing.technicianName,
          reportedIssues: input.reportedIssues ?? existing.reportedIssues,
          inspectionNotes: input.inspectionNotes !== undefined ? input.inspectionNotes : existing.inspectionNotes,
          currentMileage: input.currentMileage ?? existing.currentMileage,
          estimatedCompletionDate:
            input.estimatedCompletionDate !== undefined ? input.estimatedCompletionDate : existing.estimatedCompletionDate,
          estimatedCost: input.estimatedCost !== undefined ? roundMoney(input.estimatedCost) : existing.estimatedCost,
        })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();
      return { kind: 'ok' as const, updated: saved };
    });

    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن تعديل كارت الصيانة لأنه مقفل مالياً والفاتورة مسددة بالكامل.' });
      return;
    }
    const updated = outcome.updated;

    const { workspaceId: _w, createdAt: _c, ...out } = updated;
    res.json({
      workOrder: {
        ...out,
        inspectionNotes: out.inspectionNotes ?? undefined,
        estimatedCompletionDate: out.estimatedCompletionDate ?? undefined,
        completionDate: out.completionDate ?? undefined,
        invoiceId: out.invoiceId ?? undefined,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.patch('/work-orders/:id/status', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(workOrderStatusSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  if (user.role === 'technician' && (input.status === 'delivered' || input.status === 'cancelled')) {
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'رفض صلاحية',
      details: `محاولة الفني تغيير حالة كارت الصيانة ${id} إلى (${input.status})`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'لا يملك الفني صلاحية تسليم أو إلغاء أمر الشغل.' });
    return;
  }
  try {
    const outcome = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!existing) return { kind: 'not_found' as const };

      const linkedInvs = await tx
        .select({ status: invoices.status })
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.workOrderId, id)));
      const locked = linkedInvs.some((inv) => inv.status === 'paid');
      if (locked && input.status !== 'delivered') {
        return { kind: 'locked' as const };
      }

      const completionDate =
        input.status === 'ready' || input.status === 'delivered'
          ? new Date().toISOString().substring(0, 10)
          : existing.completionDate;

      const [saved] = await tx
        .update(workOrders)
        .set({ status: input.status, completionDate })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();

      if (input.status === 'waiting_invoice' || input.status === 'ready') {
        await tx.insert(notifications).values({
          workspaceId: user.workspaceId,
          id: `not-${crypto.randomUUID().slice(0, 8)}`,
          title: input.status === 'waiting_invoice' ? 'كارت صيانة بانتظار الفاتورة' : 'كارت صيانة جاهز',
          message:
            input.status === 'waiting_invoice'
              ? `أمر الشغل ${id} (${saved.vehicleName} - ${saved.plateNumber}) بانتظار إصدار الفاتورة.`
              : `أمر الشغل ${id} (${saved.vehicleName}) جاهز للتسليم للعميل.`,
          type: input.status === 'waiting_invoice' ? 'invoice' : 'workorder',
          date: 'الآن',
          isRead: false,
        });
      }

      return { kind: 'ok' as const, saved };
    });
    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن تغيير حالة كارت صيانة مقفل مالياً وفاتورته مسددة بالكامل.' });
      return;
    }
    const updated = outcome.saved;

    const { workspaceId: _w, createdAt: _c, ...out } = updated;
    res.json({
      workOrder: {
        ...out,
        inspectionNotes: out.inspectionNotes ?? undefined,
        estimatedCompletionDate: out.estimatedCompletionDate ?? undefined,
        completionDate: out.completionDate ?? undefined,
        invoiceId: out.invoiceId ?? undefined,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/work-orders/:id/services', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(workOrderServiceInputSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const outcome = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) return { kind: 'not_found' as const };

      const linkedInvs = await tx
        .select({ status: invoices.status })
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.workOrderId, id)));
      if (linkedInvs.some((inv) => inv.status === 'paid')) {
        return { kind: 'locked' as const };
      }

      const newService = {
        ...input,
        id: `wos-${crypto.randomUUID().slice(0, 8)}`,
        cost: roundMoney(input.cost),
      };
      const services = [...wo.services, newService];
      const laborTotal = roundMoney(services.reduce((s, x) => s + x.cost, 0));
      const finalCost = roundMoney(laborTotal + wo.partsTotal);
      const shouldWaitInvoice =
        (wo.status === 'in_progress' || wo.status === 'pending' || wo.status === 'waiting_parts') &&
        wo.parts.length > 0;
      const status = shouldWaitInvoice ? 'waiting_invoice' : wo.status;

      const [saved] = await tx
        .update(workOrders)
        .set({ services, laborTotal, finalCost, status })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();

      if (shouldWaitInvoice) {
        await tx.insert(notifications).values({
          workspaceId: user.workspaceId,
          id: `not-${crypto.randomUUID().slice(0, 8)}`,
          title: 'كارت صيانة بانتظار الفاتورة',
          message: `أمر الشغل ${wo.id} تحول تلقائياً إلى (بانتظار الفاتورة) بعد اكتمال إدخال قطع الغيار والمصنوعيات.`,
          type: 'invoice',
          date: 'الآن',
          isRead: false,
        });
      }
      return { kind: 'ok' as const, saved };
    });

    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن إضافة خدمات جديدة لأن كارت الصيانة مقفل مالياً والفاتورة مسددة بالكامل.' });
      return;
    }
    const { workspaceId: _w, createdAt: _c, ...out } = outcome.saved;
    res.json({ workOrder: out });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/work-orders/:id/services/:serviceId', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  const serviceId = parseParamId(req.params.serviceId, res);
  if (!id || !serviceId) return;
  const user = req.authUser!;
  try {
    const outcome = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) return { kind: 'not_found' as const };

      const linkedInvs = await tx
        .select({ status: invoices.status })
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.workOrderId, id)));
      if (linkedInvs.some((inv) => inv.status === 'paid')) {
        return { kind: 'locked' as const };
      }

      const services = wo.services.filter((s) => s.id !== serviceId);
      const laborTotal = roundMoney(services.reduce((s, x) => s + x.cost, 0));
      const finalCost = roundMoney(laborTotal + wo.partsTotal);
      const [saved] = await tx
        .update(workOrders)
        .set({ services, laborTotal, finalCost })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();
      return { kind: 'ok' as const, saved };
    });
    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن حذف الخدمات لأن كارت الصيانة مقفل مالياً.' });
      return;
    }
    const { workspaceId: _w, createdAt: _c, ...out } = outcome.saved;
    res.json({ workOrder: out });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/work-orders/:id/parts', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(workOrderPartAddSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    if (await isWorkOrderFinanciallyLocked(user.workspaceId, id)) {
      res.status(409).json({ error: 'لا يمكن صرف قطع غيار جديدة لأن كارت الصيانة مقفل مالياً.' });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new Error('كارت الصيانة غير موجود.');

      const [partRow] = await tx
        .select()
        .from(parts)
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, input.partId)))
        .limit(1)
        .for('update');
      if (!partRow) throw new Error('قطعة الغيار غير موجودة.');
      if (partRow.quantityInStock < input.quantity) {
        throw new Error(`الكمية المتاحة بالمخزون (${partRow.quantityInStock}) أقل من المطلوب (${input.quantity}).`);
      }

      const newQty = partRow.quantityInStock - input.quantity;
      const [updatedPart] = await tx
        .update(parts)
        .set({
          quantityInStock: newQty,
          status: recalculateStockStatus(newQty, partRow.reorderLevel),
        })
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, input.partId)))
        .returning();

      // Always price from authoritative DB salePrice (never trust client price)
      const unitPrice = roundMoney(partRow.salePrice);
      const newWop = {
        id: `wop-${crypto.randomUUID().slice(0, 8)}`,
        partId: partRow.id,
        partName: partRow.name,
        partSku: partRow.sku,
        quantity: input.quantity,
        unitPrice,
        totalPrice: roundMoney(unitPrice * input.quantity),
      };

      const woParts = [...wo.parts, newWop];
      const partsTotal = roundMoney(woParts.reduce((s, x) => s + x.totalPrice, 0));
      const finalCost = roundMoney(wo.laborTotal + partsTotal);
      const shouldWaitInvoice =
        (wo.status === 'in_progress' || wo.status === 'pending' || wo.status === 'waiting_parts') &&
        wo.services.length > 0;
      const status = shouldWaitInvoice ? 'waiting_invoice' : wo.status;

      const [updatedWo] = await tx
        .update(workOrders)
        .set({ parts: woParts, partsTotal, finalCost, status })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();

      if (shouldWaitInvoice) {
        await tx.insert(notifications).values({
          workspaceId: user.workspaceId,
          id: `not-${crypto.randomUUID().slice(0, 8)}`,
          title: 'كارت صيانة بانتظار الفاتورة',
          message: `أمر الشغل ${wo.id} تحول تلقائياً إلى (بانتظار الفاتورة) بعد اكتمال إدخال قطع الغيار والمصنوعيات.`,
          type: 'invoice',
          date: 'الآن',
          isRead: false,
        });
      }

      return { updatedWo, updatedPart };
    });

    const { workspaceId: _w1, createdAt: _c1, ...woOut } = result.updatedWo;
    const { workspaceId: _w2, ...partOut } = result.updatedPart;
    res.json({ workOrder: woOut, part: partOut });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/work-orders/:id/parts/:wopId', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  const wopId = parseParamId(req.params.wopId, res);
  if (!id || !wopId) return;
  const user = req.authUser!;
  try {
    if (await isWorkOrderFinanciallyLocked(user.workspaceId, id)) {
      res.status(409).json({ error: 'لا يمكن إرجاع قطع الغيار لأن كارت الصيانة مقفل مالياً.' });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new Error('كارت الصيانة غير موجود.');

      const targetWop = wo.parts.find((p) => p.id === wopId);
      if (!targetWop) throw new Error('الصنف غير موجود داخل كارت الصيانة.');

      const [partRow] = await tx
        .select()
        .from(parts)
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, targetWop.partId)))
        .limit(1)
        .for('update');
      let updatedPart = null;
      if (partRow) {
        const newQty = partRow.quantityInStock + targetWop.quantity;
        const [p] = await tx
          .update(parts)
          .set({
            quantityInStock: newQty,
            status: recalculateStockStatus(newQty, partRow.reorderLevel),
          })
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, partRow.id)))
          .returning();
        updatedPart = p;
      }

      const woParts = wo.parts.filter((p) => p.id !== wopId);
      const partsTotal = roundMoney(woParts.reduce((s, x) => s + x.totalPrice, 0));
      const finalCost = roundMoney(wo.laborTotal + partsTotal);
      const [updatedWo] = await tx
        .update(workOrders)
        .set({ parts: woParts, partsTotal, finalCost })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();

      return { updatedWo, updatedPart };
    });

    const { workspaceId: _w, createdAt: _c, ...woOut } = result.updatedWo;
    res.json({ workOrder: woOut, part: result.updatedPart });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/work-orders/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    if (await isWorkOrderFinanciallyLocked(user.workspaceId, id)) {
      res.status(409).json({ error: 'لا يمكن حذف كارت الصيانة لأنه مقفل مالياً.' });
      return;
    }
    await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new Error('كارت الصيانة غير موجود.');

      for (const wop of wo.parts) {
        const [partRow] = await tx
          .select()
          .from(parts)
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, wop.partId)))
          .limit(1)
          .for('update');
        if (!partRow) continue;
        const newQty = partRow.quantityInStock + wop.quantity;
        await tx
          .update(parts)
          .set({
            quantityInStock: newQty,
            status: recalculateStockStatus(newQty, partRow.reorderLevel),
          })
          .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, partRow.id)));
      }
      await tx.delete(workOrders).where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)));
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- INVOICES & PAYMENTS (SERVER-COMPUTED TOTALS) ----
apiRouter.post('/work-orders/:id/convert-to-invoice', requireRole('owner', 'accountant', 'receptionist'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(convertInvoiceSchema, req.body ?? {}, res);
  if (!input) return;
  const user = req.authUser!;
  if (input.discount > 0 && user.role !== 'owner' && user.role !== 'accountant') {
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'رفض صلاحية خصم',
      details: `محاولة تطبيق خصم عند إصدار الفاتورة لكارت الصيانة ${id} بدور (${user.role})`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'ليس لديك صلاحية تطبيق خصم على الفاتورة.' });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new Error('كارت الصيانة غير موجود.');

      // Recalculate subtotal strictly from DB workOrder services & parts
      const laborTotal = roundMoney(wo.services.reduce((s, x) => s + x.cost, 0));
      const partsTotal = roundMoney(wo.parts.reduce((s, x) => s + x.totalPrice, 0));
      const authoritativeSubtotal = roundMoney(laborTotal + partsTotal);
      const calc = await computeInvoiceValues(user.workspaceId, authoritativeSubtotal, input.discount);

      const itemsSummary = [
        ...wo.services.map((s) => ({ description: s.serviceName, amount: roundMoney(s.cost) })),
        ...wo.parts.map((p) => ({ description: `${p.partName} (${p.quantity} قطعة)`, amount: roundMoney(p.totalPrice) })),
      ];

      if (wo.invoiceId) {
        const [existing] = await tx
          .select()
          .from(invoices)
          .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, wo.invoiceId)))
          .limit(1);
        if (existing) {
          if (existing.status === 'unpaid') {
            const [updated] = await tx
              .update(invoices)
              .set({
                subtotal: calc.subtotal,
                discount: calc.discount,
                taxAmount: calc.taxAmount,
                totalAmount: calc.totalAmount,
                remainingAmount: calc.totalAmount,
                itemsSummary,
                vehicleName: `${wo.vehicleName} - ${wo.plateNumber}`,
                plateNumber: wo.plateNumber,
                customerName: wo.customerName,
              })
              .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, existing.id)))
              .returning();
            return updated;
          }
          return existing;
        }
      }

      const [settingsRow] = await tx
        .select({ invoicePrefix: workshopSettings.invoicePrefix })
        .from(workshopSettings)
        .where(eq(workshopSettings.workspaceId, user.workspaceId))
        .limit(1);
      const prefix = settingsRow?.invoicePrefix || 'INV-2026-';
      const existingInvs = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.workspaceId, user.workspaceId));
      const invId = `${prefix}${String(existingInvs.length + 43).padStart(3, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;

      const [newInv] = await tx
        .insert(invoices)
        .values({
          workspaceId: user.workspaceId,
          id: invId,
          workOrderId: wo.id,
          customerName: wo.customerName,
          vehicleName: `${wo.vehicleName} - ${wo.plateNumber}`,
          plateNumber: wo.plateNumber,
          issueDate: new Date().toISOString().substring(0, 10),
          subtotal: calc.subtotal,
          discount: calc.discount,
          taxAmount: calc.taxAmount,
          totalAmount: calc.totalAmount,
          paidAmount: 0,
          remainingAmount: calc.totalAmount,
          status: 'unpaid',
          itemsSummary,
        })
        .returning();

      await tx
        .update(workOrders)
        .set({ invoiceId: invId })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, wo.id)));

      return newInv;
    });

    const { workspaceId: _w, createdAt: _c, ...out } = result;
    res.status(201).json({ invoice: { ...out, paymentMethod: out.paymentMethod ?? undefined, cashBox: out.cashBox ?? undefined } });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.patch('/invoices/:id/discount', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(invoiceDiscountSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const outcome = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .limit(1)
        .for('update');
      if (!existing) {
        return { kind: 'not_found' as const };
      }
      if (existing.status === 'paid') {
        return { kind: 'locked' as const };
      }

      const calc = await computeInvoiceValues(user.workspaceId, existing.subtotal, input.discount);
      const remainingAmount = roundMoney(Math.max(0, calc.totalAmount - existing.paidAmount));
      const status =
        remainingAmount === 0 && existing.paidAmount > 0 ? 'paid' : existing.paidAmount > 0 ? 'partial' : 'unpaid';

      const [updated] = await tx
        .update(invoices)
        .set({
          discount: calc.discount,
          taxAmount: calc.taxAmount,
          totalAmount: calc.totalAmount,
          remainingAmount,
          status,
        })
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .returning();

      return { kind: 'ok' as const, updated };
    });

    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'الفاتورة غير موجودة.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن تعديل خصم فاتورة مسددة بالكامل.' });
      return;
    }

    const { workspaceId: _w, createdAt: _c, ...out } = outcome.updated;
    res.json({ invoice: out });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/invoices/:id/payments', requireRole('owner', 'accountant', 'receptionist'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(recordPaymentSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .limit(1)
        .for('update');
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      if (inv.status === 'paid') throw new Error('الفاتورة مسددة بالكامل مسبقاً.');

      const safeAmount = roundMoney(input.amount);
      if (safeAmount > roundMoney(inv.remainingAmount) + 0.01) {
        throw new Error(`المبلغ المدفوع يتجاوز المبلغ المتبقي (${inv.remainingAmount}).`);
      }

      const newPaid = roundMoney(inv.paidAmount + safeAmount);
      const remainingAmount = roundMoney(Math.max(0, inv.totalAmount - newPaid));
      const status: 'paid' | 'partial' | 'unpaid' =
        remainingAmount <= 0.01 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';

      const [updatedInv] = await tx
        .update(invoices)
        .set({
          paidAmount: newPaid,
          remainingAmount: status === 'paid' ? 0 : remainingAmount,
          status,
          paymentMethod: input.paymentMethod,
          cashBox: input.cashBoxName,
        })
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .returning();

      const [insertedPayment] = await tx
        .insert(payments)
        .values({
          workspaceId: user.workspaceId,
          id: `pay-${crypto.randomUUID().slice(0, 8)}`,
          invoiceId: inv.id,
          amount: safeAmount,
          paymentMethod: input.paymentMethod,
          paymentDate: new Date().toISOString().substring(0, 10),
          cashBox: input.cashBoxName,
          receivedBy: user.displayName,
        })
        .returning();

      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.cashBoxName)))
        .limit(1)
        .for('update');
      if (!cb) {
        throw new Error('الخزينة المحددة غير موجودة.');
      }
      await tx
        .update(cashBoxes)
        .set({ balance: roundMoney(cb.balance + safeAmount) })
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));

      return { updatedInv, insertedPayment };
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تحصيل مبلغ',
      details: `تحصيل ${roundMoney(input.amount)} للفاتورة ${id} عبر ${input.paymentMethod}`,
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _w, createdAt: _c, ...out } = result.updatedInv;
    const { workspaceId: _pw, createdAt: _pc, ...paymentOut } = result.insertedPayment;
    res.json({ invoice: out, payment: paymentOut });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/invoices/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .limit(1)
        .for('update');
      if (!inv) throw new Error('الفاتورة غير موجودة.');

      const invPayments = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.workspaceId, user.workspaceId), eq(payments.invoiceId, id)));

      if (invPayments.length > 0) {
        const refundByBox = new Map<string, number>();
        for (const p of invPayments) {
          if (p.cashBox && p.amount > 0) {
            refundByBox.set(p.cashBox, roundMoney((refundByBox.get(p.cashBox) || 0) + p.amount));
          }
        }
        for (const [boxName, refundTotal] of refundByBox.entries()) {
          const [cb] = await tx
            .select()
            .from(cashBoxes)
            .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, boxName)))
            .limit(1)
            .for('update');
          if (cb) {
            await tx
              .update(cashBoxes)
              .set({ balance: roundMoney(Math.max(0, cb.balance - refundTotal)) })
              .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
          }
        }
        await tx
          .delete(payments)
          .where(and(eq(payments.workspaceId, user.workspaceId), eq(payments.invoiceId, id)));
      } else if (inv.paidAmount > 0 && inv.cashBox) {
        const [cb] = await tx
          .select()
          .from(cashBoxes)
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, inv.cashBox)))
          .limit(1)
          .for('update');
        if (cb) {
          await tx
            .update(cashBoxes)
            .set({ balance: roundMoney(Math.max(0, cb.balance - inv.paidAmount)) })
            .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
        }
      }
      if (inv.workOrderId) {
        await tx
          .update(workOrders)
          .set({ invoiceId: null })
          .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, inv.workOrderId)));
      }
      await tx
        .delete(invoiceReturns)
        .where(and(eq(invoiceReturns.workspaceId, user.workspaceId), eq(invoiceReturns.invoiceId, id)));
      await tx.delete(invoices).where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)));
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/invoices/:id/returns', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(invoiceReturnCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  try {
    const outcome = await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, id)))
        .limit(1)
        .for('update');
      if (!inv) {
        throw new Error('الفاتورة غير موجودة.');
      }

      const serviceCredit = roundMoney(input.serviceCreditAmount || 0);
      if (input.returnedParts.length === 0 && serviceCredit <= 0) {
        throw new Error('يجب تحديد قطعة مرتجعة أو قيمة خصم على الأقل.');
      }

      const previousReturns = await tx
        .select()
        .from(invoiceReturns)
        .where(and(eq(invoiceReturns.workspaceId, user.workspaceId), eq(invoiceReturns.invoiceId, inv.id)));

      const returnedQtyByPart = new Map<string, number>();
      for (const prevRet of previousReturns) {
        for (const item of prevRet.returnedParts) {
          returnedQtyByPart.set(item.partId, (returnedQtyByPart.get(item.partId) || 0) + item.quantity);
        }
      }

      const resolvedReturnedParts: Array<{
        partId: string;
        partName: string;
        quantity: number;
        unitPrice: number;
        totalAmount: number;
      }> = [];
      let partsSubtotalCredit = 0;

      if (input.returnedParts.length > 0) {
        if (!inv.workOrderId) {
          throw new Error('لا يوجد أمر شغل مرتبط بهذه الفاتورة لإرجاع قطع غيار.');
        }
        const [wo] = await tx
          .select()
          .from(workOrders)
          .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, inv.workOrderId)))
          .limit(1)
          .for('update');
        if (!wo) {
          throw new Error('أمر الشغل المرتبط بالفاتورة غير موجود.');
        }

        const woPartMeta = new Map<string, { partName: string; qty: number; totalPrice: number }>();
        for (const wp of wo.parts) {
          const cur = woPartMeta.get(wp.partId);
          if (cur) {
            cur.qty += wp.quantity;
            cur.totalPrice = roundMoney(cur.totalPrice + wp.totalPrice);
          } else {
            woPartMeta.set(wp.partId, {
              partName: wp.partName,
              qty: wp.quantity,
              totalPrice: roundMoney(wp.totalPrice),
            });
          }
        }

        const mergedRequestQty = new Map<string, number>();
        for (const reqItem of input.returnedParts) {
          mergedRequestQty.set(reqItem.partId, (mergedRequestQty.get(reqItem.partId) || 0) + reqItem.quantity);
        }

        for (const [partId, reqQty] of mergedRequestQty.entries()) {
          const meta = woPartMeta.get(partId);
          if (!meta || meta.qty <= 0) {
            throw new Error('إحدى القطع المحددة غير مدرجة في أمر الشغل الخاص بهذه الفاتورة.');
          }
          const alreadyReturned = returnedQtyByPart.get(partId) || 0;
          const returnableQty = meta.qty - alreadyReturned;
          if (reqQty > returnableQty) {
            throw new Error(`الكمية المرتجعة للقطعة (${meta.partName}) تتجاوز المتبقي القابل للإرجاع (${returnableQty}).`);
          }

          const unitPrice = roundMoney(meta.totalPrice / meta.qty);
          const lineTotal = roundMoney(unitPrice * reqQty);
          partsSubtotalCredit = roundMoney(partsSubtotalCredit + lineTotal);
          resolvedReturnedParts.push({
            partId,
            partName: meta.partName,
            quantity: reqQty,
            unitPrice,
            totalAmount: lineTotal,
          });

          if (input.restockParts) {
            const [partRow] = await tx
              .select()
              .from(parts)
              .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, partId)))
              .limit(1)
              .for('update');
            if (partRow) {
              const newStock = partRow.quantityInStock + reqQty;
              await tx
                .update(parts)
                .set({
                  quantityInStock: newStock,
                  status: recalculateStockStatus(newStock, partRow.reorderLevel),
                })
                .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, partId)));
            }
          }
        }
      }

      const subtotalCredit = roundMoney(partsSubtotalCredit + serviceCredit);
      if (subtotalCredit <= 0) {
        throw new Error('قيمة المرتجع يجب أن تكون أكبر من صفر.');
      }
      if (subtotalCredit > roundMoney(inv.subtotal) + 0.01) {
        throw new Error(`قيمة المرتجع (${subtotalCredit}) تتجاوز صافي الفاتورة المتاح (${inv.subtotal}).`);
      }

      const newSubtotal = roundMoney(Math.max(0, inv.subtotal - subtotalCredit));
      const newDiscount = roundMoney(Math.min(inv.discount, newSubtotal));
      const calc = await computeInvoiceValues(user.workspaceId, newSubtotal, newDiscount);

      const taxCredit = roundMoney(Math.max(0, inv.taxAmount - calc.taxAmount));
      const totalCredit = roundMoney(Math.max(0, inv.totalAmount - calc.totalAmount));

      let refundAmount = 0;
      let newPaidAmount = roundMoney(inv.paidAmount);
      let refundCashBoxName: string | null = null;

      if (newPaidAmount > calc.totalAmount + 0.005) {
        refundAmount = roundMoney(newPaidAmount - calc.totalAmount);
        newPaidAmount = calc.totalAmount;
        if (!input.refundCashBox) {
          throw new Error(`يرجى اختيار الخزينة لرد فرق الدفع للعميل (${refundAmount}).`);
        }
        const [cb] = await tx
          .select()
          .from(cashBoxes)
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.refundCashBox)))
          .limit(1)
          .for('update');
        if (!cb) {
          throw new Error('خزينة الاسترداد المحددة غير موجودة.');
        }
        if (roundMoney(cb.balance) + 0.001 < refundAmount) {
          throw new Error(`رصيد (${cb.name}) غير كافٍ لرد الفرق النقدي (${refundAmount}).`);
        }
        await tx
          .update(cashBoxes)
          .set({ balance: roundMoney(cb.balance - refundAmount) })
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
        refundCashBoxName = cb.name;
      }

      const rawRemaining = roundMoney(Math.max(0, calc.totalAmount - newPaidAmount));
      const newStatus: 'paid' | 'partial' | 'unpaid' =
        rawRemaining <= 0.01 ? 'paid' : newPaidAmount > 0 ? 'partial' : 'unpaid';
      const finalRemaining = newStatus === 'paid' ? 0 : rawRemaining;

      const returnId = `CRN-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const returnDate = input.returnDate || new Date().toISOString().substring(0, 10);

      const [insertedReturn] = await tx
        .insert(invoiceReturns)
        .values({
          workspaceId: user.workspaceId,
          id: returnId,
          invoiceId: inv.id,
          workOrderId: inv.workOrderId || null,
          customerName: inv.customerName,
          plateNumber: inv.plateNumber,
          returnDate,
          reason: input.reason,
          restockParts: input.restockParts,
          returnedParts: resolvedReturnedParts,
          serviceCreditAmount: serviceCredit,
          subtotalCredit,
          taxCredit,
          totalCredit,
          refundAmount,
          refundCashBox: refundCashBoxName,
          createdBy: user.displayName,
        })
        .returning();

      const updatedSummary = [
        ...inv.itemsSummary,
        {
          description: `إشعار خصم ومرتجع (${returnId}): ${input.reason}`,
          amount: -subtotalCredit,
        },
      ];

      const [updatedInv] = await tx
        .update(invoices)
        .set({
          subtotal: calc.subtotal,
          discount: calc.discount,
          taxAmount: calc.taxAmount,
          totalAmount: calc.totalAmount,
          paidAmount: newPaidAmount,
          remainingAmount: finalRemaining,
          status: newStatus,
          itemsSummary: updatedSummary,
        })
        .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, inv.id)))
        .returning();

      return { insertedReturn, updatedInv };
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إصدار إشعار خصم ومرتجع',
      details: `إشعار ${outcome.insertedReturn.id} على الفاتورة ${id} بقيمة ${outcome.insertedReturn.totalCredit}${outcome.insertedReturn.refundAmount > 0 ? ` (رد نقدي ${outcome.insertedReturn.refundAmount} من ${outcome.insertedReturn.refundCashBox})` : ''}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _iw, createdAt: _ic, ...invOut } = outcome.updatedInv;
    const { workspaceId: _rw, createdAt: _rc, ...retOut } = outcome.insertedReturn;
    res.status(201).json({
      invoice: {
        ...invOut,
        paymentMethod: invOut.paymentMethod ?? undefined,
        cashBox: invOut.cashBox ?? undefined,
      },
      invoiceReturn: {
        ...retOut,
        workOrderId: retOut.workOrderId ?? undefined,
        refundCashBox: retOut.refundCashBox ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- EXPENSES ----
apiRouter.post('/expenses', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(expenseCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newExp = await db.transaction(async (tx) => {
      const amount = roundMoney(input.amount);
      const exp = {
        workspaceId: user.workspaceId,
        id: `EXP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        category: input.category,
        amount,
        expenseDate: input.expenseDate || new Date().toISOString().substring(0, 10),
        description: input.description,
        cashBox: input.cashBox,
        paidBy: user.displayName,
      };
      await tx.insert(expenses).values(exp);
      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.cashBox)))
        .limit(1)
        .for('update');
      if (!cb) {
        throw new Error('الخزينة المحددة غير موجودة.');
      }
      await tx
        .update(cashBoxes)
        .set({ balance: roundMoney(Math.max(0, cb.balance - amount)) })
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
      return exp;
    });
    const { workspaceId: _w, ...out } = newExp;
    res.status(201).json({ expense: out });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/expenses/:id', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      const [exp] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.workspaceId, user.workspaceId), eq(expenses.id, id)))
        .limit(1)
        .for('update');
      if (!exp) throw new Error('المصروف غير موجود.');
      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, exp.cashBox)))
        .limit(1)
        .for('update');
      if (cb) {
        await tx
          .update(cashBoxes)
          .set({ balance: roundMoney(cb.balance + exp.amount) })
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
      }
      await tx.delete(expenses).where(and(eq(expenses.workspaceId, user.workspaceId), eq(expenses.id, id)));
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- CASH BOX TRANSFERS & DAILY SHIFT CLOSEOUT ----
apiRouter.post('/cash-boxes/transfer', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(cashBoxTransferCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  if (input.fromCashBox === input.toCashBox) {
    res.status(400).json({ error: 'لا يمكن التحويل إلى نفس الخزينة.' });
    return;
  }

  try {
    const inserted = await db.transaction(async (tx) => {
      const amount = roundMoney(input.amount);
      const [fromBox] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.fromCashBox)))
        .limit(1)
        .for('update');
      if (!fromBox) {
        throw new Error('الخزينة المحوّل منها غير موجودة.');
      }

      const [toBox] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.toCashBox)))
        .limit(1)
        .for('update');
      if (!toBox) {
        throw new Error('الخزينة المحوّل إليها غير موجودة.');
      }

      if (roundMoney(fromBox.balance) + 0.001 < amount) {
        throw new Error(`رصيد (${fromBox.name}) غير كافٍ لإتمام التحويل (${fromBox.balance}).`);
      }

      await tx
        .update(cashBoxes)
        .set({ balance: roundMoney(fromBox.balance - amount) })
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, fromBox.id)));

      await tx
        .update(cashBoxes)
        .set({ balance: roundMoney(toBox.balance + amount) })
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, toBox.id)));

      const [row] = await tx
        .insert(cashBoxTransfers)
        .values({
          workspaceId: user.workspaceId,
          id: `TRF-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          fromCashBox: fromBox.name,
          toCashBox: toBox.name,
          amount,
          transferDate: input.transferDate || new Date().toISOString().substring(0, 10),
          notes: input.notes || null,
          createdBy: user.displayName,
        })
        .returning();

      return row;
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تحويل بين الخزائن',
      details: `تحويل ${roundMoney(input.amount)} من ${input.fromCashBox} إلى ${input.toCashBox}`,
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _w, createdAt: _c, ...out } = inserted;
    res.status(201).json({ transfer: { ...out, notes: out.notes ?? undefined } });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/cash-boxes/shift-close', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(shiftClosureCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  const shiftDate = input.shiftDate || new Date().toISOString().substring(0, 10);

  try {
    const inserted = await db.transaction(async (tx) => {
      const [cb] = await tx
        .select()
        .from(cashBoxes)
        .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.name, input.cashBox)))
        .limit(1)
        .for('update');
      if (!cb) {
        throw new Error('الخزينة المحددة غير موجودة.');
      }

      const dayPayments = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.workspaceId, user.workspaceId),
            eq(payments.cashBox, cb.name),
            eq(payments.paymentDate, shiftDate),
          ),
        );

      let cashCollected = 0;
      let cardCollected = 0;
      let transferCollected = 0;
      for (const p of dayPayments) {
        if (p.paymentMethod === 'cash') cashCollected = roundMoney(cashCollected + p.amount);
        else if (p.paymentMethod === 'card') cardCollected = roundMoney(cardCollected + p.amount);
        else if (p.paymentMethod === 'transfer') transferCollected = roundMoney(transferCollected + p.amount);
      }

      const dayExpenses = await tx
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.workspaceId, user.workspaceId),
            eq(expenses.cashBox, cb.name),
            eq(expenses.expenseDate, shiftDate),
          ),
        );

      let expensesTotal = 0;
      for (const e of dayExpenses) {
        expensesTotal = roundMoney(expensesTotal + e.amount);
      }

      const expectedBalance = roundMoney(cb.balance);
      const countedBalance = roundMoney(input.countedBalance);
      const difference = roundMoney(countedBalance - expectedBalance);

      const [row] = await tx
        .insert(shiftClosures)
        .values({
          workspaceId: user.workspaceId,
          id: `SHF-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          cashBox: cb.name,
          shiftDate,
          expectedBalance,
          countedBalance,
          difference,
          cashCollected,
          cardCollected,
          transferCollected,
          expensesTotal,
          notes: input.notes || null,
          closedBy: user.displayName,
        })
        .returning();

      return row;
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تقفيل وردية يومية',
      details: `تقفيل ${input.cashBox} بتاريخ ${shiftDate} (متوقع: ${inserted.expectedBalance} / فعلي: ${inserted.countedBalance})`,
      severity: Math.abs(inserted.difference) > 0.01 ? 'warning' : 'info',
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _w, createdAt: _c, ...out } = inserted;
    res.status(201).json({ shiftClosure: { ...out, notes: out.notes ?? undefined } });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- SERVICE BOOKINGS & QUOTES ----
apiRouter.post('/bookings', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(serviceBookingCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  try {
    const inserted = await db.transaction(async (tx) => {
      const [cust] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, input.customerId)))
        .limit(1);
      const [veh] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, input.vehicleId)))
        .limit(1);

      if (!cust || !veh) {
        throw new Error('بيانات العميل أو المركبة غير موجودة.');
      }
      if (veh.customerId !== cust.id) {
        throw new Error('المركبة المحددة غير مسجلة باسم هذا العميل.');
      }

      const prefix = input.kind === 'quote' ? 'QT' : 'BK';
      const id = `${prefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const status = input.kind === 'quote' ? 'quoted' : 'scheduled';

      const [row] = await tx
        .insert(serviceBookings)
        .values({
          workspaceId: user.workspaceId,
          id,
          kind: input.kind,
          customerId: cust.id,
          customerName: cust.name,
          vehicleId: veh.id,
          vehicleName: `${veh.make} ${veh.model} (${veh.year})`,
          plateNumber: veh.plateNumber,
          scheduledDate: input.scheduledDate,
          scheduledTime: input.scheduledTime ?? null,
          requestedServices: input.requestedServices,
          estimatedCost: roundMoney(input.estimatedCost),
          notes: input.notes ?? null,
          status,
          workOrderId: null,
          createdBy: user.displayName,
        })
        .returning();

      return row;
    });

    const { workspaceId: _w, createdAt: _c, ...out } = inserted;
    res.status(201).json({
      booking: {
        ...out,
        scheduledTime: out.scheduledTime ?? undefined,
        notes: out.notes ?? undefined,
        workOrderId: out.workOrderId ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/bookings/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(serviceBookingUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  try {
    const [existing] = await db
      .select()
      .from(serviceBookings)
      .where(and(eq(serviceBookings.workspaceId, user.workspaceId), eq(serviceBookings.id, id)))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'الحجز أو عرض السعر غير موجود.' });
      return;
    }
    if (existing.status === 'converted') {
      res.status(409).json({ error: 'تم تحويل هذا الحجز إلى كارت صيانة بالفعل ولا يمكن تعديله.' });
      return;
    }

    const [updated] = await db
      .update(serviceBookings)
      .set({
        scheduledDate: input.scheduledDate ?? existing.scheduledDate,
        scheduledTime: input.scheduledTime !== undefined ? input.scheduledTime : existing.scheduledTime,
        requestedServices: input.requestedServices ?? existing.requestedServices,
        estimatedCost:
          input.estimatedCost !== undefined ? roundMoney(input.estimatedCost) : existing.estimatedCost,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        status: input.status ?? existing.status,
      })
      .where(and(eq(serviceBookings.workspaceId, user.workspaceId), eq(serviceBookings.id, id)))
      .returning();

    const { workspaceId: _w, createdAt: _c, ...out } = updated;
    res.json({
      booking: {
        ...out,
        scheduledTime: out.scheduledTime ?? undefined,
        notes: out.notes ?? undefined,
        workOrderId: out.workOrderId ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/bookings/:id/convert', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;

  try {
    const result = await db.transaction(async (tx) => {
      const [booking] = await tx
        .select()
        .from(serviceBookings)
        .where(and(eq(serviceBookings.workspaceId, user.workspaceId), eq(serviceBookings.id, id)))
        .limit(1)
        .for('update');

      if (!booking) {
        throw new Error('الحجز أو عرض السعر غير موجود.');
      }
      if (booking.status === 'converted') {
        throw new Error('تم تحويل هذا الحجز إلى كارت صيانة مسبقاً.');
      }
      if (booking.status === 'cancelled') {
        throw new Error('لا يمكن تحويل حجز ملغى إلى كارت صيانة.');
      }

      const [cust] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.workspaceId, user.workspaceId), eq(customers.id, booking.customerId)))
        .limit(1);
      const [veh] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.workspaceId, user.workspaceId), eq(vehicles.id, booking.vehicleId)))
        .limit(1);

      if (!cust || !veh) {
        throw new Error('بيانات العميل أو المركبة المرتبطة بالحجز غير موجودة.');
      }

      const [settingsRow] = await tx
        .select({ workOrderPrefix: workshopSettings.workOrderPrefix })
        .from(workshopSettings)
        .where(eq(workshopSettings.workspaceId, user.workspaceId))
        .limit(1);
      const prefix = settingsRow?.workOrderPrefix || 'JC-2026-';

      const existingWos = await tx
        .select({ id: workOrders.id })
        .from(workOrders)
        .where(eq(workOrders.workspaceId, user.workspaceId));
      const newWoId = `${prefix}${String(existingWos.length + 90).padStart(3, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;

      const newWo = {
        workspaceId: user.workspaceId,
        id: newWoId,
        vehicleId: veh.id,
        customerId: cust.id,
        customerName: cust.name,
        vehicleName: `${veh.make} ${veh.model} (${veh.year})`,
        plateNumber: veh.plateNumber,
        chassisNumber: veh.chassisNumber,
        currentMileage: veh.currentMileage,
        technicianId: 'usr-owner',
        technicianName: user.displayName,
        status: 'pending',
        reportedIssues: booking.requestedServices,
        inspectionNotes: booking.notes || `محوّل من ${booking.kind === 'quote' ? 'عرض سعر' : 'حجز موعد'} (${booking.id})`,
        checkInDate: new Date().toISOString().substring(0, 10),
        estimatedCompletionDate: booking.scheduledDate || null,
        completionDate: null,
        services: [],
        parts: [],
        laborTotal: 0,
        partsTotal: 0,
        estimatedCost: roundMoney(booking.estimatedCost),
        finalCost: 0,
        invoiceId: null,
        createdBy: user.displayName,
      };
      await tx.insert(workOrders).values(newWo);

      const [updatedBooking] = await tx
        .update(serviceBookings)
        .set({
          status: 'converted',
          workOrderId: newWoId,
        })
        .where(and(eq(serviceBookings.workspaceId, user.workspaceId), eq(serviceBookings.id, id)))
        .returning();

      return { booking: updatedBooking, workOrder: newWo };
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تحويل حجز إلى كارت صيانة',
      details: `تحويل ${id} إلى كارت الصيانة ${result.workOrder.id}`,
      ipAddress: getClientIp(req),
    });

    const { workspaceId: _bw, createdAt: _bc, ...bOut } = result.booking;
    const { workspaceId: _ww, ...wOut } = result.workOrder;

    res.status(201).json({
      booking: {
        ...bOut,
        scheduledTime: bOut.scheduledTime ?? undefined,
        notes: bOut.notes ?? undefined,
        workOrderId: bOut.workOrderId ?? undefined,
      },
      workOrder: {
        ...wOut,
        inspectionNotes: wOut.inspectionNotes ?? undefined,
        estimatedCompletionDate: wOut.estimatedCompletionDate ?? undefined,
        completionDate: wOut.completionDate ?? undefined,
        invoiceId: wOut.invoiceId ?? undefined,
      },
    });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/bookings/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;

  try {
    const deleted = await db
      .delete(serviceBookings)
      .where(and(eq(serviceBookings.workspaceId, user.workspaceId), eq(serviceBookings.id, id)))
      .returning({ id: serviceBookings.id });

    if (deleted.length === 0) {
      res.status(404).json({ error: 'الحجز غير موجود.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

// ---- STAFF / TECHNICIANS (OWNER ONLY) ----
apiRouter.post('/staff', requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(staffCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newStaff = {
      workspaceId: user.workspaceId,
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      username: input.username,
      role: input.role,
      phone: input.phone,
      avatar: null,
      isActive: input.isActive,
    };
    await db.insert(staffMembers).values(newStaff);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إضافة موظف',
      details: `إضافة الموظف ${newStaff.name} (${newStaff.id}) بدور ${newStaff.role}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = newStaff;
    res.status(201).json({ user: { ...out, avatar: undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.put('/staff/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(staffUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [existing] = await db
      .select()
      .from(staffMembers)
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    const [updated] = await db
      .update(staffMembers)
      .set({
        name: input.name ?? existing.name,
        username: input.username ?? existing.username,
        role: input.role ?? existing.role,
        phone: input.phone ?? existing.phone,
        isActive: input.isActive ?? existing.isActive,
      })
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .returning();
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تعديل بيانات موظف',
      details: `تعديل بيانات الموظف ${updated.name} (${updated.id}) - الدور: ${updated.role} - الحالة: ${updated.isActive ? 'نشط' : 'موقوف'}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, createdAt: _c, ...out } = updated;
    res.json({ user: { ...out, avatar: out.avatar ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/staff/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(staffMembers)
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف موظف',
      details: `حذف الموظف ${deleted[0].name} (${deleted[0].id}) بدور ${deleted[0].role}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- ADMIN: APP ACCOUNTS, ROLES & SECURITY AUDIT LOGS (OWNER ONLY) ----
apiRouter.get('/admin/users', requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
        passwordHash: users.passwordHash,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(eq(users.workspaceId, user.workspaceId));

    res.json({
      users: rows.map((row) => ({
        id: row.id,
        username: row.username,
        email: row.email,
        displayName: row.displayName,
        role: row.role,
        isActive: row.isActive,
        hasPassword: Boolean(row.passwordHash),
        lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/admin/users', requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(adminUserCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  const normalizedUsername = normalizeUsername(input.username);

  try {
    const passwordHash = await hashPassword(input.password);
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);
      const [dup] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, normalizedUsername))
        .limit(1);
      if (dup) return null;

      const [inserted] = await tx
        .insert(users)
        .values({
          uid: `local-${crypto.randomUUID()}`,
          workspaceId: user.workspaceId,
          email: '',
          username: normalizedUsername,
          passwordHash,
          displayName: input.displayName,
          role: input.role,
          isActive: input.isActive,
          lastLoginAt: null,
        })
        .returning();
      return inserted;
    });

    if (!created) {
      res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل. اختر اسماً آخر.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إنشاء حساب دخول جديد',
      details: `تم إنشاء حساب باسم المستخدم (${normalizedUsername}) بدور (${input.role})`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      user: {
        id: created.id,
        username: created.username,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        isActive: created.isActive,
        hasPassword: true,
        lastLoginAt: null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.patch('/admin/users/:userId', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const input = parseBody(adminUserUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  try {
    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.id === user.id) {
      if (input.role !== undefined && input.role !== 'owner') {
        res.status(400).json({ error: 'لا يمكنك تخفيض صلاحية حساب المالك الحالي لنفسك.' });
        return;
      }
      if (input.isActive === false) {
        res.status(400).json({ error: 'لا يمكنك إيقاف حساب المالك الحالي لنفسك.' });
        return;
      }
    }

    const nextUsername = input.username ? normalizeUsername(input.username) : target.username;
    const nextPasswordHash = input.newPassword
      ? await hashPassword(input.newPassword)
      : target.passwordHash;
    const nextRole = input.role ?? target.role;
    const nextIsActive = input.isActive ?? target.isActive;
    const nextDisplayName = input.displayName ?? target.displayName;

    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);
      if (nextUsername && nextUsername !== target.username) {
        const [dup] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, nextUsername))
          .limit(1);
        if (dup && dup.id !== target.id) {
          return 'DUPLICATE_USERNAME' as const;
        }
      }

      const [row] = await tx
        .update(users)
        .set({
          username: nextUsername,
          passwordHash: nextPasswordHash,
          role: nextRole,
          isActive: nextIsActive,
          displayName: nextDisplayName,
        })
        .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
        .returning();
      return row;
    });

    if (updated === 'DUPLICATE_USERNAME') {
      res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل. اختر اسماً آخر.' });
      return;
    }

    const securitySensitiveChange =
      Boolean(input.newPassword) ||
      nextIsActive !== target.isActive ||
      nextRole !== target.role;
    if (securitySensitiveChange) {
      await revokeAllUserSessions(target.id);
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: input.newPassword ? 'تحديث حساب وإعادة تعيين كلمة المرور' : 'تحديث بيانات حساب دخول',
      details: `تم تعديل حساب (${updated.username || updated.displayName}) بالدور (${updated.role})`,
      severity: securitySensitiveChange ? 'warning' : 'info',
      ipAddress: getClientIp(req),
    });

    res.json({
      user: {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role,
        isActive: updated.isActive,
        hasPassword: Boolean(updated.passwordHash),
        lastLoginAt: updated.lastLoginAt ? new Date(updated.lastLoginAt).toISOString() : null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.delete('/admin/users/:userId', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const user = req.authUser!;
  if (targetUserId === user.id) {
    res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .returning({ id: users.id, username: users.username, displayName: users.displayName });
    if (!deleted) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف حساب دخول',
      details: `تم حذف حساب (${deleted.username || deleted.displayName})`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.patch('/admin/users/:userId/role', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const input = parseBody(appUserRoleUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.id === user.id && input.role !== 'owner') {
      res.status(400).json({ error: 'لا يمكنك تخفيض صلاحية حساب المالك الحالي لنفسك.' });
      return;
    }
    const [updated] = await db
      .update(users)
      .set({ role: input.role, isActive: input.isActive ?? target.isActive })
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .returning();

    if (updated.role !== target.role || updated.isActive !== target.isActive) {
      await revokeAllUserSessions(target.id);
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تغيير صلاحية حساب',
      details: `تم تغيير صلاحية ${target.username || target.email} من ${target.role} إلى ${input.role}`,
      severity: 'critical',
      ipAddress: getClientIp(req),
    });

    res.json({
      user: {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role,
        isActive: updated.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.get('/admin/security-logs', requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const rows = await db
      .select({
        id: activityLogs.id,
        userName: activityLogs.userName,
        action: activityLogs.action,
        details: activityLogs.details,
        severity: activityLogs.severity,
        ipAddress: activityLogs.ipAddress,
        timestamp: activityLogs.timestamp,
      })
      .from(activityLogs)
      .where(eq(activityLogs.workspaceId, user.workspaceId))
      .orderBy(desc(activityLogs.createdAt))
      .limit(150);
    res.json({ logs: rows });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// TEMPORARY DIAGNOSTIC (owner-only): remove after confirming Cloud Run trust proxy hop count
apiRouter.get('/admin/debug-proxy', requireRole('owner'), (req: AuthRequest, res) => {
  const rawHeader = req.headers['x-forwarded-for'];
  const headerString = Array.isArray(rawHeader) ? rawHeader.join(', ') : (rawHeader ?? '');
  const parts = headerString
    ? headerString.split(',').map((item) => item.trim()).filter(Boolean)
    : [];
  res.json({
    xForwardedFor: rawHeader ?? null,
    xForwardedForCount: parts.length,
    xForwardedForParts: parts,
    reqIp: req.ip ?? null,
    reqIps: req.ips,
    socketRemoteAddress: req.socket.remoteAddress ?? null,
    trustProxy: req.app.get('trust proxy'),
  });
});

// ---- NOTIFICATIONS ----
apiRouter.post('/notifications/mark-all-read', async (req: AuthRequest, res) => {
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

// ---- BACKUP EXPORT / IMPORT (OWNER ONLY) ----
apiRouter.get('/backup/export', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const data = await getWorkspaceBootstrap(user.workspaceId, true);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تصدير نسخة احتياطية',
      details: 'تم تصدير نسخة احتياطية كاملة من قاعدة البيانات',
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json({
      appName: 'CSZ Auto Workshop System',
      version: '2.0.0',
      exportedAt: new Date().toISOString(),
      ...data,
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.post('/backup/import', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(backupImportSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      if (input.settings) {
        const [existing] = await tx
          .select()
          .from(workshopSettings)
          .where(eq(workshopSettings.workspaceId, user.workspaceId))
          .limit(1);
        if (existing) {
          await tx
            .update(workshopSettings)
            .set({
              name: input.settings.name ?? existing.name,
              tagline: input.settings.tagline ?? existing.tagline,
              phone: input.settings.phone ?? existing.phone,
              email: input.settings.email ?? existing.email,
              address: input.settings.address ?? existing.address,
              vatNumber: input.settings.vatNumber ?? existing.vatNumber,
              vatPercentage: input.settings.vatPercentage ?? existing.vatPercentage,
              currency: input.settings.currency ?? existing.currency,
              invoicePrefix: input.settings.invoicePrefix ?? existing.invoicePrefix,
              workOrderPrefix: input.settings.workOrderPrefix ?? existing.workOrderPrefix,
              footerNote: input.settings.footerNote ?? existing.footerNote,
              logoUrl: input.settings.logoUrl !== undefined ? input.settings.logoUrl : existing.logoUrl,
              updatedAt: new Date(),
            })
            .where(eq(workshopSettings.workspaceId, user.workspaceId));
        }
      }
      if (input.customers) {
        for (const c of input.customers) {
          await tx
            .insert(customers)
            .values({
              workspaceId: user.workspaceId,
              id: c.id,
              name: c.name,
              phone: c.phone,
              email: c.email ?? null,
              address: c.address ?? null,
              notes: c.notes ?? null,
              createdAt: c.createdAt,
            })
            .onConflictDoUpdate({
              target: [customers.workspaceId, customers.id],
              set: {
                name: c.name,
                phone: c.phone,
                email: c.email ?? null,
                address: c.address ?? null,
                notes: c.notes ?? null,
              },
            });
        }
      }
      if (input.vehicles) {
        for (const v of input.vehicles) {
          await tx
            .insert(vehicles)
            .values({ workspaceId: user.workspaceId, ...v })
            .onConflictDoUpdate({
              target: [vehicles.workspaceId, vehicles.id],
              set: {
                customerName: v.customerName,
                plateNumber: v.plateNumber,
                make: v.make,
                model: v.model,
                year: v.year,
                chassisNumber: v.chassisNumber,
                color: v.color,
                currentMileage: v.currentMileage,
              },
            });
        }
      }
      if (input.suppliers) {
        for (const s of input.suppliers) {
          await tx
            .insert(suppliers)
            .values({
              workspaceId: user.workspaceId,
              id: s.id,
              name: s.name,
              phone: s.phone,
              email: s.email ?? null,
              address: s.address ?? null,
              totalOrders: s.totalOrders,
            })
            .onConflictDoUpdate({
              target: [suppliers.workspaceId, suppliers.id],
              set: {
                name: s.name,
                phone: s.phone,
                email: s.email ?? null,
                address: s.address ?? null,
              },
            });
        }
      }
      if (input.parts) {
        for (const p of input.parts) {
          await tx
            .insert(parts)
            .values({
              workspaceId: user.workspaceId,
              id: p.id,
              sku: p.sku,
              name: p.name,
              category: p.category,
              quantityInStock: p.quantityInStock,
              reorderLevel: p.reorderLevel,
              purchasePrice: roundMoney(p.purchasePrice),
              salePrice: roundMoney(p.salePrice),
              supplierId: p.supplierId ?? null,
              supplierName: p.supplierName ?? null,
              status: recalculateStockStatus(p.quantityInStock, p.reorderLevel),
            })
            .onConflictDoUpdate({
              target: [parts.workspaceId, parts.id],
              set: {
                name: p.name,
                quantityInStock: p.quantityInStock,
                reorderLevel: p.reorderLevel,
                purchasePrice: roundMoney(p.purchasePrice),
                salePrice: roundMoney(p.salePrice),
                status: recalculateStockStatus(p.quantityInStock, p.reorderLevel),
              },
            });
        }
      }
      if (input.cashBoxes) {
        for (const cb of input.cashBoxes) {
          await tx
            .insert(cashBoxes)
            .values({ workspaceId: user.workspaceId, id: cb.id, name: cb.name, balance: roundMoney(cb.balance) })
            .onConflictDoUpdate({
              target: [cashBoxes.workspaceId, cashBoxes.id],
              set: { name: cb.name, balance: roundMoney(cb.balance) },
            });
        }
      }
      if (input.expenses) {
        for (const e of input.expenses) {
          await tx
            .insert(expenses)
            .values({
              workspaceId: user.workspaceId,
              id: e.id,
              category: e.category,
              amount: roundMoney(e.amount),
              expenseDate: e.expenseDate,
              description: e.description,
              cashBox: e.cashBox,
              paidBy: e.paidBy,
            })
            .onConflictDoNothing();
        }
      }
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'استعادة نسخة احتياطية',
      details: 'تم استيراد نسخة احتياطية موثّقة البنية إلى قاعدة البيانات',
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: sanitizeHttpError(err, 'تعذّر استيراد النسخة الاحتياطية.') });
  }
});

apiRouter.post('/admin/clear-all-data', sensitiveMutationLimiter, requireRole('owner'), async (req: AuthRequest, res) => {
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
