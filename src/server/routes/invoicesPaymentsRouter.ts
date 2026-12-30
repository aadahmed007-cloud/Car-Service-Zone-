import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  cashBoxes,
  invoiceReturns,
  invoices,
  parts,
  payments,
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
  convertInvoiceSchema,
  invoiceCancelSchema,
  invoiceDiscountSchema,
  invoiceReturnCreateSchema,
  recordPaymentSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import {
  WorkshopFinanceHttpError,
  cancelInvoiceInTx,
  computeInvoiceValuesWithExecutor,
  deleteInvoiceInTx,
  serializeInvoiceRow,
} from '../workshopFinance.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const invoicesPaymentsRouter = Router();

// ---- INVOICES & PAYMENTS (SERVER-COMPUTED TOTALS) ----
invoicesPaymentsRouter.post('/work-orders/:id/convert-to-invoice', requireRole('owner', 'accountant', 'receptionist'), async (req: AuthRequest, res) => {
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
      if (!wo) throw new WorkshopFinanceHttpError(404, 'كارت الصيانة غير موجود.');

      // Recalculate subtotal strictly from DB workOrder services & parts
      const laborTotal = roundMoney(wo.services.reduce((s, x) => s + x.cost, 0));
      const partsTotal = roundMoney(wo.parts.reduce((s, x) => s + x.totalPrice, 0));
      const authoritativeSubtotal = roundMoney(laborTotal + partsTotal);
      const calc = await computeInvoiceValuesWithExecutor(tx, user.workspaceId, authoritativeSubtotal, input.discount);

      const itemsSummary = [
        ...wo.services.map((s) => ({ description: s.serviceName, amount: roundMoney(s.cost) })),
        ...wo.parts.map((p) => ({ description: `${p.partName} (${p.quantity} قطعة)`, amount: roundMoney(p.totalPrice) })),
      ];

      if (wo.invoiceId) {
        const [existing] = await tx
          .select()
          .from(invoices)
          .where(and(eq(invoices.workspaceId, user.workspaceId), eq(invoices.id, wo.invoiceId)))
          .limit(1)
          .for('update');
        if (existing && existing.status !== 'cancelled') {
          if (existing.status === 'unpaid') {
            const previousReturns = await tx
              .select()
              .from(invoiceReturns)
              .where(and(eq(invoiceReturns.workspaceId, user.workspaceId), eq(invoiceReturns.invoiceId, existing.id)));
            const returnedCredit = roundMoney(previousReturns.reduce((s, r) => s + r.subtotalCredit, 0));
            const effectiveSubtotal = roundMoney(Math.max(0, authoritativeSubtotal - returnedCredit));
            const updatedCalc = await computeInvoiceValuesWithExecutor(
              tx,
              user.workspaceId,
              effectiveSubtotal,
              input.discount,
            );
            const fullSummary = [
              ...itemsSummary,
              ...previousReturns.map((ret) => ({
                description: `إشعار خصم ومرتجع (${ret.id}): ${ret.reason}`,
                amount: -roundMoney(ret.subtotalCredit),
              })),
            ];
            const [updated] = await tx
              .update(invoices)
              .set({
                subtotal: updatedCalc.subtotal,
                discount: updatedCalc.discount,
                taxAmount: updatedCalc.taxAmount,
                totalAmount: updatedCalc.totalAmount,
                remainingAmount: updatedCalc.totalAmount,
                itemsSummary: fullSummary,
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
      const invSeq = await getNextWorkspaceSequenceNumber(tx, user.workspaceId, 'invoice');
      const invId = `${prefix}${String(invSeq).padStart(3, '0')}`;

      const [newInv] = await tx
        .insert(invoices)
        .values({
          workspaceId: user.workspaceId,
          id: invId,
          workOrderId: wo.id,
          customerName: wo.customerName,
          vehicleName: `${wo.vehicleName} - ${wo.plateNumber}`,
          plateNumber: wo.plateNumber,
          issueDate: getCairoDateString(),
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

    res.status(201).json({ invoice: serializeInvoiceRow(result) });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

invoicesPaymentsRouter.patch('/invoices/:id/discount', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
      if (existing.status === 'cancelled') {
        return { kind: 'cancelled' as const };
      }
      if (existing.status === 'paid') {
        return { kind: 'locked' as const };
      }

      const calc = await computeInvoiceValuesWithExecutor(tx, user.workspaceId, existing.subtotal, input.discount);
      if (calc.totalAmount + 0.005 < roundMoney(existing.paidAmount)) {
        return { kind: 'below_paid' as const, total: calc.totalAmount, paid: roundMoney(existing.paidAmount) };
      }
      const remainingAmount = roundMoney(Math.max(0, calc.totalAmount - existing.paidAmount));
      const status =
        remainingAmount <= 0.01 && existing.paidAmount > 0.005
          ? 'paid'
          : existing.paidAmount > 0.005
            ? 'partial'
            : 'unpaid';

      const [updated] = await tx
        .update(invoices)
        .set({
          discount: calc.discount,
          taxAmount: calc.taxAmount,
          totalAmount: calc.totalAmount,
          remainingAmount: status === 'paid' ? 0 : remainingAmount,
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
    if (outcome.kind === 'cancelled') {
      res.status(409).json({ error: 'لا يمكن تعديل خصم فاتورة ملغاة.' });
      return;
    }
    if (outcome.kind === 'locked') {
      res.status(409).json({ error: 'لا يمكن تعديل خصم فاتورة مسددة بالكامل.' });
      return;
    }
    if (outcome.kind === 'below_paid') {
      res.status(409).json({
        error: `لا يمكن تطبيق هذا الخصم لأن الإجمالي الجديد (${outcome.total}) أقل من المبلغ المدفوع (${outcome.paid}).`,
      });
      return;
    }

    res.json({ invoice: serializeInvoiceRow(outcome.updated) });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

invoicesPaymentsRouter.post('/invoices/:id/payments', requireRole('owner', 'accountant', 'receptionist'), async (req: AuthRequest, res) => {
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
      if (!inv) throw new WorkshopFinanceHttpError(404, 'الفاتورة غير موجودة.');
      if (inv.status === 'cancelled') throw new WorkshopFinanceHttpError(409, 'لا يمكن تحصيل دفعات على فاتورة ملغاة.');
      if (inv.status === 'paid') throw new WorkshopFinanceHttpError(409, 'الفاتورة مسددة بالكامل مسبقاً.');

      const safeAmount = roundMoney(input.amount);
      if (safeAmount > roundMoney(inv.remainingAmount) + 0.01) {
        throw new WorkshopFinanceHttpError(400, `المبلغ المدفوع يتجاوز المبلغ المتبقي (${inv.remainingAmount}).`);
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
          paymentDate: getCairoDateString(),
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
        throw new WorkshopFinanceHttpError(400, 'الخزينة المحددة غير موجودة.');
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

    const { workspaceId: _pw, createdAt: _pc, ...paymentOut } = result.insertedPayment;
    res.json({ invoice: serializeInvoiceRow(result.updatedInv), payment: paymentOut });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

invoicesPaymentsRouter.post('/invoices/:id/cancel', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(invoiceCancelSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      return cancelInvoiceInTx(tx, user.workspaceId, id, user.displayName, input.reason);
    });

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إلغاء فاتورة',
      details: `إلغاء الفاتورة ${id}${result.refundedTotal > 0 ? ` مع قيد عكسي ورد مبلغ ${result.refundedTotal}` : ''} - السبب: ${input.reason}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({
      invoice: serializeInvoiceRow(result.updatedInv),
      reversalPayments: result.reversalPayments.map(({ workspaceId: _w, createdAt: _c, ...p }) => p),
      refundedTotal: result.refundedTotal,
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

invoicesPaymentsRouter.delete('/invoices/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    await db.transaction(async (tx) => {
      await deleteInvoiceInTx(tx, user.workspaceId, id);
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

invoicesPaymentsRouter.post('/invoices/:id/returns', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
        throw new WorkshopFinanceHttpError(404, 'الفاتورة غير موجودة.');
      }
      if (inv.status === 'cancelled') {
        throw new WorkshopFinanceHttpError(409, 'لا يمكن إصدار مرتجع على فاتورة ملغاة.');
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
      const calc = await computeInvoiceValuesWithExecutor(tx, user.workspaceId, newSubtotal, newDiscount);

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
          throw new WorkshopFinanceHttpError(409, `رصيد (${cb.name}) غير كافٍ لرد الفرق النقدي (${refundAmount}).`);
        }
        await tx
          .update(cashBoxes)
          .set({ balance: roundMoney(cb.balance - refundAmount) })
          .where(and(eq(cashBoxes.workspaceId, user.workspaceId), eq(cashBoxes.id, cb.id)));
        refundCashBoxName = cb.name;
      }

      const rawRemaining = roundMoney(Math.max(0, calc.totalAmount - newPaidAmount));
      const newStatus: 'paid' | 'partial' | 'unpaid' =
        rawRemaining <= 0.01 && newPaidAmount > 0.005
          ? 'paid'
          : newPaidAmount > 0.005
            ? 'partial'
            : 'unpaid';
      const finalRemaining = newStatus === 'paid' ? 0 : rawRemaining;

      const returnId = `CRN-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const returnDate = input.returnDate || getCairoDateString();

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

    const { workspaceId: _rw, createdAt: _rc, ...retOut } = outcome.insertedReturn;
    res.status(201).json({
      invoice: serializeInvoiceRow(outcome.updatedInv),
      invoiceReturn: {
        ...retOut,
        workOrderId: retOut.workOrderId ?? undefined,
        refundCashBox: retOut.refundCashBox ?? undefined,
      },
    });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});
