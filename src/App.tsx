import React, { Suspense, lazy, useState } from 'react';
import { Loader2, AlertCircle, X } from 'lucide-react';
import { WorkshopProvider, useWorkshop } from './context/WorkshopContext';
import { LoginScreen } from './components/auth/LoginScreen';
import { Navbar } from './components/layout/Navbar';
import { Sidebar } from './components/layout/Sidebar';
import { FooterNav } from './components/layout/FooterNav';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import type { QuickActionPickerMode } from './components/modals/QuickActionPickerModal';

// Code-split Views
const DashboardView = lazy(() =>
  import('./components/views/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const WorkOrdersView = lazy(() =>
  import('./components/views/WorkOrdersView').then((m) => ({ default: m.WorkOrdersView })),
);
const BookingsQuotesView = lazy(() =>
  import('./components/views/BookingsQuotesView').then((m) => ({ default: m.BookingsQuotesView })),
);
const InventoryView = lazy(() =>
  import('./components/views/InventoryView').then((m) => ({ default: m.InventoryView })),
);
const CustomersVehiclesView = lazy(() =>
  import('./components/views/CustomersVehiclesView').then((m) => ({ default: m.CustomersVehiclesView })),
);
const InvoicesPaymentsView = lazy(() =>
  import('./components/views/InvoicesPaymentsView').then((m) => ({ default: m.InvoicesPaymentsView })),
);
const ExpensesCashBoxView = lazy(() =>
  import('./components/views/ExpensesCashBoxView').then((m) => ({ default: m.ExpensesCashBoxView })),
);
const SuppliersPurchasingView = lazy(() =>
  import('./components/views/SuppliersPurchasingView').then((m) => ({ default: m.SuppliersPurchasingView })),
);
const ReportsView = lazy(() =>
  import('./components/views/ReportsView').then((m) => ({ default: m.ReportsView })),
);
const SettingsView = lazy(() =>
  import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView })),
);

// Code-split Modals
const NewWorkOrderModal = lazy(() =>
  import('./components/modals/NewWorkOrderModal').then((m) => ({ default: m.NewWorkOrderModal })),
);
const NewExpenseModal = lazy(() =>
  import('./components/modals/NewExpenseModal').then((m) => ({ default: m.NewExpenseModal })),
);
const NewPartModal = lazy(() =>
  import('./components/modals/NewPartModal').then((m) => ({ default: m.NewPartModal })),
);
const NewCustomerModal = lazy(() =>
  import('./components/modals/NewCustomerModal').then((m) => ({ default: m.NewCustomerModal })),
);
const NewVehicleModal = lazy(() =>
  import('./components/modals/NewVehicleModal').then((m) => ({ default: m.NewVehicleModal })),
);
const NewSupplierModal = lazy(() =>
  import('./components/modals/NewSupplierModal').then((m) => ({ default: m.NewSupplierModal })),
);
const NewPOModal = lazy(() =>
  import('./components/modals/NewPOModal').then((m) => ({ default: m.NewPOModal })),
);
const InvoiceModal = lazy(() =>
  import('./components/modals/InvoiceModal').then((m) => ({ default: m.InvoiceModal })),
);
const QuickActionPickerModal = lazy(() =>
  import('./components/modals/QuickActionPickerModal').then((m) => ({ default: m.QuickActionPickerModal })),
);

const ViewFallback: React.FC = () => (
  <div className="flex items-center justify-center py-24 text-slate-400 text-xs font-bold gap-2">
    <Loader2 className="w-5 h-5 animate-spin text-orange-400" />
    <span>جاري تحميل الصفحة...</span>
  </div>
);

export const AppContent: React.FC = () => {
  const { authUser, isAuthLoading, authError, currentRole, themeMode, toastError, clearToastError } = useWorkshop();
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [selectedWorkOrderId, setSelectedWorkOrderId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);

  // Modal Open States
  const [isNewWorkOrderOpen, setIsNewWorkOrderOpen] = useState(false);
  const [isNewExpenseOpen, setIsNewExpenseOpen] = useState(false);
  const [isNewPartOpen, setIsNewPartOpen] = useState(false);
  const [isNewCustomerOpen, setIsNewCustomerOpen] = useState(false);
  const [isNewVehicleOpen, setIsNewVehicleOpen] = useState(false);
  const [isNewSupplierOpen, setIsNewSupplierOpen] = useState(false);
  const [isNewPOOpen, setIsNewPOOpen] = useState(false);

  // Invoice & Quick Action Modal States
  const [invoiceWorkOrderId, setInvoiceWorkOrderId] = useState<string | null>(null);
  const [quickActionMode, setQuickActionMode] = useState<QuickActionPickerMode>(null);
  const [bookingCreateSignal, setBookingCreateSignal] = useState(0);

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-[#020617] text-slate-100 flex items-center justify-center font-cairo" dir="rtl">
        <div className="flex flex-col items-center gap-3 text-slate-300 text-sm font-bold">
          <Loader2 className="w-8 h-8 animate-spin text-orange-400" />
          <span>جاري التحقق من الجلسة وتحميل بيانات الورشة...</span>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <LoginScreen externalError={authError} />;
  }

  const handleOpenWorkOrder = (id: string) => {
    setSelectedWorkOrderId(id);
    setActiveTab('workorders');
  };

  const handleOpenInvoice = (id: string) => {
    setSelectedInvoiceId(id);
    setActiveTab('invoices');
  };

  const handleOpenCustomer = (id: string) => {
    setSelectedCustomerId(id);
    setActiveTab('customers');
  };

  const handleOpenInvoiceModalForWO = (id: string) => {
    setInvoiceWorkOrderId(id);
  };

  return (
    <div className={`min-h-screen w-full max-w-full overflow-x-clip bg-[#020617] text-slate-100 flex flex-col font-cairo theme-${themeMode}`}>
      {/* Top Navbar */}
      <Navbar
        onOpenNewWorkOrder={() => setIsNewWorkOrderOpen(true)}
        onOpenNewBooking={() => {
          setActiveTab('bookings');
          setBookingCreateSignal((n) => n + 1);
        }}
        onOpenQuickInvoice={() => setQuickActionMode('invoice')}
        onOpenQuickPayment={() => setQuickActionMode('payment')}
        onOpenNewExpense={() => setIsNewExpenseOpen(true)}
        onSelectWorkOrder={(id) => handleOpenWorkOrder(id)}
        onSelectInvoice={(id) => handleOpenInvoice(id)}
        onSelectCustomer={(id) => handleOpenCustomer(id)}
        onOpenNewCustomer={() => setIsNewCustomerOpen(true)}
        onOpenNewSupplier={() => setIsNewSupplierOpen(true)}
        setActiveTab={setActiveTab}
      />

      {/* Main Container */}
      <div className="flex-1 flex max-w-7xl w-full min-w-0 mx-auto px-3 sm:px-6 pt-3 sm:pt-5 gap-4 sm:gap-6">
        {/* Desktop Sidebar */}
        <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />

        {/* Main Workspace Dynamic Area */}
        <main className="flex-1 min-w-0 pb-20 md:pb-6">
          <ErrorBoundary resetKey={activeTab} scopeLabel="هذه الصفحة">
            <Suspense fallback={<ViewFallback />}>
              {activeTab === 'dashboard' && (
                <DashboardView
                  setActiveTab={setActiveTab}
                  onOpenNewWorkOrder={() => setIsNewWorkOrderOpen(true)}
                  onSelectWorkOrder={(id) => handleOpenWorkOrder(id)}
                  onOpenNewExpense={() => setIsNewExpenseOpen(true)}
                  onOpenNewPart={() => setIsNewPartOpen(true)}
                />
              )}

              {activeTab === 'workorders' && (
                <WorkOrdersView
                  selectedWorkOrderId={selectedWorkOrderId}
                  onSelectWorkOrder={setSelectedWorkOrderId}
                  onOpenNewWorkOrder={() => setIsNewWorkOrderOpen(true)}
                  onOpenInvoiceModal={handleOpenInvoiceModalForWO}
                />
              )}

              {activeTab === 'bookings' && (
                <BookingsQuotesView
                  onSelectWorkOrder={(id) => handleOpenWorkOrder(id)}
                  openCreateSignal={bookingCreateSignal}
                  onConsumeCreateSignal={() => setBookingCreateSignal(0)}
                />
              )}

              {activeTab === 'inventory' && (
                <InventoryView
                  onOpenNewPart={() => setIsNewPartOpen(true)}
                  onOpenNewPO={() => setIsNewPOOpen(true)}
                />
              )}

              {activeTab === 'customers' && (
                <CustomersVehiclesView
                  onOpenNewCustomer={() => setIsNewCustomerOpen(true)}
                  onOpenNewVehicle={() => setIsNewVehicleOpen(true)}
                  onSelectWorkOrder={(id) => handleOpenWorkOrder(id)}
                  setActiveTab={setActiveTab}
                  selectedCustomerId={selectedCustomerId}
                  onSelectCustomer={setSelectedCustomerId}
                />
              )}

              {activeTab === 'invoices' && (
                <InvoicesPaymentsView
                  onOpenInvoiceModal={handleOpenInvoiceModalForWO}
                  selectedInvoiceId={selectedInvoiceId}
                  onSelectInvoice={setSelectedInvoiceId}
                />
              )}

              {activeTab === 'expenses' && (
                <ExpensesCashBoxView
                  onOpenNewExpense={() => setIsNewExpenseOpen(true)}
                />
              )}

              {activeTab === 'suppliers' && (
                <SuppliersPurchasingView
                  onOpenNewSupplier={() => setIsNewSupplierOpen(true)}
                  onOpenNewPO={() => setIsNewPOOpen(true)}
                />
              )}

              {activeTab === 'reports' && (
                <ReportsView />
              )}

              {activeTab === 'settings' && currentRole === 'owner' && (
                <SettingsView />
              )}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Footer Navigation */}
      <div>
        <FooterNav activeTab={activeTab} setActiveTab={setActiveTab} />
      </div>

      {/* Modals */}
      <Suspense fallback={null}>
        {isNewWorkOrderOpen && (
          <NewWorkOrderModal
            isOpen={isNewWorkOrderOpen}
            onClose={() => setIsNewWorkOrderOpen(false)}
            onSuccess={(id) => handleOpenWorkOrder(id)}
          />
        )}

        {isNewExpenseOpen && (
          <NewExpenseModal
            isOpen={isNewExpenseOpen}
            onClose={() => setIsNewExpenseOpen(false)}
          />
        )}

        {isNewPartOpen && (
          <NewPartModal
            isOpen={isNewPartOpen}
            onClose={() => setIsNewPartOpen(false)}
          />
        )}

        {isNewCustomerOpen && (
          <NewCustomerModal
            isOpen={isNewCustomerOpen}
            onClose={() => setIsNewCustomerOpen(false)}
          />
        )}

        {isNewVehicleOpen && (
          <NewVehicleModal
            isOpen={isNewVehicleOpen}
            onClose={() => setIsNewVehicleOpen(false)}
          />
        )}

        {isNewSupplierOpen && (
          <NewSupplierModal
            isOpen={isNewSupplierOpen}
            onClose={() => setIsNewSupplierOpen(false)}
          />
        )}

        {isNewPOOpen && (
          <NewPOModal
            isOpen={isNewPOOpen}
            onClose={() => setIsNewPOOpen(false)}
          />
        )}

        {invoiceWorkOrderId && (
          <InvoiceModal
            workOrderId={invoiceWorkOrderId}
            isOpen={!!invoiceWorkOrderId}
            onClose={() => setInvoiceWorkOrderId(null)}
            onInvoiceCreated={() => setActiveTab('invoices')}
          />
        )}

        {quickActionMode && (
          <QuickActionPickerModal
            mode={quickActionMode}
            onClose={() => setQuickActionMode(null)}
            onSelectWorkOrderForInvoice={handleOpenInvoiceModalForWO}
          />
        )}
      </Suspense>

      {/* Global Server Error Toast */}
      {toastError && (
        <div className="fixed bottom-20 md:bottom-6 left-3 right-3 sm:right-auto sm:left-6 z-[110] sm:max-w-md flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 border border-red-500/40 text-red-300 shadow-2xl text-xs font-bold">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span className="flex-1">{toastError}</span>
          <button
            type="button"
            onClick={clearToastError}
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export function App() {
  return (
    <ErrorBoundary scopeLabel="التطبيق">
      <WorkshopProvider>
        <AppContent />
      </WorkshopProvider>
    </ErrorBoundary>
  );
}

export default App;
