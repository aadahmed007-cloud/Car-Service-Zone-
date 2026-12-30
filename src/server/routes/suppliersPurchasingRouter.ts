import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  cashBoxes,
  parts,
  purchaseOrders,
  supplierPayments,
  suppliers,
} from '../../db/schema.ts';
import {
  getNextWorkspaceSequenceNumber,
  recalculateStockStatus,
  roundMoney,
} from '../../db/queries.ts';
import { getCairoDateParts, getCairoDateString } from '../../utils/dateTime.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  purchaseOrderCreateSchema,
  supplierCreateSchema,
  supplierPaymentCreateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const suppliersPurchasingRouter = Router();

// ---- SUPPLIERS & PURCHASE ORDERS ----
suppliersPurchasingRouter.post('/suppliers', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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

suppliersPurchasingRouter.delete('/suppliers/:id', requireRole('owner'), async (req: AuthRequest, res) => {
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

suppliersPurchasingRouter.post('/purchase-orders', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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

      const poSeq = await getNextWorkspaceSequenceNumber(tx, user.workspaceId, 'purchase_order');
      const poId = `PO-${getCairoDateParts().year}-${String(poSeq).padStart(3, '0')}`;

      const newPo = {
        workspaceId: user.workspaceId,
        id: poId,
        supplierId: sup.id,
        supplierName: sup.name,
        orderDate: input.orderDate || getCairoDateString(),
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

suppliersPurchasingRouter.post('/purchase-orders/:id/receive', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
        .set({ status: 'received', receivedDate: getCairoDateString() })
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

suppliersPurchasingRouter.post('/suppliers/payments', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
          paymentDate: input.paymentDate || getCairoDateString(),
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

suppliersPurchasingRouter.delete('/suppliers/payments/:id', requireRole('owner'), async (req: AuthRequest, res) => {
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
