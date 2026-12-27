import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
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
  workspaceCounters,
  workspaces,
} from './schema.ts';
import type { AppUserRole } from '../server/validation.ts';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export type WorkspaceCounterKey = 'work_order' | 'invoice' | 'purchase_order';
type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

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

/**
 * Atomically increments a per-workspace sequential counter inside an active transaction.
 * Seeds from existing records on first run so legacy workspaces continue sequentially without collisions.
 */
export async function getNextWorkspaceSequenceNumber(
  tx: DbTransaction,
  workspaceId: number,
  counterKey: WorkspaceCounterKey,
): Promise<number> {
  const lockKeyNum = counterKey === 'work_order' ? 1001 : counterKey === 'invoice' ? 1002 : 1003;

  await tx.execute(sql`SELECT pg_advisory_xact_lock(${workspaceId}, ${lockKeyNum})`);

  const [existing] = await tx
    .select({ lastValue: workspaceCounters.lastValue })
    .from(workspaceCounters)
    .where(
      and(
        eq(workspaceCounters.workspaceId, workspaceId),
        eq(workspaceCounters.counterKey, counterKey),
      ),
    )
    .limit(1);

  if (existing) {
    const [updated] = await tx
      .update(workspaceCounters)
      .set({
        lastValue: sql`${workspaceCounters.lastValue} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(workspaceCounters.workspaceId, workspaceId),
          eq(workspaceCounters.counterKey, counterKey),
        ),
      )
      .returning({ lastValue: workspaceCounters.lastValue });
    return updated.lastValue;
  }

  const existingRows =
    counterKey === 'work_order'
      ? await tx.select({ id: workOrders.id }).from(workOrders).where(eq(workOrders.workspaceId, workspaceId))
      : counterKey === 'invoice'
        ? await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.workspaceId, workspaceId))
        : await tx
            .select({ id: purchaseOrders.id })
            .from(purchaseOrders)
            .where(eq(purchaseOrders.workspaceId, workspaceId));

  let maxParsed = 0;
  const pattern = counterKey === 'purchase_order' ? /(\d+)$/ : /(\d+)(?:-[0-9A-Za-z]{2})?$/;
  for (const row of existingRows) {
    const match = row.id.match(pattern);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1_000_000_000 && parsed > maxParsed) {
        maxParsed = parsed;
      }
    }
  }

  const seedBase = Math.max(existingRows.length, maxParsed);
  const nextValue = seedBase + 1;

  await tx.insert(workspaceCounters).values({
    workspaceId,
    counterKey,
    lastValue: nextValue,
    updatedAt: new Date(),
  });

  return nextValue;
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

const BOOTSTRAP_PAGE_LIMIT = 50;

export async function getWorkspaceBootstrap(workspaceId: number, role: AppUserRole) {
  try {
    const canViewInvoices = role !== 'technician';
    const canViewTreasury = role === 'owner' || role === 'accountant';
    const canViewSecurityLogs = role === 'owner';

    const [
      settingsRows,
      customerRows,
      vehicleRows,
      partRows,
      supplierRows,
      poRows,
      woRows,
      invoiceRows,
      invoiceCountRows,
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
      logCountRows,
      securityAlertCountRows,
    ] = await Promise.all([
      db.select().from(workshopSettings).where(eq(workshopSettings.workspaceId, workspaceId)).limit(1),
      db.select().from(customers).where(eq(customers.workspaceId, workspaceId)),
      db.select().from(vehicles).where(eq(vehicles.workspaceId, workspaceId)),
      db.select().from(parts).where(eq(parts.workspaceId, workspaceId)),
      db.select().from(suppliers).where(eq(suppliers.workspaceId, workspaceId)),
      db.select().from(purchaseOrders).where(eq(purchaseOrders.workspaceId, workspaceId)),
      db
        .select()
        .from(workOrders)
        .where(eq(workOrders.workspaceId, workspaceId))
        .orderBy(desc(workOrders.createdAt)),
      canViewInvoices
        ? db
            .select()
            .from(invoices)
            .where(eq(invoices.workspaceId, workspaceId))
            .orderBy(desc(invoices.createdAt), desc(invoices.id))
            .limit(BOOTSTRAP_PAGE_LIMIT)
        : Promise.resolve([]),
      canViewInvoices
        ? db.select({ total: count() }).from(invoices).where(eq(invoices.workspaceId, workspaceId))
        : Promise.resolve([{ total: 0 }]),
      canViewInvoices
        ? db
            .select()
            .from(payments)
            .where(eq(payments.workspaceId, workspaceId))
            .orderBy(desc(payments.createdAt))
        : Promise.resolve([]),
      canViewTreasury
        ? db
            .select()
            .from(expenses)
            .where(eq(expenses.workspaceId, workspaceId))
            .orderBy(desc(expenses.createdAt))
        : Promise.resolve([]),
      canViewTreasury
        ? db.select().from(cashBoxes).where(eq(cashBoxes.workspaceId, workspaceId))
        : Promise.resolve([]),
      canViewTreasury
        ? db
            .select()
            .from(cashBoxTransfers)
            .where(eq(cashBoxTransfers.workspaceId, workspaceId))
            .orderBy(desc(cashBoxTransfers.createdAt))
        : Promise.resolve([]),
      canViewTreasury
        ? db
            .select()
            .from(shiftClosures)
            .where(eq(shiftClosures.workspaceId, workspaceId))
            .orderBy(desc(shiftClosures.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(serviceBookings)
        .where(eq(serviceBookings.workspaceId, workspaceId))
        .orderBy(desc(serviceBookings.createdAt)),
      canViewTreasury
        ? db
            .select()
            .from(supplierPayments)
            .where(eq(supplierPayments.workspaceId, workspaceId))
            .orderBy(desc(supplierPayments.createdAt))
        : Promise.resolve([]),
      canViewInvoices
        ? db
            .select()
            .from(invoiceReturns)
            .where(eq(invoiceReturns.workspaceId, workspaceId))
            .orderBy(desc(invoiceReturns.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.workspaceId, workspaceId))
        .orderBy(desc(notifications.createdAt))
        .limit(50),
      db.select().from(staffMembers).where(eq(staffMembers.workspaceId, workspaceId)),
      canViewSecurityLogs
        ? db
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
            .where(eq(activityLogs.workspaceId, workspaceId))
            .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
            .limit(BOOTSTRAP_PAGE_LIMIT)
        : Promise.resolve([]),
      canViewSecurityLogs
        ? db.select({ total: count() }).from(activityLogs).where(eq(activityLogs.workspaceId, workspaceId))
        : Promise.resolve([{ total: 0 }]),
      canViewSecurityLogs
        ? db
            .select({ total: count() })
            .from(activityLogs)
            .where(
              and(
                eq(activityLogs.workspaceId, workspaceId),
                inArray(activityLogs.severity, ['warning', 'critical']),
              ),
            )
        : Promise.resolve([{ total: 0 }]),
    ]);

    const invoicesTotal = Number(invoiceCountRows[0]?.total ?? 0);
    const logsTotal = Number(logCountRows[0]?.total ?? 0);
    const securityAlertCount = Number(securityAlertCountRows[0]?.total ?? 0);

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
        cancelledAt: inv.cancelledAt ?? undefined,
        cancelledBy: inv.cancelledBy ?? undefined,
        cancellationReason: inv.cancellationReason ?? undefined,
      })),
      invoicesPagination: {
        page: 1,
        limit: BOOTSTRAP_PAGE_LIMIT,
        total: invoicesTotal,
        totalPages: Math.max(1, Math.ceil(invoicesTotal / BOOTSTRAP_PAGE_LIMIT)),
      } satisfies PaginationMeta,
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
        estimatedCost: role === 'technician' ? 0 : b.estimatedCost,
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
      activityLogsPagination: {
        page: 1,
        limit: BOOTSTRAP_PAGE_LIMIT,
        total: logsTotal,
        totalPages: Math.max(1, Math.ceil(logsTotal / BOOTSTRAP_PAGE_LIMIT)),
      } satisfies PaginationMeta,
      securityAlertCount,
    };
  } catch (error) {
    console.error('Failed to load workspace bootstrap:', error);
    throw new Error('تعذّر تحميل بيانات الورشة من قاعدة البيانات.', { cause: error });
  }
}

export async function getPaginatedInvoices(
  workspaceId: number,
  options: { page?: number; limit?: number; status?: string; q?: string },
) {
  const limit = Math.min(100, Math.max(1, options.limit ?? BOOTSTRAP_PAGE_LIMIT));
  const requestedPage = Math.max(1, options.page ?? 1);
  const conditions = [eq(invoices.workspaceId, workspaceId)];

  if (options.status === 'paid') {
    conditions.push(eq(invoices.status, 'paid'));
  } else if (options.status === 'pending') {
    conditions.push(inArray(invoices.status, ['unpaid', 'partial']));
  } else if (options.status === 'cancelled') {
    conditions.push(eq(invoices.status, 'cancelled'));
  }

  const trimmedQuery = options.q?.trim();
  if (trimmedQuery) {
    const pattern = `%${trimmedQuery}%`;
    const searchCondition = or(
      ilike(invoices.id, pattern),
      ilike(invoices.customerName, pattern),
      ilike(invoices.plateNumber, pattern),
      ilike(invoices.workOrderId, pattern),
    );
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }

  const whereClause = and(...conditions);
  const [countRow] = await db.select({ total: count() }).from(invoices).where(whereClause);
  const total = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * limit;

  const rows = await db
    .select()
    .from(invoices)
    .where(whereClause)
    .orderBy(desc(invoices.createdAt), desc(invoices.id))
    .limit(limit)
    .offset(offset);

  return {
    invoices: rows.map(({ workspaceId: _w, createdAt: _c, ...inv }) => ({
      ...inv,
      paymentMethod: inv.paymentMethod ?? undefined,
      cashBox: inv.cashBox ?? undefined,
      cancelledAt: inv.cancelledAt ?? undefined,
      cancelledBy: inv.cancelledBy ?? undefined,
      cancellationReason: inv.cancellationReason ?? undefined,
    })),
    pagination: { page, limit, total, totalPages } satisfies PaginationMeta,
  };
}

export async function getInvoiceByIdForWorkspace(workspaceId: number, id: string) {
  const [row] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, id)))
    .limit(1);
  if (!row) return null;
  const { workspaceId: _w, createdAt: _c, ...inv } = row;
  return {
    ...inv,
    paymentMethod: inv.paymentMethod ?? undefined,
    cashBox: inv.cashBox ?? undefined,
    cancelledAt: inv.cancelledAt ?? undefined,
    cancelledBy: inv.cancelledBy ?? undefined,
    cancellationReason: inv.cancellationReason ?? undefined,
  };
}

export async function getPaginatedActivityLogs(
  workspaceId: number,
  options: { page?: number; limit?: number },
) {
  const limit = Math.min(150, Math.max(1, options.limit ?? BOOTSTRAP_PAGE_LIMIT));
  const requestedPage = Math.max(1, options.page ?? 1);
  const whereClause = eq(activityLogs.workspaceId, workspaceId);

  const [[countRow], [alertRow]] = await Promise.all([
    db.select({ total: count() }).from(activityLogs).where(whereClause),
    db
      .select({ total: count() })
      .from(activityLogs)
      .where(and(whereClause, inArray(activityLogs.severity, ['warning', 'critical']))),
  ]);

  const total = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * limit;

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
    .where(whereClause)
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(limit)
    .offset(offset);

  return {
    logs: rows,
    pagination: { page, limit, total, totalPages } satisfies PaginationMeta,
    securityAlertCount: Number(alertRow?.total ?? 0),
  };
}

export async function getWorkspaceReportsData(workspaceId: number, role: AppUserRole) {
  const canViewInvoices = role !== 'technician';
  const canViewTreasury = role === 'owner' || role === 'accountant';

  const [invoiceRows, paymentRows, expenseRows, returnRows] = await Promise.all([
    canViewInvoices
      ? db
          .select()
          .from(invoices)
          .where(eq(invoices.workspaceId, workspaceId))
          .orderBy(desc(invoices.createdAt), desc(invoices.id))
      : Promise.resolve([]),
    canViewInvoices
      ? db
          .select()
          .from(payments)
          .where(eq(payments.workspaceId, workspaceId))
          .orderBy(desc(payments.createdAt))
      : Promise.resolve([]),
    canViewTreasury
      ? db
          .select()
          .from(expenses)
          .where(eq(expenses.workspaceId, workspaceId))
          .orderBy(desc(expenses.createdAt))
      : Promise.resolve([]),
    canViewInvoices
      ? db
          .select()
          .from(invoiceReturns)
          .where(eq(invoiceReturns.workspaceId, workspaceId))
          .orderBy(desc(invoiceReturns.createdAt))
      : Promise.resolve([]),
  ]);

  return {
    invoices: invoiceRows.map(({ workspaceId: _w, createdAt: _c, ...inv }) => ({
      ...inv,
      paymentMethod: inv.paymentMethod ?? undefined,
      cashBox: inv.cashBox ?? undefined,
      cancelledAt: inv.cancelledAt ?? undefined,
      cancelledBy: inv.cancelledBy ?? undefined,
      cancellationReason: inv.cancellationReason ?? undefined,
    })),
    payments: paymentRows.map(({ workspaceId: _w, createdAt: _c, ...p }) => p),
    expenses: expenseRows.map(({ workspaceId: _w, createdAt: _c, ...e }) => e),
    invoiceReturns: returnRows.map(({ workspaceId: _w, createdAt: _c, ...ir }) => ({
      ...ir,
      workOrderId: ir.workOrderId ?? undefined,
      refundCashBox: ir.refundCashBox ?? undefined,
    })),
  };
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
