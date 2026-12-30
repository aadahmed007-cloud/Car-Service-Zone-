import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  cashBoxes,
  cashBoxTransfers,
  expenses,
  payments,
  shiftClosures,
} from '../../db/schema.ts';
import { roundMoney } from '../../db/queries.ts';
import { getCairoDateString } from '../../utils/dateTime.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  cashBoxTransferCreateSchema,
  expenseCreateSchema,
  shiftClosureCreateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import { WorkshopFinanceHttpError, createExpenseInTx } from '../workshopFinance.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const expensesCashBoxRouter = Router();

// ---- EXPENSES ----
expensesCashBoxRouter.post('/expenses', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(expenseCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newExp = await db.transaction(async (tx) => {
      return createExpenseInTx(tx, user.workspaceId, user.displayName, input);
    });
    const { workspaceId: _w, ...out } = newExp;
    res.status(201).json({ expense: out });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeHttpError(err) });
  }
});

expensesCashBoxRouter.delete('/expenses/:id', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
expensesCashBoxRouter.post('/cash-boxes/transfer', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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
          transferDate: input.transferDate || getCairoDateString(),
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

expensesCashBoxRouter.post('/cash-boxes/shift-close', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
  const input = parseBody(shiftClosureCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  const shiftDate = input.shiftDate || getCairoDateString();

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
