import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cashBoxes,
  customers,
  expenses,
  invoiceReturns,
  invoices,
  parts,
  payments,
  vehicles,
  workOrders,
  workshopSettings,
} from '../db/schema.ts';
import { recalculateStockStatus, roundMoney } from '../db/queries.ts';
import { getCairoDateString, getCairoTimestampString } from '../utils/dateTime.ts';
import { fromPiasters, percentOfMoney, toPiasters } from '../utils/money.ts';
import type { ExpenseCategory, InvoiceStatus, PaymentMethod, WorkOrderPart, WorkOrderService } from '../types/index.ts';

export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class WorkshopFinanceHttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'WorkshopFinanceHttpError';
    this.statusCode = statusCode;
  }
}

export function serializeInvoiceRow<
  T extends {
    workspaceId?: unknown;
    createdAt?: unknown;
    paymentMethod?: string | null;
    cashBox?: string | null;
    cancelledAt?: string | null;
    cancelledBy?: string | null;
    cancellationReason?: string | null;
    status: string;
  },
>(row: T) {
  const { workspaceId: _w, createdAt: _c, ...inv } = row;
  return {
    ...inv,
    status: inv.status as InvoiceStatus,
    paymentMethod: (inv.paymentMethod ?? undefined) as PaymentMethod | undefined,
    cashBox: inv.cashBox ?? undefined,
    cancelledAt: inv.cancelledAt ?? undefined,
    cancelledBy: inv.cancelledBy ?? undefined,
    cancellationReason: inv.cancellationReason ?? undefined,
  };
}

export async function computeInvoiceValuesWithExecutor(
  executor: Pick<DbTransaction, 'select'>,
  workspaceId: number,
  subtotal: number,
  requestedDiscount: number,
) {
  const [settingsRow] = await executor
    .select({ vatPercentage: workshopSettings.vatPercentage })
    .from(workshopSettings)
    .where(eq(workshopSettings.workspaceId, workspaceId))
    .limit(1);
  const rawVatRate = settingsRow ? settingsRow.vatPercentage : 14;
  const vatRate = Number.isFinite(rawVatRate) ? Math.max(0, Math.min(100, rawVatRate)) : 14;
  const rawSubtotalPiasters = toPiasters(subtotal);
  const safeSubtotalPiasters = Number.isFinite(rawSubtotalPiasters) ? Math.max(0, rawSubtotalPiasters) : 0;
  const rawDiscountPiasters = toPiasters(requestedDiscount);
  const safeDiscountPiasters = Number.isFinite(rawDiscountPiasters)
    ? Math.max(0, Math.min(rawDiscountPiasters, safeSubtotalPiasters))
    : 0;
  const taxablePiasters = safeSubtotalPiasters - safeDiscountPiasters;
  const safeSubtotal = fromPiasters(safeSubtotalPiasters);
  const safeDiscount = fromPiasters(safeDiscountPiasters);
  const taxable = fromPiasters(taxablePiasters);
  const taxAmount = percentOfMoney(taxable, vatRate);
  const totalAmount = fromPiasters(taxablePiasters + toPiasters(taxAmount));
  return { subtotal: safeSubtotal, discount: safeDiscount, taxAmount, totalAmount };
}

/**
 * 1. Prevents recording an expense larger than the selected cash box balance.
 * Locks the cash box row BEFORE inserting the expense and deducts exact amount without clamping to zero.
 */
export async function createExpenseInTx(
  tx: DbTransaction,
  workspaceId: number,
  paidBy: string,
  input: {
    category: ExpenseCategory;
    amount: number;
    expenseDate?: string;
    description: string;
    cashBox: string;
  },
) {
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new WorkshopFinanceHttpError(400, 'قيمة المصروف يجب أن تكون أكبر من صفر.');
  }

  const [cb] = await tx
    .select()
    .from(cashBoxes)
    .where(and(eq(cashBoxes.workspaceId, workspaceId), eq(cashBoxes.name, input.cashBox)))
    .limit(1)
    .for('update');

  if (!cb) {
    throw new WorkshopFinanceHttpError(400, 'الخزينة المحددة غير موجودة.');
  }

  const available = roundMoney(cb.balance);
  if (available + 0.001 < amount) {
    throw new WorkshopFinanceHttpError(
      409,
      `رصيد الخزينة (${cb.name}) غير كافٍ لتسجيل المصروف (${amount}). الرصيد المتاح: ${available}.`,
    );
  }

  const exp = {
    workspaceId,
    id: `EXP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    category: input.category,
    amount,
    expenseDate: input.expenseDate || getCairoDateString(),
    description: input.description,
    cashBox: input.cashBox,
    paidBy,
  };

  await tx.insert(expenses).values(exp);
  await tx
    .update(cashBoxes)
    .set({ balance: roundMoney(available - amount) })
    .where(and(eq(cashBoxes.workspaceId, workspaceId), eq(cashBoxes.id, cb.id)));

  return exp;
}

/**
 * 2. Atomically recalculates and updates any linked non-cancelled invoice when a work order's
 * services or parts change. Preserves existing discount, paidAmount, and previous invoiceReturns.
 * Rejects the change if the new total drops below already-collected paidAmount or violates returned quantities.
 */
export async function syncWorkOrderInvoiceInTx(
  tx: DbTransaction,
  workspaceId: number,
  updatedWo: {
    id: string;
    customerName: string;
    vehicleName: string;
    plateNumber: string;
    invoiceId: string | null;
    services: WorkOrderService[];
    parts: WorkOrderPart[];
    laborTotal: number;
    partsTotal: number;
  },
) {
  const byWorkOrder = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.workOrderId, updatedWo.id)))
    .for('update');

  const candidateMap = new Map<string, (typeof byWorkOrder)[number]>();
  for (const inv of byWorkOrder) {
    candidateMap.set(inv.id, inv);
  }
  if (updatedWo.invoiceId && !candidateMap.has(updatedWo.invoiceId)) {
    const [byId] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, updatedWo.invoiceId)))
      .limit(1)
      .for('update');
    if (byId) {
      candidateMap.set(byId.id, byId);
    }
  }

  const activeInvoices = [...candidateMap.values()].filter((inv) => inv.status !== 'cancelled');
  const targetInv =
    (updatedWo.invoiceId ? activeInvoices.find((inv) => inv.id === updatedWo.invoiceId) : undefined) ??
    activeInvoices[0];

  if (!targetInv) {
    return null;
  }

  const previousReturns = await tx
    .select()
    .from(invoiceReturns)
    .where(and(eq(invoiceReturns.workspaceId, workspaceId), eq(invoiceReturns.invoiceId, targetInv.id)));

  // Ensure deleting a part from the work order never undercuts already-issued part returns
  if (previousReturns.length > 0) {
    const returnedQtyByPart = new Map<string, number>();
    for (const ret of previousReturns) {
      for (const item of ret.returnedParts) {
        returnedQtyByPart.set(item.partId, (returnedQtyByPart.get(item.partId) || 0) + item.quantity);
      }
    }
    const woQtyByPart = new Map<string, number>();
    for (const wp of updatedWo.parts) {
      woQtyByPart.set(wp.partId, (woQtyByPart.get(wp.partId) || 0) + wp.quantity);
    }
    for (const [partId, returnedQty] of returnedQtyByPart.entries()) {
      const remainingQty = woQtyByPart.get(partId) || 0;
      if (remainingQty < returnedQty) {
        throw new WorkshopFinanceHttpError(
          409,
          'لا يمكن حذف أو تقليل هذه القطعة لأنها مشمولة في مرتجع / إشعار خصم سابق على الفاتورة.',
        );
      }
    }
  }

  const rawSubtotal = roundMoney(updatedWo.laborTotal + updatedWo.partsTotal);
  const returnedSubtotalCredit = roundMoney(
    previousReturns.reduce((s, r) => s + r.subtotalCredit, 0),
  );

  if (rawSubtotal + 0.005 < returnedSubtotalCredit) {
    throw new WorkshopFinanceHttpError(
      409,
      `لا يمكن تعديل كارت الصيانة لأن القيمة الجديدة (${rawSubtotal}) أقل من إجمالي إشعارات الخصم والمرتجعات السابقة (${returnedSubtotalCredit}).`,
    );
  }

  const newSubtotal = roundMoney(Math.max(0, rawSubtotal - returnedSubtotalCredit));
  const preservedDiscount = roundMoney(Math.max(0, Math.min(targetInv.discount, newSubtotal)));
  const calc = await computeInvoiceValuesWithExecutor(tx, workspaceId, newSubtotal, preservedDiscount);

  const collectedPaid = roundMoney(targetInv.paidAmount);
  if (calc.totalAmount + 0.005 < collectedPaid) {
    throw new WorkshopFinanceHttpError(
      409,
      `لا يمكن تعديل كارت الصيانة لأن الإجمالي الجديد للفاتورة (${calc.totalAmount}) أقل من المبلغ المدفوع (${collectedPaid}).`,
    );
  }

  const rawRemaining = roundMoney(Math.max(0, calc.totalAmount - collectedPaid));
  const newStatus: 'paid' | 'partial' | 'unpaid' =
    rawRemaining <= 0.01 && collectedPaid > 0.005
      ? 'paid'
      : collectedPaid > 0.005
        ? 'partial'
        : 'unpaid';
  const finalRemaining = newStatus === 'paid' ? 0 : rawRemaining;

  const itemsSummary = [
    ...updatedWo.services.map((s) => ({
      description: s.serviceName,
      amount: roundMoney(s.cost),
    })),
    ...updatedWo.parts.map((p) => ({
      description: `${p.partName} (${p.quantity} قطعة)`,
      amount: roundMoney(p.totalPrice),
    })),
    ...previousReturns.map((ret) => ({
      description: `إشعار خصم ومرتجع (${ret.id}): ${ret.reason}`,
      amount: -roundMoney(ret.subtotalCredit),
    })),
  ];

  const [updatedInv] = await tx
    .update(invoices)
    .set({
      subtotal: calc.subtotal,
      discount: calc.discount,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount,
      remainingAmount: finalRemaining,
      status: newStatus,
      itemsSummary,
      vehicleName: `${updatedWo.vehicleName} - ${updatedWo.plateNumber}`,
      plateNumber: updatedWo.plateNumber,
      customerName: updatedWo.customerName,
    })
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, targetInv.id)))
    .returning();

  return updatedInv;
}

/**
 * 3. Protects paid/partially-paid work orders from deletion and deletes unpaid linked invoices
 * atomically so no orphan invoice remains without a work order.
 */
export async function deleteWorkOrderInTx(
  tx: DbTransaction,
  workspaceId: number,
  workOrderId: string,
) {
  const [wo] = await tx
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.id, workOrderId)))
    .limit(1)
    .for('update');

  if (!wo) {
    throw new WorkshopFinanceHttpError(404, 'كارت الصيانة غير موجود.');
  }

  const byWorkOrder = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.workOrderId, workOrderId)))
    .for('update');

  const linkedMap = new Map<string, (typeof byWorkOrder)[number]>();
  for (const inv of byWorkOrder) {
    linkedMap.set(inv.id, inv);
  }
  if (wo.invoiceId && !linkedMap.has(wo.invoiceId)) {
    const [byId] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, wo.invoiceId)))
      .limit(1)
      .for('update');
    if (byId) {
      linkedMap.set(byId.id, byId);
    }
  }

  const linkedInvoices = [...linkedMap.values()];
  for (const inv of linkedInvoices) {
    const invPayments = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.workspaceId, workspaceId), eq(payments.invoiceId, inv.id)));
    const invReturns = await tx
      .select({ id: invoiceReturns.id })
      .from(invoiceReturns)
      .where(and(eq(invoiceReturns.workspaceId, workspaceId), eq(invoiceReturns.invoiceId, inv.id)));

    if (
      roundMoney(inv.paidAmount) > 0.005 ||
      inv.status === 'paid' ||
      inv.status === 'partial' ||
      inv.status === 'cancelled' ||
      invPayments.length > 0 ||
      invReturns.length > 0
    ) {
      throw new WorkshopFinanceHttpError(
        409,
        'لا يمكن حذف كارت الصيانة لوجود مبالغ مدفوعة أو حركات مالية أو فواتير مرتبطة به.',
      );
    }
  }

  // Delete clean unpaid linked invoices atomically so no orphan invoice stays without a work order
  for (const inv of linkedInvoices) {
    await tx
      .delete(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, inv.id)));
  }

  // Restore spare part quantities to stock
  for (const wop of wo.parts) {
    const [partRow] = await tx
      .select()
      .from(parts)
      .where(and(eq(parts.workspaceId, workspaceId), eq(parts.id, wop.partId)))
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
      .where(and(eq(parts.workspaceId, workspaceId), eq(parts.id, partRow.id)));
  }

  await tx
    .delete(workOrders)
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.id, workOrderId)));
}

/**
 * 4a. Rejects hard deletion of any invoice that has collected payments, returns, or is non-unpaid.
 */
export async function deleteInvoiceInTx(
  tx: DbTransaction,
  workspaceId: number,
  invoiceId: string,
) {
  const [inv] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId)))
    .limit(1)
    .for('update');

  if (!inv) {
    throw new WorkshopFinanceHttpError(404, 'الفاتورة غير موجودة.');
  }

  const [invPayments, invReturns] = await Promise.all([
    tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.workspaceId, workspaceId), eq(payments.invoiceId, invoiceId))),
    tx
      .select({ id: invoiceReturns.id })
      .from(invoiceReturns)
      .where(and(eq(invoiceReturns.workspaceId, workspaceId), eq(invoiceReturns.invoiceId, invoiceId))),
  ]);

  if (
    roundMoney(inv.paidAmount) > 0.005 ||
    invPayments.length > 0 ||
    invReturns.length > 0 ||
    inv.status !== 'unpaid'
  ) {
    throw new WorkshopFinanceHttpError(
      409,
      'لا يمكن حذف فاتورة عليها مدفوعات أو مرتجعات أو غير مفتوحة؛ استخدم خيار "إلغاء الفاتورة" مع تسجيل السبب.',
    );
  }

  await tx
    .update(workOrders)
    .set({ invoiceId: null })
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.invoiceId, invoiceId)));

  await tx
    .delete(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId)));
}

/**
 * 4b & 1. Cancels an invoice instead of deleting it:
 * - Verifies cash box balances are sufficient to refund collected amounts BEFORE deducting.
 * - Creates negative reversal payment entries ("قيد عكسي") per cash box & payment method.
 * - Marks invoice status = 'cancelled', resets paid/remaining to 0, records who/when/why.
 * - Unlinks workOrders.invoiceId while keeping inv.workOrderId for audit trail.
 */
export async function cancelInvoiceInTx(
  tx: DbTransaction,
  workspaceId: number,
  invoiceId: string,
  cancelledBy: string,
  reason: string,
) {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new WorkshopFinanceHttpError(400, 'يجب إدخال سبب إلغاء الفاتورة.');
  }

  const [inv] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId)))
    .limit(1)
    .for('update');

  if (!inv) {
    throw new WorkshopFinanceHttpError(404, 'الفاتورة غير موجودة.');
  }
  if (inv.status === 'cancelled') {
    throw new WorkshopFinanceHttpError(409, 'هذه الفاتورة ملغاة بالفعل.');
  }

  const [invPayments, invReturns] = await Promise.all([
    tx
      .select()
      .from(payments)
      .where(and(eq(payments.workspaceId, workspaceId), eq(payments.invoiceId, invoiceId))),
    tx
      .select()
      .from(invoiceReturns)
      .where(and(eq(invoiceReturns.workspaceId, workspaceId), eq(invoiceReturns.invoiceId, invoiceId))),
  ]);

  const totalToRefund = roundMoney(inv.paidAmount);
  const reversalBuckets: Array<{ cashBox: string; paymentMethod: PaymentMethod; amount: number }> = [];

  if (totalToRefund > 0.005) {
    // Compute net un-refunded payments per (cashBox, paymentMethod) bucket.
    // Partial returns may already have refunded part of a payment directly from a cash box.
    const positivePayments = invPayments.filter((p) => p.amount > 0);
    const alreadyRefundedByBox = new Map<string, number>();
    for (const ret of invReturns) {
      if (ret.refundAmount > 0 && ret.refundCashBox) {
        alreadyRefundedByBox.set(
          ret.refundCashBox,
          roundMoney((alreadyRefundedByBox.get(ret.refundCashBox) || 0) + ret.refundAmount),
        );
      }
    }

    const bucketMap = new Map<string, { cashBox: string; paymentMethod: PaymentMethod; amount: number }>();
    for (const p of positivePayments) {
      const box = p.cashBox || inv.cashBox || 'الخزينة الرئيسية';
      const method = (p.paymentMethod || inv.paymentMethod || 'cash') as PaymentMethod;
      const key = `${box}::${method}`;
      const existing = bucketMap.get(key);
      if (existing) {
        existing.amount = roundMoney(existing.amount + p.amount);
      } else {
        bucketMap.set(key, { cashBox: box, paymentMethod: method, amount: roundMoney(p.amount) });
      }
    }

    // Deduct previously issued cash-box return refunds from matching box buckets
    for (const [boxName, returnedCash] of alreadyRefundedByBox.entries()) {
      let left = returnedCash;
      for (const bucket of bucketMap.values()) {
        if (bucket.cashBox !== boxName || left <= 0.005) continue;
        const deduct = roundMoney(Math.min(bucket.amount, left));
        bucket.amount = roundMoney(bucket.amount - deduct);
        left = roundMoney(left - deduct);
      }
    }

    let remainingToAllocate = totalToRefund;
    for (const bucket of bucketMap.values()) {
      if (bucket.amount <= 0.005 || remainingToAllocate <= 0.005) continue;
      const take = roundMoney(Math.min(bucket.amount, remainingToAllocate));
      if (take > 0.005) {
        reversalBuckets.push({
          cashBox: bucket.cashBox,
          paymentMethod: bucket.paymentMethod,
          amount: take,
        });
        remainingToAllocate = roundMoney(remainingToAllocate - take);
      }
    }

    if (remainingToAllocate > 0.005) {
      const fallbackBox = inv.cashBox || 'الخزينة الرئيسية';
      const fallbackMethod = (inv.paymentMethod || 'cash') as PaymentMethod;
      const existingFallback = reversalBuckets.find(
        (b) => b.cashBox === fallbackBox && b.paymentMethod === fallbackMethod,
      );
      if (existingFallback) {
        existingFallback.amount = roundMoney(existingFallback.amount + remainingToAllocate);
      } else {
        reversalBuckets.push({
          cashBox: fallbackBox,
          paymentMethod: fallbackMethod,
          amount: remainingToAllocate,
        });
      }
    }
  }

  // Group total refund needed per cash box and lock all affected cash boxes in sorted order
  const refundByBox = new Map<string, number>();
  for (const bucket of reversalBuckets) {
    refundByBox.set(bucket.cashBox, roundMoney((refundByBox.get(bucket.cashBox) || 0) + bucket.amount));
  }

  const sortedBoxes = [...refundByBox.keys()].sort();
  const lockedBoxes = new Map<string, { id: string; name: string; balance: number }>();

  for (const boxName of sortedBoxes) {
    const needed = refundByBox.get(boxName) || 0;
    const [cb] = await tx
      .select()
      .from(cashBoxes)
      .where(and(eq(cashBoxes.workspaceId, workspaceId), eq(cashBoxes.name, boxName)))
      .limit(1)
      .for('update');
    if (!cb) {
      throw new WorkshopFinanceHttpError(400, `خزينة الاسترداد (${boxName}) غير موجودة في النظام.`);
    }
    const available = roundMoney(cb.balance);
    if (available + 0.001 < needed) {
      throw new WorkshopFinanceHttpError(
        409,
        `رصيد الخزينة (${cb.name}) غير كافٍ لرد المدفوعات (${needed}). الرصيد المتاح: ${available}.`,
      );
    }
    lockedBoxes.set(boxName, cb);
  }

  // Execute deductions and insert reversal payment rows ("قيد عكسي")
  for (const [boxName, needed] of refundByBox.entries()) {
    const cb = lockedBoxes.get(boxName)!;
    await tx
      .update(cashBoxes)
      .set({ balance: roundMoney(cb.balance - needed) })
      .where(and(eq(cashBoxes.workspaceId, workspaceId), eq(cashBoxes.id, cb.id)));
  }

  const cairoDate = getCairoDateString();
  const cairoNow = getCairoTimestampString();
  const reversalPayments = [];

  for (const bucket of reversalBuckets) {
    const [insertedRev] = await tx
      .insert(payments)
      .values({
        workspaceId,
        id: `rev-${crypto.randomUUID().slice(0, 8)}`,
        invoiceId: inv.id,
        amount: -roundMoney(bucket.amount),
        paymentMethod: bucket.paymentMethod,
        paymentDate: cairoDate,
        cashBox: bucket.cashBox,
        receivedBy: `قيد عكسي (إلغاء فاتورة) - ${cancelledBy}`,
      })
      .returning();
    if (insertedRev) {
      reversalPayments.push(insertedRev);
    }
  }

  const [updatedInv] = await tx
    .update(invoices)
    .set({
      status: 'cancelled',
      paidAmount: 0,
      remainingAmount: 0,
      cancelledAt: cairoNow,
      cancelledBy,
      cancellationReason: trimmedReason,
    })
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, inv.id)))
    .returning();

  await tx
    .update(workOrders)
    .set({ invoiceId: null })
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.invoiceId, inv.id)));

  return {
    updatedInv,
    reversalPayments,
    refundedTotal: totalToRefund,
  };
}

/**
 * 5a. Prevents deleting a customer who has any linked work orders or invoices
 * (directly or via any of their vehicles).
 */
export async function deleteCustomerInTx(
  tx: DbTransaction,
  workspaceId: number,
  customerId: string,
) {
  const [cust] = await tx
    .select()
    .from(customers)
    .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, customerId)))
    .limit(1)
    .for('update');

  if (!cust) {
    throw new WorkshopFinanceHttpError(404, 'العميل غير موجود.');
  }

  const [linkedWo] = await tx
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.customerId, customerId)))
    .limit(1);
  if (linkedWo) {
    throw new WorkshopFinanceHttpError(
      409,
      'لا يمكن حذف العميل لأنه مرتبط بكروت صيانة أو فواتير مسجلة.',
    );
  }

  const [linkedInv] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.customerName, cust.name)))
    .limit(1);
  if (linkedInv) {
    throw new WorkshopFinanceHttpError(
      409,
      'لا يمكن حذف العميل لأنه مرتبط بكروت صيانة أو فواتير مسجلة.',
    );
  }

  const customerVehicles = await tx
    .select({ id: vehicles.id, plateNumber: vehicles.plateNumber })
    .from(vehicles)
    .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.customerId, customerId)))
    .for('update');

  for (const veh of customerVehicles) {
    const [vehWo] = await tx
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.vehicleId, veh.id)))
      .limit(1);
    if (vehWo) {
      throw new WorkshopFinanceHttpError(
        409,
        'لا يمكن حذف العميل لوجود مركبة تابعة له مرتبطة بكروت صيانة أو فواتير مسجلة.',
      );
    }

    const [vehInv] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.plateNumber, veh.plateNumber)))
      .limit(1);
    if (vehInv) {
      throw new WorkshopFinanceHttpError(
        409,
        'لا يمكن حذف العميل لوجود مركبة تابعة له مرتبطة بكروت صيانة أو فواتير مسجلة.',
      );
    }
  }

  await tx
    .delete(customers)
    .where(and(eq(customers.workspaceId, workspaceId), eq(customers.id, customerId)));

  return cust;
}

/**
 * 5b. Prevents deleting a vehicle that has any linked work orders or invoices.
 */
export async function deleteVehicleInTx(
  tx: DbTransaction,
  workspaceId: number,
  vehicleId: string,
) {
  const [veh] = await tx
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, vehicleId)))
    .limit(1)
    .for('update');

  if (!veh) {
    throw new WorkshopFinanceHttpError(404, 'المركبة غير موجودة.');
  }

  const [linkedWo] = await tx
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.vehicleId, vehicleId)))
    .limit(1);
  if (linkedWo) {
    throw new WorkshopFinanceHttpError(
      409,
      'لا يمكن حذف المركبة لأنها مرتبطة بكروت صيانة أو فواتير مسجلة.',
    );
  }

  const [linkedInv] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.plateNumber, veh.plateNumber)))
    .limit(1);
  if (linkedInv) {
    throw new WorkshopFinanceHttpError(
      409,
      'لا يمكن حذف المركبة لأنها مرتبطة بكروت صيانة أو فواتير مسجلة.',
    );
  }

  await tx
    .delete(vehicles)
    .where(and(eq(vehicles.workspaceId, workspaceId), eq(vehicles.id, vehicleId)));

  return veh;
}
