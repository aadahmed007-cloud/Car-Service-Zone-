import React, { useEffect, useMemo, useState } from 'react';
import {
  Users, Car, Search, Plus, Phone, Mail, MapPin, Wrench, Trash2, Pencil,
  CheckCircle2, MessageCircle, Bell, CalendarClock, Receipt
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { Customer, Vehicle, WorkOrder } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { EditCustomerModal } from '../modals/EditCustomerModal';
import {
  buildMaintenanceReminderMessage,
  buildSafeTelUrl,
  buildSafeWhatsAppUrl,
  MaintenanceReminderInfo,
} from '../../utils/whatsapp';
import { getCairoDateString } from '../../utils/dateTime';

interface CustomersVehiclesViewProps {
  onOpenNewCustomer: () => void;
  onOpenNewVehicle: () => void;
  onSelectWorkOrder: (id: string) => void;
  setActiveTab: (tab: string) => void;
  selectedCustomerId?: string | null;
  onSelectCustomer?: (id: string | null) => void;
}

type MaintenanceStatus = 'overdue' | 'due_soon' | 'ok' | 'no_history';

interface VehicleMaintenanceMeta extends MaintenanceReminderInfo {
  status: MaintenanceStatus;
  visitCount: number;
  label: string;
}

const OIL_INTERVAL_KM = 10000;
const SERVICE_DUE_SOON_DAYS = 150;
const SERVICE_OVERDUE_DAYS = 180;

const parseIsoDate = (raw?: string | null): Date | null => {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatShortDate = (d: Date): string => getCairoDateString(d);

const computeVehicleMaintenance = (
  vehicle: Vehicle,
  allWorkOrders: WorkOrder[],
): VehicleMaintenanceMeta => {
  const vehicleOrders = allWorkOrders
    .filter((w) => w.vehicleId === vehicle.id && w.status !== 'cancelled')
    .sort((a, b) => (b.checkInDate || '').localeCompare(a.checkInDate || ''));

  const latestWo = vehicleOrders[0] || null;
  const lastMileage = Math.max(vehicle.currentMileage || 0, latestWo?.currentMileage || 0);
  const nextDueMileage = lastMileage > 0 ? lastMileage + OIL_INTERVAL_KM : OIL_INTERVAL_KM;

  if (!latestWo || !latestWo.checkInDate) {
    return {
      status: 'no_history',
      visitCount: vehicleOrders.length,
      lastServiceDate: null,
      lastMileage: lastMileage || null,
      nextDueDate: null,
      nextDueMileage,
      daysSinceLastService: null,
      label: 'لا توجد زيارات مسجلة',
    };
  }

  const lastDateObj = parseIsoDate(latestWo.checkInDate);
  if (!lastDateObj) {
    return {
      status: 'ok',
      visitCount: vehicleOrders.length,
      lastServiceDate: latestWo.checkInDate.substring(0, 10),
      lastMileage: lastMileage || null,
      nextDueDate: null,
      nextDueMileage,
      daysSinceLastService: null,
      label: 'سجل محفوظ',
    };
  }

  const now = new Date();
  const diffDays = Math.max(0, Math.floor((now.getTime() - lastDateObj.getTime()) / (1000 * 60 * 60 * 24)));
  const nextDateObj = new Date(lastDateObj.getTime() + SERVICE_OVERDUE_DAYS * 24 * 60 * 60 * 1000);

  let status: MaintenanceStatus = 'ok';
  let label = 'حالة منتظمة';
  if (diffDays >= SERVICE_OVERDUE_DAYS) {
    status = 'overdue';
    label = `متأخرة (${diffDays} يوم)`;
  } else if (diffDays >= SERVICE_DUE_SOON_DAYS) {
    status = 'due_soon';
    label = `قريبة الاستحقاق (${diffDays} يوم)`;
  }

  return {
    status,
    visitCount: vehicleOrders.length,
    lastServiceDate: latestWo.checkInDate.substring(0, 10),
    lastMileage: lastMileage || null,
    nextDueDate: formatShortDate(nextDateObj),
    nextDueMileage,
    daysSinceLastService: diffDays,
    label,
  };
};

const statusBadgeStyles: Record<MaintenanceStatus, string> = {
  overdue: 'bg-red-500/15 text-red-300 border-red-500/30',
  due_soon: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ok: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  no_history: 'bg-slate-800 text-slate-400 border-slate-700',
};

export const CustomersVehiclesView: React.FC<CustomersVehiclesViewProps> = ({
  onOpenNewCustomer,
  onOpenNewVehicle,
  onSelectWorkOrder,
  setActiveTab,
  selectedCustomerId: externalSelectedCustomerId,
  onSelectCustomer,
}) => {
  const { customers, vehicles, workOrders, invoices, deleteCustomer, deleteVehicle, settings } = useWorkshop();

  const [activeSubTab, setActiveSubTab] = useState<'customers' | 'vehicles'>('customers');
  const [followUpFilter, setFollowUpFilter] = useState<'all' | 'due'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    externalSelectedCustomerId || null,
  );
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (externalSelectedCustomerId) {
      setSelectedCustomerId(externalSelectedCustomerId);
      setActiveSubTab('customers');
      setFollowUpFilter('all');
      setSearchQuery('');
    }
  }, [externalSelectedCustomerId]);

  const handleSelectCustomer = (id: string | null) => {
    setSelectedCustomerId(id);
    onSelectCustomer?.(id);
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Confirmation Modal state
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const handleEditCustomerClick = (e: React.MouseEvent, cust: Customer) => {
    e.stopPropagation();
    setEditingCustomer(cust);
  };

  const handleDeleteCustomerClick = (e: React.MouseEvent, cust: Customer) => {
    e.stopPropagation();
    setConfirmConfig({
      isOpen: true,
      title: `حذف العميل: ${cust.name}`,
      message: `هل أنت متأكد من رغبتك في حذف العميل "${cust.name}" (${cust.phone})؟ سيتم حذف بيانات العميل نهائياً من سجلات الورشة.`,
      onConfirm: () => {
        deleteCustomer(cust.id);
        if (selectedCustomerId === cust.id) handleSelectCustomer(null);
      },
    });
  };

  const handleDeleteVehicleClick = (e: React.MouseEvent, veh: Vehicle) => {
    e.stopPropagation();
    setConfirmConfig({
      isOpen: true,
      title: `حذف المركبة: ${veh.make} ${veh.model}`,
      message: `هل أنت متأكد من حذف المركبة ذات رقم اللوحة (${veh.plateNumber}) الخاصة بالعميل (${veh.customerName})؟`,
      onConfirm: () => {
        deleteVehicle(veh.id);
      },
    });
  };

  // Precompute maintenance status per vehicle
  const vehicleMetaMap = useMemo(() => {
    const map = new Map<string, VehicleMaintenanceMeta>();
    for (const v of vehicles) {
      map.set(v.id, computeVehicleMaintenance(v, workOrders));
    }
    return map;
  }, [vehicles, workOrders]);

  // Precompute customer financial & follow-up metrics
  const customerStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        vehicleCount: number;
        visitCount: number;
        totalSpent: number;
        pendingBalance: number;
        lastVisitDate: string | null;
        needsFollowUp: boolean;
        primaryVehicle: Vehicle | null;
      }
    >();

    for (const c of customers) {
      const custVehicles = vehicles.filter((v) => v.customerId === c.id);
      const custOrders = workOrders
        .filter((w) => w.customerId === c.id && w.status !== 'cancelled')
        .sort((a, b) => (b.checkInDate || '').localeCompare(a.checkInDate || ''));

      const custOrderIds = new Set(custOrders.map((w) => w.id));
      const custInvoices = invoices.filter(
        (inv) => (inv.workOrderId && custOrderIds.has(inv.workOrderId)) || inv.customerName === c.name,
      );

      const totalSpent =
        custInvoices.length > 0
          ? custInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0)
          : custOrders.reduce((sum, wo) => sum + wo.finalCost, 0);
      const pendingBalance = custInvoices.reduce((sum, inv) => sum + Math.max(0, inv.remainingAmount), 0);

      const dueVehicle = custVehicles.find((v) => {
        const st = vehicleMetaMap.get(v.id)?.status;
        return st === 'overdue' || st === 'due_soon';
      });

      map.set(c.id, {
        vehicleCount: custVehicles.length,
        visitCount: custOrders.length,
        totalSpent,
        pendingBalance,
        lastVisitDate: custOrders[0]?.checkInDate ? custOrders[0].checkInDate.substring(0, 10) : null,
        needsFollowUp: Boolean(dueVehicle),
        primaryVehicle: dueVehicle || custVehicles[0] || null,
      });
    }
    return map;
  }, [customers, vehicles, workOrders, invoices, vehicleMetaMap]);

  const customersDueCount = useMemo(
    () => customers.filter((c) => customerStatsMap.get(c.id)?.needsFollowUp).length,
    [customers, customerStatsMap],
  );
  const vehiclesDueCount = useMemo(
    () =>
      vehicles.filter((v) => {
        const st = vehicleMetaMap.get(v.id)?.status;
        return st === 'overdue' || st === 'due_soon';
      }).length,
    [vehicles, vehicleMetaMap],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCustomers = customers.filter((c) => {
    const stats = customerStatsMap.get(c.id);
    if (followUpFilter === 'due' && !stats?.needsFollowUp) return false;
    if (!normalizedQuery) return true;
    const custPlates = vehicles
      .filter((v) => v.customerId === c.id)
      .map((v) => `${v.plateNumber} ${v.make} ${v.model}`.toLowerCase())
      .join(' ');
    return (
      c.name.toLowerCase().includes(normalizedQuery) ||
      c.phone.toLowerCase().includes(normalizedQuery) ||
      custPlates.includes(normalizedQuery)
    );
  });

  const filteredVehicles = vehicles.filter((v) => {
    const st = vehicleMetaMap.get(v.id)?.status;
    if (followUpFilter === 'due' && st !== 'overdue' && st !== 'due_soon') return false;
    if (!normalizedQuery) return true;
    return (
      v.plateNumber.toLowerCase().includes(normalizedQuery) ||
      v.make.toLowerCase().includes(normalizedQuery) ||
      v.model.toLowerCase().includes(normalizedQuery) ||
      v.customerName.toLowerCase().includes(normalizedQuery)
    );
  });

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || null;
  const selectedCustomerStats = selectedCustomer ? customerStatsMap.get(selectedCustomer.id) : null;
  const customerVehicles = selectedCustomer ? vehicles.filter((v) => v.customerId === selectedCustomer.id) : [];
  const customerWorkOrders = selectedCustomer
    ? workOrders
        .filter((w) => w.customerId === selectedCustomer.id)
        .sort((a, b) => (b.checkInDate || '').localeCompare(a.checkInDate || ''))
    : [];

  const getReminderUrlForVehicle = (phone: string, customerName: string, vehicle: Vehicle): string => {
    const meta = vehicleMetaMap.get(vehicle.id) || {
      lastServiceDate: null,
      lastMileage: vehicle.currentMileage || null,
      nextDueDate: null,
      nextDueMileage: (vehicle.currentMileage || 0) + OIL_INTERVAL_KM,
      daysSinceLastService: null,
    };
    const msg = buildMaintenanceReminderMessage(customerName, vehicle, meta, settings);
    return buildSafeWhatsAppUrl(phone, msg);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-orange-400" /> إدارة العملاء وسجل المركبات والمتابعة
          </h2>
          <p className="text-xs text-slate-400">
            سجل العملاء، تاريخ الصيانة، وتذكيرات واتساب التلقائية لموعد تغيير الزيت والصيانة القادمة
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={onOpenNewCustomer}
            className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة عميل جديد</span>
          </button>

          <button
            onClick={onOpenNewVehicle}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer"
          >
            <Car className="w-4 h-4 text-orange-400" />
            <span>إضافة مركبة</span>
          </button>
        </div>
      </div>

      {/* Navigation Sub-Tabs, Follow-up Filter & Search */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-[#0F172A] p-3 rounded-2xl border border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => {
                setActiveSubTab('customers');
                handleSelectCustomer(null);
              }}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'customers' ? 'bg-orange-500 text-white shadow-md' : 'text-slate-400 hover:text-white'
              }`}
            >
              دليل العملاء ({customers.length})
            </button>
            <button
              onClick={() => {
                setActiveSubTab('vehicles');
                handleSelectCustomer(null);
              }}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'vehicles' ? 'bg-orange-500 text-white shadow-md' : 'text-slate-400 hover:text-white'
              }`}
            >
              سجل المركبات ({vehicles.length})
            </button>
          </div>

          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setFollowUpFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                followUpFilter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              الكل
            </button>
            <button
              type="button"
              onClick={() => setFollowUpFilter('due')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                followUpFilter === 'due'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-amber-300'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>
                يحتاج متابعة صيانة ({activeSubTab === 'customers' ? customersDueCount : vehiclesDueCount})
              </span>
            </button>
          </div>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالاسم / الهاتف / رقم اللوحة..."
            className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Main Content Area */}
      {activeSubTab === 'customers' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Customers List (2 cols) */}
          <div className="lg:col-span-2 space-y-3">
            {filteredCustomers.map((cust) => {
              const stats = customerStatsMap.get(cust.id);
              const isSelected = selectedCustomerId === cust.id;
              const telUrl = buildSafeTelUrl(cust.phone);
              const reminderWaUrl = stats?.primaryVehicle
                ? getReminderUrlForVehicle(cust.phone, cust.name, stats.primaryVehicle)
                : buildSafeWhatsAppUrl(
                    cust.phone,
                    `مرحباً أ/ ${cust.name}، تذكير ودي من *${settings.name || 'مركز الصيانة'}* بمتابعة موعد الصيانة الدورية لسيارتك.`,
                  );

              return (
                <div
                  key={cust.id}
                  onClick={() => handleSelectCustomer(cust.id)}
                  className={`p-4 rounded-3xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-slate-800/90 border-orange-500 shadow-lg shadow-orange-500/10'
                      : 'bg-[#0F172A] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="font-extrabold text-sm text-white truncate">{cust.name}</h3>
                      {stats?.needsFollowUp && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                          <CalendarClock className="w-3 h-3" /> يحتاج متابعة
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] bg-slate-900 text-orange-400 font-bold px-2.5 py-1 rounded-full border border-slate-800 whitespace-nowrap">
                        {stats?.vehicleCount || 0} مركبات
                      </span>
                      <a
                        href={reminderWaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title="إرسال تذكير صيانة عبر واتساب"
                        className="p-1.5 text-emerald-400 hover:bg-emerald-500/15 rounded-lg transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>
                      {telUrl && (
                        <a
                          href={telUrl}
                          onClick={(e) => e.stopPropagation()}
                          title="اتصال هاتفي بالعميل"
                          className="p-1.5 text-blue-400 hover:bg-blue-500/15 rounded-lg transition-colors"
                        >
                          <Phone className="w-4 h-4" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={(e) => handleEditCustomerClick(e, cust)}
                        title="تعديل بيانات العميل"
                        aria-label={`تعديل بيانات ${cust.name}`}
                        className="p-1.5 text-slate-400 hover:text-orange-400 hover:bg-orange-500/10 rounded-lg transition-colors cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteCustomerClick(e, cust)}
                        title="حذف العميل"
                        aria-label={`حذف ${cust.name}`}
                        className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-300">
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-500" />
                      <span className="font-mono">{cust.phone}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        {stats?.visitCount || 0} زيارات
                        {stats?.lastVisitDate ? ` • آخر زيارة: ${stats.lastVisitDate}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Receipt className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="font-bold text-emerald-400">
                        {(stats?.totalSpent || 0).toLocaleString('ar-EG')} {settings.currency}
                      </span>
                      {(stats?.pendingBalance || 0) > 0 && (
                        <span className="text-[10px] text-amber-300 font-bold">
                          (متبقي {(stats?.pendingBalance || 0).toLocaleString('ar-EG')})
                        </span>
                      )}
                    </div>
                  </div>

                  {cust.address && (
                    <div className="flex items-center gap-1.5 mt-1.5 text-[11px] text-slate-400">
                      <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" /> {cust.address}
                    </div>
                  )}

                  {cust.notes && (
                    <p className="mt-2 text-[11px] text-slate-400 bg-slate-900/60 p-2 rounded-xl border border-slate-800">
                      ملاحظة: {cust.notes}
                    </p>
                  )}
                </div>
              );
            })}

            {filteredCustomers.length === 0 && (
              <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-10 text-center text-xs text-slate-500">
                {followUpFilter === 'due'
                  ? 'ممتاز! لا يوجد عملاء متأخرون عن موعد الصيانة حالياً.'
                  : 'لا يوجد عملاء مطابقون لعبارة البحث.'}
              </div>
            )}
          </div>

          {/* Selected Customer Detail Drawer (1 col) */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4 h-fit">
            {selectedCustomer ? (
              <div className="space-y-4">
                <div className="border-b border-slate-800 pb-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-extrabold text-white truncate">{selectedCustomer.name}</h3>
                      <p className="text-xs text-slate-400 font-mono">{selectedCustomer.phone}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingCustomer(selectedCustomer)}
                      className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5 text-orange-400" />
                      <span>تعديل</span>
                    </button>
                  </div>

                  {/* Quick contact row */}
                  <div className="flex items-center gap-2">
                    <a
                      href={
                        selectedCustomerStats?.primaryVehicle
                          ? getReminderUrlForVehicle(
                              selectedCustomer.phone,
                              selectedCustomer.name,
                              selectedCustomerStats.primaryVehicle,
                            )
                          : buildSafeWhatsAppUrl(
                              selectedCustomer.phone,
                              `مرحباً أ/ ${selectedCustomer.name}، تذكير ودي من *${settings.name || 'مركز الصيانة'}* بمتابعة موعد الصيانة الدورية.`,
                            )
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-bold py-2 rounded-xl transition-colors"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>تذكير صيانة واتساب</span>
                    </a>
                    {buildSafeTelUrl(selectedCustomer.phone) && (
                      <a
                        href={buildSafeTelUrl(selectedCustomer.phone)}
                        className="flex items-center justify-center gap-1.5 bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/35 text-xs font-bold px-3 py-2 rounded-xl transition-colors"
                      >
                        <Phone className="w-4 h-4" />
                        <span>اتصال</span>
                      </a>
                    )}
                  </div>

                  {/* Mini KPI summary */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 text-xs">
                      <span className="text-[10px] text-slate-400 block">إجمالي التعاملات</span>
                      <span className="font-extrabold text-emerald-400">
                        {(selectedCustomerStats?.totalSpent || 0).toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                    <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 text-xs">
                      <span className="text-[10px] text-slate-400 block">الرصيد المتبقي</span>
                      <span
                        className={`font-extrabold ${
                          (selectedCustomerStats?.pendingBalance || 0) > 0 ? 'text-amber-300' : 'text-slate-300'
                        }`}
                      >
                        {(selectedCustomerStats?.pendingBalance || 0).toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  </div>

                  {(selectedCustomer.email || selectedCustomer.address || selectedCustomer.notes) && (
                    <div className="space-y-1 text-[11px] text-slate-300 pt-1">
                      {selectedCustomer.email && (
                        <div className="flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="font-mono truncate">{selectedCustomer.email}</span>
                        </div>
                      )}
                      {selectedCustomer.address && (
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>{selectedCustomer.address}</span>
                        </div>
                      )}
                      {selectedCustomer.notes && (
                        <p className="text-slate-400 bg-slate-900/60 p-2 rounded-xl border border-slate-800 mt-1">
                          ملاحظة: {selectedCustomer.notes}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-orange-400 mb-2 flex items-center gap-1.5">
                    <Car className="w-4 h-4" /> سيارات العميل ومواعيد الصيانة
                  </h4>
                  <div className="space-y-2">
                    {customerVehicles.map((v) => {
                      const meta = vehicleMetaMap.get(v.id);
                      const waUrl = getReminderUrlForVehicle(selectedCustomer.phone, selectedCustomer.name, v);
                      return (
                        <div key={v.id} className="p-3 bg-slate-900 rounded-2xl border border-slate-800 text-xs space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-bold text-white">
                                {v.make} {v.model} ({v.year})
                              </div>
                              <div className="text-orange-400 font-mono font-bold mt-0.5">اللوحة: {v.plateNumber}</div>
                            </div>
                            {meta && (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${statusBadgeStyles[meta.status]}`}
                              >
                                {meta.label}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 space-y-0.5">
                            <div>العداد الحالي: {v.currentMileage.toLocaleString('ar-EG')} كم</div>
                            {meta?.nextDueMileage && (
                              <div className="text-emerald-400/90">
                                الزيت القادم: عند {meta.nextDueMileage.toLocaleString('ar-EG')} كم
                                {meta.nextDueDate ? ` (أو ${meta.nextDueDate})` : ''}
                              </div>
                            )}
                          </div>
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 hover:text-emerald-300 pt-0.5"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>إرسال تذكير تغيير الزيت</span>
                          </a>
                        </div>
                      );
                    })}
                    {customerVehicles.length === 0 && (
                      <p className="text-xs text-slate-500">لا توجد سيارات مسجلة لهذا العميل</p>
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-blue-400 mb-2 flex items-center gap-1.5">
                    <Wrench className="w-4 h-4" /> سجل أوامر الشغل والصيانة ({customerWorkOrders.length})
                  </h4>
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {customerWorkOrders.map((wo) => (
                      <button
                        key={wo.id}
                        onClick={() => {
                          onSelectWorkOrder(wo.id);
                          setActiveTab('workorders');
                        }}
                        className="w-full text-right p-2.5 bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-800 text-xs transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between font-bold text-slate-200">
                          <span className="font-mono">{wo.id}</span>
                          <span className="text-emerald-400">
                            {wo.finalCost.toLocaleString('ar-EG')} {settings.currency}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {wo.vehicleName} • {wo.checkInDate.substring(0, 10)}
                        </div>
                      </button>
                    ))}
                    {customerWorkOrders.length === 0 && (
                      <p className="text-xs text-slate-500">لا توجد أوامر شغل سابقة لهذا العميل</p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                اختر عميلاً من القائمة لعرض تفاصيل سياراته، مواعيد الصيانة، وسجل أوامر الشغل
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Vehicles Catalog Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredVehicles.map((veh) => {
            const meta = vehicleMetaMap.get(veh.id);
            const owner = customers.find((c) => c.id === veh.customerId);
            const waUrl = getReminderUrlForVehicle(owner?.phone || '', owner?.name || veh.customerName, veh);
            return (
              <div key={veh.id} className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2 gap-2">
                  <span className="text-sm font-extrabold text-white truncate">
                    {veh.make} {veh.model}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-mono font-bold text-orange-400 bg-orange-500/10 border border-orange-500/20 px-2.5 py-0.5 rounded-full">
                      {veh.plateNumber}
                    </span>
                    <button
                      onClick={(e) => handleDeleteVehicleClick(e, veh)}
                      title="حذف المركبة"
                      aria-label="حذف المركبة"
                      className="p-1 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs text-slate-300">
                  <p>
                    <span className="text-slate-500">المالك:</span>{' '}
                    <span className="font-bold">{veh.customerName}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">سنة الصنع:</span> {veh.year} • اللون: {veh.color}
                  </p>
                  <p>
                    <span className="text-slate-500">رقم الشاسيه VIN:</span>{' '}
                    <span className="font-mono text-slate-400">{veh.chassisNumber}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">عداد الكيلومترات:</span>{' '}
                    <span className="font-bold text-emerald-400">{veh.currentMileage.toLocaleString('ar-EG')} كم</span>
                  </p>
                </div>

                {meta && (
                  <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">حالة الصيانة ({meta.visitCount} زيارات)</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${statusBadgeStyles[meta.status]}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    {meta.lastServiceDate && (
                      <div className="text-slate-400">آخر خدمة: {meta.lastServiceDate}</div>
                    )}
                    {meta.nextDueMileage && (
                      <div className="text-emerald-400/90 font-bold">
                        الصيانة القادمة: {meta.nextDueMileage.toLocaleString('ar-EG')} كم
                        {meta.nextDueDate ? ` • ${meta.nextDueDate}` : ''}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-bold py-2 rounded-xl transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>تذكير صيانة واتساب</span>
                  </a>
                  {owner?.phone && buildSafeTelUrl(owner.phone) && (
                    <a
                      href={buildSafeTelUrl(owner.phone)}
                      title="اتصال بالمالك"
                      className="p-2 bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/35 rounded-xl transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}

          {filteredVehicles.length === 0 && (
            <div className="md:col-span-2 lg:col-span-3 bg-[#0F172A] border border-slate-800 rounded-3xl p-10 text-center text-xs text-slate-500">
              {followUpFilter === 'due'
                ? 'لا توجد سيارات تحتاج متابعة صيانة حالياً.'
                : 'لا توجد مركبات مطابقة لعبارة البحث.'}
            </div>
          )}
        </div>
      )}

      {/* Edit Customer Modal */}
      <EditCustomerModal
        isOpen={Boolean(editingCustomer)}
        customer={editingCustomer}
        onClose={() => setEditingCustomer(null)}
        onSaved={(updatedName, nameChanged) => {
          showToast(
            nameChanged
              ? `تم تحديث بيانات العميل "${updatedName}" ومزامنة السجلات المرتبطة بنجاح.`
              : `تم تحديث بيانات العميل "${updatedName}" بنجاح.`,
          );
        }}
      />

      {/* Confirmation Dialog */}
      <ConfirmModal
        isOpen={confirmConfig.isOpen}
        onClose={() => setConfirmConfig((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmConfig.onConfirm}
        title={confirmConfig.title}
        message={confirmConfig.message}
      />

      {/* Success Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white font-bold text-xs px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2 border border-emerald-500/40">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-slate-100">{toastMessage}</span>
        </div>
      )}

      {/* Floating Action Button (Mobile) */}
      <button
        onClick={activeSubTab === 'customers' ? onOpenNewCustomer : onOpenNewVehicle}
        className="fixed bottom-20 left-6 z-40 bg-gradient-to-r from-orange-500 to-amber-500 text-white p-4 rounded-full shadow-lg shadow-orange-500/30 flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95 transition-all"
        title={activeSubTab === 'customers' ? 'إضافة عميل جديد' : 'إضافة مركبة'}
        aria-label={activeSubTab === 'customers' ? 'إضافة عميل جديد' : 'إضافة مركبة'}
      >
        <Plus className="w-6 h-6" />
      </button>
    </div>
  );
};
