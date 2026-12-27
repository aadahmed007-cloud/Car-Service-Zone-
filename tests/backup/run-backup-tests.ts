import assert from 'node:assert/strict';
import pg from 'pg';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/db/schema.ts';
import {
  BACKUP_REPLACEMENT_CONFIRM_PHRASE,
  type BackupV2Document,
} from '../../src/types/backup.ts';
import type {
  ExpenseCategory,
  InvoiceStatus,
  PaymentMethod,
  StockStatus,
  UserRole,
  WorkOrderStatus,
} from '../../src/types/index.ts';
import {
  canonicalizeBackupForComparison,
  computeRecordCounts,
} from '../../src/server/backupValidation.ts';
import {
  BackupHttpError,
  createPreRestoreSnapshot,
  exportWorkspaceBackup,
  restoreWorkspaceBackup,
  STATE_CHANGED_CONFLICT_MESSAGE,
  validateAndPreviewBackup,
  type BackupDatabaseClient,
} from '../../src/server/backupService.ts';

function resolveIsolatedTestConnectionConfig():
  | { connectionString: string }
  | { host: string; port: number; user: string; password: string; database: string } {
  const confirm = process.env['BACKUP_TEST_ISOLATED_DB_CONFIRM'];
  if (confirm !== 'yes') {
    throw new Error(
      'SAFETY GUARD: Set BACKUP_TEST_ISOLATED_DB_CONFIRM=yes and point TEST_DATABASE_URL (or TEST_PG_HOST/TEST_PG_DB_NAME) to a strictly isolated disposable PostgreSQL database. Never run against dev/preview/prod databases.',
    );
  }

  const prodDbUrl = process.env['DATABASE_URL']?.trim();
  const prodDbName = process.env['SQL_DB_NAME']?.trim();

  const testUrl = process.env['TEST_DATABASE_URL']?.trim();
  if (testUrl) {
    if (prodDbUrl && testUrl === prodDbUrl) {
      throw new Error('SAFETY GUARD: TEST_DATABASE_URL matches DATABASE_URL. Aborting.');
    }
    return { connectionString: testUrl };
  }

  const host = process.env['TEST_PG_HOST']?.trim();
  const database = process.env['TEST_PG_DB_NAME']?.trim();
  const user = process.env['TEST_PG_USER']?.trim();
  const password = process.env['TEST_PG_PASSWORD']?.trim();
  const port = Number(process.env['TEST_PG_PORT'] || 5432);

  if (!host || !database || !user || password === undefined) {
    throw new Error(
      'NO ISOLATED TEST DB CONFIGURED: Provide TEST_DATABASE_URL or TEST_PG_HOST, TEST_PG_DB_NAME, TEST_PG_USER, TEST_PG_PASSWORD pointing to an isolated disposable PostgreSQL database.',
    );
  }
  if (prodDbName && database === prodDbName) {
    throw new Error(`SAFETY GUARD: TEST_PG_DB_NAME (${database}) matches SQL_DB_NAME. Aborting.`);
  }
  return { host, port, user, password, database };
}

const REQUIRED_SCHEMA_TABLES = [
  'workspaces',
  'workspace_counters',
  'users',
  'user_sessions',
  'staff_members',
  'workshop_settings',
  'customers',
  'vehicles',
  'parts',
  'suppliers',
  'purchase_orders',
  'work_orders',
  'invoices',
  'payments',
  'expenses',
  'cash_boxes',
  'cash_box_transfers',
  'shift_closures',
  'supplier_payments',
  'invoice_returns',
  'service_bookings',
  'notifications',
  'activity_logs',
  'uploaded_files',
] as const;

async function ensureOrVerifyTestSchema(pool: pg.Pool): Promise<void> {
  if (process.env['BACKUP_TEST_REQUIRE_PREINITIALIZED_SCHEMA'] === 'yes') {
    const res = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const present = new Set(res.rows.map((r) => r.table_name));
    const missing = REQUIRED_SCHEMA_TABLES.filter((t) => !present.has(t));
    if (missing.length > 0) {
      throw new Error(
        `Pre-initialized schema check failed. Missing tables after drizzle-kit push: ${missing.join(', ')}`,
      );
    }
    console.log(`SCHEMA VERIFIED: All ${REQUIRED_SCHEMA_TABLES.length} schema tables exist from Drizzle schema initialization.`);
    return;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE,
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      username TEXT,
      password_hash TEXT,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMP DEFAULT NOW(),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      id SERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS staff_members (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'technician',
      phone TEXT NOT NULL,
      avatar TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS workshop_settings (
      workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Car Service Zone',
      tagline TEXT NOT NULL DEFAULT 'مركز صيانة سيارات معتمد',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      vat_number TEXT NOT NULL DEFAULT '',
      vat_percentage DOUBLE PRECISION NOT NULL DEFAULT 14,
      currency TEXT NOT NULL DEFAULT 'ج.م',
      invoice_prefix TEXT NOT NULL DEFAULT 'INV-2026-',
      work_order_prefix TEXT NOT NULL DEFAULT 'JC-2026-',
      footer_note TEXT NOT NULL DEFAULT 'شكراً لتعاملكم معنا',
      logo_url TEXT,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS customers (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS vehicles (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      make TEXT NOT NULL,
      model TEXT NOT NULL,
      year INTEGER NOT NULL,
      chassis_number TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      current_mileage INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS parts (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      sku TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity_in_stock INTEGER NOT NULL DEFAULT 0,
      reorder_level INTEGER NOT NULL DEFAULT 0,
      purchase_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      sale_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      supplier_id TEXT,
      supplier_name TEXT,
      status TEXT NOT NULL DEFAULT 'in_stock',
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS suppliers (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      total_orders INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS purchase_orders (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      supplier_id TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      order_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      items JSONB NOT NULL,
      total_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      received_date TEXT,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS work_orders (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      vehicle_name TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      chassis_number TEXT NOT NULL DEFAULT '',
      current_mileage INTEGER NOT NULL DEFAULT 0,
      technician_id TEXT NOT NULL,
      technician_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reported_issues TEXT NOT NULL DEFAULT '',
      inspection_notes TEXT,
      check_in_date TEXT NOT NULL,
      estimated_completion_date TEXT,
      completion_date TEXT,
      services JSONB NOT NULL,
      parts JSONB NOT NULL,
      labor_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      parts_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      estimated_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
      final_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
      invoice_id TEXT,
      created_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS invoices (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      work_order_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      vehicle_name TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      subtotal DOUBLE PRECISION NOT NULL DEFAULT 0,
      discount DOUBLE PRECISION NOT NULL DEFAULT 0,
      tax_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      remaining_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'unpaid',
      payment_method TEXT,
      cash_box TEXT,
      items_summary JSONB NOT NULL,
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancellation_reason TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS payments (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      payment_method TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      cash_box TEXT NOT NULL,
      received_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS expenses (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      category TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      expense_date TEXT NOT NULL,
      description TEXT NOT NULL,
      cash_box TEXT NOT NULL,
      paid_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS cash_boxes (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      balance DOUBLE PRECISION NOT NULL DEFAULT 0,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS cash_box_transfers (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      from_cash_box TEXT NOT NULL,
      to_cash_box TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      transfer_date TEXT NOT NULL,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS shift_closures (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      cash_box TEXT NOT NULL,
      shift_date TEXT NOT NULL,
      expected_balance DOUBLE PRECISION NOT NULL,
      counted_balance DOUBLE PRECISION NOT NULL,
      difference DOUBLE PRECISION NOT NULL,
      cash_collected DOUBLE PRECISION NOT NULL DEFAULT 0,
      card_collected DOUBLE PRECISION NOT NULL DEFAULT 0,
      transfer_collected DOUBLE PRECISION NOT NULL DEFAULT 0,
      expenses_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      notes TEXT,
      closed_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS supplier_payments (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      supplier_id TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      purchase_order_id TEXT,
      amount DOUBLE PRECISION NOT NULL,
      payment_method TEXT NOT NULL,
      cash_box TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      notes TEXT,
      paid_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS invoice_returns (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      work_order_id TEXT,
      customer_name TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      return_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      restock_parts BOOLEAN NOT NULL DEFAULT TRUE,
      returned_parts JSONB NOT NULL,
      service_credit_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      subtotal_credit DOUBLE PRECISION NOT NULL,
      tax_credit DOUBLE PRECISION NOT NULL,
      total_credit DOUBLE PRECISION NOT NULL,
      refund_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      refund_cash_box TEXT,
      created_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS service_bookings (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'appointment',
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      vehicle_name TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT,
      requested_services TEXT NOT NULL,
      estimated_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'scheduled',
      work_order_id TEXT,
      created_by TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      date TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      ip_address TEXT,
      timestamp TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      storage_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedRichSourceWorkspace(db: BackupDatabaseClient): Promise<{
  sourceWorkspaceId: number;
  destEmptyWorkspaceId: number;
  destNonEmptyWorkspaceId: number;
  concurrentWorkspaceId: number;
  largeScaleWorkspaceId: number;
  ownerUserId: number;
}> {
  const [wsSource] = await db.insert(schema.workspaces).values({ name: 'Test Source Garage' }).returning();
  const [wsEmpty] = await db.insert(schema.workspaces).values({ name: 'Test Empty Target Garage' }).returning();
  const [wsNonEmpty] = await db.insert(schema.workspaces).values({ name: 'Test NonEmpty Target Garage' }).returning();
  const [wsConcurrent] = await db.insert(schema.workspaces).values({ name: 'Test Concurrent Garage' }).returning();
  const [wsLarge] = await db.insert(schema.workspaces).values({ name: 'Test Large Size Garage' }).returning();

  const [owner] = await db
    .insert(schema.users)
    .values({
      uid: `uid-backup-test-${Date.now()}`,
      workspaceId: wsNonEmpty.id,
      email: 'owner@test.example',
      username: 'owner_test',
      displayName: 'أحمد المالك',
      role: 'owner',
      isActive: true,
    })
    .returning();

  const srcId = wsSource.id;

  await db.insert(schema.workshopSettings).values({
    workspaceId: srcId,
    name: 'مركز الخليج للصيانة المتكاملة',
    tagline: 'صيانة ميكانيكا وكهرباء وبرمجة',
    phone: '01001234567',
    email: 'garage@khalij.example',
    address: 'المعادي - القاهرة',
    vatNumber: '987654321',
    vatPercentage: 14,
    currency: 'ج.م',
    invoicePrefix: 'INV-2026-',
    workOrderPrefix: 'JC-2026-',
    footerNote: 'ضمان 6 أشهر على قطع الغيار',
    logoUrl: '',
  });

  await db.insert(schema.cashBoxes).values([
    { workspaceId: srcId, id: 'cb-main', name: 'الخزينة الرئيسية', balance: 15250.5 },
    { workspaceId: srcId, id: 'cb-bank', name: 'البنك الأهلي', balance: 42000 },
  ]);

  await db.insert(schema.staffMembers).values([
    {
      workspaceId: srcId,
      id: 'st-1',
      name: 'م. طارق حسن',
      username: 'tarek',
      role: 'technician',
      phone: '01111111111',
      isActive: true,
    },
  ]);

  await db.insert(schema.suppliers).values([
    {
      workspaceId: srcId,
      id: 'sup-1',
      name: 'مؤسسة التوفيقية لقطع الغيار',
      phone: '01222222222',
      email: 'sup@tawfikia.example',
      address: 'وسط البلد',
      totalOrders: 2,
    },
  ]);

  // Inventory items covering in_stock, low_stock, and out_of_stock (inventory adjustments preserved accurately)
  await db.insert(schema.parts).values([
    {
      workspaceId: srcId,
      id: 'part-1',
      sku: 'BRK-PAD-01',
      name: 'تيل فرامل أمامي سيراميك',
      category: 'فرامل',
      quantityInStock: 7,
      reorderLevel: 3,
      purchasePrice: 800,
      salePrice: 1200,
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      status: 'in_stock',
    },
    {
      workspaceId: srcId,
      id: 'part-2',
      sku: 'FLT-OIL-09',
      name: 'فلتر زيت أصلي',
      category: 'فلاتر',
      quantityInStock: 2,
      reorderLevel: 5,
      purchasePrice: 120,
      salePrice: 200,
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      status: 'low_stock',
    },
    {
      workspaceId: srcId,
      id: 'part-3',
      sku: 'SPK-PLG-04',
      name: 'طقم بوجيهات إيريديوم',
      category: 'إشعال',
      quantityInStock: 0,
      reorderLevel: 4,
      purchasePrice: 350,
      salePrice: 550,
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      status: 'out_of_stock',
    },
  ]);

  await db.insert(schema.customers).values([
    {
      workspaceId: srcId,
      id: 'cust-1',
      name: 'محمود عبد الله',
      phone: '01033333333',
      email: 'mahmoud@example.com',
      address: 'المهندسين',
      notes: 'عميل VIP',
      createdAt: '2026-08-10',
    },
    {
      workspaceId: srcId,
      id: 'cust-2',
      name: 'سارة إبراهيم',
      phone: '01044444444',
      createdAt: '2026-08-12',
    },
  ]);

  await db.insert(schema.vehicles).values([
    {
      workspaceId: srcId,
      id: 'veh-1',
      customerId: 'cust-1',
      customerName: 'محمود عبد الله',
      plateNumber: 'أ ب ج 1234',
      make: 'هيونداي',
      model: 'إلنترا CN7',
      year: 2023,
      chassisNumber: 'KMHLN41E8PU000123',
      color: 'أسود',
      currentMileage: 42500,
    },
    {
      workspaceId: srcId,
      id: 'veh-2',
      customerId: 'cust-2',
      customerName: 'سارة إبراهيم',
      plateNumber: 'د هـ و 7788',
      make: 'كيا',
      model: 'سبورتاج',
      year: 2024,
      chassisNumber: 'KNAPU81ABRA998877',
      color: 'أبيض',
      currentMileage: 18000,
    },
  ]);

  // Supplier credit purchases: 1 received on credit, 1 pending
  await db.insert(schema.purchaseOrders).values([
    {
      workspaceId: srcId,
      id: 'PO-2026-100',
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      orderDate: '2026-09-01',
      status: 'received',
      items: [
        {
          partId: 'part-1',
          partName: 'تيل فرامل أمامي سيراميك',
          quantity: 10,
          unitCost: 800,
          totalCost: 8000,
        },
      ],
      totalAmount: 8000,
      receivedDate: '2026-09-02',
    },
    {
      workspaceId: srcId,
      id: 'PO-2026-101',
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      orderDate: '2026-09-18',
      status: 'pending',
      items: [
        {
          partId: 'part-3',
          partName: 'طقم بوجيهات إيريديوم',
          quantity: 5,
          unitCost: 350,
          totalCost: 1750,
        },
      ],
      totalAmount: 1750,
    },
  ]);

  await db.insert(schema.workOrders).values([
    {
      workspaceId: srcId,
      id: 'JC-2026-101',
      vehicleId: 'veh-1',
      customerId: 'cust-1',
      customerName: 'محمود عبد الله',
      vehicleName: 'هيونداي إلنترا CN7',
      plateNumber: 'أ ب ج 1234',
      chassisNumber: 'KMHLN41E8PU000123',
      currentMileage: 42500,
      technicianId: 'st-1',
      technicianName: 'م. طارق حسن',
      status: 'delivered',
      reportedIssues: 'صفير في الفرامل الأمامية',
      inspectionNotes: 'يلزم تغيير التيل',
      checkInDate: '2026-09-20',
      completionDate: '2026-09-20',
      services: [
        {
          id: 'srv-1',
          serviceId: 's-brk',
          serviceName: 'تغيير تيل فرامل أمامي',
          cost: 350,
          technicianId: 'st-1',
          technicianName: 'م. طارق حسن',
          status: 'completed',
        },
      ],
      parts: [
        {
          id: 'wp-1',
          partId: 'part-1',
          partName: 'تيل فرامل أمامي سيراميك',
          partSku: 'BRK-PAD-01',
          quantity: 1,
          unitPrice: 1200,
          totalPrice: 1200,
        },
      ],
      laborTotal: 350,
      partsTotal: 1200,
      estimatedCost: 1550,
      finalCost: 1550,
      invoiceId: 'INV-2026-101',
      createdBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'JC-2026-102',
      vehicleId: 'veh-2',
      customerId: 'cust-2',
      customerName: 'سارة إبراهيم',
      vehicleName: 'كيا سبورتاج',
      plateNumber: 'د هـ و 7788',
      chassisNumber: 'KNAPU81ABRA998877',
      currentMileage: 18000,
      technicianId: 'st-1',
      technicianName: 'م. طارق حسن',
      status: 'delivered',
      reportedIssues: 'تغيير فلتر زيت',
      checkInDate: '2026-09-21',
      completionDate: '2026-09-21',
      services: [
        {
          id: 'srv-2',
          serviceId: 's-oil',
          serviceName: 'فحص سريع',
          cost: 200,
          technicianId: 'st-1',
          technicianName: 'م. طارق حسن',
          status: 'completed',
        },
      ],
      parts: [
        {
          id: 'wp-2',
          partId: 'part-2',
          partName: 'فلتر زيت أصلي',
          partSku: 'FLT-OIL-09',
          quantity: 1,
          unitPrice: 200,
          totalPrice: 200,
        },
      ],
      laborTotal: 200,
      partsTotal: 200,
      estimatedCost: 400,
      finalCost: 400,
      invoiceId: 'INV-2026-102',
      createdBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'JC-2026-103',
      vehicleId: 'veh-1',
      customerId: 'cust-1',
      customerName: 'محمود عبد الله',
      vehicleName: 'هيونداي إلنترا CN7',
      plateNumber: 'أ ب ج 1234',
      chassisNumber: 'KMHLN41E8PU000123',
      currentMileage: 43100,
      technicianId: 'st-1',
      technicianName: 'م. طارق حسن',
      status: 'waiting_invoice',
      reportedIssues: 'فحص كهرباء تكييف',
      checkInDate: '2026-09-29',
      services: [
        {
          id: 'srv-3',
          serviceId: 's-elec',
          serviceName: 'فحص كمبيوتر وكهرباء',
          cost: 600,
          technicianId: 'st-1',
          technicianName: 'م. طارق حسن',
          status: 'completed',
        },
      ],
      parts: [],
      laborTotal: 600,
      partsTotal: 0,
      estimatedCost: 600,
      finalCost: 600,
      invoiceId: 'INV-2026-103',
      createdBy: 'أحمد المالك',
    },
  ]);

  // Paid, Partial (with negative return credit line), and Unpaid invoices
  await db.insert(schema.invoices).values([
    {
      workspaceId: srcId,
      id: 'INV-2026-101',
      workOrderId: 'JC-2026-101',
      customerName: 'محمود عبد الله',
      vehicleName: 'هيونداي إلنترا CN7',
      plateNumber: 'أ ب ج 1234',
      issueDate: '2026-09-20',
      subtotal: 1550,
      discount: 0,
      taxAmount: 217,
      totalAmount: 1767,
      paidAmount: 1767,
      remainingAmount: 0,
      status: 'paid',
      paymentMethod: 'cash',
      cashBox: 'الخزينة الرئيسية',
      itemsSummary: [
        { description: 'تغيير تيل فرامل أمامي', amount: 350 },
        { description: 'تيل فرامل أمامي سيراميك', amount: 1200 },
      ],
    },
    {
      workspaceId: srcId,
      id: 'INV-2026-102',
      workOrderId: 'JC-2026-102',
      customerName: 'سارة إبراهيم',
      vehicleName: 'كيا سبورتاج',
      plateNumber: 'د هـ و 7788',
      issueDate: '2026-09-21',
      subtotal: 400,
      discount: 0,
      taxAmount: 56,
      totalAmount: 456,
      paidAmount: 256,
      remainingAmount: 200,
      status: 'partial',
      paymentMethod: 'cash',
      cashBox: 'الخزينة الرئيسية',
      itemsSummary: [
        { description: 'فحص سريع', amount: 200 },
        { description: 'فلتر زيت أصلي', amount: 200 },
        { description: 'إشعار خصم مرتجع #ret-102', amount: -57 },
      ],
    },
    {
      workspaceId: srcId,
      id: 'INV-2026-103',
      workOrderId: 'JC-2026-103',
      customerName: 'محمود عبد الله',
      vehicleName: 'هيونداي إلنترا CN7',
      plateNumber: 'أ ب ج 1234',
      issueDate: '2026-09-29',
      subtotal: 600,
      discount: 0,
      taxAmount: 84,
      totalAmount: 684,
      paidAmount: 0,
      remainingAmount: 684,
      status: 'unpaid',
      itemsSummary: [{ description: 'فحص كمبيوتر وكهرباء', amount: 600 }],
    },
  ]);

  // Multiple payments on INV-2026-101 + partial payment on INV-2026-102
  await db.insert(schema.payments).values([
    {
      workspaceId: srcId,
      id: 'pay-101-a',
      invoiceId: 'INV-2026-101',
      amount: 1000,
      paymentMethod: 'cash',
      paymentDate: '2026-09-20',
      cashBox: 'الخزينة الرئيسية',
      receivedBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'pay-101-b',
      invoiceId: 'INV-2026-101',
      amount: 767,
      paymentMethod: 'transfer',
      paymentDate: '2026-09-20',
      cashBox: 'البنك الأهلي',
      receivedBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'pay-102-a',
      invoiceId: 'INV-2026-102',
      amount: 256,
      paymentMethod: 'cash',
      paymentDate: '2026-09-21',
      cashBox: 'الخزينة الرئيسية',
      receivedBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.expenses).values([
    {
      workspaceId: srcId,
      id: 'exp-101',
      category: 'إيجار',
      amount: 6000,
      expenseDate: '2026-09-25',
      description: 'إيجار الورشة الشهري',
      cashBox: 'الخزينة الرئيسية',
      paidBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'exp-102',
      category: 'نثريات',
      amount: 150,
      expenseDate: '2026-09-26',
      description: 'ضيافة ومستلزمات نظافة',
      cashBox: 'الخزينة الرئيسية',
      paidBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.cashBoxTransfers).values([
    {
      workspaceId: srcId,
      id: 'tr-101',
      fromCashBox: 'الخزينة الرئيسية',
      toCashBox: 'البنك الأهلي',
      amount: 5000,
      transferDate: '2026-09-26',
      notes: 'إيداع بنكي',
      createdBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.shiftClosures).values([
    {
      workspaceId: srcId,
      id: 'sh-101',
      cashBox: 'الخزينة الرئيسية',
      shiftDate: '2026-09-26',
      expectedBalance: 15250.5,
      countedBalance: 15250.5,
      difference: 0,
      cashCollected: 1256,
      cardCollected: 0,
      transferCollected: 767,
      expensesTotal: 6150,
      notes: 'جرد نهاية اليوم مطابق',
      closedBy: 'أحمد المالك',
    },
    {
      workspaceId: srcId,
      id: 'sh-102',
      cashBox: 'الخزينة الرئيسية',
      shiftDate: '2026-09-27',
      expectedBalance: 15276,
      countedBalance: 15250.5,
      difference: -25.5,
      cashCollected: 0,
      cardCollected: 0,
      transferCollected: 0,
      expensesTotal: 0,
      notes: 'فرق عجز بسيط بالوردية',
      closedBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.supplierPayments).values([
    {
      workspaceId: srcId,
      id: 'sp-101',
      supplierId: 'sup-1',
      supplierName: 'مؤسسة التوفيقية لقطع الغيار',
      purchaseOrderId: 'PO-2026-100',
      amount: 3500,
      paymentMethod: 'transfer',
      cashBox: 'البنك الأهلي',
      paymentDate: '2026-09-27',
      notes: 'سداد جزء من أمر الشراء',
      paidBy: 'أحمد المالك',
    },
  ]);

  // Partial return (parts + service credit) with cash refund
  await db.insert(schema.invoiceReturns).values([
    {
      workspaceId: srcId,
      id: 'ret-102',
      invoiceId: 'INV-2026-102',
      workOrderId: 'JC-2026-102',
      customerName: 'سارة إبراهيم',
      plateNumber: 'د هـ و 7788',
      returnDate: '2026-09-28',
      reason: 'مرتجع جزئي + استرداد نقدي',
      restockParts: true,
      returnedParts: [
        {
          partId: 'part-2',
          partName: 'فلتر زيت أصلي',
          quantity: 1,
          unitPrice: 30,
          totalAmount: 30,
        },
      ],
      serviceCreditAmount: 20,
      subtotalCredit: 50,
      taxCredit: 7,
      totalCredit: 57,
      refundAmount: 57,
      refundCashBox: 'الخزينة الرئيسية',
      createdBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.serviceBookings).values([
    {
      workspaceId: srcId,
      id: 'bk-101',
      kind: 'quote',
      customerId: 'cust-1',
      customerName: 'محمود عبد الله',
      vehicleId: 'veh-1',
      vehicleName: 'هيونداي إلنترا CN7',
      plateNumber: 'أ ب ج 1234',
      scheduledDate: '2026-10-20',
      scheduledTime: '11:00',
      requestedServices: 'عرض سعر صيانة 50 ألف كم',
      estimatedCost: 2200,
      notes: 'يشمل تغيير البوجيهات',
      status: 'quoted',
      createdBy: 'أحمد المالك',
    },
  ]);

  await db.insert(schema.notifications).values([
    {
      workspaceId: srcId,
      id: 'notif-101',
      title: 'تنبيه مخزون منخفض',
      message: 'فلتر زيت أصلي أقل من حد إعادة الطلب',
      type: 'stock',
      date: '2026-09-28',
      isRead: false,
    },
  ]);

  await db.insert(schema.activityLogs).values([
    {
      id: `log-src-${Date.now()}`,
      workspaceId: srcId,
      userName: 'أحمد المالك',
      action: 'إنشاء فاتورة',
      details: 'INV-2026-101',
      severity: 'info',
      timestamp: '2026-09-20 12:00',
    },
  ]);

  // Seed wsNonEmpty with sentinel records + existing audit log
  await db.insert(schema.workshopSettings).values({
    workspaceId: wsNonEmpty.id,
    name: 'ورشة قديمة قبل الاستبدال',
  });
  await db.insert(schema.cashBoxes).values({
    workspaceId: wsNonEmpty.id,
    id: 'cb-old',
    name: 'خزينة قديمة',
    balance: 9999,
  });
  await db.insert(schema.customers).values({
    workspaceId: wsNonEmpty.id,
    id: 'cust-old',
    name: 'عميل قديم',
    phone: '01999999999',
    createdAt: '2026-01-01',
  });
  await db.insert(schema.activityLogs).values({
    id: `log-live-dest-${Date.now()}`,
    workspaceId: wsNonEmpty.id,
    userId: owner.id,
    userName: 'أحمد المالك',
    action: 'حدث مسبق بالورشة الوجهة',
    details: 'يجب الحفاظ على سجل النشاط الحي عند الاستبدال',
    severity: 'info',
    timestamp: '2026-10-01 08:00',
  });

  // Seed wsConcurrent for Scenario E (Changes After Pre-Restore Backup)
  await db.insert(schema.workshopSettings).values({
    workspaceId: wsConcurrent.id,
    name: 'ورشة اختبار التزامن',
  });
  await db.insert(schema.cashBoxes).values({
    workspaceId: wsConcurrent.id,
    id: 'cb-conc',
    name: 'خزينة التزامن',
    balance: 5000,
  });
  await db.insert(schema.customers).values({
    workspaceId: wsConcurrent.id,
    id: 'cust-conc-1',
    name: 'عميل مبدئي',
    phone: '01000000001',
    createdAt: '2026-10-01',
  });

  return {
    sourceWorkspaceId: srcId,
    destEmptyWorkspaceId: wsEmpty.id,
    destNonEmptyWorkspaceId: wsNonEmpty.id,
    concurrentWorkspaceId: wsConcurrent.id,
    largeScaleWorkspaceId: wsLarge.id,
    ownerUserId: owner.id,
  };
}

async function run(): Promise<void> {
  const connConfig = resolveIsolatedTestConnectionConfig();
  const pool = new pg.Pool(connConfig);
  const db = drizzle(pool, { schema }) as BackupDatabaseClient;

  let createdWorkspaceIds: number[] = [];

  try {
    await ensureOrVerifyTestSchema(pool);
    const ids = await seedRichSourceWorkspace(db);
    createdWorkspaceIds = [
      ids.sourceWorkspaceId,
      ids.destEmptyWorkspaceId,
      ids.destNonEmptyWorkspaceId,
      ids.concurrentWorkspaceId,
      ids.largeScaleWorkspaceId,
    ];

    // 1. Export complete workshop
    const exportedBackup = await exportWorkspaceBackup(db, ids.sourceWorkspaceId);
    assert.equal(exportedBackup.metadata.backupVersion, '2.0');
    assert.equal(exportedBackup.data.customers.length, 2);
    assert.equal(exportedBackup.data.vehicles.length, 2);
    assert.equal(exportedBackup.data.invoices.length, 3);
    assert.equal(exportedBackup.data.payments.length, 3);
    assert.equal(exportedBackup.data.parts.length, 3);
    console.log('SCENARIO 01 PASS: Complete workshop export succeeded.');

    // 20. Validate & Preview does not modify DB data
    const previewBefore = await validateAndPreviewBackup(db, ids.destEmptyWorkspaceId, exportedBackup);
    assert.equal(previewBefore.isValidForRestore, true);
    assert.equal(previewBefore.destination.isEmptyOrPrepared, true);
    const emptyCustBefore = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.workspaceId, ids.destEmptyWorkspaceId));
    assert.equal(emptyCustBefore.length, 0);
    console.log('SCENARIO 20 PASS: Read-only preview made zero DB changes.');

    // A & C & G: Restore into empty isolated workspace and verify round-trip + zero financial duplication
    const restoreRes = await restoreWorkspaceBackup(db, {
      workspaceId: ids.destEmptyWorkspaceId,
      userId: null,
      userDisplayName: 'مختبر النظام',
      rawPayload: exportedBackup,
      mode: 'empty_workspace',
    });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.verificationPassed, true);

    const reExported = await exportWorkspaceBackup(db, ids.destEmptyWorkspaceId);

    // Scenario A: Canonical Round-Trip (fields, nested JSONB, IDs, relationships, timestamps, inventory & financial totals)
    assert.deepEqual(
      canonicalizeBackupForComparison(exportedBackup),
      canonicalizeBackupForComparison(reExported),
    );
    assert.equal(reExported.data.customers[0]?.name, 'محمود عبد الله');
    assert.equal(reExported.data.vehicles[1]?.plateNumber, 'د هـ و 7788');
    assert.equal(reExported.data.workOrders[0]?.services.length, 1);
    assert.equal(reExported.data.workOrders[0]?.parts.length, 1);

    // Scenario G: All 12 Financial Data Examples preserved accurately
    const invPaid = reExported.data.invoices.find((i) => i.id === 'INV-2026-101');
    const invPartial = reExported.data.invoices.find((i) => i.id === 'INV-2026-102');
    const invUnpaid = reExported.data.invoices.find((i) => i.id === 'INV-2026-103');
    assert.equal(invPaid?.status, 'paid');
    assert.equal(invPaid?.paidAmount, 1767);
    assert.equal(invPaid?.remainingAmount, 0);
    assert.equal(invPartial?.status, 'partial');
    assert.equal(invPartial?.paidAmount, 256);
    assert.equal(invPartial?.remainingAmount, 200);
    assert.equal(invPartial?.itemsSummary[2]?.amount, -57);
    assert.equal(invUnpaid?.status, 'unpaid');
    assert.equal(invUnpaid?.paidAmount, 0);
    assert.equal(invUnpaid?.remainingAmount, 684);

    // Scenario C: No duplicated financial effects or secondary recalculations
    assert.equal(reExported.data.payments.filter((p) => p.invoiceId === 'INV-2026-101').length, 2);
    assert.equal(reExported.data.purchaseOrders.length, 2);
    assert.equal(reExported.data.supplierPayments.length, 1);
    assert.equal(reExported.data.supplierPayments[0]?.amount, 3500);
    assert.equal(reExported.data.invoiceReturns.length, 1);
    assert.equal(reExported.data.invoiceReturns[0]?.refundAmount, 57);
    assert.equal(reExported.data.expenses.length, 2);
    assert.equal(reExported.data.cashBoxTransfers.length, 1);
    assert.equal(reExported.data.cashBoxTransfers[0]?.amount, 5000);
    assert.equal(reExported.data.shiftClosures.length, 2);
    assert.equal(reExported.data.shiftClosures.find((s) => s.id === 'sh-102')?.difference, -25.5);
    assert.equal(reExported.data.parts.find((p) => p.id === 'part-1')?.quantityInStock, 7);
    assert.equal(reExported.data.parts.find((p) => p.id === 'part-2')?.status, 'low_stock');
    assert.equal(reExported.data.parts.find((p) => p.id === 'part-3')?.quantityInStock, 0);
    assert.equal(reExported.data.parts.find((p) => p.id === 'part-3')?.status, 'out_of_stock');
    assert.equal(reExported.data.cashBoxes.find((c) => c.id === 'cb-main')?.balance, 15250.5);
    assert.equal(reExported.data.cashBoxes.find((c) => c.id === 'cb-bank')?.balance, 42000);
    console.log('SCENARIOS A, C, G & 01-13, 18 PASS: Round-trip, all financial examples, and zero duplicated financial effects verified.');

    // Scenarios 14, 15, 16, 19, 21 rejections
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destEmptyWorkspaceId,
          userId: null,
          userDisplayName: 'Tester',
          rawPayload: { bad: true },
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 400,
    );

    const missingPaymentsDoc: BackupV2Document = JSON.parse(JSON.stringify(exportedBackup));
    delete (missingPaymentsDoc.data as unknown as Record<string, unknown>).payments;
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destEmptyWorkspaceId,
          userId: null,
          userDisplayName: 'Tester',
          rawPayload: missingPaymentsDoc,
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 400,
    );

    const dupDoc: BackupV2Document = JSON.parse(JSON.stringify(exportedBackup));
    dupDoc.data.customers.push({ ...dupDoc.data.customers[0]! });
    dupDoc.metadata.recordCounts = computeRecordCounts(dupDoc.data);
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destEmptyWorkspaceId,
          userId: null,
          userDisplayName: 'Tester',
          rawPayload: dupDoc,
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 400,
    );

    const unsupportedDoc: BackupV2Document = JSON.parse(JSON.stringify(exportedBackup));
    unsupportedDoc.metadata.backupVersion = '99.0';
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destEmptyWorkspaceId,
          userId: null,
          userDisplayName: 'Tester',
          rawPayload: unsupportedDoc,
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destEmptyWorkspaceId,
          userId: null,
          userDisplayName: 'Tester',
          rawPayload: {
            version: '1.0',
            settings: exportedBackup.data.settings,
            customers: exportedBackup.data.customers,
          },
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 400,
    );
    console.log('SCENARIOS 14, 15, 16, 19, 21 PASS: Invalid, incomplete, duplicate, legacy incomplete, and unsupported payloads rejected.');

    // Scenario 22 & Scenario B (Atomic Transaction Rollback across ALL tables)
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destNonEmptyWorkspaceId,
          userId: ids.ownerUserId,
          userDisplayName: 'أحمد المالك',
          rawPayload: exportedBackup,
          mode: 'empty_workspace',
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 409,
    );

    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destNonEmptyWorkspaceId,
          userId: ids.ownerUserId,
          userDisplayName: 'أحمد المالك',
          rawPayload: exportedBackup,
          mode: 'replace_existing',
          confirmReplace: true,
          confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
        }),
      (err) => err instanceof BackupHttpError && err.statusCode === 409,
    );

    const safetySnap = await createPreRestoreSnapshot(
      db,
      ids.destNonEmptyWorkspaceId,
      ids.ownerUserId,
    );

    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.destNonEmptyWorkspaceId,
          userId: ids.ownerUserId,
          userDisplayName: 'أحمد المالك',
          rawPayload: exportedBackup,
          mode: 'replace_existing',
          preRestoreToken: safetySnap.preRestoreToken,
          confirmReplace: true,
          confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
          onBeforeCommitForTest: async () => {
            throw new Error('SIMULATED_MID_TX_FAILURE');
          },
        }),
      /SIMULATED_MID_TX_FAILURE/,
    );

    // Confirm exact pre-restore state after rollback (old records intact, zero incoming records leaked)
    const [cbAfterRollback, custAfterRollback, invAfterRollback, settingsAfterRollback] = await Promise.all([
      db.select().from(schema.cashBoxes).where(eq(schema.cashBoxes.workspaceId, ids.destNonEmptyWorkspaceId)),
      db.select().from(schema.customers).where(eq(schema.customers.workspaceId, ids.destNonEmptyWorkspaceId)),
      db.select().from(schema.invoices).where(eq(schema.invoices.workspaceId, ids.destNonEmptyWorkspaceId)),
      db.select().from(schema.workshopSettings).where(eq(schema.workshopSettings.workspaceId, ids.destNonEmptyWorkspaceId)),
    ]);
    assert.equal(cbAfterRollback.length, 1);
    assert.equal(cbAfterRollback[0]?.id, 'cb-old');
    assert.equal(cbAfterRollback[0]?.balance, 9999);
    assert.equal(custAfterRollback.length, 1);
    assert.equal(custAfterRollback[0]?.id, 'cust-old');
    assert.equal(invAfterRollback.length, 0);
    assert.equal(settingsAfterRollback[0]?.name, 'ورشة قديمة قبل الاستبدال');
    console.log('SCENARIO B (17) PASS: Full PostgreSQL transaction rollback left destination in exact pre-restore state.');

    // Scenario D: Repeated Restoration (3 consecutive replacements) -> stable counts, totals & no indefinite hist-* duplication
    for (let cycle = 1; cycle <= 3; cycle += 1) {
      const cycleSnap =
        cycle === 1
          ? safetySnap
          : await createPreRestoreSnapshot(db, ids.destNonEmptyWorkspaceId, ids.ownerUserId);

      const cycleRes = await restoreWorkspaceBackup(db, {
        workspaceId: ids.destNonEmptyWorkspaceId,
        userId: ids.ownerUserId,
        userDisplayName: 'أحمد المالك',
        rawPayload: exportedBackup,
        mode: 'replace_existing',
        preRestoreToken: cycleSnap.preRestoreToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      });
      assert.equal(cycleRes.ok, true);

      const cycleExport = await exportWorkspaceBackup(db, ids.destNonEmptyWorkspaceId);
      assert.deepEqual(cycleExport.metadata.financialSummary, exportedBackup.metadata.financialSummary);
      assert.equal(cycleExport.data.customers.length, exportedBackup.data.customers.length);
      assert.equal(cycleExport.data.invoices.length, exportedBackup.data.invoices.length);
      assert.equal(cycleExport.data.payments.length, exportedBackup.data.payments.length);

      const logsNow = await db
        .select()
        .from(schema.activityLogs)
        .where(eq(schema.activityLogs.workspaceId, ids.destNonEmptyWorkspaceId));
      const histRows = logsNow.filter((l) => l.id.startsWith(`hist-${ids.destNonEmptyWorkspaceId}-`));
      assert.equal(
        histRows.length,
        exportedBackup.data.historicalActivityLogs.length,
        `Cycle ${cycle}: Historical audit logs must not duplicate indefinitely`,
      );
      assert.ok(logsNow.some((l) => l.action === 'حدث مسبق بالورشة الوجهة'));
    }

    const ownerAfter = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, ids.ownerUserId));
    assert.equal(ownerAfter.length, 1);
    console.log('SCENARIO D & 22 PASS: 3 consecutive replacement restores yielded identical totals, preserved auth & live audit logs, and zero hist-* duplication.');

    // Scenario E (MANDATORY): Changes After Pre-Restore Backup & Concurrent PostgreSQL Writes
    // Must NEVER silently overwrite legitimate changes; must reject with HTTP 409 + exact Arabic message.
    const [wsScenarioE] = await db
      .insert(schema.workspaces)
      .values({ name: 'ورشة اختبار السيناريو E الشامل' })
      .returning();
    if (!wsScenarioE) {
      throw new Error('Failed to create isolated workspace for Scenario E');
    }
    createdWorkspaceIds.push(wsScenarioE.id);
    const eId = wsScenarioE.id;

    await db.insert(schema.workshopSettings).values({
      workspaceId: eId,
      name: 'ورشة السيناريو E المبدئية',
    });
    await db.insert(schema.cashBoxes).values([
      { workspaceId: eId, id: 'cb-e-main', name: 'الخزينة الرئيسية', balance: 5000 },
      { workspaceId: eId, id: 'cb-e-bank', name: 'الحساب البنكي', balance: 10000 },
    ]);
    await db.insert(schema.staffMembers).values({
      workspaceId: eId,
      id: 'staff-e-1',
      name: 'فني اختبار',
      username: 'tech_e_1',
      role: 'technician' satisfies UserRole,
      phone: '01011112222',
      isActive: true,
    });
    await db.insert(schema.suppliers).values({
      workspaceId: eId,
      id: 'sup-e-1',
      name: 'مورد اختبار',
      phone: '01211112222',
      totalOrders: 1,
    });
    await db.insert(schema.parts).values({
      workspaceId: eId,
      id: 'part-e-1',
      sku: 'SKU-E-01',
      name: 'فلتر هواء اختبار',
      category: 'فلاتر',
      quantityInStock: 10,
      reorderLevel: 3,
      purchasePrice: 100,
      salePrice: 180,
      supplierId: 'sup-e-1',
      supplierName: 'مورد اختبار',
      status: 'in_stock' satisfies StockStatus,
    });
    await db.insert(schema.customers).values({
      workspaceId: eId,
      id: 'cust-e-1',
      name: 'عميل السيناريو الأول',
      phone: '01000000001',
      createdAt: '2026-10-01',
    });
    await db.insert(schema.vehicles).values({
      workspaceId: eId,
      id: 'veh-e-1',
      customerId: 'cust-e-1',
      customerName: 'عميل السيناريو الأول',
      plateNumber: 'ي هـ 1001',
      make: 'كيا',
      model: 'سيراتو',
      year: 2021,
      chassisNumber: 'KNAE1234567890001',
      color: 'أسود',
      currentMileage: 45000,
    });
    await db.insert(schema.workOrders).values({
      workspaceId: eId,
      id: 'wo-e-1',
      vehicleId: 'veh-e-1',
      customerId: 'cust-e-1',
      customerName: 'عميل السيناريو الأول',
      vehicleName: 'كيا سيراتو',
      plateNumber: 'ي هـ 1001',
      chassisNumber: 'KNAE1234567890001',
      currentMileage: 45000,
      technicianId: 'staff-e-1',
      technicianName: 'فني اختبار',
      status: 'delivered' satisfies WorkOrderStatus,
      reportedIssues: 'فحص دوري',
      checkInDate: '2026-10-01',
      services: [],
      parts: [],
      laborTotal: 500,
      partsTotal: 500,
      estimatedCost: 1000,
      finalCost: 1000,
      invoiceId: 'inv-e-1',
      createdBy: 'أحمد المالك',
    });
    await db.insert(schema.invoices).values({
      workspaceId: eId,
      id: 'inv-e-1',
      workOrderId: 'wo-e-1',
      customerName: 'عميل السيناريو الأول',
      vehicleName: 'كيا سيراتو',
      plateNumber: 'ي هـ 1001',
      issueDate: '2026-10-01',
      subtotal: 1000,
      discount: 0,
      taxAmount: 0,
      totalAmount: 1000,
      paidAmount: 400,
      remainingAmount: 600,
      status: 'partial' satisfies InvoiceStatus,
      paymentMethod: 'cash' satisfies PaymentMethod,
      cashBox: 'الخزينة الرئيسية',
      itemsSummary: [{ description: 'صيانة', amount: 1000 }],
    });

    const assertConflictRejectsAndPreserves = async (
      caseLabel: string,
      preRestoreToken: string,
      verifyPreserved: () => Promise<void>,
    ) => {
      await assert.rejects(
        () =>
          restoreWorkspaceBackup(db, {
            workspaceId: eId,
            userId: ids.ownerUserId,
            userDisplayName: 'أحمد المالك',
            rawPayload: exportedBackup,
            mode: 'replace_existing',
            preRestoreToken,
            confirmReplace: true,
            confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
          }),
        (err) =>
          err instanceof BackupHttpError &&
          err.statusCode === 409 &&
          err.message === STATE_CHANGED_CONFLICT_MESSAGE &&
          err.details?.requiresNewPreRestoreBackup === true,
        `${caseLabel}: Expected HTTP 409 with exact state-changed Arabic message`,
      );
      await verifyPreserved();
    };

    // Case 1: New customer added after safety backup -> rejected with 409 & preserved
    let snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.customers).values({
      workspaceId: eId,
      id: 'cust-e-new',
      name: 'عميل جديد بعد الأمان',
      phone: '01022223333',
      createdAt: '2026-10-02',
    });
    await assertConflictRejectsAndPreserves('Scenario E-1 (New customer)', snapE.preRestoreToken, async () => {
      const rows = await db.select().from(schema.customers).where(and(eq(schema.customers.workspaceId, eId), eq(schema.customers.id, 'cust-e-new')));
      assert.equal(rows.length, 1);
    });

    // Case 2: Existing customer phone modified (no record count change!) -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db
      .update(schema.customers)
      .set({ phone: '01099997777' })
      .where(and(eq(schema.customers.workspaceId, eId), eq(schema.customers.id, 'cust-e-1')));
    await assertConflictRejectsAndPreserves('Scenario E-2 (Modified customer phone)', snapE.preRestoreToken, async () => {
      const [row] = await db.select().from(schema.customers).where(and(eq(schema.customers.workspaceId, eId), eq(schema.customers.id, 'cust-e-1')));
      assert.equal(row?.phone, '01099997777');
    });

    // Case 3: New invoice created after safety backup -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.invoices).values({
      workspaceId: eId,
      id: 'inv-e-new',
      workOrderId: 'wo-e-1',
      customerName: 'عميل السيناريو الأول',
      vehicleName: 'كيا سيراتو',
      plateNumber: 'ي هـ 1001',
      issueDate: '2026-10-02',
      subtotal: 250,
      discount: 0,
      taxAmount: 0,
      totalAmount: 250,
      paidAmount: 0,
      remainingAmount: 250,
      status: 'unpaid' satisfies InvoiceStatus,
      itemsSummary: [{ description: 'ضبط زوايا', amount: 250 }],
    });
    await assertConflictRejectsAndPreserves('Scenario E-3 (New invoice)', snapE.preRestoreToken, async () => {
      const rows = await db.select().from(schema.invoices).where(and(eq(schema.invoices.workspaceId, eId), eq(schema.invoices.id, 'inv-e-new')));
      assert.equal(rows.length, 1);
    });

    // Case 4: New payment recorded after safety backup -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.payments).values({
      workspaceId: eId,
      id: 'pay-e-new',
      invoiceId: 'inv-e-1',
      amount: 300,
      paymentMethod: 'cash' satisfies PaymentMethod,
      paymentDate: '2026-10-02',
      cashBox: 'الخزينة الرئيسية',
      receivedBy: 'أحمد المالك',
    });
    await assertConflictRejectsAndPreserves('Scenario E-4 (New payment)', snapE.preRestoreToken, async () => {
      const rows = await db.select().from(schema.payments).where(and(eq(schema.payments.workspaceId, eId), eq(schema.payments.id, 'pay-e-new')));
      assert.equal(rows.length, 1);
    });

    // Case 5: New cash expense recorded after safety backup -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.expenses).values({
      workspaceId: eId,
      id: 'exp-e-new',
      category: 'نثريات' satisfies ExpenseCategory,
      amount: 120,
      expenseDate: '2026-10-02',
      description: 'مصاريف تشغيل',
      cashBox: 'الخزينة الرئيسية',
      paidBy: 'أحمد المالك',
    });
    await assertConflictRejectsAndPreserves('Scenario E-5 (New cash expense)', snapE.preRestoreToken, async () => {
      const rows = await db.select().from(schema.expenses).where(and(eq(schema.expenses.workspaceId, eId), eq(schema.expenses.id, 'exp-e-new')));
      assert.equal(rows.length, 1);
    });

    // Case 6: Inventory stock quantity changed after safety backup -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db
      .update(schema.parts)
      .set({ quantityInStock: 7 })
      .where(and(eq(schema.parts.workspaceId, eId), eq(schema.parts.id, 'part-e-1')));
    await assertConflictRejectsAndPreserves('Scenario E-6 (Changed inventory qty)', snapE.preRestoreToken, async () => {
      const [row] = await db.select().from(schema.parts).where(and(eq(schema.parts.workspaceId, eId), eq(schema.parts.id, 'part-e-1')));
      assert.equal(row?.quantityInStock, 7);
    });

    // Case 7: Supplier payment recorded after safety backup -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.supplierPayments).values({
      workspaceId: eId,
      id: 'sp-e-new',
      supplierId: 'sup-e-1',
      supplierName: 'مورد اختبار',
      amount: 450,
      paymentMethod: 'cash' satisfies PaymentMethod,
      cashBox: 'الخزينة الرئيسية',
      paymentDate: '2026-10-02',
      paidBy: 'أحمد المالك',
    });
    await assertConflictRejectsAndPreserves('Scenario E-7 (New supplier payment)', snapE.preRestoreToken, async () => {
      const rows = await db.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.workspaceId, eId), eq(schema.supplierPayments.id, 'sp-e-new')));
      assert.equal(rows.length, 1);
    });

    // Case 8: Existing invoice modified without changing record count -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db
      .update(schema.invoices)
      .set({ paidAmount: 550, remainingAmount: 450 })
      .where(and(eq(schema.invoices.workspaceId, eId), eq(schema.invoices.id, 'inv-e-1')));
    await assertConflictRejectsAndPreserves('Scenario E-8 (Modified existing invoice)', snapE.preRestoreToken, async () => {
      const [row] = await db.select().from(schema.invoices).where(and(eq(schema.invoices.workspaceId, eId), eq(schema.invoices.id, 'inv-e-1')));
      assert.equal(row?.paidAmount, 550);
      assert.equal(row?.remainingAmount, 450);
    });

    // Case 9: Two financially offsetting changes keeping BOTH record counts AND aggregate financial totals identical -> rejected with 409 & preserved
    snapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db
      .update(schema.cashBoxes)
      .set({ balance: 5350 })
      .where(and(eq(schema.cashBoxes.workspaceId, eId), eq(schema.cashBoxes.id, 'cb-e-main')));
    await db
      .update(schema.cashBoxes)
      .set({ balance: 9650 })
      .where(and(eq(schema.cashBoxes.workspaceId, eId), eq(schema.cashBoxes.id, 'cb-e-bank')));
    await assertConflictRejectsAndPreserves('Scenario E-9 (Financially offsetting edits)', snapE.preRestoreToken, async () => {
      const cbs = await db.select().from(schema.cashBoxes).where(eq(schema.cashBoxes.workspaceId, eId));
      const mainCb = cbs.find((c) => c.id === 'cb-e-main');
      const bankCb = cbs.find((c) => c.id === 'cb-e-bank');
      assert.equal(mainCb?.balance, 5350);
      assert.equal(bankCb?.balance, 9650);
    });

    // Case 10 & 11: Stale snapshot blocked; benign safety-log entry does NOT break unchanged restore; fresh refreshed safety backup succeeds
    const staleSnapBeforeAdd = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    await db.insert(schema.customers).values({
      workspaceId: eId,
      id: 'cust-e-refresh-check',
      name: 'عميل يستلزم تحديث نسخة الأمان',
      phone: '01088887777',
      createdAt: '2026-10-03',
    });
    await assertConflictRejectsAndPreserves('Scenario E-11a (Stale token blocked)', staleSnapBeforeAdd.preRestoreToken, async () => {
      const rows = await db.select().from(schema.customers).where(and(eq(schema.customers.workspaceId, eId), eq(schema.customers.id, 'cust-e-refresh-check')));
      assert.equal(rows.length, 1);
    });

    const refreshedSnapE = await createPreRestoreSnapshot(db, eId, ids.ownerUserId);
    // Simulate apiRouter.ts logging 'إنشاء نسخة أمان قبل الاستعادة' immediately after createPreRestoreSnapshot
    await db.insert(schema.activityLogs).values({
      id: `log-safety-check-${Date.now()}`,
      workspaceId: eId,
      userId: ids.ownerUserId,
      userName: 'أحمد المالك',
      action: 'إنشاء نسخة أمان قبل الاستعادة',
      details: `Checksum: ${refreshedSnapE.checksum.slice(0, 12)}`,
      severity: 'info',
      timestamp: '2026-10-03 12:00',
    });
    const unchangedRestoreRes = await restoreWorkspaceBackup(db, {
      workspaceId: eId,
      userId: ids.ownerUserId,
      userDisplayName: 'أحمد المالك',
      rawPayload: exportedBackup,
      mode: 'replace_existing',
      preRestoreToken: refreshedSnapE.preRestoreToken,
      confirmReplace: true,
      confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
    });
    assert.equal(unchangedRestoreRes.ok, true);
    assert.equal(unchangedRestoreRes.verificationPassed, true);

    // Case 12: Coordinated Concurrent PostgreSQL Connections (Pool Client A + Client B, plus post-lock concurrent INSERT race)
    const concSnap = await createPreRestoreSnapshot(
      db,
      ids.concurrentWorkspaceId,
      ids.ownerUserId,
    );

    // 12a: Client B holds uncommitted row lock on cash_boxes + inserts a customer while restore starts concurrently.
    const clientB = await pool.connect();
    let clientBOpenTx = false;
    try {
      await clientB.query('BEGIN');
      clientBOpenTx = true;
      await clientB.query(
        `UPDATE cash_boxes SET balance = 7777 WHERE workspace_id = $1 AND id = 'cb-conc'`,
        [ids.concurrentWorkspaceId],
      );
      await clientB.query(
        `INSERT INTO customers (workspace_id, id, name, phone, created_at) VALUES ($1, 'cust-conc-new', 'عميل متزامن محمي', '01099998888', '2026-10-05')`,
        [ids.concurrentWorkspaceId],
      );

      let restoreSettled = false;
      const concurrentRestorePromise = restoreWorkspaceBackup(db, {
        workspaceId: ids.concurrentWorkspaceId,
        userId: ids.ownerUserId,
        userDisplayName: 'أحمد المالك',
        rawPayload: exportedBackup,
        mode: 'replace_existing',
        preRestoreToken: concSnap.preRestoreToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      }).finally(() => {
        restoreSettled = true;
      });

      // Give restore time to reach FOR UPDATE lock and confirm it waits cleanly for Client B
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(restoreSettled, false, 'Restore must wait for uncommitted concurrent lock instead of bypassing it');

      await clientB.query('COMMIT');
      clientBOpenTx = false;

      await assert.rejects(
        () => concurrentRestorePromise,
        (err) =>
          err instanceof BackupHttpError &&
          err.statusCode === 409 &&
          err.message === STATE_CHANGED_CONFLICT_MESSAGE,
      );
    } finally {
      if (clientBOpenTx) {
        await clientB.query('ROLLBACK').catch(() => {});
      }
      clientB.release();
    }

    const [cbAfterConcA] = await db
      .select()
      .from(schema.cashBoxes)
      .where(and(eq(schema.cashBoxes.workspaceId, ids.concurrentWorkspaceId), eq(schema.cashBoxes.id, 'cb-conc')));
    const custAfterConcA = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.workspaceId, ids.concurrentWorkspaceId));
    assert.equal(cbAfterConcA?.balance, 7777, 'Committed concurrent cashBox update must be preserved');
    assert.ok(custAfterConcA.some((c) => c.id === 'cust-conc-new'), 'Committed concurrent customer must be preserved');

    // 12b: Refreshed snapshot, then Client C commits a brand-new customer INSERT right after FOR UPDATE lock (caught by DELETE ... RETURNING id)
    const concSnapRefreshed = await createPreRestoreSnapshot(
      db,
      ids.concurrentWorkspaceId,
      ids.ownerUserId,
    );
    await assert.rejects(
      () =>
        restoreWorkspaceBackup(db, {
          workspaceId: ids.concurrentWorkspaceId,
          userId: ids.ownerUserId,
          userDisplayName: 'أحمد المالك',
          rawPayload: exportedBackup,
          mode: 'replace_existing',
          preRestoreToken: concSnapRefreshed.preRestoreToken,
          confirmReplace: true,
          confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
          onBeforeDeleteForTest: async () => {
            await pool.query(
              `INSERT INTO customers (workspace_id, id, name, phone, created_at) VALUES ($1, 'cust-conc-race-insert', 'عميل لحظة الحذف', '01077776666', '2026-10-06')`,
              [ids.concurrentWorkspaceId],
            );
          },
        }),
      (err) =>
        err instanceof BackupHttpError &&
        err.statusCode === 409 &&
        err.message === STATE_CHANGED_CONFLICT_MESSAGE,
    );

    // Verify full rollback preserved BOTH the concurrent customer AND all existing records
    const [cbAfterConcB] = await db
      .select()
      .from(schema.cashBoxes)
      .where(and(eq(schema.cashBoxes.workspaceId, ids.concurrentWorkspaceId), eq(schema.cashBoxes.id, 'cb-conc')));
    const custAfterConcB = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.workspaceId, ids.concurrentWorkspaceId));
    assert.equal(cbAfterConcB?.balance, 7777, 'CashBox must survive rolled-back race delete');
    assert.ok(custAfterConcB.some((c) => c.id === 'cust-conc-new'));
    assert.ok(custAfterConcB.some((c) => c.id === 'cust-conc-race-insert'), 'Post-lock concurrent INSERT must be preserved');

    console.log('SCENARIO E (All 12 Mandatory Cases + 2-Connection PostgreSQL Concurrency) PASS.');

    // Scenario F (PostgreSQL Integration): Realistic multi-hundred-record ~1.3 MB synthetic workshop backup round-trip
    await db.insert(schema.workshopSettings).values({
      workspaceId: ids.largeScaleWorkspaceId,
      name: 'ورشة اختبار الحجم الواقعي',
    });
    await db.insert(schema.cashBoxes).values({
      workspaceId: ids.largeScaleWorkspaceId,
      id: 'cb-lg-1',
      name: 'الخزينة الرئيسية',
      balance: 250000,
    });
    const largeNotifs = Array.from({ length: 3500 }, (_, idx) => ({
      workspaceId: ids.largeScaleWorkspaceId,
      id: `notif-lg-${idx}`,
      title: `إشعار صيانة رقم ${idx}`,
      message: `تفاصيل سجل تشغيلي طويل لاختبار التصدير والاستعادة الواقعية عبر PostgreSQL - ${'ب'.repeat(80)}`,
      type: 'info',
      date: '2026-10-12',
      isRead: idx % 2 === 0,
    }));
    await db.insert(schema.notifications).values(largeNotifs);

    const largeExported = await exportWorkspaceBackup(db, ids.largeScaleWorkspaceId);
    const largeBytes = Buffer.byteLength(JSON.stringify(largeExported), 'utf8');
    assert.ok(largeBytes > 1_000_000, `Expected >1 MB synthetic backup, got ${largeBytes} bytes`);

    const largePreSnap = await createPreRestoreSnapshot(db, ids.destEmptyWorkspaceId, ids.ownerUserId);
    const largeRestoreRes = await restoreWorkspaceBackup(db, {
      workspaceId: ids.destEmptyWorkspaceId,
      userId: ids.ownerUserId,
      userDisplayName: 'مختبر الحجم',
      rawPayload: largeExported,
      mode: 'replace_existing',
      preRestoreToken: largePreSnap.preRestoreToken,
      confirmReplace: true,
      confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
    });
    assert.equal(largeRestoreRes.ok, true);
    assert.equal(largeRestoreRes.restoredCounts.notifications, 3500);
    console.log(`SCENARIO F (PostgreSQL) PASS: Exported and restored ${largeBytes} bytes (${largeNotifs.length} notifications) cleanly.`);

    console.log('\nALL BACKUP/RESTORE POSTGRESQL INTEGRATION SCENARIOS (01-22 + A, B, C, D, E[MANDATORY-12], F, G) COMPLETED.');
  } finally {
    if (createdWorkspaceIds.length > 0) {
      for (const wsId of createdWorkspaceIds) {
        await db.delete(schema.workspaces).where(eq(schema.workspaces.id, wsId)).catch(() => {});
      }
    }
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
