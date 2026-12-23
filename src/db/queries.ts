import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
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
  users,
  vehicles,
  workOrders,
  workshopSettings,
  workspaces,
} from './schema.ts';
import type { AppUserRole } from '../server/validation.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  workspaceId: number;
  email: string;
  username?: string;
  displayName: string;
  role: AppUserRole;
  isActive: boolean;
}

export function recalculateStockStatus(
  qty: number,
  reorder: number,
): 'in_stock' | 'low_stock' | 'out_of_stock' {
  if (qty <= 0) return 'out_of_stock';
  if (qty <= reorder) return 'low_stock';
  return 'in_stock';
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function findAuthenticatedUserByUid(uid: string): Promise<AuthenticatedUser | null> {
  const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    id: row.id,
    uid: row.uid,
    workspaceId: row.workspaceId,
    email: row.email,
    username: row.username ?? undefined,
    displayName: row.displayName,
    role: row.role as AppUserRole,
    isActive: row.isActive,
  };
}

/**
 * Atomic upsert syncing Firebase UID to a PostgreSQL user & isolated workspace.
 * First time an authorized Google account signs in, it gets its own private workshop workspace
 * with role = 'owner', default settings, and empty cash boxes.
 */
export async function getOrCreateAuthenticatedUser(
  uid: string,
  email: string,
  displayName: string,
): Promise<AuthenticatedUser> {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email,
          lastLoginAt: new Date(),
        })
        .where(eq(users.uid, uid))
        .returning();
      const row = updated[0];
      return {
        id: row.id,
        uid: row.uid,
        workspaceId: row.workspaceId,
        email: row.email,
        username: row.username ?? undefined,
        displayName: row.displayName,
        role: row.role as AppUserRole,
        isActive: row.isActive,
      };
    }

    return await db.transaction(async (tx) => {
      const [ws] = await tx
        .insert(workspaces)
        .values({ name: 'Car Service Zone' })
        .returning();

      const [inserted] = await tx
        .insert(users)
        .values({
          uid,
          workspaceId: ws.id,
          email,
          displayName,
          role: 'owner',
          isActive: true,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email, lastLoginAt: new Date() },
        })
        .returning();

      // If another concurrent request won the insert race, reuse that user's workspace cleanly
      if (inserted.workspaceId !== ws.id) {
        await tx.delete(workspaces).where(eq(workspaces.id, ws.id));
      } else {
        await tx.insert(workshopSettings).values({
          workspaceId: ws.id,
          name: 'Car Service Zone',
          tagline: 'مركز صيانة سيارات معتمد',
          phone: '',
          email,
          address: '',
          vatNumber: '',
          vatPercentage: 14,
          currency: 'ج.م',
          invoicePrefix: 'INV-2026-',
          workOrderPrefix: 'JC-2026-',
          footerNote: 'شكراً لتعاملكم معنا',
          logoUrl: '/assets/images/car_service_zone_logo_1784844176778.jpg',
        });

        await tx.insert(cashBoxes).values([
          { workspaceId: ws.id, id: 'cb-1', name: 'الخزينة الرئيسية', balance: 0 },
          { workspaceId: ws.id, id: 'cb-2', name: 'الحساب البنكي / شبكة', balance: 0 },
        ]);

        await tx.insert(staffMembers).values({
          workspaceId: ws.id,
          id: 'usr-owner',
          name: displayName,
          username: email ? email.split('@')[0] : 'owner',
          role: 'owner',
          phone: '',
          isActive: true,
        });
      }

      return {
        id: inserted.id,
        uid: inserted.uid,
        workspaceId: inserted.workspaceId,
        email: inserted.email,
        username: inserted.username ?? undefined,
        displayName: inserted.displayName,
        role: inserted.role as AppUserRole,
        isActive: inserted.isActive,
      };
    });
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('تعذّر التحقق من بيانات الحساب حالياً.', { cause: error });
  }
}

export async function getWorkspaceBootstrap(workspaceId: number, includeSecurityLogs: boolean) {
  try {
    const [
      settingsRows,
      customerRows,
      vehicleRows,
      partRows,
      supplierRows,
      poRows,
      woRows,
      invoiceRows,
      paymentRows,
      expenseRows,
      cashBoxRows,
      transferRows,
      shiftRows,
      bookingRows,
      supplierPaymentRows,
      invoiceReturnRows,
      notifRows,
      staffRows,
      logRows,
    ] = await Promise.all([
      db.select().from(workshopSettings).where(eq(workshopSettings.workspaceId, workspaceId)).limit(1),
      db.select().from(customers).where(eq(customers.workspaceId, workspaceId)),
      db.select().from(vehicles).where(eq(vehicles.workspaceId, workspaceId)),
      db.select().from(parts).where(eq(parts.workspaceId, workspaceId)),
      db.select().from(suppliers).where(eq(suppliers.workspaceId, workspaceId)),
      db.select().from(purchaseOrders).where(eq(purchaseOrders.workspaceId, workspaceId)),
      db.select().from(workOrders).where(eq(workOrders.workspaceId, workspaceId)).orderBy(desc(workOrders.createdAt)),
      db.select().from(invoices).where(eq(invoices.workspaceId, workspaceId)).orderBy(desc(invoices.createdAt)),
      db.select().from(payments).where(eq(payments.workspaceId, workspaceId)).orderBy(desc(payments.createdAt)),
      db.select().from(expenses).where(eq(expenses.workspaceId, workspaceId)).orderBy(desc(expenses.createdAt)),
      db.select().from(cashBoxes).where(eq(cashBoxes.workspaceId, workspaceId)),
      db.select().from(cashBoxTransfers).where(eq(cashBoxTransfers.workspaceId, workspaceId)).orderBy(desc(cashBoxTransfers.createdAt)),
      db.select().from(shiftClosures).where(eq(shiftClosures.workspaceId, workspaceId)).orderBy(desc(shiftClosures.createdAt)),
      db.select().from(serviceBookings).where(eq(serviceBookings.workspaceId, workspaceId)).orderBy(desc(serviceBookings.createdAt)),
      db.select().from(supplierPayments).where(eq(supplierPayments.workspaceId, workspaceId)).orderBy(desc(supplierPayments.createdAt)),
      db.select().from(invoiceReturns).where(eq(invoiceReturns.workspaceId, workspaceId)).orderBy(desc(invoiceReturns.createdAt)),
      db.select().from(notifications).where(eq(notifications.workspaceId, workspaceId)).orderBy(desc(notifications.createdAt)).limit(50),
      db.select().from(staffMembers).where(eq(staffMembers.workspaceId, workspaceId)),
      includeSecurityLogs
        ? db
            .select({
              id: activityLogs.id,
              userName: activityLogs.userName,
              action: activityLogs.action,
              details: activityLogs.details,
              severity: activityLogs.severity,
              timestamp: activityLogs.timestamp,
            })
            .from(activityLogs)
            .where(eq(activityLogs.workspaceId, workspaceId))
            .orderBy(desc(activityLogs.createdAt))
            .limit(100)
        : Promise.resolve([]),
    ]);

    const rawSettings = settingsRows[0];
    return {
      settings: rawSettings
        ? {
            name: rawSettings.name,
            tagline: rawSettings.tagline,
            phone: rawSettings.phone,
            email: rawSettings.email,
            address: rawSettings.address,
            vatNumber: rawSettings.vatNumber,
            vatPercentage: rawSettings.vatPercentage,
            currency: rawSettings.currency,
            invoicePrefix: rawSettings.invoicePrefix,
            workOrderPrefix: rawSettings.workOrderPrefix,
            footerNote: rawSettings.footerNote,
            logoUrl: rawSettings.logoUrl || '',
          }
        : {
            name: 'Car Service Zone',
            tagline: 'مركز صيانة سيارات معتمد',
            phone: '',
            email: '',
            address: '',
            vatNumber: '',
            vatPercentage: 14,
            currency: 'ج.م',
            invoicePrefix: 'INV-2026-',
            workOrderPrefix: 'JC-2026-',
            footerNote: 'شكراً لتعاملكم معنا',
            logoUrl: '',
          },
      customers: customerRows.map(({ workspaceId: _w, ...c }) => ({
        ...c,
        email: c.email ?? undefined,
        address: c.address ?? undefined,
        notes: c.notes ?? undefined,
      })),
      vehicles: vehicleRows.map(({ workspaceId: _w, ...v }) => v),
      parts: partRows.map(({ workspaceId: _w, ...p }) => ({
        ...p,
        supplierId: p.supplierId ?? undefined,
        supplierName: p.supplierName ?? undefined,
      })),
      suppliers: supplierRows.map(({ workspaceId: _w, ...s }) => ({
        ...s,
        email: s.email ?? undefined,
        address: s.address ?? undefined,
      })),
      purchaseOrders: poRows.map(({ workspaceId: _w, ...po }) => ({
        ...po,
        receivedDate: po.receivedDate ?? undefined,
      })),
      workOrders: woRows.map(({ workspaceId: _w, createdAt: _c, ...w }) => ({
        ...w,
        inspectionNotes: w.inspectionNotes ?? undefined,
        estimatedCompletionDate: w.estimatedCompletionDate ?? undefined,
        completionDate: w.completionDate ?? undefined,
        invoiceId: w.invoiceId ?? undefined,
      })),
      invoices: invoiceRows.map(({ workspaceId: _w, createdAt: _c, ...inv }) => ({
        ...inv,
        paymentMethod: inv.paymentMethod ?? undefined,
        cashBox: inv.cashBox ?? undefined,
      })),
      payments: paymentRows.map(({ workspaceId: _w, createdAt: _c, ...p }) => p),
      expenses: expenseRows.map(({ workspaceId: _w, createdAt: _c, ...e }) => e),
      cashBoxes: cashBoxRows.map(({ workspaceId: _w, ...cb }) => cb),
      cashBoxTransfers: transferRows.map(({ workspaceId: _w, createdAt: _c, ...t }) => ({
        ...t,
        notes: t.notes ?? undefined,
      })),
      shiftClosures: shiftRows.map(({ workspaceId: _w, createdAt: _c, ...s }) => ({
        ...s,
        notes: s.notes ?? undefined,
      })),
      serviceBookings: bookingRows.map(({ workspaceId: _w, createdAt: _c, ...b }) => ({
        ...b,
        scheduledTime: b.scheduledTime ?? undefined,
        notes: b.notes ?? undefined,
        workOrderId: b.workOrderId ?? undefined,
      })),
      supplierPayments: supplierPaymentRows.map(({ workspaceId: _w, createdAt: _c, ...sp }) => ({
        ...sp,
        purchaseOrderId: sp.purchaseOrderId ?? undefined,
        notes: sp.notes ?? undefined,
      })),
      invoiceReturns: invoiceReturnRows.map(({ workspaceId: _w, createdAt: _c, ...ir }) => ({
        ...ir,
        workOrderId: ir.workOrderId ?? undefined,
        refundCashBox: ir.refundCashBox ?? undefined,
      })),
      notifications: notifRows.map(({ workspaceId: _w, createdAt: _c, ...n }) => n),
      users: staffRows.map(({ workspaceId: _w, createdAt: _c, ...u }) => ({
        ...u,
        avatar: u.avatar ?? undefined,
      })),
      activityLogs: logRows,
    };
  } catch (error) {
    console.error('Failed to load workspace bootstrap:', error);
    throw new Error('تعذّر تحميل بيانات الورشة من قاعدة البيانات.', { cause: error });
  }
}

export async function isWorkOrderFinanciallyLocked(
  workspaceId: number,
  workOrderId: string,
): Promise<boolean> {
  const [wo] = await db
    .select({ invoiceId: workOrders.invoiceId })
    .from(workOrders)
    .where(and(eq(workOrders.workspaceId, workspaceId), eq(workOrders.id, workOrderId)))
    .limit(1);
  if (!wo) return false;

  const linkedByWo = await db
    .select({ status: invoices.status })
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.workOrderId, workOrderId)));
  if (linkedByWo.some((inv) => inv.status === 'paid')) return true;

  if (wo.invoiceId) {
    const [inv] = await db
      .select({ status: invoices.status })
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, wo.invoiceId)))
      .limit(1);
    return inv?.status === 'paid';
  }
  return false;
}
