import type {
  ActivityLog,
  CashBox,
  CashBoxTransfer,
  Customer,
  Expense,
  Invoice,
  InvoiceReturn,
  NotificationItem,
  Part,
  Payment,
  PurchaseOrder,
  ServiceBooking,
  ShiftClosure,
  Supplier,
  SupplierPayment,
  User,
  Vehicle,
  WorkOrder,
  WorkshopSettings,
} from './index';

export const BACKUP_APPLICATION_NAME = 'Car Service Zone' as const;
export const BACKUP_FORMAT_VERSION = '2.0' as const;
export const BACKUP_SCHEMA_VERSION = '2026.1' as const;
export const BACKUP_REPLACEMENT_CONFIRM_PHRASE = 'استبدال البيانات' as const;
export const BACKUP_MAX_FILE_BYTES = 10 * 1024 * 1024;

export type BackupRecordCollectionKey =
  | 'customers'
  | 'vehicles'
  | 'staffMembers'
  | 'suppliers'
  | 'parts'
  | 'purchaseOrders'
  | 'workOrders'
  | 'invoices'
  | 'payments'
  | 'expenses'
  | 'cashBoxes'
  | 'cashBoxTransfers'
  | 'shiftClosures'
  | 'supplierPayments'
  | 'invoiceReturns'
  | 'serviceBookings'
  | 'notifications'
  | 'historicalActivityLogs'
  | 'uploadedLogoFiles';

export interface BackupSettingsRecord extends WorkshopSettings {
  updatedAt?: string;
}

export interface BackupStaffRecord extends User {
  createdAt?: string;
}

export interface BackupWorkOrderRecord extends WorkOrder {
  createdAt?: string;
}

export interface BackupInvoiceRecord extends Invoice {
  createdAt?: string;
}

export interface BackupPaymentRecord extends Payment {
  createdAt?: string;
}

export interface BackupExpenseRecord extends Expense {
  createdAt?: string;
}

export interface BackupCashBoxTransferRecord extends CashBoxTransfer {
  createdAt?: string;
}

export interface BackupShiftClosureRecord extends ShiftClosure {
  createdAt?: string;
}

export interface BackupSupplierPaymentRecord extends SupplierPayment {
  createdAt?: string;
}

export interface BackupInvoiceReturnRecord extends InvoiceReturn {
  createdAt?: string;
}

export interface BackupServiceBookingRecord extends ServiceBooking {
  createdAt?: string;
}

export interface BackupNotificationRecord extends NotificationItem {
  createdAt?: string;
}

export interface BackupActivityLogRecord extends Omit<ActivityLog, 'ipAddress'> {
  createdAt?: string;
}

export interface BackupUploadedLogoMeta {
  id: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface BackupExcludedEntityInfo {
  entity: string;
  labelAr: string;
  reasonAr: string;
}

export interface BackupFinancialSummary {
  totalCashBoxBalance: number;
  totalInvoicesAmount: number;
  totalInvoicesPaid: number;
  totalInvoicesRemaining: number;
  totalPaymentsAmount: number;
  totalExpensesAmount: number;
  totalSupplierPaymentsAmount: number;
  totalInvoiceReturnsCredit: number;
  totalInvoiceReturnsRefund: number;
  totalPurchaseOrdersAmount: number;
  totalCashBoxTransfersAmount: number;
  totalInventoryQuantity: number;
}

export type BackupRecordCounts = Record<BackupRecordCollectionKey, number>;

export interface BackupMetadata {
  application: string;
  backupVersion: string;
  exportedAt: string;
  schemaVersion: string;
  recordCounts: BackupRecordCounts;
  financialSummary: BackupFinancialSummary;
  excludedEntities: BackupExcludedEntityInfo[];
  notes: string[];
}

export interface BackupDataPayload {
  settings: BackupSettingsRecord;
  customers: Customer[];
  vehicles: Vehicle[];
  staffMembers: BackupStaffRecord[];
  suppliers: Supplier[];
  parts: Part[];
  purchaseOrders: PurchaseOrder[];
  workOrders: BackupWorkOrderRecord[];
  invoices: BackupInvoiceRecord[];
  payments: BackupPaymentRecord[];
  expenses: BackupExpenseRecord[];
  cashBoxes: CashBox[];
  cashBoxTransfers: BackupCashBoxTransferRecord[];
  shiftClosures: BackupShiftClosureRecord[];
  supplierPayments: BackupSupplierPaymentRecord[];
  invoiceReturns: BackupInvoiceReturnRecord[];
  serviceBookings: BackupServiceBookingRecord[];
  notifications: BackupNotificationRecord[];
  historicalActivityLogs: BackupActivityLogRecord[];
  uploadedLogoFiles: BackupUploadedLogoMeta[];
}

export interface BackupV2Document {
  metadata: BackupMetadata;
  data: BackupDataPayload;
}

export interface DestinationWorkspaceState {
  isEmptyOrPrepared: boolean;
  counts: {
    customers: number;
    vehicles: number;
    staffMembers: number;
    suppliers: number;
    parts: number;
    purchaseOrders: number;
    workOrders: number;
    invoices: number;
    payments: number;
    expenses: number;
    cashBoxes: number;
    cashBoxTransfers: number;
    shiftClosures: number;
    supplierPayments: number;
    invoiceReturns: number;
    serviceBookings: number;
    notifications: number;
    activityLogs: number;
  };
  nonZeroCashBoxes: number;
  totalCashBalance: number;
  willBeReplacedLabelsAr: string[];
}

export interface BackupPreviewResult {
  isValidForRestore: boolean;
  formatKind: 'v2' | 'legacy_complete' | 'legacy_incomplete' | 'unsupported' | 'invalid';
  application: string;
  backupVersion: string;
  schemaVersion: string;
  exportedAt: string | null;
  missingCollections: string[];
  errors: string[];
  warnings: string[];
  includedEntities: string[];
  excludedEntities: BackupExcludedEntityInfo[];
  summary: {
    customers: number;
    vehicles: number;
    staffMembers: number;
    suppliers: number;
    parts: number;
    purchaseOrders: number;
    workOrders: number;
    invoices: number;
    payments: number;
    expenses: number;
    cashBoxes: number;
    cashBoxTransfers: number;
    shiftClosures: number;
    supplierPayments: number;
    invoiceReturns: number;
    serviceBookings: number;
    notifications: number;
    historicalActivityLogs: number;
    uploadedLogoFiles: number;
  };
  financialSummary: BackupFinancialSummary;
  destination: DestinationWorkspaceState;
  requiresReplacementWorkflow: boolean;
}

export interface PreRestoreSnapshotResponse {
  backup: BackupV2Document;
  preRestoreToken: string;
  checksum: string;
  exportedAt: string;
  recordCounts: BackupRecordCounts;
}

export type BackupRestoreMode = 'empty_workspace' | 'replace_existing';

export interface BackupRestoreResult {
  ok: true;
  mode: BackupRestoreMode;
  restoredAt: string;
  sourceVersion: string;
  formatKind: 'v2' | 'legacy_complete';
  restoredCounts: BackupRecordCounts;
  preservedExistingAuditLogsCount: number;
  verificationPassed: boolean;
  warnings: string[];
  excludedEntities: BackupExcludedEntityInfo[];
}
