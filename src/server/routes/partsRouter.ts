import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { parts } from '../../db/schema.ts';
import { recalculateStockStatus, roundMoney } from '../../db/queries.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  partCreateSchema,
  partUpdateSchema,
  stockAdjustSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const partsRouter = Router();

// ---- PARTS / INVENTORY ----
partsRouter.post('/parts', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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

partsRouter.put('/parts/:id', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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

partsRouter.post('/parts/:id/adjust', requireRole('owner', 'accountant'), async (req: AuthRequest, res) => {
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

partsRouter.delete('/parts/:id', requireRole('owner'), async (req: AuthRequest, res) => {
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
