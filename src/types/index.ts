export type UserRole = 'owner' | 'accountant' | 'receptionist' | 'technician';

export type WorkOrderStatus =
  | 'pending'
  | 'in_progress'
  | 'waiting_parts'
  | 'waiting_invoice'
  | 'ready'
  | 'delivered'
  | 'cancelled';

export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'cancelled';

export type PaymentMethod = 'cash' | 'card' | 'transfer';

export type ExpenseCategory = 'إيجار' | 'قطع غيار' | 'رواتب' | 'فواتير خدمات' | 'صيانة دورية' | 'نثريات';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface AuthUserProfile {
  id: number;
  uid: string;
  workspaceId: number;
  email: string;
  username?: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
}

export interface AppAccount {
  id: number;
  username: string | null;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  hasPassword: boolean;
  lastLoginAt: string | null;
}

export interface User {
  id: string;
  name: string;
  username: string;
  role: UserRole;
  phone: string;
  avatar?: string;
  isActive: boolean;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  createdAt: string;
}

export interface Vehicle {
  id: string;
  customerId: string;
  customerName: string;
  plateNumber: string;
  make: string;
  model: string;
  year: number;
  chassisNumber: string;
  color: string;
  currentMileage: number;
}

export interface WorkOrderService {
  id: string;
  serviceId: string;
  serviceName: string;
  cost: number;
  technicianId: string;
  technicianName: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface WorkOrderPart {
  id: string;
  partId: string;
  partName: string;
  partSku: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface WorkOrder {
  id: string;
  vehicleId: string;
  customerId: string;
  customerName: string;
  vehicleName: string;
  plateNumber: string;
  chassisNumber: string;
  currentMileage: number;
  technicianId: string;
  technicianName: string;
  status: WorkOrderStatus;
  reportedIssues: string;
  inspectionNotes?: string;
  checkInDate: string;
  estimatedCompletionDate?: string;
  completionDate?: string;
  services: WorkOrderService[];
  parts: WorkOrderPart[];
  laborTotal: number;
  partsTotal: number;
  estimatedCost: number;
  finalCost: number;
  invoiceId?: string;
  createdBy: string;
}

export interface Part {
  id: string;
  sku: string;
  name: string;
  category: string;
  quantityInStock: number;
  reorderLevel: number;
  purchasePrice: number;
  salePrice: number;
  supplierId?: string;
  supplierName?: string;
  status: StockStatus;
}

export interface StockMovement {
  id: string;
  partId: string;
  partName: string;
  type: 'in' | 'out' | 'adjustment';
  quantity: number;
  reason: string;
  date: string;
  performedBy: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  totalOrders: number;
}

export interface PurchaseOrderItem {
  partId: string;
  partName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string;
  supplierName: string;
  orderDate: string;
  status: 'pending' | 'received' | 'cancelled';
  items: PurchaseOrderItem[];
  totalAmount: number;
  receivedDate?: string;
}

export interface Invoice {
  id: string;
  workOrderId: string;
  customerName: string;
  vehicleName: string;
  plateNumber: string;
  issueDate: string;
  subtotal: number;
  discount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  paymentMethod?: PaymentMethod;
  cashBox?: string;
  itemsSummary: Array<{ description: string; amount: number }>;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationReason?: string;
}

export interface Payment {
  id: string;
  invoiceId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  paymentDate: string;
  cashBox: string;
  receivedBy: string;
}

export interface Expense {
  id: string;
  category: ExpenseCategory;
  amount: number;
  expenseDate: string;
  description: string;
  cashBox: string;
  paidBy: string;
}

export interface CashBox {
  id: string;
  name: string;
  balance: number;
}

export interface CashBoxTransfer {
  id: string;
  fromCashBox: string;
  toCashBox: string;
  amount: number;
  transferDate: string;
  notes?: string;
  createdBy: string;
}

export interface ShiftClosure {
  id: string;
  cashBox: string;
  shiftDate: string;
  expectedBalance: number;
  countedBalance: number;
  difference: number;
  cashCollected: number;
  cardCollected: number;
  transferCollected: number;
  expensesTotal: number;
  notes?: string;
  closedBy: string;
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  supplierName: string;
  purchaseOrderId?: string;
  amount: number;
  paymentMethod: PaymentMethod;
  cashBox: string;
  paymentDate: string;
  notes?: string;
  paidBy: string;
}

export interface InvoiceReturnItem {
  partId: string;
  partName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
}

export interface InvoiceReturn {
  id: string;
  invoiceId: string;
  workOrderId?: string;
  customerName: string;
  plateNumber: string;
  returnDate: string;
  reason: string;
  restockParts: boolean;
  returnedParts: InvoiceReturnItem[];
  serviceCreditAmount: number;
  subtotalCredit: number;
  taxCredit: number;
  totalCredit: number;
  refundAmount: number;
  refundCashBox?: string;
  createdBy: string;
}

export type BookingKind = 'appointment' | 'quote';
export type BookingStatus = 'scheduled' | 'quoted' | 'converted' | 'cancelled';

export interface ServiceBooking {
  id: string;
  kind: BookingKind;
  customerId: string;
  customerName: string;
  vehicleId: string;
  vehicleName: string;
  plateNumber: string;
  scheduledDate: string;
  scheduledTime?: string;
  requestedServices: string;
  estimatedCost: number;
  notes?: string;
  status: BookingStatus;
  workOrderId?: string;
  createdBy: string;
}

export interface WorkshopSettings {
  name: string;
  tagline: string;
  phone: string;
  email: string;
  address: string;
  vatNumber: string;
  vatPercentage: number;
  currency: string;
  invoicePrefix: string;
  workOrderPrefix: string;
  footerNote: string;
  logoUrl?: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: 'stock' | 'invoice' | 'workorder' | 'info';
  date: string;
  isRead: boolean;
}

export interface ActivityLog {
  id: string;
  userName: string;
  action: string;
  details: string;
  severity?: 'info' | 'warning' | 'critical';
  ipAddress?: string | null;
  timestamp: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
