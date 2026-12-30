import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  customers,
  invoices,
  notifications,
  parts,
  vehicles,
  workOrders,
  workshopSettings,
} from '../../db/schema.ts';
import {
  getNextWorkspaceSequenceNumber,
  recalculateStockStatus,
  roundMoney,
} from '../../db/queries.ts';
import { getCairoDateString } from '../../utils/dateTime.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  workOrderCreateSchema,
  workOrderPartAddSchema,
  workOrderServiceInputSchema,
  workOrderStatusSchema,
  workOrderUpdateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import {
  WorkshopFinanceHttpError,
  deleteWorkOrderInTx,
  serializeInvoiceRow,
  syncWorkOrderInvoiceInTx,
} from '../workshopFinance.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const workOrdersRouter = Router();

// ---- WORK ORDERS ----
workOrdersRouter.post('/work-orders', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

      const woSeq = await getNextWorkspaceSequenceNumber(tx, user.workspaceId, 'work_order');
      const newId = `${prefix}${String(woSeq).padStart(3, '0')}`;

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
        checkInDate: input.checkInDate || getCairoDateString(),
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

workOrdersRouter.put('/work-orders/:id', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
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

workOrdersRouter.patch('/work-orders/:id/status', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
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
          ? getCairoDateString()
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

workOrdersRouter.post('/work-orders/:id/services', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

      const syncedInvoice = await syncWorkOrderInvoiceInTx(tx, user.workspaceId, saved);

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
      return { kind: 'ok' as const, saved, syncedInvoice };
    });

    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    const { workspaceId: _w, createdAt: _c, ...out } = outcome.saved;
    res.json({
      workOrder: {
        ...out,
        inspectionNotes: out.inspectionNotes ?? undefined,
        estimatedCompletionDate: out.estimatedCompletionDate ?? undefined,
        completionDate: out.completionDate ?? undefined,
        invoiceId: out.invoiceId ?? undefined,
      },
      invoice: outcome.syncedInvoice ? serializeInvoiceRow(outcome.syncedInvoice) : undefined,
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

workOrdersRouter.delete('/work-orders/:id/services/:serviceId', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

      const services = wo.services.filter((s) => s.id !== serviceId);
      const laborTotal = roundMoney(services.reduce((s, x) => s + x.cost, 0));
      const finalCost = roundMoney(laborTotal + wo.partsTotal);
      const [saved] = await tx
        .update(workOrders)
        .set({ services, laborTotal, finalCost })
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .returning();

      const syncedInvoice = await syncWorkOrderInvoiceInTx(tx, user.workspaceId, saved);
      return { kind: 'ok' as const, saved, syncedInvoice };
    });
    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'كارت الصيانة غير موجود.' });
      return;
    }
    const { workspaceId: _w, createdAt: _c, ...out } = outcome.saved;
    res.json({
      workOrder: {
        ...out,
        inspectionNotes: out.inspectionNotes ?? undefined,
        estimatedCompletionDate: out.estimatedCompletionDate ?? undefined,
        completionDate: out.completionDate ?? undefined,
        invoiceId: out.invoiceId ?? undefined,
      },
      invoice: outcome.syncedInvoice ? serializeInvoiceRow(outcome.syncedInvoice) : undefined,
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

workOrdersRouter.post('/work-orders/:id/parts', requireRole('owner', 'receptionist', 'accountant', 'technician'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(workOrderPartAddSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new WorkshopFinanceHttpError(404, 'كارت الصيانة غير موجود.');

      const [partRow] = await tx
        .select()
        .from(parts)
        .where(and(eq(parts.workspaceId, user.workspaceId), eq(parts.id, input.partId)))
        .limit(1)
        .for('update');
      if (!partRow) throw new WorkshopFinanceHttpError(404, 'قطعة الغيار غير موجودة.');
      if (partRow.quantityInStock < input.quantity) {
        throw new WorkshopFinanceHttpError(
          400,
          `الكمية المتاحة بالمخزون (${partRow.quantityInStock}) أقل من المطلوب (${input.quantity}).`,
        );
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

      const syncedInvoice = await syncWorkOrderInvoiceInTx(tx, user.workspaceId, updatedWo);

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

      return { updatedWo, updatedPart, syncedInvoice };
    });

    const { workspaceId: _w1, createdAt: _c1, ...woOut } = result.updatedWo;
    const { workspaceId: _w2, ...partOut } = result.updatedPart;
    res.json({
      workOrder: {
        ...woOut,
        inspectionNotes: woOut.inspectionNotes ?? undefined,
        estimatedCompletionDate: woOut.estimatedCompletionDate ?? undefined,
        completionDate: woOut.completionDate ?? undefined,
        invoiceId: woOut.invoiceId ?? undefined,
      },
      part: partOut,
      invoice: result.syncedInvoice ? serializeInvoiceRow(result.syncedInvoice) : undefined,
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

workOrdersRouter.delete('/work-orders/:id/parts/:wopId', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  const wopId = parseParamId(req.params.wopId, res);
  if (!id || !wopId) return;
  const user = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.workspaceId, user.workspaceId), eq(workOrders.id, id)))
        .limit(1)
        .for('update');
      if (!wo) throw new WorkshopFinanceHttpError(404, 'كارت الصيانة غير موجود.');

      const targetWop = wo.parts.find((p) => p.id === wopId);
      if (!targetWop) throw new WorkshopFinanceHttpError(404, 'الصنف غير موجود داخل كارت الصيانة.');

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

      const syncedInvoice = await syncWorkOrderInvoiceInTx(tx, user.workspaceId, updatedWo);

      return { updatedWo, updatedPart, syncedInvoice };
    });

    const { workspaceId: _w, createdAt: _c, ...woOut } = result.updatedWo;
    res.json({
      workOrder: {
        ...woOut,
        inspectionNotes: woOut.inspectionNotes ?? undefined,
        estimatedCompletionDate: woOut.estimatedCompletionDate ?? undefined,
        completionDate: woOut.completionDate ?? undefined,
        invoiceId: woOut.invoiceId ?? undefined,
      },
      part: result.updatedPart,
      invoice: result.syncedInvoice ? serializeInvoiceRow(result.syncedInvoice) : undefined,
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

workOrdersRouter.delete('/work-orders/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      await deleteWorkOrderInTx(tx, user.workspaceId, id);
    });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});
