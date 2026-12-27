import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });
const taxRate = (name: string) => numeric(name, { precision: 5, scale: 2, mode: 'number' });

export const workspaces = pgTable('workspaces', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workspaceCounters = pgTable(
  'workspace_counters',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    counterKey: text('counter_key').notNull(), // 'work_order' | 'invoice'
    lastValue: integer('last_value').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.counterKey] })],
);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  username: text('username'),
  passwordHash: text('password_hash'),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('owner'), // owner | accountant | receptionist | technician
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userSessions = pgTable('user_sessions', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const staffMembers = pgTable(
  'staff_members',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    username: text('username').notNull(),
    role: text('role').notNull().default('technician'),
    phone: text('phone').notNull(),
    avatar: text('avatar'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const workshopSettings = pgTable('workshop_settings', {
  workspaceId: integer('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull().default('Car Service Zone'),
  tagline: text('tagline').notNull().default('مركز صيانة سيارات معتمد'),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  vatNumber: text('vat_number').notNull().default(''),
  vatPercentage: taxRate('vat_percentage').notNull().default(14),
  currency: text('currency').notNull().default('ج.م'),
  invoicePrefix: text('invoice_prefix').notNull().default('INV-2026-'),
  workOrderPrefix: text('work_order_prefix').notNull().default('JC-2026-'),
  footerNote: text('footer_note').notNull().default('شكراً لتعاملكم معنا'),
  logoUrl: text('logo_url'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customers = pgTable(
  'customers',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    address: text('address'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const vehicles = pgTable(
  'vehicles',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    plateNumber: text('plate_number').notNull(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    year: integer('year').notNull(),
    chassisNumber: text('chassis_number').notNull().default(''),
    color: text('color').notNull().default(''),
    currentMileage: integer('current_mileage').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const parts = pgTable(
  'parts',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    quantityInStock: integer('quantity_in_stock').notNull().default(0),
    reorderLevel: integer('reorder_level').notNull().default(0),
    purchasePrice: money('purchase_price').notNull().default(0),
    salePrice: money('sale_price').notNull().default(0),
    supplierId: text('supplier_id'),
    supplierName: text('supplier_name'),
    status: text('status').notNull().default('in_stock'),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const suppliers = pgTable(
  'suppliers',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    address: text('address'),
    totalOrders: integer('total_orders').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    supplierId: text('supplier_id').notNull(),
    supplierName: text('supplier_name').notNull(),
    orderDate: text('order_date').notNull(),
    status: text('status').notNull().default('pending'),
    items: jsonb('items').notNull().$type<
      Array<{ partId: string; partName: string; quantity: number; unitCost: number; totalCost: number }>
    >(),
    totalAmount: money('total_amount').notNull().default(0),
    receivedDate: text('received_date'),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const workOrders = pgTable(
  'work_orders',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    vehicleId: text('vehicle_id').notNull(),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    vehicleName: text('vehicle_name').notNull(),
    plateNumber: text('plate_number').notNull(),
    chassisNumber: text('chassis_number').notNull().default(''),
    currentMileage: integer('current_mileage').notNull().default(0),
    technicianId: text('technician_id').notNull(),
    technicianName: text('technician_name').notNull(),
    status: text('status').notNull().default('pending'),
    reportedIssues: text('reported_issues').notNull().default(''),
    inspectionNotes: text('inspection_notes'),
    checkInDate: text('check_in_date').notNull(),
    estimatedCompletionDate: text('estimated_completion_date'),
    completionDate: text('completion_date'),
    services: jsonb('services').notNull().$type<
      Array<{
        id: string;
        serviceId: string;
        serviceName: string;
        cost: number;
        technicianId: string;
        technicianName: string;
        status: 'pending' | 'in_progress' | 'completed';
      }>
    >(),
    parts: jsonb('parts').notNull().$type<
      Array<{
        id: string;
        partId: string;
        partName: string;
        partSku: string;
        quantity: number;
        unitPrice: number;
        totalPrice: number;
      }>
    >(),
    laborTotal: money('labor_total').notNull().default(0),
    partsTotal: money('parts_total').notNull().default(0),
    estimatedCost: money('estimated_cost').notNull().default(0),
    finalCost: money('final_cost').notNull().default(0),
    invoiceId: text('invoice_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    index('work_orders_workspace_created_idx').on(table.workspaceId, table.createdAt),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    workOrderId: text('work_order_id').notNull(),
    customerName: text('customer_name').notNull(),
    vehicleName: text('vehicle_name').notNull(),
    plateNumber: text('plate_number').notNull(),
    issueDate: text('issue_date').notNull(),
    subtotal: money('subtotal').notNull().default(0),
    discount: money('discount').notNull().default(0),
    taxAmount: money('tax_amount').notNull().default(0),
    totalAmount: money('total_amount').notNull().default(0),
    paidAmount: money('paid_amount').notNull().default(0),
    remainingAmount: money('remaining_amount').notNull().default(0),
    status: text('status').notNull().default('unpaid'),
    paymentMethod: text('payment_method'),
    cashBox: text('cash_box'),
    itemsSummary: jsonb('items_summary')
      .notNull()
      .$type<Array<{ description: string; amount: number }>>(),
    cancelledAt: text('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    cancellationReason: text('cancellation_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    index('invoices_workspace_created_idx').on(table.workspaceId, table.createdAt),
  ],
);

export const payments = pgTable(
  'payments',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    amount: money('amount').notNull(),
    paymentMethod: text('payment_method').notNull(),
    paymentDate: text('payment_date').notNull(),
    cashBox: text('cash_box').notNull(),
    receivedBy: text('received_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    index('payments_workspace_created_idx').on(table.workspaceId, table.createdAt),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    category: text('category').notNull(),
    amount: money('amount').notNull(),
    expenseDate: text('expense_date').notNull(),
    description: text('description').notNull(),
    cashBox: text('cash_box').notNull(),
    paidBy: text('paid_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    index('expenses_workspace_created_idx').on(table.workspaceId, table.createdAt),
  ],
);

export const cashBoxes = pgTable(
  'cash_boxes',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    balance: money('balance').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const cashBoxTransfers = pgTable(
  'cash_box_transfers',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    fromCashBox: text('from_cash_box').notNull(),
    toCashBox: text('to_cash_box').notNull(),
    amount: money('amount').notNull(),
    transferDate: text('transfer_date').notNull(),
    notes: text('notes'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const shiftClosures = pgTable(
  'shift_closures',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    cashBox: text('cash_box').notNull(),
    shiftDate: text('shift_date').notNull(),
    expectedBalance: money('expected_balance').notNull(),
    countedBalance: money('counted_balance').notNull(),
    difference: money('difference').notNull(),
    cashCollected: money('cash_collected').notNull().default(0),
    cardCollected: money('card_collected').notNull().default(0),
    transferCollected: money('transfer_collected').notNull().default(0),
    expensesTotal: money('expenses_total').notNull().default(0),
    notes: text('notes'),
    closedBy: text('closed_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const supplierPayments = pgTable(
  'supplier_payments',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    supplierId: text('supplier_id').notNull(),
    supplierName: text('supplier_name').notNull(),
    purchaseOrderId: text('purchase_order_id'),
    amount: money('amount').notNull(),
    paymentMethod: text('payment_method').notNull(),
    cashBox: text('cash_box').notNull(),
    paymentDate: text('payment_date').notNull(),
    notes: text('notes'),
    paidBy: text('paid_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const invoiceReturns = pgTable(
  'invoice_returns',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    workOrderId: text('work_order_id'),
    customerName: text('customer_name').notNull(),
    plateNumber: text('plate_number').notNull(),
    returnDate: text('return_date').notNull(),
    reason: text('reason').notNull(),
    restockParts: boolean('restock_parts').notNull().default(true),
    returnedParts: jsonb('returned_parts')
      .notNull()
      .$type<
        Array<{
          partId: string;
          partName: string;
          quantity: number;
          unitPrice: number;
          totalAmount: number;
        }>
      >(),
    serviceCreditAmount: money('service_credit_amount').notNull().default(0),
    subtotalCredit: money('subtotal_credit').notNull(),
    taxCredit: money('tax_credit').notNull(),
    totalCredit: money('total_credit').notNull(),
    refundAmount: money('refund_amount').notNull().default(0),
    refundCashBox: text('refund_cash_box'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const serviceBookings = pgTable(
  'service_bookings',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    kind: text('kind').notNull().default('appointment'),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    vehicleId: text('vehicle_id').notNull(),
    vehicleName: text('vehicle_name').notNull(),
    plateNumber: text('plate_number').notNull(),
    scheduledDate: text('scheduled_date').notNull(),
    scheduledTime: text('scheduled_time'),
    requestedServices: text('requested_services').notNull(),
    estimatedCost: money('estimated_cost').notNull().default(0),
    notes: text('notes'),
    status: text('status').notNull().default('scheduled'),
    workOrderId: text('work_order_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const notifications = pgTable(
  'notifications',
  {
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    id: text('id').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    type: text('type').notNull().default('info'),
    date: text('date').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const activityLogs = pgTable(
  'activity_logs',
  {
    id: text('id').primaryKey(),
    workspaceId: integer('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    action: text('action').notNull(),
    details: text('details').notNull(),
    severity: text('severity').notNull().default('info'), // info | warning | critical
    ipAddress: text('ip_address'),
    timestamp: text('timestamp').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('activity_logs_workspace_created_idx').on(table.workspaceId, table.createdAt)],
);

export const uploadedFiles = pgTable('uploaded_files', {
  id: text('id').primaryKey(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  storageName: text('storage_name').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  hits: integer('hits').notNull().default(0),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});

export const authLockouts = pgTable('auth_lockouts', {
  ip: text('ip').primaryKey(),
  failedCount: integer('failed_count').notNull().default(0),
  firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
});
