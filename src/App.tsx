import React, { useState } from 'react';
import { Loader2, AlertCircle, X } from 'lucide-react';
import { WorkshopProvider, useWorkshop } from './context/WorkshopContext';
import { LoginScreen } from './components/auth/LoginScreen';
import { Navbar } from './components/layout/Navbar';
import { Sidebar } from './components/layout/Sidebar';
import { FooterNav } from './components/layout/FooterNav';
import { ErrorBoundary } from './components/common/ErrorBoundary';

// Views
import { DashboardView } from './components/views/DashboardView';
import { WorkOrdersView } from './components/views/WorkOrdersView';
import { BookingsQuotesView } from './components/views/BookingsQuotesView';
import { InventoryView } from './components/views/InventoryView';
import { CustomersVehiclesView } from './components/views/CustomersVehiclesView';
import { InvoicesPaymentsView } from './components/views/InvoicesPaymentsView';
import { ExpensesCashBoxView } from './components/views/ExpensesCashBoxView';
import { SuppliersPurchasingView } from './components/views/SuppliersPurchasingView';
import { ReportsView } from './components/views/ReportsView';
import { SettingsView } from './components/views/SettingsView';

// Modals
import { NewWorkOrderModal } from './components/modals/NewWorkOrderModal';
import { NewExpenseModal } from './components/modals/NewExpenseModal';
import { NewPartModal } from './components/modals/NewPartModal';
import { NewCustomerModal } from './components/modals/NewCustomerModal';
import { NewVehicleModal } from './components/modals/NewVehicleModal';
import { NewSupplierModal } from './components/modals/NewSupplierModal';
import { NewPOModal } from './components/modals/NewPOModal';
import { InvoiceModal } from './components/modals/InvoiceModal';
import { QuickActionPickerModal, QuickActionPickerMode } from './components/modals/QuickActionPickerModal';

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
    <div className={`min-h-screen bg-[#020617] text-slate-100 flex flex-col font-cairo theme-${themeMode}`}>
      {/* Top Navbar */}
      <div>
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
      </div>

      {/* Main Container */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 gap-6">
        {/* Desktop Sidebar */}
        <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />

        {/* Main Workspace Dynamic Area */}
        <main className="flex-1 min-w-0">
          <ErrorBoundary resetKey={activeTab} scopeLabel="هذه الصفحة">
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
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Footer Navigation */}
      <div>
        <FooterNav activeTab={activeTab} setActiveTab={setActiveTab} />
      </div>

      {/* Modals */}
      <NewWorkOrderModal
        isOpen={isNewWorkOrderOpen}
        onClose={() => setIsNewWorkOrderOpen(false)}
        onSuccess={(id) => handleOpenWorkOrder(id)}
      />

      <NewExpenseModal
        isOpen={isNewExpenseOpen}
        onClose={() => setIsNewExpenseOpen(false)}
      />

      <NewPartModal
        isOpen={isNewPartOpen}
        onClose={() => setIsNewPartOpen(false)}
      />

      <NewCustomerModal
        isOpen={isNewCustomerOpen}
        onClose={() => setIsNewCustomerOpen(false)}
      />

      <NewVehicleModal
        isOpen={isNewVehicleOpen}
        onClose={() => setIsNewVehicleOpen(false)}
      />

      <NewSupplierModal
        isOpen={isNewSupplierOpen}
        onClose={() => setIsNewSupplierOpen(false)}
      />

      <NewPOModal
        isOpen={isNewPOOpen}
        onClose={() => setIsNewPOOpen(false)}
      />

      <InvoiceModal
        workOrderId={invoiceWorkOrderId}
        isOpen={!!invoiceWorkOrderId}
        onClose={() => setInvoiceWorkOrderId(null)}
        onInvoiceCreated={() => setActiveTab('invoices')}
      />

      <QuickActionPickerModal
        mode={quickActionMode}
        onClose={() => setQuickActionMode(null)}
        onSelectWorkOrderForInvoice={handleOpenInvoiceModalForWO}
      />

      {/* Global Server Error Toast */}
      {toastError && (
        <div className="fixed bottom-6 left-6 z-[110] max-w-md flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 border border-red-500/40 text-red-300 shadow-2xl text-xs font-bold">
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
