import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  FileText,
  Plus,
  Search,
  Wrench,
  Car,
  User,
  Clock,
  Trash2,
  XCircle,
  ArrowLeft,
  CheckCircle2,
  X,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { BookingKind, ServiceBooking } from '../../types';
import { SERVICE_PACKAGES } from '../../utils/servicePackages';
import { getCairoDateString } from '../../utils/dateTime';

interface BookingsQuotesViewProps {
  onSelectWorkOrder: (id: string) => void;
  openCreateSignal?: number;
  onConsumeCreateSignal?: () => void;
}

type BookingFilterTab = 'all' | 'appointment' | 'quote' | 'converted';

export const BookingsQuotesView: React.FC<BookingsQuotesViewProps> = ({
  onSelectWorkOrder,
  openCreateSignal = 0,
  onConsumeCreateSignal,
}) => {
  const {
    serviceBookings,
    customers,
    vehicles,
    settings,
    currentRole,
    addServiceBooking,
    updateServiceBooking,
    convertBookingToWorkOrder,
    deleteServiceBooking,
  } = useWorkshop();

  const canManage = currentRole !== 'technician';

  const [activeFilter, setActiveFilter] = useState<BookingFilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Create form state
  const [kind, setKind] = useState<BookingKind>('appointment');
  const [customerId, setCustomerId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [scheduledDate, setScheduledDate] = useState(() => getCairoDateString());
  const [scheduledTime, setScheduledTime] = useState('10:00');
  const [requestedServices, setRequestedServices] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (openCreateSignal > 0 && canManage) {
      setIsModalOpen(true);
      onConsumeCreateSignal?.();
    }
  }, [openCreateSignal, canManage, onConsumeCreateSignal]);

  const customerVehicles = useMemo(
    () => (customerId ? vehicles.filter((v) => v.customerId === customerId) : vehicles),
    [vehicles, customerId],
  );

  const handleCustomerChange = (nextCustomerId: string) => {
    setCustomerId(nextCustomerId);
    const firstVeh = vehicles.find((v) => v.customerId === nextCustomerId);
    setVehicleId(firstVeh ? firstVeh.id : '');
  };

  const handleVehicleChange = (nextVehicleId: string) => {
    setVehicleId(nextVehicleId);
    const veh = vehicles.find((v) => v.id === nextVehicleId);
    if (veh && !customerId) {
      setCustomerId(veh.customerId);
    }
  };

  const applyPackagePreset = (pkgId: string) => {
    const pkg = SERVICE_PACKAGES.find((p) => p.id === pkgId);
    if (!pkg) return;
    const totalServicesCost = pkg.services.reduce((sum, s) => sum + s.cost, 0);
    setRequestedServices(pkg.issueSummary);
    setEstimatedCost(String(totalServicesCost));
  };

  const todayIso = getCairoDateString();

  const kpis = useMemo(() => {
    const todayScheduled = serviceBookings.filter(
      (b) => b.scheduledDate === todayIso && (b.status === 'scheduled' || b.status === 'quoted'),
    ).length;
    const pendingConversion = serviceBookings.filter(
      (b) => b.status === 'scheduled' || b.status === 'quoted',
    ).length;
    const convertedCount = serviceBookings.filter((b) => b.status === 'converted').length;
    const pendingQuotesValue = serviceBookings
      .filter((b) => b.status === 'scheduled' || b.status === 'quoted')
      .reduce((sum, b) => sum + (b.estimatedCost || 0), 0);

    return { todayScheduled, pendingConversion, convertedCount, pendingQuotesValue };
  }, [serviceBookings, todayIso]);

  const filteredBookings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return serviceBookings.filter((b) => {
      if (activeFilter === 'appointment' && b.kind !== 'appointment') return false;
      if (activeFilter === 'quote' && b.kind !== 'quote') return false;
      if (activeFilter === 'converted' && b.status !== 'converted') return false;

      if (!q) return true;
      return (
        b.id.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        b.plateNumber.toLowerCase().includes(q) ||
        b.vehicleName.toLowerCase().includes(q) ||
        b.requestedServices.toLowerCase().includes(q)
      );
    });
  }, [serviceBookings, activeFilter, searchTerm]);

  const resetForm = () => {
    setKind('appointment');
    setCustomerId('');
    setVehicleId('');
    setScheduledDate(getCairoDateString());
    setScheduledTime('10:00');
    setRequestedServices('');
    setEstimatedCost('');
    setNotes('');
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !vehicleId || !requestedServices.trim()) return;

    setIsSubmitting(true);
    try {
      const created = await addServiceBooking({
        kind,
        customerId,
        vehicleId,
        scheduledDate,
        scheduledTime,
        requestedServices,
        estimatedCost: parseFloat(estimatedCost) || 0,
        notes,
      });
      if (created) {
        resetForm();
        setIsModalOpen(false);
        setFeedbackBanner(
          created.kind === 'quote'
            ? `تم حفظ عرض السعر (${created.id}) بنجاح.`
            : `تم تسجيل موعد الصيانة (${created.id}) بنجاح.`,
        );
        setTimeout(() => setFeedbackBanner(null), 4000);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConvert = async (booking: ServiceBooking) => {
    if (!canManage || booking.status === 'converted') return;
    setConvertingId(booking.id);
    try {
      const result = await convertBookingToWorkOrder(booking.id);
      if (result?.workOrder) {
        onSelectWorkOrder(result.workOrder.id);
      }
    } finally {
      setConvertingId(null);
    }
  };

  const handleCancelBooking = async (booking: ServiceBooking) => {
    if (!canManage || booking.status === 'converted') return;
    await updateServiceBooking(booking.id, { status: 'cancelled' });
  };

  const handleDeleteBooking = async (booking: ServiceBooking) => {
    if (!canManage) return;
    await deleteServiceBooking(booking.id);
  };

  const getStatusBadge = (b: ServiceBooking) => {
    if (b.status === 'converted') {
      return (
        <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          تم التحويل لكارت صيانة
        </span>
      );
    }
    if (b.status === 'cancelled') {
      return (
        <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-red-500/15 text-red-400 border border-red-500/30">
          ملغي
        </span>
      );
    }
    if (b.kind === 'quote') {
      return (
        <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30">
          عرض سعر قيد الانتظار
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
        موعد مجدول
      </span>
    );
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-orange-400" /> الحجوزات وعروض الأسعار
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            إدارة مواعيد الصيانة المسبقة وعروض الأسعار وتحويلها مباشرة إلى كارت صيانة بنقرة واحدة
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="flex items-center justify-center gap-2 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold text-xs px-5 py-3 rounded-2xl shadow-lg shadow-orange-500/20 active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>حجز موعد / عرض سعر جديد</span>
          </button>
        )}
      </div>

      {feedbackBanner && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedbackBanner}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">مواعيد وحجوزات اليوم</span>
          <div className="text-2xl font-extrabold text-amber-300 tabular-nums">{kpis.todayScheduled}</div>
          <span className="text-[11px] text-slate-500 mt-1 block">بتاريخ {todayIso}</span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">بانتظار الاستلام والتحويل</span>
          <div className="text-2xl font-extrabold text-orange-400 tabular-nums">{kpis.pendingConversion}</div>
          <span className="text-[11px] text-slate-500 mt-1 block">جاهزة للتحويل لأمر شغل</span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">تم تحويلها لكروت صيانة</span>
          <div className="text-2xl font-extrabold text-emerald-400 tabular-nums">{kpis.convertedCount}</div>
          <span className="text-[11px] text-slate-500 mt-1 block">بطاقات خدمة مفتوحة/منتهية</span>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs text-slate-400 font-bold block mb-1">قيمة العروض والحجوزات المعلقة</span>
          <div className="text-2xl font-extrabold text-blue-400 tabular-nums">
            {currentRole === 'technician' ? '---' : `${kpis.pendingQuotesValue.toLocaleString('ar-EG')} ${settings.currency}`}
          </div>
          <span className="text-[11px] text-slate-500 mt-1 block">إيراد تقديري متوقع</span>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#0F172A] p-4 rounded-3xl border border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-900 p-1 rounded-2xl border border-slate-800">
          {[
            { id: 'all', label: 'الكل' },
            { id: 'appointment', label: 'مواعيد الصيانة' },
            { id: 'quote', label: 'عروض الأسعار' },
            { id: 'converted', label: 'المحوّلة لأمر شغل' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id as BookingFilterTab)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeFilter === tab.id ? 'bg-orange-500 text-white shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="بحث برقم الحجز، اللوحة، العميل، أو الخدمة..."
            className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-2xl pr-10 pl-4 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Bookings & Quotes Cards List */}
      {filteredBookings.length === 0 ? (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-12 text-center space-y-3">
          <CalendarClock className="w-10 h-10 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-300">لا توجد حجوزات أو عروض أسعار مطابقة</h3>
          <p className="text-xs text-slate-500">
            سجّل موعد صيانة أو عرض سعر جديد لتحويله إلى بطاقة خدمة فور وصول السيارة.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredBookings.map((booking) => {
            const isActive = booking.status === 'scheduled' || booking.status === 'quoted';
            const isConverting = convertingId === booking.id;

            return (
              <div
                key={booking.id}
                className="bg-[#0F172A] border border-slate-800 hover:border-slate-700 rounded-3xl p-5 flex flex-col justify-between gap-4 transition-all"
              >
                <div className="space-y-3">
                  {/* Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-extrabold text-xs text-slate-200 bg-slate-900 px-2.5 py-1 rounded-xl border border-slate-800">
                        {booking.id}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border ${
                          booking.kind === 'quote'
                            ? 'bg-blue-500/10 text-blue-300 border-blue-500/30'
                            : 'bg-purple-500/10 text-purple-300 border-purple-500/30'
                        }`}
                      >
                        {booking.kind === 'quote' ? (
                          <>
                            <FileText className="w-3.5 h-3.5" /> عرض سعر
                          </>
                        ) : (
                          <>
                            <CalendarClock className="w-3.5 h-3.5" /> حجز موعد
                          </>
                        )}
                      </span>
                      {getStatusBadge(booking)}
                    </div>

                    {currentRole !== 'technician' && (
                      <div className="text-left shrink-0">
                        <span className="text-[10px] text-slate-500 block">التكلفة التقديرية</span>
                        <span className="text-sm font-extrabold text-emerald-400 tabular-nums">
                          {(booking.estimatedCost || 0).toLocaleString('ar-EG')} {settings.currency}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Customer & Vehicle */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-900/70 p-3 rounded-2xl border border-slate-800/80 text-xs">
                    <div className="flex items-center gap-2">
                      <User className="w-4 h-4 text-blue-400 shrink-0" />
                      <span className="font-bold text-slate-200 truncate">{booking.customerName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Car className="w-4 h-4 text-orange-400 shrink-0" />
                      <span className="text-slate-300 truncate">{booking.vehicleName}</span>
                      <span className="font-mono font-bold text-amber-300 mr-auto">{booking.plateNumber}</span>
                    </div>
                  </div>

                  {/* Requested Services & Schedule */}
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center gap-3 text-slate-400">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        الموعد: <strong className="text-slate-200 font-mono">{booking.scheduledDate}</strong>
                        {booking.scheduledTime ? <span className="font-mono">({booking.scheduledTime})</span> : null}
                      </span>
                    </div>
                    <p className="text-slate-200 font-bold leading-relaxed bg-slate-900/40 p-2.5 rounded-xl border border-slate-800/60">
                      {booking.requestedServices}
                    </p>
                    {booking.notes && <p className="text-[11px] text-slate-400">ملاحظات: {booking.notes}</p>}
                  </div>
                </div>

                {/* Actions Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                  {booking.status === 'converted' && booking.workOrderId ? (
                    <button
                      type="button"
                      onClick={() => onSelectWorkOrder(booking.workOrderId!)}
                      className="flex items-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-bold text-xs px-4 py-2 rounded-xl transition-all cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>فتح كارت الصيانة ({booking.workOrderId})</span>
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                  ) : isActive && canManage ? (
                    <button
                      type="button"
                      disabled={isConverting}
                      onClick={() => void handleConvert(booking)}
                      className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:opacity-60 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-md shadow-orange-500/20 cursor-pointer transition-all active:scale-95"
                    >
                      {isConverting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Wrench className="w-4 h-4" />
                      )}
                      <span>تحويل لكارت صيانة</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500">تم إنشاء سجل بواسطة {booking.createdBy}</span>
                  )}

                  {canManage && (
                    <div className="flex items-center gap-1.5 mr-auto">
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => void handleCancelBooking(booking)}
                          title="إلغاء الحجز"
                          aria-label="إلغاء الحجز"
                          className="p-2 rounded-xl bg-slate-900 hover:bg-amber-500/15 text-slate-400 hover:text-amber-400 border border-slate-800 cursor-pointer transition-colors"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteBooking(booking)}
                        title="حذف السجل"
                        aria-label="حذف السجل"
                        className="p-2 rounded-xl bg-slate-900 hover:bg-red-500/15 text-slate-400 hover:text-red-400 border border-slate-800 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Booking / Quote Modal */}
      {isModalOpen && canManage && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-lg w-full p-6 space-y-4 text-xs text-slate-200 max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-orange-400" /> تسجيل حجز موعد أو عرض سعر جديد
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              {/* Kind toggle */}
              <div className="grid grid-cols-2 gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setKind('appointment')}
                  className={`py-2 rounded-xl font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    kind === 'appointment' ? 'bg-orange-500 text-white shadow' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <CalendarClock className="w-4 h-4" /> حجز موعد صيانة
                </button>
                <button
                  type="button"
                  onClick={() => setKind('quote')}
                  className={`py-2 rounded-xl font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    kind === 'quote' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-4 h-4" /> عرض سعر مبدئي
                </button>
              </div>

              {/* Customer & Vehicle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-bold mb-1">العميل *</label>
                  <select
                    value={customerId}
                    onChange={(e) => handleCustomerChange(e.target.value)}
                    required
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="">اختر العميل...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 font-bold mb-1">السيارة *</label>
                  <select
                    value={vehicleId}
                    onChange={(e) => handleVehicleChange(e.target.value)}
                    required
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="">اختر السيارة...</option>
                    {customerVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plateNumber} - {v.make} {v.model}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Quick Package Presets */}
              <div className="space-y-1.5">
                <label className="text-slate-400 font-bold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" /> تعبئة سريعة من باقات الصيانة:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SERVICE_PACKAGES.map((pkg) => (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => applyPackagePreset(pkg.id)}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-orange-500/15 border border-slate-700 hover:border-orange-500/40 text-slate-300 hover:text-orange-300 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      {pkg.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Requested Services */}
              <div>
                <label className="block text-slate-400 font-bold mb-1">الخدمات / الأعطال المطلوبة *</label>
                <textarea
                  value={requestedServices}
                  onChange={(e) => setRequestedServices(e.target.value)}
                  rows={2}
                  required
                  placeholder="مثلاً: تغيير زيت 10,000 كم + فحص الفرامل"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              {/* Date, Time & Estimate */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-400 font-bold mb-1">التاريخ *</label>
                  <input
                    type="date"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    required
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-bold mb-1">الساعة</label>
                  <input
                    type="time"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-bold mb-1">التقدير ({settings.currency})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={estimatedCost}
                    onChange={(e) => setEstimatedCost(e.target.value)}
                    placeholder="0"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-bold mb-1">ملاحظات إضافية</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="اختياري: العميل بانتظار مكالمة التأكيد..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:opacity-60 text-white font-bold px-5 py-2.5 rounded-xl cursor-pointer"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{kind === 'quote' ? 'حفظ عرض السعر' : 'حفظ الموعد'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
