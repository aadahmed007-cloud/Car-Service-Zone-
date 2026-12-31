import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wrench,
  Search,
  Bell,
  Moon,
  Sun,
  Shield,
  AlertTriangle,
  FileText,
  UserPlus,
  Truck,
  LogOut,
  Receipt,
  Car,
  Users,
  X,
  Zap,
  CalendarClock,
  CreditCard,
  Wallet,
  ChevronDown,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { UserRole } from '../../types';
import { sanitizeLogoUrl } from '../../utils/urlSecurity';

interface NavbarProps {
  onOpenNewWorkOrder: () => void;
  onOpenNewBooking?: () => void;
  onOpenQuickInvoice?: () => void;
  onOpenQuickPayment?: () => void;
  onOpenNewExpense?: () => void;
  onSelectWorkOrder: (id: string) => void;
  onSelectInvoice?: (id: string) => void;
  onSelectCustomer?: (id: string) => void;
  onOpenNewCustomer?: () => void;
  onOpenNewSupplier?: () => void;
  setActiveTab?: (tab: string) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenNewWorkOrder,
  onOpenNewBooking,
  onOpenQuickInvoice,
  onOpenQuickPayment,
  onOpenNewExpense,
  onSelectWorkOrder,
  onSelectInvoice,
  onSelectCustomer,
  onOpenNewCustomer,
  onOpenNewSupplier,
  setActiveTab,
}) => {
  const {
    currentRole,
    activeUserName,
    themeMode,
    toggleTheme,
    signOutUser,
    settings,
    notifications,
    markAllNotificationsRead,
    workOrders,
    invoices,
    vehicles,
    customers,
  } = useWorkshop();

  const [showNotifications, setShowNotifications] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchResults, setShowSearchResults] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const notificationsContainerRef = useRef<HTMLDivElement>(null);
  const quickActionsContainerRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const safeLogoUrl = sanitizeLogoUrl(settings.logoUrl);

  const roleLabels: Record<UserRole, { label: string; bg: string; text: string }> = {
    owner: { label: 'مالك / مدير الورشة', bg: 'bg-orange-500/20', text: 'text-orange-400' },
    accountant: { label: 'محاسب', bg: 'bg-blue-500/20', text: 'text-blue-400' },
    receptionist: { label: 'موظف استقبال', bg: 'bg-emerald-500/20', text: 'text-emerald-400' },
    technician: { label: 'فني صيانة', bg: 'bg-purple-500/20', text: 'text-purple-400' },
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        setShowSearchResults(true);
      } else if (e.key === 'Escape') {
        setShowSearchResults(false);
        setShowNotifications(false);
        setShowQuickActions(false);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchContainerRef.current && !searchContainerRef.current.contains(target)) {
        setShowSearchResults(false);
      }
      if (notificationsContainerRef.current && !notificationsContainerRef.current.contains(target)) {
        setShowNotifications(false);
      }
      if (quickActionsContainerRef.current && !quickActionsContainerRef.current.contains(target)) {
        setShowQuickActions(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingWorkOrders = useMemo(() => {
    if (!normalizedQuery) return [];
    return workOrders
      .filter(
        (w) =>
          w.id.toLowerCase().includes(normalizedQuery) ||
          w.customerName.toLowerCase().includes(normalizedQuery) ||
          w.plateNumber.toLowerCase().includes(normalizedQuery) ||
          w.vehicleName.toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 6);
  }, [workOrders, normalizedQuery]);

  const matchingInvoices = useMemo(() => {
    if (!normalizedQuery || currentRole === 'technician') return [];
    return invoices
      .filter(
        (inv) =>
          inv.id.toLowerCase().includes(normalizedQuery) ||
          inv.customerName.toLowerCase().includes(normalizedQuery) ||
          inv.plateNumber.toLowerCase().includes(normalizedQuery) ||
          inv.vehicleName.toLowerCase().includes(normalizedQuery) ||
          (inv.workOrderId || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 6);
  }, [invoices, normalizedQuery, currentRole]);

  const matchingVehicles = useMemo(() => {
    if (!normalizedQuery) return [];
    return vehicles
      .filter(
        (v) =>
          v.plateNumber.toLowerCase().includes(normalizedQuery) ||
          v.make.toLowerCase().includes(normalizedQuery) ||
          v.model.toLowerCase().includes(normalizedQuery) ||
          (v.customerName || '').toLowerCase().includes(normalizedQuery) ||
          (v.chassisNumber || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 6);
  }, [vehicles, normalizedQuery]);

  const matchingCustomers = useMemo(() => {
    if (!normalizedQuery) return [];
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.phone || '').toLowerCase().includes(normalizedQuery) ||
          (c.email || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 6);
  }, [customers, normalizedQuery]);

  const hasAnySearchResults =
    matchingWorkOrders.length > 0 ||
    matchingInvoices.length > 0 ||
    matchingVehicles.length > 0 ||
    matchingCustomers.length > 0;

  const clearAndCloseSearch = () => {
    setShowSearchResults(false);
    setSearchQuery('');
  };

  return (
    <header className="sticky top-0 z-40 bg-[#0F172A]/90 backdrop-blur-md border-b border-slate-800 text-slate-100 no-print">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 md:py-0 md:h-16 flex flex-wrap md:flex-nowrap items-center justify-between gap-2 md:gap-4">
        {/* Right Section: Workshop Brand Logo */}
        <button
          type="button"
          onClick={() => setActiveTab?.('dashboard')}
          className="order-1 flex items-center gap-2.5 sm:gap-3 cursor-pointer group text-right hover:opacity-95 transition-all shrink-0"
          title="الرئيسية - العودة للوحة التحكم"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-slate-900 border border-slate-700/80 overflow-hidden flex items-center justify-center text-white shadow-lg shadow-black/40 shrink-0 group-hover:border-orange-500/50 transition-colors">
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt="Car Service Zone Logo"
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <Wrench className="w-5 h-5 text-orange-400 group-hover:scale-110 transition-transform" />
            )}
          </div>
          <div className="hidden sm:block">
            <h1 className="font-extrabold text-base leading-tight text-white flex items-center gap-2 group-hover:text-orange-400 transition-colors">
              {settings.name || 'Car Service Zone'}
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-800 text-orange-400 border border-slate-700">
                مركز صيانة معتمد
              </span>
            </h1>
            <p className="text-xs text-slate-400 font-medium">{settings.tagline}</p>
          </div>
        </button>

        {/* Center: Global Search Bar */}
        <div ref={searchContainerRef} className="order-3 md:order-2 w-full md:w-auto md:flex-1 md:max-w-md min-w-0 relative">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowSearchResults(true);
              }}
              onFocus={() => setShowSearchResults(true)}
              placeholder="بحث شامل: اللوحة، العميل، الفاتورة، أو رقم الكارت..."
              className="w-full bg-slate-900/80 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-8 md:pr-10 md:pl-16 py-2 md:py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none transition-all"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={clearAndCloseSearch}
                title="مسح البحث"
                aria-label="مسح البحث"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-800 border border-slate-700 rounded absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                Ctrl+K
              </kbd>
            )}
          </div>

          {/* Search Results Popover */}
          {showSearchResults && normalizedQuery.length > 0 && (
            <div className="absolute top-full mt-2 w-full bg-[#0F172A] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden z-50 divide-y divide-slate-800 max-h-96 overflow-y-auto">
              {!hasAnySearchResults ? (
                <div className="p-4 text-center text-xs text-slate-400">
                  لا توجد نتائج مطابقة لـ "{searchQuery.trim()}"
                </div>
              ) : (
                <>
                  {matchingWorkOrders.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-orange-400 px-2 mb-1 flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5" /> أوامر الشغل ({matchingWorkOrders.length})
                      </div>
                      {matchingWorkOrders.map((wo) => (
                        <button
                          key={wo.id}
                          type="button"
                          onClick={() => {
                            onSelectWorkOrder(wo.id);
                            setActiveTab?.('workorders');
                            clearAndCloseSearch();
                          }}
                          className="w-full text-right p-2 rounded-lg hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                        >
                          <div className="truncate">
                            <span className="font-mono font-bold text-slate-200 ml-2">{wo.id}</span>
                            <span className="text-slate-400">
                              {wo.vehicleName} · <span className="font-mono text-orange-300">{wo.plateNumber}</span>
                            </span>
                          </div>
                          <span className="text-[11px] text-orange-400 font-bold shrink-0">{wo.customerName}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {matchingInvoices.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-emerald-400 px-2 mb-1 flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5" /> الفواتير ({matchingInvoices.length})
                      </div>
                      {matchingInvoices.map((inv) => (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => {
                            if (onSelectInvoice) {
                              onSelectInvoice(inv.id);
                            } else {
                              setActiveTab?.('invoices');
                            }
                            clearAndCloseSearch();
                          }}
                          className="w-full text-right p-2 rounded-lg hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                        >
                          <div className="truncate">
                            <span className="font-mono font-bold text-slate-200 ml-2">{inv.id}</span>
                            <span className="text-slate-400">
                              {inv.customerName} · <span className="font-mono">{inv.plateNumber}</span>
                            </span>
                          </div>
                          <span className="text-[11px] font-extrabold text-emerald-400 tabular-nums shrink-0">
                            {inv.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {matchingVehicles.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-amber-400 px-2 mb-1 flex items-center gap-1.5">
                        <Car className="w-3.5 h-3.5" /> السيارات واللوحات ({matchingVehicles.length})
                      </div>
                      {matchingVehicles.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            if (onSelectCustomer && v.customerId) {
                              onSelectCustomer(v.customerId);
                            } else {
                              setActiveTab?.('customers');
                            }
                            clearAndCloseSearch();
                          }}
                          className="w-full text-right p-2 rounded-lg hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                        >
                          <div className="truncate">
                            <span className="font-mono font-bold text-amber-300 ml-2">{v.plateNumber}</span>
                            <span className="text-slate-300">
                              {v.make} {v.model} ({v.year})
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">{v.customerName}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {matchingCustomers.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-blue-400 px-2 mb-1 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5" /> العملاء ({matchingCustomers.length})
                      </div>
                      {matchingCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            if (onSelectCustomer) {
                              onSelectCustomer(c.id);
                            } else {
                              setActiveTab?.('customers');
                            }
                            clearAndCloseSearch();
                          }}
                          className="w-full text-right p-2 rounded-lg hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                        >
                          <span className="font-bold text-slate-200">{c.name}</span>
                          <span className="text-slate-400 text-[11px] font-mono" dir="ltr">
                            {c.phone}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Left Section: Role Selector, Notifications, Theme & User */}
        <div className="order-2 md:order-3 flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onOpenNewCustomer && (
            <button
              type="button"
              onClick={onOpenNewCustomer}
              className="flex items-center justify-center w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-blue-400 border border-slate-700/60 transition-all cursor-pointer"
              title="إضافة عميل جديد"
              aria-label="إضافة عميل جديد"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          )}

          {onOpenNewSupplier && (
            <button
              type="button"
              onClick={onOpenNewSupplier}
              className="flex items-center justify-center w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700/60 transition-all cursor-pointer"
              title="إضافة مورد جديد"
              aria-label="إضافة مورد جديد"
            >
              <Truck className="w-4 h-4" />
            </button>
          )}

          {/* Global Quick Actions Dropdown */}
          {currentRole !== 'technician' && (
            <div ref={quickActionsContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setShowQuickActions((prev) => !prev)}
                className="flex items-center gap-1 sm:gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold text-xs px-2.5 sm:px-3 py-2 rounded-xl shadow-lg shadow-orange-500/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="اختصارات سريعة"
                aria-label="اختصارات سريعة"
              >
                <Zap className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">إجراء سريع</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {showQuickActions && (
                <div className="absolute left-0 mt-2 w-56 max-w-[calc(100vw-1.5rem)] bg-[#0F172A] border border-slate-700 rounded-2xl shadow-2xl p-1.5 z-50 space-y-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowQuickActions(false);
                      onOpenNewWorkOrder();
                    }}
                    className="w-full text-right px-3 py-2 rounded-xl hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    <Wrench className="w-4 h-4 text-orange-400" />
                    <span>+ كارت صيانة جديد</span>
                  </button>

                  {onOpenNewBooking && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickActions(false);
                        onOpenNewBooking();
                      }}
                      className="w-full text-right px-3 py-2 rounded-xl hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2.5 cursor-pointer transition-colors"
                    >
                      <CalendarClock className="w-4 h-4 text-purple-400" />
                      <span>+ حجز موعد / عرض سعر</span>
                    </button>
                  )}

                  {onOpenQuickInvoice && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickActions(false);
                        onOpenQuickInvoice();
                      }}
                      className="w-full text-right px-3 py-2 rounded-xl hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2.5 cursor-pointer transition-colors"
                    >
                      <Receipt className="w-4 h-4 text-blue-400" />
                      <span>إصدار فاتورة سريعة</span>
                    </button>
                  )}

                  {onOpenQuickPayment && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickActions(false);
                        onOpenQuickPayment();
                      }}
                      className="w-full text-right px-3 py-2 rounded-xl hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2.5 cursor-pointer transition-colors"
                    >
                      <CreditCard className="w-4 h-4 text-emerald-400" />
                      <span>تحصيل دفعة من فاتورة</span>
                    </button>
                  )}

                  {onOpenNewExpense && (currentRole === 'owner' || currentRole === 'accountant') && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickActions(false);
                        onOpenNewExpense();
                      }}
                      className="w-full text-right px-3 py-2 rounded-xl hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2.5 cursor-pointer transition-colors"
                    >
                      <Wallet className="w-4 h-4 text-amber-400" />
                      <span>تسجيل مصروف سريع</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Role Badge */}
          <div
            className={`flex items-center gap-2 p-2 sm:px-3 sm:py-1.5 rounded-xl border border-slate-700/60 ${roleLabels[currentRole].bg}`}
            title={roleLabels[currentRole].label}
          >
            <Shield className={`w-4 h-4 ${roleLabels[currentRole].text}`} />
            <div className="text-right hidden md:block">
              <span className={`block text-xs font-bold ${roleLabels[currentRole].text}`}>
                {roleLabels[currentRole].label}
              </span>
            </div>
          </div>

          {/* Theme Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 transition-colors cursor-pointer"
            title={themeMode === 'dark' ? 'التحول للوضع المضيء' : 'التحول للوضع المظلم'}
            aria-label={themeMode === 'dark' ? 'التحول للوضع المضيء' : 'التحول للوضع المظلم'}
          >
            {themeMode === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-400" />}
          </button>

          {/* Notifications Dropdown */}
          <div ref={notificationsContainerRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifications(!showNotifications);
                if (!showNotifications) markAllNotificationsRead();
              }}
              aria-label={unreadCount > 0 ? `الإشعارات والتنبيهات (${unreadCount} غير مقروء)` : 'الإشعارات والتنبيهات'}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 relative transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-500 text-[10px] font-extrabold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute left-0 mt-2 w-[min(20rem,calc(100vw-1.5rem))] bg-[#0F172A] border border-slate-700 rounded-2xl shadow-2xl p-3 z-50">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-2">
                  <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-orange-400" /> الإشعارات والتنبيهات
                  </h4>
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-[10px] text-orange-400 hover:underline cursor-pointer"
                  >
                    تحديد الكل كمقروء
                  </button>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <div className="text-center text-[11px] text-slate-500 py-4">لا توجد إشعارات حالياً</div>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-right text-xs">
                        <div className="font-bold text-slate-200 flex items-center justify-between mb-0.5">
                          <span className="flex items-center gap-1">
                            {n.type === 'stock' && <AlertTriangle className="w-3.5 h-3.5 text-red-400" />}
                            {n.type === 'workorder' && <Wrench className="w-3.5 h-3.5 text-orange-400" />}
                            {n.type === 'invoice' && <FileText className="w-3.5 h-3.5 text-emerald-400" />}
                            {n.title}
                          </span>
                          <span className="text-[10px] text-slate-500">{n.date}</span>
                        </div>
                        <p className="text-[11px] text-slate-400">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Mobile Sign Out Button */}
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="sm:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-red-500/40 hover:text-red-400 text-slate-400 transition-colors cursor-pointer"
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
          >
            <LogOut className="w-4 h-4" />
          </button>

          {/* User Profile Avatar */}
          <div className="hidden sm:flex items-center gap-2 pr-2 border-r border-slate-800">
            <div className="w-8 h-8 rounded-full bg-slate-800 border border-orange-500/40 flex items-center justify-center text-xs font-bold text-orange-400">
              {(activeUserName || 'م').charAt(0)}
            </div>
            <div className="text-right hidden xl:block">
              <span className="block text-xs font-bold text-slate-200">{activeUserName}</span>
              <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> متصل
              </span>
            </div>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-red-500/40 hover:text-red-400 text-slate-400 transition-colors cursor-pointer"
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
