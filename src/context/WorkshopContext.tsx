import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  UserRole,
  User,
  WorkOrder,
  WorkOrderStatus,
  Customer,
  Vehicle,
  Part,
  Supplier,
  PurchaseOrder,
  Invoice,
  Payment,
  Expense,
  CashBox,
  CashBoxTransfer,
  ShiftClosure,
  WorkshopSettings,
  NotificationItem,
  ActivityLog,
  WorkOrderService,
  PaymentMethod,
  AuthUserProfile,
  AppAccount,
  BookingKind,
  ServiceBooking,
  SupplierPayment,
  InvoiceReturn,
  PaginationMeta,
} from '../types';
import type {
  BackupPreviewResult,
  BackupRestoreMode,
  BackupRestoreResult,
  BackupV2Document,
  PreRestoreSnapshotResponse,
} from '../types/backup';
import { auth, authFetch, completeGoogleRedirect, logOut } from '../lib/firebase';
import { isCookieSessionActive, setCookieSessionActive } from '../lib/authSession';
import { getCairoDateString, getCairoFilenameTimestamp } from '../utils/dateTime';

const DEFAULT_PAGINATION: PaginationMeta = {
  page: 1,
  limit: 50,
  total: 0,
  totalPages: 1,
};

const DEFAULT_SETTINGS: WorkshopSettings = {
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
};

interface WorkshopContextType {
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
  addWorkOrder: (order: Omit<WorkOrder, 'id' | 'laborTotal' | 'partsTotal' | 'finalCost' | 'createdBy'> | any) => Promise<WorkOrder | null>;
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

const WorkshopContext = createContext<WorkshopContextType | undefined>(undefined);

async function parseApiError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string' && body.error.trim()) {
      return body.error;
    }
  } catch {
    // ignore non-json error body
  }
  if (res.status === 401) return 'انتهت جلسة الدخول. يرجى إعادة تسجيل الدخول.';
  if (res.status === 403) return 'ليس لديك صلاحية تنفيذ هذا الإجراء.';
  if (res.status === 429) return 'تم تجاوز عدد الطلبات المسموح به. يرجى الانتظار قليلاً.';
  return 'حدث خطأ أثناء الاتصال بالخادم. يرجى المحاولة مرة أخرى.';
}

export const WorkshopProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);

  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    try {
      const saved = window.localStorage.getItem('csz_theme');
      return saved === 'dark' || saved === 'light' ? saved : 'light';
    } catch {
      return 'light';
    }
  });

  const [settings, setSettings] = useState<WorkshopSettings>(DEFAULT_SETTINGS);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesPagination, setInvoicesPagination] = useState<PaginationMeta>(DEFAULT_PAGINATION);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [cashBoxes, setCashBoxes] = useState<CashBox[]>([]);
  const [cashBoxTransfers, setCashBoxTransfers] = useState<CashBoxTransfer[]>([]);
  const [shiftClosures, setShiftClosures] = useState<ShiftClosure[]>([]);
  const [serviceBookings, setServiceBookings] = useState<ServiceBooking[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [invoiceReturns, setInvoiceReturns] = useState<InvoiceReturn[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [activityLogsPagination, setActivityLogsPagination] = useState<PaginationMeta>(DEFAULT_PAGINATION);
  const [serverSecurityAlertCount, setServerSecurityAlertCount] = useState<number>(0);
  const [reportsDataset, setReportsDataset] = useState<{
    invoices: Invoice[];
    payments: Payment[];
    expenses: Expense[];
    invoiceReturns: InvoiceReturn[];
    loaded: boolean;
  }>({
    invoices: [],
    payments: [],
    expenses: [],
    invoiceReturns: [],
    loaded: false,
  });
  const [isLoadingReportsData, setIsLoadingReportsData] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [appAccounts, setAppAccounts] = useState<AppAccount[]>([]);
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);
  const [setupProtected, setSetupProtected] = useState(false);
  const initialProbeDoneRef = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem('csz_theme', themeMode);
    } catch {
      // Ignore storage errors in restricted iframes or private browsing
    }
  }, [themeMode]);

  const showError = useCallback((msg: string) => {
    setToastError(msg);
    setTimeout(() => {
      setToastError((prev) => (prev === msg ? null : prev));
    }, 5500);
  }, []);

  const clearToastError = useCallback(() => setToastError(null), []);

  const clearWorkspaceState = useCallback(() => {
    setAuthUser(null);
    setSettings(DEFAULT_SETTINGS);
    setCustomers([]);
    setVehicles([]);
    setWorkOrders([]);
    setParts([]);
    setSuppliers([]);
    setPurchaseOrders([]);
    setInvoices([]);
    setInvoicesPagination(DEFAULT_PAGINATION);
    setPayments([]);
    setExpenses([]);
    setCashBoxes([]);
    setCashBoxTransfers([]);
    setShiftClosures([]);
    setServiceBookings([]);
    setSupplierPayments([]);
    setInvoiceReturns([]);
    setNotifications([]);
    setActivityLogs([]);
    setActivityLogsPagination(DEFAULT_PAGINATION);
    setServerSecurityAlertCount(0);
    setReportsDataset({
      invoices: [],
      payments: [],
      expenses: [],
      invoiceReturns: [],
      loaded: false,
    });
    setUsers([]);
  }, []);

  const applyBootstrapPayload = useCallback((payload: any) => {
    setAuthUser(payload.user);
    const d = payload.data;
    setSettings(d.settings || DEFAULT_SETTINGS);
    setCustomers(d.customers || []);
    setVehicles(d.vehicles || []);
    setWorkOrders(d.workOrders || []);
    setParts(d.parts || []);
    setSuppliers(d.suppliers || []);
    setPurchaseOrders(d.purchaseOrders || []);
    const nextInvoices: Invoice[] = d.invoices || [];
    setInvoices(nextInvoices);
    setInvoicesPagination(
      d.invoicesPagination || {
        page: 1,
        limit: 50,
        total: nextInvoices.length,
        totalPages: 1,
      },
    );
    setPayments(d.payments || []);
    setExpenses(d.expenses || []);
    setCashBoxes(d.cashBoxes || []);
    setCashBoxTransfers(d.cashBoxTransfers || []);
    setShiftClosures(d.shiftClosures || []);
    setServiceBookings(d.serviceBookings || []);
    setSupplierPayments(d.supplierPayments || []);
    setInvoiceReturns(d.invoiceReturns || []);
    setNotifications(d.notifications || []);
    setUsers(d.users || []);
    const nextLogs: ActivityLog[] = d.activityLogs || [];
    setActivityLogs(nextLogs);
    setActivityLogsPagination(
      d.activityLogsPagination || {
        page: 1,
        limit: 50,
        total: nextLogs.length,
        totalPages: 1,
      },
    );
    setServerSecurityAlertCount(
      typeof d.securityAlertCount === 'number'
        ? d.securityAlertCount
        : nextLogs.filter((l) => l.severity === 'warning' || l.severity === 'critical').length,
    );
    setReportsDataset((prev) => ({ ...prev, loaded: false }));
  }, []);

  const loadBootstrap = useCallback(async () => {
    const res = await authFetch('/api/bootstrap');
    if (!res.ok) {
      const msg = await parseApiError(res);
      throw new Error(msg);
    }
    const payload = await res.json();
    if (!payload || !payload.user || !payload.data) {
      throw new Error('استجابة غير صالحة من الخادم. يرجى المحاولة مرة أخرى.');
    }
    applyBootstrapPayload(payload);
  }, [applyBootstrapPayload]);

  const refreshData = useCallback(async () => {
    if (!isCookieSessionActive() && !auth.currentUser) return;
    try {
      await loadBootstrap();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تحديث البيانات من الخادم.');
    }
  }, [loadBootstrap, showError]);

  const checkSetupStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/setup-status', { credentials: 'include' });
      if (!res.ok) return;
      const body = await res.json();
      setNeedsOwnerSetup(Boolean(body?.needsSetup));
      setSetupProtected(Boolean(body?.setupProtected));
    } catch {
      // Ignore network hiccup during status probe
    }
  }, []);

  const signInWithUsername = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ username, password }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const msg =
            (body && typeof body.error === 'string' && body.error) ||
            'اسم المستخدم أو كلمة المرور غير صحيحة.';
          return { ok: false, error: msg };
        }
        if (!body?.user) {
          return { ok: false, error: 'لم يتم استلام جلسة دخول صالحة من الخادم.' };
        }
        setCookieSessionActive(true);
        await loadBootstrap();
        return { ok: true };
      } catch {
        setCookieSessionActive(false);
        return { ok: false, error: 'تعذّر الاتصال بالخادم. يرجى المحاولة مرة أخرى.' };
      }
    },
    [loadBootstrap],
  );

  const setupOwnerAccount = useCallback(
    async (
      username: string,
      password: string,
      displayName?: string,
      setupToken?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            username,
            password,
            ...(displayName?.trim() ? { displayName: displayName.trim() } : {}),
            ...(setupToken?.trim() ? { setupToken: setupToken.trim() } : {}),
          }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const msg =
            (body && typeof body.error === 'string' && body.error) ||
            'تعذّر إعداد حساب المالك.';
          if (res.status === 403) {
            setNeedsOwnerSetup(false);
          }
          return { ok: false, error: msg };
        }
        if (!body?.user) {
          return { ok: false, error: 'لم يتم استلام جلسة دخول صالحة من الخادم.' };
        }
        setNeedsOwnerSetup(false);
        setCookieSessionActive(true);
        await loadBootstrap();
        return { ok: true };
      } catch {
        setCookieSessionActive(false);
        return { ok: false, error: 'تعذّر الاتصال بالخادم. يرجى المحاولة مرة أخرى.' };
      }
    },
    [loadBootstrap],
  );

  const resetOwnerAccount = useCallback(
    async (
      username: string,
      newPassword: string,
      setupToken: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/reset-owner', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            username,
            newPassword,
            setupToken,
          }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const msg =
            (body && typeof body.error === 'string' && body.error) ||
            `تعذّر إعادة تعيين كلمة المرور حالياً (خطأ ${res.status}).`;
          return { ok: false, error: msg };
        }
        if (!body?.user) {
          return { ok: false, error: 'لم يتم استلام جلسة دخول صالحة من الخادم.' };
        }
        setNeedsOwnerSetup(false);
        setCookieSessionActive(true);
        await loadBootstrap();
        return { ok: true };
      } catch (err) {
        setCookieSessionActive(false);
        return {
          ok: false,
          error:
            err instanceof Error && err.message && err.message !== 'AUTH_REQUIRED'
              ? err.message
              : 'تعذّر الاتصال بالخادم. يرجى المحاولة مرة أخرى.',
        };
      }
    },
    [loadBootstrap],
  );

  const loadAppAccounts = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/users');
      if (!res.ok) return;
      const body = await res.json();
      if (Array.isArray(body?.users)) {
        setAppAccounts(body.users);
      }
    } catch {
      // ignore if non-owner or offline
    }
  }, []);

  const createAppAccount = useCallback(
    async (data: {
      username: string;
      password: string;
      displayName: string;
      role: UserRole;
      isActive: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await authFetch('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify(data),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          return {
            ok: false,
            error: (body && typeof body.error === 'string' && body.error) || 'تعذّر إنشاء الحساب.',
          };
        }
        if (body?.user) {
          setAppAccounts((prev) => [...prev, body.user]);
        } else {
          await loadAppAccounts();
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذّر الاتصال بالخادم.' };
      }
    },
    [loadAppAccounts],
  );

  const updateAppAccount = useCallback(
    async (
      id: number,
      data: {
        username?: string;
        displayName?: string;
        role?: UserRole;
        isActive?: boolean;
        newPassword?: string;
      },
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await authFetch(`/api/admin/users/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(data),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          return {
            ok: false,
            error: (body && typeof body.error === 'string' && body.error) || 'تعذّر تحديث الحساب.',
          };
        }
        if (body?.user) {
          setAppAccounts((prev) => prev.map((acc) => (acc.id === id ? body.user : acc)));
        } else {
          await loadAppAccounts();
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'تعذّر الاتصال بالخادم.' };
      }
    },
    [loadAppAccounts],
  );

  const deleteAppAccount = useCallback(async (id: number): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await authFetch(`/api/admin/users/${id}`, {
        method: 'DELETE',
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        return {
          ok: false,
          error: (body && typeof body.error === 'string' && body.error) || 'تعذّر حذف الحساب.',
        };
      }
      setAppAccounts((prev) => prev.filter((acc) => acc.id !== id));
      return { ok: true };
    } catch {
      return { ok: false, error: 'تعذّر الاتصال بالخادم.' };
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    void checkSetupStatus();

    void completeGoogleRedirect()
      .then((result) => {
        if (!isMounted) return;
        let hadPendingRedirect = false;
        try {
          hadPendingRedirect = window.sessionStorage.getItem('csz_redirect_pending') === '1';
          window.sessionStorage.removeItem('csz_redirect_pending');
        } catch {
          // ignore storage errors
        }
        if (hadPendingRedirect && !result?.user && !auth.currentUser && !isCookieSessionActive()) {
          setAuthError('المتصفح الحالي يقيّد إكمال الدخول التلقائي. يرجى الضغط على (⋮) بالأعلى واختيار «فتح في Chrome» ثم المحاولة مجدداً.');
        }
      })
      .catch(() => {
        if (!isMounted) return;
        try {
          window.sessionStorage.removeItem('csz_redirect_pending');
        } catch {
          // ignore storage errors
        }
        setAuthError('تعذّر إتمام تسجيل الدخول عبر إعادة التوجيه. جرّب فتح الرابط في متصفح Chrome مباشرة.');
      });

    const probeSession = async () => {
      setIsAuthLoading(true);
      setAuthError(null);
      try {
        const res = await fetch('/api/bootstrap', {
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        if (!isMounted) return;
        if (res.ok) {
          const payload = await res.json();
          if (payload?.user && payload?.data) {
            setCookieSessionActive(true);
            applyBootstrapPayload(payload);
            initialProbeDoneRef.current = true;
            setIsAuthLoading(false);
            return;
          }
        }
      } catch {
        // Ignore network errors while falling back to Firebase auth state
      }

      if (!isMounted) return;
      setCookieSessionActive(false);
      initialProbeDoneRef.current = true;
      try {
        await auth.authStateReady();
        if (!isMounted) return;
        if (!auth.currentUser) {
          clearWorkspaceState();
          setIsAuthLoading(false);
        }
      } catch {
        if (isMounted) {
          clearWorkspaceState();
          setIsAuthLoading(false);
        }
      }
    };

    void probeSession();

    const unsubscribe = onAuthStateChanged(
      auth,
      async (fbUser) => {
        if (!isMounted || isCookieSessionActive()) {
          return;
        }
        if (!fbUser) {
          if (initialProbeDoneRef.current) {
            clearWorkspaceState();
            setIsAuthLoading(false);
          }
          return;
        }
        setIsAuthLoading(true);
        setAuthError(null);
        try {
          await loadBootstrap();
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات حسابك.');
          clearWorkspaceState();
        } finally {
          if (isMounted) {
            setIsAuthLoading(false);
          }
        }
      },
      () => {
        if (!isMounted || isCookieSessionActive()) return;
        setAuthError('تعذّر التحقق من حالة تسجيل الدخول. يرجى إعادة تحميل الصفحة.');
        clearWorkspaceState();
        setIsAuthLoading(false);
      },
    );
    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [applyBootstrapPayload, checkSetupStatus, clearWorkspaceState, loadBootstrap]);

  const signOutUser = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
    } catch {
      // Ignore network errors while clearing local session state
    }
    setCookieSessionActive(false);
    if (auth.currentUser) {
      try {
        await logOut();
      } catch {
        // Ignore firebase logout errors
      }
    }
    setAppAccounts([]);
    clearWorkspaceState();
    void checkSetupStatus();
  };

  const toggleTheme = () => {
    setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const requestJson = useCallback(
    async (url: string, init: RequestInit = {}): Promise<any | null> => {
      try {
        const res = await authFetch(url, init);
        if (!res.ok) {
          showError(await parseApiError(res));
          return null;
        }
        return await res.json();
      } catch {
        showError('تعذّر الاتصال بالخادم. يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
        return null;
      }
    },
    [showError],
  );

  const loadInvoicesPage = useCallback(
    async (page: number, options?: { status?: 'all' | 'paid' | 'pending' | 'cancelled'; q?: string }) => {
      const params = new URLSearchParams();
      params.set('page', String(Math.max(1, page)));
      params.set('limit', String(invoicesPagination.limit || 50));
      if (options?.status && options.status !== 'all') {
        params.set('status', options.status);
      }
      if (options?.q?.trim()) {
        params.set('q', options.q.trim());
      }
      const res = await requestJson(`/api/invoices?${params.toString()}`);
      if (res?.invoices && res?.pagination) {
        setInvoices(res.invoices);
        setInvoicesPagination(res.pagination);
      }
    },
    [invoicesPagination.limit, requestJson],
  );

  const fetchInvoiceById = useCallback(
    async (id: string): Promise<Invoice | null> => {
      const existing = invoices.find((inv) => inv.id === id);
      if (existing) return existing;
      const res = await requestJson(`/api/invoices/${encodeURIComponent(id)}`);
      if (res?.invoice) {
        const fetched = res.invoice as Invoice;
        setInvoices((prev) => (prev.some((inv) => inv.id === fetched.id) ? prev : [fetched, ...prev]));
        return fetched;
      }
      return null;
    },
    [invoices, requestJson],
  );

  const loadActivityLogsPage = useCallback(
    async (page: number) => {
      const params = new URLSearchParams();
      params.set('page', String(Math.max(1, page)));
      params.set('limit', String(activityLogsPagination.limit || 50));
      const res = await requestJson(`/api/activity-logs?${params.toString()}`);
      if (res?.logs && res?.pagination) {
        setActivityLogs(res.logs);
        setActivityLogsPagination(res.pagination);
        if (typeof res.securityAlertCount === 'number') {
          setServerSecurityAlertCount(res.securityAlertCount);
        }
      }
    },
    [activityLogsPagination.limit, requestJson],
  );

  const ensureReportsData = useCallback(async () => {
    if (reportsDataset.loaded || isLoadingReportsData) return;
    if (invoicesPagination.total <= invoices.length && invoicesPagination.page === 1) {
      return;
    }
    setIsLoadingReportsData(true);
    try {
      const res = await requestJson('/api/reports/data');
      if (res?.invoices) {
        setReportsDataset({
          invoices: res.invoices || [],
          payments: res.payments || [],
          expenses: res.expenses || [],
          invoiceReturns: res.invoiceReturns || [],
          loaded: true,
        });
      }
    } finally {
      setIsLoadingReportsData(false);
    }
  }, [invoices.length, invoicesPagination.page, invoicesPagination.total, isLoadingReportsData, reportsDataset.loaded, requestJson]);

  // ---- Settings & Upload ----
  const updateSettings = (newSettings: Partial<WorkshopSettings>) => {
    void (async () => {
      const res = await requestJson('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(newSettings),
      });
      if (res?.settings) {
        setSettings(res.settings);
      }
    })();
  };

  const uploadLogo = async (dataUrl: string): Promise<{ ok: boolean; logoUrl?: string; error?: string }> => {
    try {
      const res = await authFetch('/api/upload/logo', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      if (!res.ok) {
        const errMsg = await parseApiError(res);
        showError(errMsg);
        return { ok: false, error: errMsg };
      }
      const data = await res.json();
      if (data?.logoUrl) {
        setSettings((prev) => ({ ...prev, logoUrl: data.logoUrl }));
        return { ok: true, logoUrl: data.logoUrl };
      }
      return { ok: false, error: 'تعذّر حفظ الشعار.' };
    } catch {
      return { ok: false, error: 'تعذّر الاتصال بالخادم أثناء رفع الشعار.' };
    }
  };

  // ---- Work Orders ----
  const addWorkOrder = async (orderData: any): Promise<WorkOrder | null> => {
    const payload = {
      vehicleId: orderData.vehicleId,
      customerId: orderData.customerId,
      currentMileage: Number(orderData.currentMileage) || 0,
      technicianId: orderData.technicianId || '',
      technicianName: orderData.technicianName || '',
      status: orderData.status || 'pending',
      reportedIssues: orderData.reportedIssues || '',
      inspectionNotes: orderData.inspectionNotes || undefined,
      checkInDate: orderData.checkInDate || undefined,
      estimatedCompletionDate: orderData.estimatedCompletionDate || undefined,
      estimatedCost: Number(orderData.estimatedCost) || 0,
      services: Array.isArray(orderData.services)
        ? orderData.services.map((s: any) => ({
            serviceId: s.serviceId || 'srv-custom',
            serviceName: s.serviceName,
            cost: Number(s.cost) || 0,
            technicianId: s.technicianId || '',
            technicianName: s.technicianName || '',
            status: s.status || 'pending',
          }))
        : [],
      parts: Array.isArray(orderData.parts)
        ? orderData.parts.map((p: any) => ({
            partId: p.partId,
            quantity: Number(p.quantity) || 1,
          }))
        : [],
    };
    const res = await requestJson('/api/work-orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res?.workOrder) {
      setWorkOrders((prev) => [res.workOrder, ...prev]);
      void refreshData();
      return res.workOrder;
    }
    return null;
  };

  const updateWorkOrder = (id: string, updates: Partial<WorkOrder>) => {
    void (async () => {
      const payload: Record<string, unknown> = {};
      if (updates.status !== undefined) payload.status = updates.status;
      if (updates.technicianId !== undefined) payload.technicianId = updates.technicianId;
      if (updates.technicianName !== undefined) payload.technicianName = updates.technicianName;
      if (updates.reportedIssues !== undefined) payload.reportedIssues = updates.reportedIssues;
      if (updates.inspectionNotes !== undefined) payload.inspectionNotes = updates.inspectionNotes;
      if (updates.currentMileage !== undefined) payload.currentMileage = updates.currentMileage;
      if (updates.estimatedCompletionDate !== undefined) payload.estimatedCompletionDate = updates.estimatedCompletionDate;
      if (updates.estimatedCost !== undefined) payload.estimatedCost = updates.estimatedCost;

      const res = await requestJson(`/api/work-orders/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === id ? res.workOrder : wo)));
      }
    })();
  };

  const updateWorkOrderStatus = (id: string, status: WorkOrderStatus) => {
    void (async () => {
      const res = await requestJson(`/api/work-orders/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === id ? res.workOrder : wo)));
        if (status === 'ready' || status === 'delivered') {
          if (!res.workOrder.invoiceId && res.workOrder.finalCost > 0) {
            await convertWorkOrderToInvoice(id);
          }
        }
        await refreshData();
      }
    })();
  };

  const addServiceToWorkOrder = (workOrderId: string, service: Omit<WorkOrderService, 'id'>) => {
    void (async () => {
      const res = await requestJson(`/api/work-orders/${encodeURIComponent(workOrderId)}/services`, {
        method: 'POST',
        body: JSON.stringify({
          serviceId: service.serviceId || 'srv-custom',
          serviceName: service.serviceName,
          cost: Number(service.cost) || 0,
          technicianId: service.technicianId || '',
          technicianName: service.technicianName || '',
          status: service.status || 'pending',
        }),
      });
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === workOrderId ? res.workOrder : wo)));
        if (res.invoice) {
          setInvoices((prev) => prev.map((inv) => (inv.id === res.invoice.id ? res.invoice : inv)));
          setReportsDataset((prev) => ({ ...prev, loaded: false }));
        }
        void refreshData();
      }
    })();
  };

  const removeServiceFromWorkOrder = (workOrderId: string, serviceId: string) => {
    void (async () => {
      const res = await requestJson(
        `/api/work-orders/${encodeURIComponent(workOrderId)}/services/${encodeURIComponent(serviceId)}`,
        { method: 'DELETE' },
      );
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === workOrderId ? res.workOrder : wo)));
        if (res.invoice) {
          setInvoices((prev) => prev.map((inv) => (inv.id === res.invoice.id ? res.invoice : inv)));
          setReportsDataset((prev) => ({ ...prev, loaded: false }));
        }
        void refreshData();
      }
    })();
  };

  const addPartToWorkOrder = (workOrderId: string, partId: string, qty: number) => {
    void (async () => {
      const res = await requestJson(`/api/work-orders/${encodeURIComponent(workOrderId)}/parts`, {
        method: 'POST',
        body: JSON.stringify({ partId, quantity: Number(qty) || 1 }),
      });
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === workOrderId ? res.workOrder : wo)));
        if (res.part) {
          setParts((prev) => prev.map((p) => (p.id === partId ? res.part : p)));
        }
        if (res.invoice) {
          setInvoices((prev) => prev.map((inv) => (inv.id === res.invoice.id ? res.invoice : inv)));
          setReportsDataset((prev) => ({ ...prev, loaded: false }));
        }
        void refreshData();
      }
    })();
  };

  const removePartFromWorkOrder = (workOrderId: string, workOrderPartId: string) => {
    void (async () => {
      const res = await requestJson(
        `/api/work-orders/${encodeURIComponent(workOrderId)}/parts/${encodeURIComponent(workOrderPartId)}`,
        { method: 'DELETE' },
      );
      if (res?.workOrder) {
        setWorkOrders((prev) => prev.map((wo) => (wo.id === workOrderId ? res.workOrder : wo)));
        if (res.part) {
          setParts((prev) => prev.map((p) => (p.id === res.part.id ? res.part : p)));
        }
        if (res.invoice) {
          setInvoices((prev) => prev.map((inv) => (inv.id === res.invoice.id ? res.invoice : inv)));
          setReportsDataset((prev) => ({ ...prev, loaded: false }));
        }
        void refreshData();
      }
    })();
  };

  const deleteWorkOrder = async (id: string): Promise<boolean> => {
    const res = await requestJson(`/api/work-orders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res?.ok) {
      await refreshData();
      return true;
    }
    return false;
  };

  // ---- Service Bookings & Price Quotes ----
  const addServiceBooking = async (bookingData: {
    kind: BookingKind;
    customerId: string;
    vehicleId: string;
    scheduledDate: string;
    scheduledTime?: string;
    requestedServices: string;
    estimatedCost?: number;
    notes?: string;
  }): Promise<ServiceBooking | null> => {
    const res = await requestJson('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        kind: bookingData.kind,
        customerId: bookingData.customerId,
        vehicleId: bookingData.vehicleId,
        scheduledDate: bookingData.scheduledDate,
        scheduledTime: bookingData.scheduledTime?.trim() || undefined,
        requestedServices: bookingData.requestedServices.trim(),
        estimatedCost: Number(bookingData.estimatedCost) || 0,
        notes: bookingData.notes?.trim() || undefined,
      }),
    });
    if (res?.booking) {
      await refreshData();
      return res.booking as ServiceBooking;
    }
    return null;
  };

  const updateServiceBooking = async (
    id: string,
    updates: Partial<ServiceBooking>,
  ): Promise<ServiceBooking | null> => {
    const payload: Record<string, unknown> = {};
    if (updates.kind !== undefined) payload.kind = updates.kind;
    if (updates.scheduledDate !== undefined) payload.scheduledDate = updates.scheduledDate;
    if (updates.scheduledTime !== undefined) payload.scheduledTime = updates.scheduledTime;
    if (updates.requestedServices !== undefined) payload.requestedServices = updates.requestedServices;
    if (updates.estimatedCost !== undefined) payload.estimatedCost = Number(updates.estimatedCost) || 0;
    if (updates.notes !== undefined) payload.notes = updates.notes;
    if (updates.status !== undefined) payload.status = updates.status;

    const res = await requestJson(`/api/bookings/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    if (res?.booking) {
      setServiceBookings((prev) => prev.map((b) => (b.id === id ? (res.booking as ServiceBooking) : b)));
      return res.booking as ServiceBooking;
    }
    return null;
  };

  const convertBookingToWorkOrder = async (
    id: string,
  ): Promise<{ booking: ServiceBooking; workOrder: WorkOrder } | null> => {
    const res = await requestJson(`/api/bookings/${encodeURIComponent(id)}/convert`, {
      method: 'POST',
    });
    if (res?.booking && res?.workOrder) {
      await refreshData();
      return {
        booking: res.booking as ServiceBooking,
        workOrder: res.workOrder as WorkOrder,
      };
    }
    return null;
  };

  const deleteServiceBooking = async (id: string): Promise<boolean> => {
    const res = await requestJson(`/api/bookings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res?.ok) {
      setServiceBookings((prev) => prev.filter((b) => b.id !== id));
      return true;
    }
    return false;
  };

  // ---- Invoices & Payments ----
  const convertWorkOrderToInvoice = async (workOrderId: string, discount = 0): Promise<Invoice | null> => {
    const res = await requestJson(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/convert-to-invoice`,
      {
        method: 'POST',
        body: JSON.stringify({ discount: Number(discount) || 0 }),
      },
    );
    if (res?.invoice) {
      await refreshData();
      return res.invoice as Invoice;
    }
    return null;
  };

  const updateInvoiceDiscount = async (invoiceId: string, discount: number): Promise<boolean> => {
    const res = await requestJson(`/api/invoices/${encodeURIComponent(invoiceId)}/discount`, {
      method: 'PATCH',
      body: JSON.stringify({ discount: Number(discount) || 0 }),
    });
    if (res?.invoice) {
      setInvoices((prev) => prev.map((inv) => (inv.id === invoiceId ? res.invoice : inv)));
      setReportsDataset((prev) => ({ ...prev, loaded: false }));
      return true;
    }
    return false;
  };

  const recordPayment = async (
    invoiceId: string,
    amount: number,
    method: PaymentMethod,
    cashBoxName: string,
  ): Promise<boolean> => {
    const res = await requestJson(`/api/invoices/${encodeURIComponent(invoiceId)}/payments`, {
      method: 'POST',
      body: JSON.stringify({
        amount: Number(amount),
        paymentMethod: method,
        cashBoxName,
      }),
    });
    if (res?.invoice) {
      await refreshData();
      return true;
    }
    return false;
  };

  const createInvoiceReturn = async (
    invoiceId: string,
    payload: {
      reason: string;
      returnDate?: string;
      restockParts: boolean;
      returnedParts: Array<{ partId: string; quantity: number }>;
      serviceCreditAmount: number;
      refundCashBox?: string;
    },
  ): Promise<{ invoice: Invoice; invoiceReturn: InvoiceReturn } | null> => {
    const res = await requestJson(`/api/invoices/${encodeURIComponent(invoiceId)}/returns`, {
      method: 'POST',
      body: JSON.stringify({
        reason: payload.reason.trim(),
        returnDate: payload.returnDate || undefined,
        restockParts: Boolean(payload.restockParts),
        returnedParts: payload.returnedParts.map((p) => ({
          partId: p.partId,
          quantity: Number(p.quantity),
        })),
        serviceCreditAmount: Number(payload.serviceCreditAmount) || 0,
        refundCashBox: payload.refundCashBox || undefined,
      }),
    });
    if (res?.invoice && res?.invoiceReturn) {
      await refreshData();
      return {
        invoice: res.invoice as Invoice,
        invoiceReturn: res.invoiceReturn as InvoiceReturn,
      };
    }
    return null;
  };

  const cancelInvoice = async (id: string, reason: string): Promise<boolean> => {
    const res = await requestJson(`/api/invoices/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason.trim() }),
    });
    if (res?.invoice) {
      await refreshData();
      return true;
    }
    return false;
  };

  const deleteInvoice = async (id: string): Promise<boolean> => {
    const res = await requestJson(`/api/invoices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res?.ok) {
      await refreshData();
      return true;
    }
    return false;
  };

  // ---- Customers & Vehicles ----
  const addCustomer = async (custData: Omit<Customer, 'id' | 'createdAt'>): Promise<Customer | null> => {
    const res = await requestJson('/api/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: custData.name,
        phone: custData.phone,
        email: custData.email || undefined,
        address: custData.address || undefined,
        notes: custData.notes || undefined,
      }),
    });
    if (res?.customer) {
      setCustomers((prev) => [res.customer, ...prev]);
      return res.customer as Customer;
    }
    return null;
  };

  const updateCustomer = (id: string, updates: Partial<Customer>) => {
    void (async () => {
      const res = await requestJson(`/api/customers/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: updates.name,
          phone: updates.phone,
          email: updates.email,
          address: updates.address,
          notes: updates.notes,
        }),
      });
      if (res?.customer) {
        await refreshData();
      }
    })();
  };

  const deleteCustomer = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/customers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        setCustomers((prev) => prev.filter((c) => c.id !== id));
      }
    })();
  };

  const addVehicle = async (vehData: Omit<Vehicle, 'id'>): Promise<Vehicle | null> => {
    const res = await requestJson('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify({
        customerId: vehData.customerId,
        plateNumber: vehData.plateNumber,
        make: vehData.make,
        model: vehData.model,
        year: Number(vehData.year),
        chassisNumber: vehData.chassisNumber || '',
        color: vehData.color || '',
        currentMileage: Number(vehData.currentMileage) || 0,
      }),
    });
    if (res?.vehicle) {
      setVehicles((prev) => [res.vehicle, ...prev]);
      return res.vehicle as Vehicle;
    }
    return null;
  };

  const updateVehicle = (id: string, updates: Partial<Vehicle>) => {
    void (async () => {
      const res = await requestJson(`/api/vehicles/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      if (res?.vehicle) {
        setVehicles((prev) => prev.map((v) => (v.id === id ? res.vehicle : v)));
      }
    })();
  };

  const deleteVehicle = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/vehicles/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        setVehicles((prev) => prev.filter((v) => v.id !== id));
      }
    })();
  };

  // ---- Inventory ----
  const addPart = (partData: Omit<Part, 'id' | 'status'>) => {
    void (async () => {
      const res = await requestJson('/api/parts', {
        method: 'POST',
        body: JSON.stringify({
          sku: partData.sku,
          name: partData.name,
          category: partData.category,
          quantityInStock: Number(partData.quantityInStock) || 0,
          reorderLevel: Number(partData.reorderLevel) || 0,
          purchasePrice: Number(partData.purchasePrice) || 0,
          salePrice: Number(partData.salePrice) || 0,
          supplierId: partData.supplierId || undefined,
          supplierName: partData.supplierName || undefined,
        }),
      });
      if (res?.part) {
        setParts((prev) => [res.part, ...prev]);
      }
    })();
  };

  const updatePart = (id: string, updates: Partial<Part>) => {
    void (async () => {
      const res = await requestJson(`/api/parts/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      if (res?.part) {
        setParts((prev) => prev.map((p) => (p.id === id ? res.part : p)));
      }
    })();
  };

  const deletePart = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/parts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        setParts((prev) => prev.filter((p) => p.id !== id));
      }
    })();
  };

  const adjustPartStock = (id: string, newQty: number, reason: string) => {
    void (async () => {
      const res = await requestJson(`/api/parts/${encodeURIComponent(id)}/adjust`, {
        method: 'POST',
        body: JSON.stringify({ newQty: Number(newQty) || 0, reason }),
      });
      if (res?.part) {
        setParts((prev) => prev.map((p) => (p.id === id ? res.part : p)));
      }
    })();
  };

  // ---- Suppliers & Purchase Orders ----
  const addSupplier = (sData: Omit<Supplier, 'id' | 'totalOrders'>) => {
    void (async () => {
      const res = await requestJson('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: sData.name,
          phone: sData.phone,
          email: sData.email || undefined,
          address: sData.address || undefined,
        }),
      });
      if (res?.supplier) {
        setSuppliers((prev) => [res.supplier, ...prev]);
      }
    })();
  };

  const deleteSupplier = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/suppliers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        setSuppliers((prev) => prev.filter((s) => s.id !== id));
      }
    })();
  };

  const addPurchaseOrder = (poData: Omit<PurchaseOrder, 'id' | 'status'>) => {
    void (async () => {
      const res = await requestJson('/api/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: poData.supplierId,
          orderDate: poData.orderDate,
          items: poData.items.map((item) => ({
            partId: item.partId,
            quantity: Number(item.quantity) || 1,
          })),
        }),
      });
      if (res?.purchaseOrder) {
        await refreshData();
      }
    })();
  };

  const receivePurchaseOrder = (poId: string) => {
    void (async () => {
      const res = await requestJson(`/api/purchase-orders/${encodeURIComponent(poId)}/receive`, {
        method: 'POST',
      });
      if (res?.purchaseOrder) {
        await refreshData();
      }
    })();
  };

  const recordSupplierPayment = async (payload: {
    supplierId: string;
    purchaseOrderId?: string;
    amount: number;
    paymentMethod: PaymentMethod;
    cashBox: string;
    paymentDate?: string;
    notes?: string;
  }): Promise<SupplierPayment | null> => {
    const res = await requestJson('/api/suppliers/payments', {
      method: 'POST',
      body: JSON.stringify({
        supplierId: payload.supplierId,
        purchaseOrderId: payload.purchaseOrderId || undefined,
        amount: Number(payload.amount),
        paymentMethod: payload.paymentMethod,
        cashBox: payload.cashBox,
        paymentDate: payload.paymentDate || undefined,
        notes: payload.notes?.trim() ? payload.notes.trim() : undefined,
      }),
    });
    if (res?.supplierPayment) {
      await refreshData();
      return res.supplierPayment as SupplierPayment;
    }
    return null;
  };

  const deleteSupplierPayment = async (id: string): Promise<boolean> => {
    const res = await requestJson(`/api/suppliers/payments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res?.ok) {
      await refreshData();
      return true;
    }
    return false;
  };

  // ---- Expenses ----
  const addExpense = async (expData: Omit<Expense, 'id' | 'paidBy'>): Promise<boolean> => {
    const res = await requestJson('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({
        category: expData.category,
        amount: Number(expData.amount),
        expenseDate: expData.expenseDate,
        description: expData.description,
        cashBox: expData.cashBox,
      }),
    });
    if (res?.expense) {
      await refreshData();
      return true;
    }
    return false;
  };

  const deleteExpense = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/expenses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        await refreshData();
      }
    })();
  };

  // ---- Cash Box Transfers & Daily Shift Closeout ----
  const transferBetweenCashBoxes = async (
    fromCashBox: string,
    toCashBox: string,
    amount: number,
    transferDate: string,
    notes?: string,
  ): Promise<boolean> => {
    const res = await requestJson('/api/cash-boxes/transfer', {
      method: 'POST',
      body: JSON.stringify({
        fromCashBox,
        toCashBox,
        amount: Number(amount),
        transferDate: transferDate || undefined,
        notes: notes?.trim() ? notes.trim() : undefined,
      }),
    });
    if (res?.transfer) {
      await refreshData();
      return true;
    }
    return false;
  };

  const closeDailyShift = async (
    cashBox: string,
    shiftDate: string,
    countedBalance: number,
    notes?: string,
  ): Promise<ShiftClosure | null> => {
    const res = await requestJson('/api/cash-boxes/shift-close', {
      method: 'POST',
      body: JSON.stringify({
        cashBox,
        shiftDate: shiftDate || undefined,
        countedBalance: Number(countedBalance),
        notes: notes?.trim() ? notes.trim() : undefined,
      }),
    });
    if (res?.shiftClosure) {
      await refreshData();
      return res.shiftClosure as ShiftClosure;
    }
    return null;
  };

  // ---- Staff / Technicians ----
  const addUser = (userData: Omit<User, 'id'>) => {
    void (async () => {
      const res = await requestJson('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: userData.name,
          username: userData.username,
          role: userData.role,
          phone: userData.phone,
          isActive: userData.isActive,
        }),
      });
      if (res?.user) {
        setUsers((prev) => [...prev, res.user]);
      }
    })();
  };

  const updateUser = (id: string, updates: Partial<User>) => {
    void (async () => {
      const res = await requestJson(`/api/staff/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      if (res?.user) {
        setUsers((prev) => prev.map((u) => (u.id === id ? res.user : u)));
      }
    })();
  };

  const deleteUser = (id: string) => {
    void (async () => {
      const res = await requestJson(`/api/staff/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res?.ok) {
        setUsers((prev) => prev.filter((u) => u.id !== id));
      }
    })();
  };

  // ---- Notifications & Backup ----
  const markAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    void requestJson('/api/notifications/mark-all-read', { method: 'POST' });
  };

  const clearAllDemoData = async (): Promise<boolean> => {
    const res = await requestJson('/api/admin/clear-all-data', { method: 'POST' });
    if (res?.ok) {
      await refreshData();
      return true;
    }
    return false;
  };

  const downloadJsonObject = (obj: unknown, filename: string) => {
    const jsonString = JSON.stringify(obj, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const exportFullBackup = async (): Promise<{
    ok: boolean;
    backup?: BackupV2Document;
    notes?: string[];
    error?: string;
  }> => {
    try {
      const res = await authFetch('/api/backup/export');
      if (!res.ok) {
        const msg = await parseApiError(res);
        showError(msg);
        return { ok: false, error: msg };
      }
      const backup = (await res.json()) as BackupV2Document;
      const dateStr = getCairoDateString();
      downloadJsonObject(backup, `csz_backup_v2_${dateStr}.json`);
      await refreshData();
      return { ok: true, backup, notes: backup.metadata?.notes || [] };
    } catch {
      const msg = 'تعذّر تصدير النسخة الاحتياطية من الخادم.';
      showError(msg);
      return { ok: false, error: msg };
    }
  };

  const exportDatabase = async (): Promise<boolean> => {
    const res = await exportFullBackup();
    return res.ok;
  };

  const previewBackup = async (
    jsonData: unknown,
  ): Promise<{ ok: boolean; preview?: BackupPreviewResult; error?: string }> => {
    try {
      const res = await authFetch('/api/backup/preview', {
        method: 'POST',
        body: JSON.stringify({ backup: jsonData }),
      });
      if (!res.ok) {
        const msg = await parseApiError(res);
        showError(msg);
        return { ok: false, error: msg };
      }
      const preview = (await res.json()) as BackupPreviewResult;
      return { ok: true, preview };
    } catch {
      const msg = 'تعذّر فحص ملف النسخة الاحتياطية.';
      showError(msg);
      return { ok: false, error: msg };
    }
  };

  const createPreRestoreBackup = async (): Promise<{
    ok: boolean;
    snapshot?: PreRestoreSnapshotResponse;
    error?: string;
  }> => {
    try {
      const res = await authFetch('/api/backup/pre-restore-backup', {
        method: 'POST',
      });
      if (!res.ok) {
        const msg = await parseApiError(res);
        showError(msg);
        return { ok: false, error: msg };
      }
      const snapshot = (await res.json()) as PreRestoreSnapshotResponse;
      const dateStr = getCairoFilenameTimestamp();
      downloadJsonObject(snapshot.backup, `csz_pre_restore_safety_${dateStr}.json`);
      await refreshData();
      return { ok: true, snapshot };
    } catch {
      const msg = 'تعذّر إنشاء نسخة الأمان المسبقة.';
      showError(msg);
      return { ok: false, error: msg };
    }
  };

  const restoreBackup = async (params: {
    backup: unknown;
    mode: BackupRestoreMode;
    preRestoreToken?: string;
    confirmReplace?: boolean;
    confirmationPhrase?: string;
  }): Promise<{
    ok: boolean;
    result?: BackupRestoreResult;
    error?: string;
    code?: string;
    requiresNewPreRestoreBackup?: boolean;
    statusCode?: number;
  }> => {
    try {
      const res = await authFetch('/api/backup/import', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const parsedBody = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
        const msg =
          (parsedBody && typeof parsedBody.error === 'string' && parsedBody.error) ||
          (await parseApiError(res));
        showError(msg);
        return {
          ok: false,
          error: msg,
          code: typeof parsedBody?.code === 'string' ? parsedBody.code : undefined,
          requiresNewPreRestoreBackup: parsedBody?.requiresNewPreRestoreBackup === true,
          statusCode: res.status,
        };
      }
      await refreshData();
      return { ok: true, result: body as BackupRestoreResult };
    } catch {
      const msg = 'تعذّر استعادة النسخة الاحتياطية.';
      showError(msg);
      return { ok: false, error: msg };
    }
  };

  const importDatabase = async (jsonData: unknown): Promise<{ ok: boolean; error?: string }> => {
    const res = await restoreBackup({ backup: jsonData, mode: 'empty_workspace' });
    return { ok: res.ok, error: res.error };
  };

  const currentRole: UserRole = authUser?.role || 'technician';
  const activeUserName = authUser?.displayName || '';
  const securityAlertCount = serverSecurityAlertCount;
  const reportsInvoices = reportsDataset.loaded ? reportsDataset.invoices : invoices;
  const reportsPayments = reportsDataset.loaded ? reportsDataset.payments : payments;
  const reportsExpenses = reportsDataset.loaded ? reportsDataset.expenses : expenses;
  const reportsInvoiceReturns = reportsDataset.loaded ? reportsDataset.invoiceReturns : invoiceReturns;

  return (
    <WorkshopContext.Provider
      value={{
        authUser,
        isAuthLoading,
        authError,
        needsOwnerSetup,
        setupProtected,
        signInWithUsername,
        setupOwnerAccount,
        resetOwnerAccount,
        signOutUser,
        toastError,
        clearToastError,
        refreshData,
        appAccounts,
        loadAppAccounts,
        createAppAccount,
        updateAppAccount,
        deleteAppAccount,
        currentRole,
        activeUserName,
        themeMode,
        toggleTheme,
        settings,
        updateSettings,
        uploadLogo,
        customers,
        vehicles,
        workOrders,
        parts,
        suppliers,
        purchaseOrders,
        invoices,
        invoicesPagination,
        loadInvoicesPage,
        fetchInvoiceById,
        payments,
        expenses,
        cashBoxes,
        cashBoxTransfers,
        shiftClosures,
        serviceBookings,
        supplierPayments,
        invoiceReturns,
        notifications,
        activityLogs,
        activityLogsPagination,
        loadActivityLogsPage,
        securityAlertCount,
        reportsInvoices,
        reportsPayments,
        reportsExpenses,
        reportsInvoiceReturns,
        ensureReportsData,
        isLoadingReportsData,
        users,
        addUser,
        updateUser,
        deleteUser,
        addWorkOrder,
        updateWorkOrder,
        updateWorkOrderStatus,
        addServiceToWorkOrder,
        removeServiceFromWorkOrder,
        addPartToWorkOrder,
        removePartFromWorkOrder,
        convertWorkOrderToInvoice,
        addServiceBooking,
        updateServiceBooking,
        convertBookingToWorkOrder,
        deleteServiceBooking,
        addCustomer,
        updateCustomer,
        deleteCustomer,
        addVehicle,
        updateVehicle,
        deleteVehicle,
        deleteWorkOrder,
        addPart,
        updatePart,
        deletePart,
        adjustPartStock,
        addSupplier,
        deleteSupplier,
        addPurchaseOrder,
        receivePurchaseOrder,
        recordSupplierPayment,
        deleteSupplierPayment,
        updateInvoiceDiscount,
        recordPayment,
        createInvoiceReturn,
        cancelInvoice,
        deleteInvoice,
        addExpense,
        deleteExpense,
        transferBetweenCashBoxes,
        closeDailyShift,
        markAllNotificationsRead,
        clearAllDemoData,
        exportDatabase,
        exportFullBackup,
        previewBackup,
        createPreRestoreBackup,
        restoreBackup,
        importDatabase,
      }}
    >
      {children}
    </WorkshopContext.Provider>
  );
};

export const useWorkshop = () => {
  const context = useContext(WorkshopContext);
  if (!context) {
    throw new Error('useWorkshop must be used within a WorkshopProvider');
  }
  return context;
};
