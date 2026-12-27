import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getTableColumns, is, SQL, Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  cashBoxes,
  customers,
  expenses,
  invoiceReturns,
  invoices,
  parts,
  payments,
  purchaseOrders,
  vehicles,
  workOrders,
  workshopSettings,
  workspaceCounters,
} from '../../src/db/schema.ts';
import { getNextWorkspaceSequenceNumber } from '../../src/db/queries.ts';
import { customerCreateSchema, supplierCreateSchema } from '../../src/server/validation.ts';
import {
  cancelInvoiceInTx,
  createExpenseInTx,
  deleteCustomerInTx,
  deleteInvoiceInTx,
  deleteVehicleInTx,
  deleteWorkOrderInTx,
  syncWorkOrderInvoiceInTx,
  WorkshopFinanceHttpError,
  type DbTransaction,
} from '../../src/server/workshopFinance.ts';

type Row = Record<string, unknown>;

interface MemoryStore {
  cash_boxes: Row[];
  customers: Row[];
  expenses: Row[];
  workshop_settings: Row[];
  parts: Row[];
  vehicles: Row[];
  work_orders: Row[];
  invoices: Row[];
  payments: Row[];
  invoice_returns: Row[];
  purchase_orders: Row[];
  workspace_counters: Row[];
}

const TABLES: Array<{ name: keyof MemoryStore; schema: Table }> = [
  { name: 'cash_boxes', schema: cashBoxes },
  { name: 'customers', schema: customers },
  { name: 'expenses', schema: expenses },
  { name: 'workshop_settings', schema: workshopSettings },
  { name: 'parts', schema: parts },
  { name: 'vehicles', schema: vehicles },
  { name: 'work_orders', schema: workOrders },
  { name: 'invoices', schema: invoices },
  { name: 'payments', schema: payments },
  { name: 'invoice_returns', schema: invoiceReturns },
  { name: 'purchase_orders', schema: purchaseOrders },
  { name: 'workspace_counters', schema: workspaceCounters },
];

const dialect = new PgDialect();

function resolveTableMeta(table: unknown): {
  storeKey: keyof MemoryStore;
  dbColToJsKey: Map<string, string>;
} {
  for (const entry of TABLES) {
    if (entry.schema === table) {
      const cols = getTableColumns(entry.schema);
      const dbColToJsKey = new Map<string, string>();
      for (const [jsKey, col] of Object.entries(cols)) {
        dbColToJsKey.set(col.name, jsKey);
      }
      return { storeKey: entry.name, dbColToJsKey };
    }
  }
  throw new Error(`Unsupported table in test harness: ${String(table)}`);
}

function matchesWhere(
  row: Row,
  whereExpr: unknown,
  dbColToJsKey: Map<string, string>,
): boolean {
  if (!whereExpr) return true;
  const query = dialect.sqlToQuery(whereExpr as SQL);
  const clauses = query.sql
    .replace(/^\(+|\)+$/g, '')
    .split(/\s+and\s+/i)
    .map((c) => c.trim().replace(/^\(+|\)+$/g, ''));

  for (const clause of clauses) {
    const m = clause.match(/(?:"[^"]+"\.)?"([^"]+)"\s*=\s*\$(\d+)/);
    if (!m) {
      throw new Error(`Unsupported WHERE clause in test harness: ${clause} (full: ${query.sql})`);
    }
    const dbCol = m[1];
    const paramIdx = Number.parseInt(m[2], 10) - 1;
    const expected = query.params[paramIdx];
    const jsKey = dbColToJsKey.get(dbCol) ?? dbCol;
    if (row[jsKey] !== expected) {
      return false;
    }
  }
  return true;
}

function projectRow(row: Row, selection?: Record<string, unknown>): Row {
  if (!selection) return structuredClone(row);
  const out: Row = {};
  for (const [outKey, col] of Object.entries(selection)) {
    const colObj = col as { name?: string; table?: Table };
    if (colObj?.table) {
      const meta = resolveTableMeta(colObj.table);
      const jsKey = colObj.name ? meta.dbColToJsKey.get(colObj.name) ?? colObj.name : outKey;
      out[outKey] = structuredClone(row[jsKey]);
    } else {
      out[outKey] = structuredClone(row[outKey]);
    }
  }
  return out;
}

function createInMemoryTx(store: MemoryStore): DbTransaction {
  const tx = {
    async execute(_sqlExpr: unknown) {
      return { rows: [] };
    },
    select(selection?: Record<string, unknown>) {
      return {
        from(table: unknown) {
          const meta = resolveTableMeta(table);
          let whereExpr: unknown = undefined;
          let limitCount: number | undefined = undefined;

          const runSelect = () => {
            const matched = store[meta.storeKey].filter((row) =>
              matchesWhere(row, whereExpr, meta.dbColToJsKey),
            );
            const sliced = typeof limitCount === 'number' ? matched.slice(0, limitCount) : matched;
            return sliced.map((row) => projectRow(row, selection));
          };

          const builder: Record<string, unknown> = {
            where(expr: unknown) {
              whereExpr = expr;
              return builder;
            },
            limit(n: number) {
              limitCount = n;
              return builder;
            },
            for(_mode: string) {
              return builder;
            },
            then(onFulfilled: (v: Row[]) => unknown, onRejected?: (e: unknown) => unknown) {
              return Promise.resolve(runSelect()).then(onFulfilled, onRejected);
            },
          };
          return builder;
        },
      };
    },
    insert(table: unknown) {
      const meta = resolveTableMeta(table);
      return {
        values(payload: Row | Row[]) {
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted = items.map((item) => {
            const copy = structuredClone(item);
            store[meta.storeKey].push(copy);
            return copy;
          });
          return {
            returning() {
              return Promise.resolve(inserted.map((r) => structuredClone(r)));
            },
            then(onFulfilled: (v: Row[]) => unknown, onRejected?: (e: unknown) => unknown) {
              return Promise.resolve(inserted).then(onFulfilled, onRejected);
            },
          };
        },
      };
    },
    update(table: unknown) {
      const meta = resolveTableMeta(table);
      return {
        set(updates: Row) {
          let whereExpr: unknown = undefined;
          const runUpdate = () => {
            const updatedRows: Row[] = [];
            for (const row of store[meta.storeKey]) {
              if (!matchesWhere(row, whereExpr, meta.dbColToJsKey)) continue;
              for (const [key, val] of Object.entries(updates)) {
                if (is(val, SQL)) {
                  const q = dialect.sqlToQuery(val);
                  if (q.sql.includes('+ 1')) {
                    row[key] = Number(row[key] ?? 0) + 1;
                  } else {
                    throw new Error(`Unsupported SQL expression in update.set: ${q.sql}`);
                  }
                } else {
                  row[key] = structuredClone(val);
                }
              }
              updatedRows.push(structuredClone(row));
            }
            return updatedRows;
          };

          const builder: Record<string, unknown> = {
            where(expr: unknown) {
              whereExpr = expr;
              return builder;
            },
            returning() {
              return Promise.resolve(runUpdate());
            },
            then(onFulfilled: (v: Row[]) => unknown, onRejected?: (e: unknown) => unknown) {
              return Promise.resolve(runUpdate()).then(onFulfilled, onRejected);
            },
          };
          return builder;
        },
      };
    },
    delete(table: unknown) {
      const meta = resolveTableMeta(table);
      return {
        where(expr: unknown) {
          const remaining: Row[] = [];
          let deletedCount = 0;
          for (const row of store[meta.storeKey]) {
            if (matchesWhere(row, expr, meta.dbColToJsKey)) {
              deletedCount += 1;
            } else {
              remaining.push(row);
            }
          }
          store[meta.storeKey] = remaining;
          return Promise.resolve({ rowCount: deletedCount });
        },
      };
    },
  };
  return tx as unknown as DbTransaction;
}

function createBaseStore(): MemoryStore {
  return {
    cash_boxes: [
      { workspaceId: 1, id: 'cb-main', name: 'الخزينة الرئيسية', balance: 500 },
      { workspaceId: 1, id: 'cb-bank', name: 'حساب البنك', balance: 2000 },
    ],
    customers: [],
    expenses: [],
    workshop_settings: [{ workspaceId: 1, vatPercentage: 14 }],
    parts: [
      {
        workspaceId: 1,
        id: 'part-1',
        sku: 'SKU-1',
        name: 'فلتر زيت',
        category: 'فلاتر',
        quantityInStock: 10,
        reorderLevel: 2,
        purchasePrice: 100,
        salePrice: 200,
        status: 'in_stock',
      },
      {
        workspaceId: 1,
        id: 'part-2',
        sku: 'SKU-2',
        name: 'تيل فرامل',
        category: 'فرامل',
        quantityInStock: 5,
        reorderLevel: 2,
        purchasePrice: 300,
        salePrice: 500,
        status: 'in_stock',
      },
    ],
    vehicles: [],
    work_orders: [],
    invoices: [],
    payments: [],
    invoice_returns: [],
    purchase_orders: [],
    workspace_counters: [],
  };
}

async function runTests() {
  const results: string[] = [];

  // Test 1A: Expense overdraft rejection & valid deduction
  {
    const store = createBaseStore();
    const tx = createInMemoryTx(store);

    await assert.rejects(
      () =>
        createExpenseInTx(tx, 1, 'مالك الورشة', {
          category: 'نثريات',
          amount: 500.01,
          description: 'مصروف أكبر من الرصيد',
          cashBox: 'الخزينة الرئيسية',
        }),
      (err: unknown) =>
        err instanceof WorkshopFinanceHttpError && err.statusCode === 409 && err.message.includes('غير كافٍ'),
    );
    assert.equal(store.expenses.length, 0, 'Overdraft expense must not be inserted');
    assert.equal(store.cash_boxes[0].balance, 500, 'Cash box balance must stay unchanged on overdraft');

    const created = await createExpenseInTx(tx, 1, 'مالك الورشة', {
      category: 'نثريات',
      amount: 150,
      description: 'مستلزمات ورشة',
      cashBox: 'الخزينة الرئيسية',
    });
    assert.equal(created.amount, 150);
    assert.equal(store.expenses.length, 1);
    assert.equal(store.cash_boxes[0].balance, 350);
    results.push('1A. Expense overdraft rejected & valid deduction exact');
  }

  // Test 1B & 4: Invoice cancellation reverses collected payments, checks cash box balance, and preserves audit fields
  {
    const store = createBaseStore();
    store.invoices.push({
      workspaceId: 1,
      id: 'INV-2026-001',
      workOrderId: 'JC-2026-001',
      customerName: 'أحمد علي',
      vehicleName: 'تويوتا كورولا',
      plateNumber: 'أ ب ج 123',
      issueDate: '2026-12-27',
      itemsSummary: [{ description: 'صيانة دورية', amount: 1000 }],
      subtotal: 1000,
      discount: 0,
      taxAmount: 140,
      totalAmount: 1140,
      paidAmount: 600,
      remainingAmount: 540,
      status: 'partial',
      paymentMethod: 'cash',
      cashBox: 'الخزينة الرئيسية',
    });
    store.work_orders.push({
      workspaceId: 1,
      id: 'JC-2026-001',
      customerId: 'c1',
      customerName: 'أحمد علي',
      vehicleId: 'v1',
      vehicleName: 'تويوتا كورولا',
      plateNumber: 'أ ب ج 123',
      technicianId: 't1',
      technicianName: 'فني 1',
      status: 'waiting_invoice',
      checkInDate: '2026-12-27',
      reportedIssues: 'فحص',
      services: [],
      parts: [],
      laborTotal: 1000,
      partsTotal: 0,
      finalCost: 1000,
      invoiceId: 'INV-2026-001',
      createdBy: 'استقبال',
    });
    store.payments.push({
      workspaceId: 1,
      id: 'pay-1',
      invoiceId: 'INV-2026-001',
      amount: 600,
      paymentMethod: 'cash',
      paymentDate: '2026-12-27',
      cashBox: 'الخزينة الرئيسية',
      receivedBy: 'محاسب',
    });

    const tx = createInMemoryTx(store);

    // Cash box only has 500 while paidAmount is 600 -> must reject cancellation cleanly
    await assert.rejects(
      () => cancelInvoiceInTx(tx, 1, 'INV-2026-001', 'مدير النظام', 'إلغاء بطلب العميل'),
      (err: unknown) =>
        err instanceof WorkshopFinanceHttpError && err.statusCode === 409 && err.message.includes('غير كافٍ'),
    );
    assert.equal(store.invoices[0].status, 'partial');
    assert.equal(store.cash_boxes[0].balance, 500);
    assert.equal(store.payments.length, 1);

    // Also hard-delete of an invoice with payments must be rejected
    await assert.rejects(
      () => deleteInvoiceInTx(tx, 1, 'INV-2026-001'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );

    // Top up cash box to 800, then cancel -> succeeds with negative reversal payment and audit metadata
    store.cash_boxes[0].balance = 800;
    const res = await cancelInvoiceInTx(tx, 1, 'INV-2026-001', 'مدير النظام', 'تغيير خطة الإصلاح');
    assert.equal(res.updatedInv.status, 'cancelled');
    assert.equal(res.updatedInv.paidAmount, 0);
    assert.equal(res.updatedInv.remainingAmount, 0);
    assert.equal(res.updatedInv.cancelledBy, 'مدير النظام');
    assert.equal(res.updatedInv.cancellationReason, 'تغيير خطة الإصلاح');
    assert.ok(typeof res.updatedInv.cancelledAt === 'string' && res.updatedInv.cancelledAt.length >= 10);
    assert.equal(store.cash_boxes[0].balance, 200);
    assert.equal(store.payments.length, 2);
    assert.equal(store.payments[1].amount, -600);
    assert.equal(store.work_orders[0].invoiceId, null);

    // Cancelled invoice cannot be cancelled twice nor deleted
    await assert.rejects(
      () => cancelInvoiceInTx(tx, 1, 'INV-2026-001', 'مدير النظام', 'تكرار'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );
    await assert.rejects(
      () => deleteInvoiceInTx(tx, 1, 'INV-2026-001'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );
    results.push('1B & 4. Invoice cancellation checks cash balance, creates reversal entry & preserves history');
  }

  // Test 2: Auto-sync linked invoice on work order edits while preserving discount, paidAmount, and returns
  {
    const store = createBaseStore();
    store.invoices.push({
      workspaceId: 1,
      id: 'INV-2026-002',
      workOrderId: 'JC-2026-002',
      customerName: 'كريم حسن',
      vehicleName: 'كيا سيراتو - س ص ع 456',
      plateNumber: 'س ص ع 456',
      issueDate: '2026-12-27',
      itemsSummary: [],
      subtotal: 900, // 1000 services + 200 part - 300 return
      discount: 100,
      taxAmount: 112, // (900 - 100) * 14% = 112
      totalAmount: 912,
      paidAmount: 700,
      remainingAmount: 212,
      status: 'partial',
    });
    store.invoice_returns.push({
      workspaceId: 1,
      id: 'CRN-1',
      invoiceId: 'INV-2026-002',
      subtotalCredit: 200,
      taxCredit: 28,
      totalCredit: 228,
      returnedParts: [{ partId: 'part-1', partName: 'فلتر زيت', quantity: 1, unitPrice: 200, totalAmount: 200 }],
      restockParts: true,
      serviceCreditAmount: 0,
      refundAmount: 0,
      reason: 'مرتجع قطعة واحدة',
    });

    const tx = createInMemoryTx(store);

    // A) Adding a 500 part increases subtotal by 500 (1000 + 200 + 500 - 200 returns = 1500)
    // Taxable = 1500 - 100 discount = 1400 -> VAT 14% = 196 -> total = 1596 -> remaining = 896
    const syncedAdd = await syncWorkOrderInvoiceInTx(tx, 1, {
      id: 'JC-2026-002',
      customerName: 'كريم حسن',
      vehicleName: 'كيا سيراتو',
      plateNumber: 'س ص ع 456',
      invoiceId: 'INV-2026-002',
      services: [{ id: 's1', serviceId: 'srv-1', serviceName: 'تغيير زيت وفحص', cost: 1000, technicianId: 't1', technicianName: 'فني', status: 'completed' }],
      parts: [
        { id: 'wp1', partId: 'part-1', partName: 'فلتر زيت', partSku: 'SKU-1', quantity: 1, unitPrice: 200, totalPrice: 200 },
        { id: 'wp2', partId: 'part-2', partName: 'تيل فرامل', partSku: 'SKU-2', quantity: 1, unitPrice: 500, totalPrice: 500 },
      ],
      laborTotal: 1000,
      partsTotal: 700,
    });
    assert.ok(syncedAdd);
    assert.equal(syncedAdd.subtotal, 1500);
    assert.equal(syncedAdd.discount, 100);
    assert.equal(syncedAdd.taxAmount, 196);
    assert.equal(syncedAdd.totalAmount, 1596);
    assert.equal(syncedAdd.paidAmount, 700);
    assert.equal(syncedAdd.remainingAmount, 896);
    assert.equal(syncedAdd.status, 'partial');

    // B) Attempting to remove part-1 (which had 1 returned qty) must be rejected cleanly
    await assert.rejects(
      () =>
        syncWorkOrderInvoiceInTx(tx, 1, {
          id: 'JC-2026-002',
          customerName: 'كريم حسن',
          vehicleName: 'كيا سيراتو',
          plateNumber: 'س ص ع 456',
          invoiceId: 'INV-2026-002',
          services: [{ id: 's1', serviceId: 'srv-1', serviceName: 'تغيير زيت وفحص', cost: 1000, technicianId: 't1', technicianName: 'فني', status: 'completed' }],
          parts: [
            { id: 'wp2', partId: 'part-2', partName: 'تيل فرامل', partSku: 'SKU-2', quantity: 1, unitPrice: 500, totalPrice: 500 },
          ],
          laborTotal: 1000,
          partsTotal: 500,
        }),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );

    // C) Attempting to drop total below paidAmount (700) must be rejected cleanly
    await assert.rejects(
      () =>
        syncWorkOrderInvoiceInTx(tx, 1, {
          id: 'JC-2026-002',
          customerName: 'كريم حسن',
          vehicleName: 'كيا سيراتو',
          plateNumber: 'س ص ع 456',
          invoiceId: 'INV-2026-002',
          services: [{ id: 's1', serviceId: 'srv-1', serviceName: 'فحص سريع', cost: 400, technicianId: 't1', technicianName: 'فني', status: 'completed' }],
          parts: [
            { id: 'wp1', partId: 'part-1', partName: 'فلتر زيت', partSku: 'SKU-1', quantity: 1, unitPrice: 200, totalPrice: 200 },
          ],
          laborTotal: 400,
          partsTotal: 200,
        }),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );

    // Invoice values in store must remain untouched by failed sync attempts
    assert.equal(store.invoices[0].totalAmount, 1596);
    results.push('2. Linked invoice auto-sync preserves discount, paidAmount, and returns & rejects under-paid edits');
  }

  // Test 3: Protect paid/partial work orders on delete; delete unpaid linked invoice atomically
  {
    const store = createBaseStore();
    store.work_orders.push(
      {
        workspaceId: 1,
        id: 'JC-PAID',
        customerId: 'c1',
        customerName: 'عميل 1',
        vehicleId: 'v1',
        vehicleName: 'سيارة 1',
        plateNumber: '111',
        technicianId: 't1',
        technicianName: 'فني',
        status: 'in_progress',
        checkInDate: '2026-12-27',
        reportedIssues: 'صيانة',
        services: [],
        parts: [],
        laborTotal: 500,
        partsTotal: 0,
        finalCost: 500,
        invoiceId: 'INV-PARTIAL',
        createdBy: 'استقبال',
      },
      {
        workspaceId: 1,
        id: 'JC-UNPAID',
        customerId: 'c2',
        customerName: 'عميل 2',
        vehicleId: 'v2',
        vehicleName: 'سيارة 2',
        plateNumber: '222',
        technicianId: 't1',
        technicianName: 'فني',
        status: 'waiting_invoice',
        checkInDate: '2026-12-27',
        reportedIssues: 'صيانة',
        services: [],
        parts: [{ id: 'wp-u1', partId: 'part-1', partName: 'فلتر زيت', partSku: 'SKU-1', quantity: 2, unitPrice: 200, totalPrice: 400 }],
        laborTotal: 300,
        partsTotal: 400,
        finalCost: 700,
        invoiceId: 'INV-UNPAID',
        createdBy: 'استقبال',
      },
    );
    store.invoices.push(
      {
        workspaceId: 1,
        id: 'INV-PARTIAL',
        workOrderId: 'JC-PAID',
        subtotal: 500,
        discount: 0,
        taxAmount: 70,
        totalAmount: 570,
        paidAmount: 100, // partial payment!
        remainingAmount: 470,
        status: 'partial',
      },
      {
        workspaceId: 1,
        id: 'INV-UNPAID',
        workOrderId: 'JC-UNPAID',
        subtotal: 700,
        discount: 0,
        taxAmount: 98,
        totalAmount: 798,
        paidAmount: 0,
        remainingAmount: 798,
        status: 'unpaid',
      },
    );

    const tx = createInMemoryTx(store);

    // Partial payment blocks deletion of JC-PAID
    await assert.rejects(
      () => deleteWorkOrderInTx(tx, 1, 'JC-PAID'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );
    assert.equal(store.work_orders.length, 2);
    assert.equal(store.invoices.length, 2);

    // Deleting JC-UNPAID deletes orphan INV-UNPAID atomically AND restores part-1 stock (10 -> 12)
    await deleteWorkOrderInTx(tx, 1, 'JC-UNPAID');
    assert.equal(store.work_orders.length, 1);
    assert.equal(store.work_orders[0].id, 'JC-PAID');
    assert.equal(store.invoices.length, 1);
    assert.equal(store.invoices[0].id, 'INV-PARTIAL');
    assert.equal(store.parts[0].quantityInStock, 12);
    results.push('3. Partial/paid work order delete blocked; clean unpaid invoice deleted atomically with stock restore');
  }

  // Test 5: Sequential invoice counter continues monotonically (never repeats deleted IDs, no legacy +89 jump)
  {
    const store = createBaseStore();
    store.invoices.push(
      { workspaceId: 1, id: 'INV-2026-004', status: 'unpaid' },
      { workspaceId: 1, id: 'INV-2026-009', status: 'paid' },
    );
    const tx = createInMemoryTx(store);

    const seq1 = await getNextWorkspaceSequenceNumber(tx, 1, 'invoice');
    assert.equal(seq1, 10, 'First seeded invoice counter must advance cleanly after max existing sequence (9 -> 10)');
    const seq2 = await getNextWorkspaceSequenceNumber(tx, 1, 'invoice');
    assert.equal(seq2, 11);

    // Even if invoice #10 is deleted, next sequence must be 12 (never repeating 10)
    store.invoices = store.invoices.filter((i) => i.id !== 'INV-2026-004');
    const seq3 = await getNextWorkspaceSequenceNumber(tx, 1, 'invoice');
    assert.equal(seq3, 12);

    // Check migration 0003 & Drizzle journal integrity
    const journalRaw = fs.readFileSync(path.resolve('drizzle/meta/_journal.json'), 'utf8');
    const journal = JSON.parse(journalRaw) as { entries: Array<{ idx: number; tag: string }> };
    assert.ok(journal.entries.some((e) => e.idx === 3 && e.tag === '0003_invoice_cancellation_and_counter_backfill'));
    const migrationSql = fs.readFileSync(
      path.resolve('drizzle/0003_invoice_cancellation_and_counter_backfill.sql'),
      'utf8',
    );
    assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS "cancelled_at"/);
    assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS "cancelled_by"/);
    assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS "cancellation_reason"/);
    assert.match(migrationSql, /'invoice'\s+AS\s+"counter_key"/);
    assert.match(migrationSql, /'work_order'\s+AS\s+"counter_key"/);
    assert.match(migrationSql, /'purchase_order'\s+AS\s+"counter_key"/);
    results.push('5. Sequential counter advances monotonically & migration 0003 verified');
  }

  // Test 6: Creating customer and supplier without email field succeeds cleanly
  {
    const custNoEmail = customerCreateSchema.safeParse({
      name: 'عميل بدون بريد',
      phone: '01012345678',
    });
    assert.equal(custNoEmail.success, true, 'Customer creation without email key must succeed');
    if (custNoEmail.success) {
      assert.equal(custNoEmail.data.email, undefined);
    }

    const custEmptyEmail = customerCreateSchema.safeParse({
      name: 'عميل ببريد فارغ',
      phone: '01012345679',
      email: '',
    });
    assert.equal(custEmptyEmail.success, true);
    if (custEmptyEmail.success) {
      assert.equal(custEmptyEmail.data.email, undefined);
    }

    const supNoEmail = supplierCreateSchema.safeParse({
      name: 'مورد بدون بريد',
      phone: '01298765432',
    });
    assert.equal(supNoEmail.success, true, 'Supplier creation without email key must succeed');
    if (supNoEmail.success) {
      assert.equal(supNoEmail.data.email, undefined);
    }

    const supInvalidEmail = supplierCreateSchema.safeParse({
      name: 'مورد ببريد خطأ',
      phone: '01298765432',
      email: 'not-an-email',
    });
    assert.equal(supInvalidEmail.success, false, 'Malformed email must still fail validation');
    results.push('6. Customer & supplier creation without email accepted cleanly');
  }

  // Test 7: Prevent deleting customer or vehicle linked to work orders or invoices
  {
    const store = createBaseStore();
    store.customers.push(
      { workspaceId: 1, id: 'cust-wo', name: 'عميل بكارت صيانة', phone: '01000000001' },
      { workspaceId: 1, id: 'cust-inv', name: 'عميل بفاتورة', phone: '01000000002' },
      { workspaceId: 1, id: 'cust-free', name: 'عميل غير مرتبط', phone: '01000000003' },
    );
    store.vehicles.push(
      {
        workspaceId: 1,
        id: 'veh-wo',
        customerId: 'cust-wo',
        customerName: 'عميل بكارت صيانة',
        plateNumber: 'أ ب ج 111',
        make: 'Toyota',
        model: 'Corolla',
        year: 2022,
      },
      {
        workspaceId: 1,
        id: 'veh-inv',
        customerId: 'cust-inv',
        customerName: 'عميل بفاتورة',
        plateNumber: 'د هـ و 222',
        make: 'Kia',
        model: 'Cerato',
        year: 2021,
      },
      {
        workspaceId: 1,
        id: 'veh-free',
        customerId: 'cust-free',
        customerName: 'عميل غير مرتبط',
        plateNumber: 'س ش ص 333',
        make: 'Hyundai',
        model: 'Elantra',
        year: 2020,
      },
    );
    store.work_orders.push({
      workspaceId: 1,
      id: 'JC-LINKED-1',
      customerId: 'cust-wo',
      vehicleId: 'veh-wo',
      customerName: 'عميل بكارت صيانة',
      vehicleName: 'Toyota Corolla',
      plateNumber: 'أ ب ج 111',
      status: 'pending',
    });
    store.invoices.push({
      workspaceId: 1,
      id: 'INV-LINKED-1',
      workOrderId: 'JC-OTHER',
      customerName: 'عميل بفاتورة',
      vehicleName: 'Kia Cerato',
      plateNumber: 'د هـ و 222',
      status: 'unpaid',
    });

    const tx = createInMemoryTx(store);

    // Linked via work order
    await assert.rejects(
      () => deleteCustomerInTx(tx, 1, 'cust-wo'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );
    await assert.rejects(
      () => deleteVehicleInTx(tx, 1, 'veh-wo'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );

    // Linked via invoice
    await assert.rejects(
      () => deleteCustomerInTx(tx, 1, 'cust-inv'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );
    await assert.rejects(
      () => deleteVehicleInTx(tx, 1, 'veh-inv'),
      (err: unknown) => err instanceof WorkshopFinanceHttpError && err.statusCode === 409,
    );

    assert.equal(store.customers.length, 3);
    assert.equal(store.vehicles.length, 3);

    // Unlinked vehicle & customer can be deleted cleanly
    const deletedVeh = await deleteVehicleInTx(tx, 1, 'veh-free');
    assert.equal(deletedVeh.id, 'veh-free');
    const deletedCust = await deleteCustomerInTx(tx, 1, 'cust-free');
    assert.equal(deletedCust.id, 'cust-free');
    assert.equal(store.customers.length, 2);
    assert.equal(store.vehicles.length, 2);

    results.push('7. Deleting linked customer or vehicle blocked with 409; unlinked deletion allowed');
  }

  for (const r of results) {
    console.log(`PASS: ${r}`);
  }
  console.log(`\nAll ${results.length} financial integrity test suites passed.`);
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
