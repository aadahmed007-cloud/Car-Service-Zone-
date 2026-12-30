import type {
  ActivityLog,
  AppAccount,
  AuthUserProfile,
  BookingKind,
  CashBox,
  CashBoxTransfer,
  Customer,
  Expense,
  Invoice,
  InvoiceReturn,
  NotificationItem,
  PaginationMeta,
  Part,
  Payment,
  PaymentMethod,
  PurchaseOrder,
  ServiceBooking,
  ShiftClosure,
  Supplier,
  SupplierPayment,
  User,
  UserRole,
  Vehicle,
  WorkOrder,
  WorkOrderService,
  WorkOrderStatus,
  WorkshopSettings,
} from '../../types';
import type {
  BackupPreviewResult,
  BackupRestoreMode,
  BackupRestoreResult,
  BackupV2Document,
  PreRestoreSnapshotResponse,
} from '../../types/backup';

export interface BootstrapPayload {
  user: AuthUserProfile;
  data: {
    settings?: WorkshopSettings;
    customers?: Customer[];
    vehicles?: Vehicle[];
    workOrders?: WorkOrder[];
    parts?: Part[];
    suppliers?: Supplier[];
    purchaseOrders?: PurchaseOrder[];
    invoices?: Invoice[];
    invoicesPagination?: PaginationMeta;
    payments?: Payment[];
    expenses?: Expense[];
    cashBoxes?: CashBox[];
    cashBoxTransfers?: CashBoxTransfer[];
    shiftClosures?: ShiftClosure[];
    serviceBookings?: ServiceBooking[];
    supplierPayments?: SupplierPayment[];
    invoiceReturns?: InvoiceReturn[];
    notifications?: NotificationItem[];
    users?: User[];
    activityLogs?: ActivityLog[];
    activityLogsPagination?: PaginationMeta;
    securityAlertCount?: number;
  };
}

export interface NewWorkOrderServiceInput {
  serviceId?: string;
  serviceName: string;
  cost: number;
  technicianId?: string;
  technicianName?: string;
  status?: WorkOrderService['status'];
}

export interface NewWorkOrderPartInput {
  partId: string;
  quantity: number;
}

export interface NewWorkOrderInput {
  vehicleId: string;
  customerId: string;
  currentMileage?: number;
  technicianId?: string;
  technicianName?: string;
  status?: WorkOrderStatus;
  reportedIssues: string;
  inspectionNotes?: string;
  checkInDate?: string;
  estimatedCompletionDate?: string;
  estimatedCost?: number;
  services?: NewWorkOrderServiceInput[];
  parts?: NewWorkOrderPartInput[];
}

export interface ApiResponsePayload {
  ok?: boolean;
  settings?: WorkshopSettings;
  workOrder?: WorkOrder;
  invoice?: Invoice;
  invoices?: Invoice[];
  pagination?: PaginationMeta;
  logs?: ActivityLog[];
  securityAlertCount?: number;
  payments?: Payment[];
  expenses?: Expense[];
  invoiceReturns?: InvoiceReturn[];
  invoiceReturn?: InvoiceReturn;
  part?: Part;
  customer?: Customer;
  vehicle?: Vehicle;
  supplier?: Supplier;
  purchaseOrder?: PurchaseOrder;
  supplierPayment?: SupplierPayment;
  expense?: Expense;
  transfer?: CashBoxTransfer;
  shiftClosure?: ShiftClosure;
  booking?: ServiceBooking;
  user?: User;
}

export interface WorkshopContextType {
  // Auth & User
  authUser: AuthUserProfile | null;
  isAuthLoading: boolean;
  authError: string | null;
  needsOwnerSetup: boolean;
  setupProtected: boolean;
  signInWithUsername: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  setupOwnerAccount: (username: string, password: string, displayName?: string, setupToken?: string) => Promise<{ ok: boolean; error?: string }>;
  resetOwnerAccount: (username: string, newPassword: string, setupToken: string) => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  toastError: string | null;
  clearToastError: () => void;
  refreshData: () => Promise<void>;

  // Owner Login Accounts
  appAccounts: AppAccount[];
  loadAppAccounts: () => Promise<void>;
  createAppAccount: (data: { username: string; password: string; displayName: string; role: UserRole; isActive: boolean }) => Promise<{ ok: boolean; error?: string }>;
  updateAppAccount: (id: number, data: { username?: string; displayName?: string; role?: UserRole; isActive?: boolean; newPassword?: string }) => Promise<{ ok: boolean; error?: string }>;
  deleteAppAccount: (id: number) => Promise<{ ok: boolean; error?: string }>;

  // Roles & UI
  currentRole: UserRole;
  activeUserName: string;
  themeMode: 'dark' | 'light';
  toggleTheme: () => void;

  // Settings
  settings: WorkshopSettings;
  updateSettings: (newSettings: Partial<WorkshopSettings>) => void;
  uploadLogo: (dataUrl: string) => Promise<{ ok: boolean; logoUrl?: string; error?: string }>;

  // Entities
  customers: Customer[];
  vehicles: Vehicle[];
  workOrders: WorkOrder[];
  parts: Part[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  invoices: Invoice[];
  invoicesPagination: PaginationMeta;
  loadInvoicesPage: (page: number, options?: { status?: 'all' | 'paid' | 'pending' | 'cancelled'; q?: string }) => Promise<void>;
  fetchInvoiceById: (id: string) => Promise<Invoice | null>;
  payments: Payment[];
  expenses: Expense[];
  cashBoxes: CashBox[];
  cashBoxTransfers: CashBoxTransfer[];
  shiftClosures: ShiftClosure[];
  serviceBookings: ServiceBooking[];
  supplierPayments: SupplierPayment[];
  invoiceReturns: InvoiceReturn[];
  notifications: NotificationItem[];
  activityLogs: ActivityLog[];
  activityLogsPagination: PaginationMeta;
  loadActivityLogsPage: (page: number) => Promise<void>;
  securityAlertCount: number;
  reportsInvoices: Invoice[];
  reportsPayments: Payment[];
  reportsExpenses: Expense[];
  reportsInvoiceReturns: InvoiceReturn[];
  ensureReportsData: () => Promise<void>;
  isLoadingReportsData: boolean;

  // Work Order Actions
  addWorkOrder: (order: NewWorkOrderInput) => Promise<WorkOrder | null>;
  updateWorkOrder: (id: string, updates: Partial<WorkOrder>) => void;
  updateWorkOrderStatus: (id: string, status: WorkOrderStatus) => void;
  addServiceToWorkOrder: (workOrderId: string, service: Omit<WorkOrderService, 'id'>) => void;
  removeServiceFromWorkOrder: (workOrderId: string, serviceId: string) => void;
  addPartToWorkOrder: (workOrderId: string, partId: string, qty: number) => void;
  removePartFromWorkOrder: (workOrderId: string, workOrderPartId: string) => void;
  convertWorkOrderToInvoice: (workOrderId: string, discount?: number) => Promise<Invoice | null>;
  deleteWorkOrder: (id: string) => Promise<boolean>;

  // Bookings & Quotes Actions
  addServiceBooking: (booking: {
    kind: BookingKind;
    customerId: string;
    vehicleId: string;
    scheduledDate: string;
    scheduledTime?: string;
    requestedServices: string;
    estimatedCost?: number;
    notes?: string;
  }) => Promise<ServiceBooking | null>;
  updateServiceBooking: (id: string, updates: Partial<ServiceBooking>) => Promise<ServiceBooking | null>;
  convertBookingToWorkOrder: (id: string) => Promise<{ booking: ServiceBooking; workOrder: WorkOrder } | null>;
  deleteServiceBooking: (id: string) => Promise<boolean>;

  // Customer & Vehicle Actions
  addCustomer: (cust: Omit<Customer, 'id' | 'createdAt'>) => Promise<Customer | null>;
  updateCustomer: (id: string, updates: Partial<Customer>) => void;
  deleteCustomer: (id: string) => void;
  addVehicle: (veh: Omit<Vehicle, 'id'>) => Promise<Vehicle | null>;
  updateVehicle: (id: string, updates: Partial<Vehicle>) => void;
  deleteVehicle: (id: string) => void;

  // Inventory Actions
  addPart: (part: Omit<Part, 'id' | 'status'>) => void;
  updatePart: (id: string, updates: Partial<Part>) => void;
  deletePart: (id: string) => void;
  adjustPartStock: (id: string, newQty: number, reason: string) => void;

  // Supplier & PO Actions
  addSupplier: (supplier: Omit<Supplier, 'id' | 'totalOrders'>) => void;
  deleteSupplier: (id: string) => void;
  addPurchaseOrder: (po: Omit<PurchaseOrder, 'id' | 'status'>) => void;
  receivePurchaseOrder: (poId: string) => void;
  recordSupplierPayment: (payload: {
    supplierId: string;
    purchaseOrderId?: string;
    amount: number;
    paymentMethod: PaymentMethod;
    cashBox: string;
    paymentDate?: string;
    notes?: string;
  }) => Promise<SupplierPayment | null>;
  deleteSupplierPayment: (id: string) => Promise<boolean>;

  // Invoices & Payments
  updateInvoiceDiscount: (invoiceId: string, discount: number) => Promise<boolean>;
  recordPayment: (invoiceId: string, amount: number, method: PaymentMethod, cashBoxName: string) => Promise<boolean>;
  createInvoiceReturn: (
    invoiceId: string,
    payload: {
      reason: string;
      returnDate?: string;
      restockParts: boolean;
      returnedParts: Array<{ partId: string; quantity: number }>;
      serviceCreditAmount: number;
      refundCashBox?: string;
    },
  ) => Promise<{ invoice: Invoice; invoiceReturn: InvoiceReturn } | null>;
  cancelInvoice: (id: string, reason: string) => Promise<boolean>;
  deleteInvoice: (id: string) => Promise<boolean>;

  // Expenses & Cash Boxes
  addExpense: (expense: Omit<Expense, 'id' | 'paidBy'>) => Promise<boolean>;
  deleteExpense: (id: string) => void;
  transferBetweenCashBoxes: (
    fromCashBox: string,
    toCashBox: string,
    amount: number,
    transferDate: string,
    notes?: string,
  ) => Promise<boolean>;
  closeDailyShift: (
    cashBox: string,
    shiftDate: string,
    countedBalance: number,
    notes?: string,
  ) => Promise<ShiftClosure | null>;

  // Users / Technicians
  users: User[];
  addUser: (user: Omit<User, 'id'>) => void;
  updateUser: (id: string, updates: Partial<User>) => void;
  deleteUser: (id: string) => void;

  // Notifications & Backup
  markAllNotificationsRead: () => void;
  clearAllDemoData: () => Promise<boolean>;
  exportDatabase: () => Promise<boolean>;
  exportFullBackup: () => Promise<{
    ok: boolean;
    backup?: BackupV2Document;
    notes?: string[];
    error?: string;
  }>;
  previewBackup: (jsonData: unknown) => Promise<{
    ok: boolean;
    preview?: BackupPreviewResult;
    error?: string;
  }>;
  createPreRestoreBackup: () => Promise<{
    ok: boolean;
    snapshot?: PreRestoreSnapshotResponse;
    error?: string;
  }>;
  restoreBackup: (params: {
    backup: unknown;
    mode: BackupRestoreMode;
    preRestoreToken?: string;
    confirmReplace?: boolean;
    confirmationPhrase?: string;
  }) => Promise<{
    ok: boolean;
    result?: BackupRestoreResult;
    error?: string;
    code?: string;
    requiresNewPreRestoreBackup?: boolean;
    statusCode?: number;
  }>;
  importDatabase: (jsonData: unknown) => Promise<{ ok: boolean; error?: string }>;
}
