import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  customers,
  serviceBookings,
  vehicles,
  workOrders,
  workshopSettings,
} from '../../db/schema.ts';
import { getNextWorkspaceSequenceNumber, roundMoney } from '../../db/queries.ts';
import { getCairoDateString } from '../../utils/dateTime.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  serviceBookingCreateSchema,
  serviceBookingUpdateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const bookingsRouter = Router();

// ---- SERVICE BOOKINGS & QUOTES ----
bookingsRouter.post('/bookings', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

bookingsRouter.put('/bookings/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

bookingsRouter.post('/bookings/:id/convert', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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

      const woSeq = await getNextWorkspaceSequenceNumber(tx, user.workspaceId, 'work_order');
      const newWoId = `${prefix}${String(woSeq).padStart(3, '0')}`;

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
        checkInDate: getCairoDateString(),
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

bookingsRouter.delete('/bookings/:id', requireRole('owner', 'receptionist', 'accountant'), async (req: AuthRequest, res) => {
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
