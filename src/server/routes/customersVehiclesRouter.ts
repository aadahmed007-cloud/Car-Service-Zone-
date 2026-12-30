import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { customers, invoices, vehicles, workOrders } from '../../db/schema.ts';
import { getCairoDateString } from '../../utils/dateTime.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  customerCreateSchema,
  customerUpdateSchema,
  vehicleCreateSchema,
  vehicleUpdateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import {
  WorkshopFinanceHttpError,
  deleteCustomerInTx,
  deleteVehicleInTx,
} from '../workshopFinance.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const customersVehiclesRouter = Router();

// ---- CUSTOMERS ----
customersVehiclesRouter.post('/customers', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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
      createdAt: getCairoDateString(),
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

customersVehiclesRouter.put('/customers/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

customersVehiclesRouter.delete('/customers/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db.transaction((tx) =>
      deleteCustomerInTx(tx, user.workspaceId, id),
    );
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف عميل',
      details: `حذف العميل: ${deleted.name}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- VEHICLES ----
customersVehiclesRouter.post('/vehicles', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

customersVehiclesRouter.put('/vehicles/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

customersVehiclesRouter.delete('/vehicles/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db.transaction((tx) =>
      deleteVehicleInTx(tx, user.workspaceId, id),
    );
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف مركبة',
      details: `حذف المركبة: ${deleted.make} ${deleted.model} (${deleted.plateNumber})`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof WorkshopFinanceHttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});
