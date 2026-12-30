import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Wrench,
  UserPlus,
  Car,
  Plus,
  Trash2,
  Package,
  Search,
  Loader2,
  CheckCircle2,
  Sparkles,
  ClipboardList,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { WorkOrderStatus } from '../../types';
import {
  INSPECTION_STATUS_LABELS,
  InspectionCheckStatus,
  QUICK_INSPECTION_ITEMS,
  SERVICE_PACKAGES,
  ServicePackagePreset,
  matchPackageParts,
  mergeInspectionChecklistIntoNotes,
} from '../../utils/servicePackages';

interface NewWorkOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (workOrderId: string) => void;
}

interface DraftService {
  tempId: string;
  serviceName: string;
  cost: number;
  technicianId: string;
  technicianName: string;
}

interface DraftPart {
  partId: string;
  partName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  maxStock: number;
}

export const NewWorkOrderModal: React.FC<NewWorkOrderModalProps> = ({ isOpen, onClose, onSuccess }) => {
  const { customers, vehicles, parts, users, addWorkOrder, addCustomer, addVehicle, settings } = useWorkshop();

  const defaultTech = useMemo(() => {
    if (users && users.length > 0) {
      return { id: users[0].id, name: users[0].name };
    }
    return { id: 'usr-owner', name: 'مهندس الورشة (المالك)' };
  }, [users]);

  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [status, setStatus] = useState<WorkOrderStatus>('in_progress');
  const [reportedIssues, setReportedIssues] = useState('');
  const [inspectionNotes, setInspectionNotes] = useState('');
  const [technicianId, setTechnicianId] = useState(defaultTech.id);
  const [technicianName, setTechnicianName] = useState(defaultTech.name);
  const [currentMileage, setCurrentMileage] = useState<number>(0);
  const [estimatedCompletionDate, setEstimatedCompletionDate] = useState('');

  // Inline quick-add customer
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  // Inline quick-add vehicle
  const [showQuickVehicle, setShowQuickVehicle] = useState(false);
  const [newVehPlate, setNewVehPlate] = useState('');
  const [newVehMake, setNewVehMake] = useState('');
  const [newVehModel, setNewVehModel] = useState('');
  const [newVehYear, setNewVehYear] = useState<number>(new Date().getFullYear());
  const [newVehMileage, setNewVehMileage] = useState<number>(0);
  const [isSavingVehicle, setIsSavingVehicle] = useState(false);

  // Inline services draft
  const [draftServices, setDraftServices] = useState<DraftService[]>([]);
  const [srvName, setSrvName] = useState('');
  const [srvCost, setSrvCost] = useState('');

  // Inline parts draft
  const [draftParts, setDraftParts] = useState<DraftPart[]>([]);
  const [pickedPartId, setPickedPartId] = useState('');
  const [pickedPartQty, setPickedPartQty] = useState(1);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [quickChecks, setQuickChecks] = useState<Record<string, InspectionCheckStatus>>({});
  const [showQuickInspection, setShowQuickInspection] = useState(false);

  const resetForm = () => {
    setCustomerSearch('');
    setSelectedCustomerId('');
    setSelectedVehicleId('');
    setStatus('in_progress');
    setReportedIssues('');
    setInspectionNotes('');
    setTechnicianId(defaultTech.id);
    setTechnicianName(defaultTech.name);
    setCurrentMileage(0);
    setEstimatedCompletionDate('');
    setShowQuickCustomer(false);
    setNewCustName('');
    setNewCustPhone('');
    setShowQuickVehicle(false);
    setNewVehPlate('');
    setNewVehMake('');
    setNewVehModel('');
    setNewVehYear(new Date().getFullYear());
    setNewVehMileage(0);
    setDraftServices([]);
    setSrvName('');
    setSrvCost('');
    setDraftParts([]);
    setPickedPartId('');
    setPickedPartQty(1);
    setQuickChecks({});
    setShowQuickInspection(false);
    setFormError(null);
    setIsSubmitting(false);
  };

  useEffect(() => {
    if (!isOpen) {
      resetForm();
    } else if (!technicianName && defaultTech.name) {
      setTechnicianId(defaultTech.id);
      setTechnicianName(defaultTech.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q),
    );
  }, [customers, customerSearch]);

  const customerVehicles = useMemo(
    () => vehicles.filter((v) => v.customerId === selectedCustomerId),
    [vehicles, selectedCustomerId],
  );

  const laborTotal = useMemo(
    () => draftServices.reduce((sum, s) => sum + s.cost, 0),
    [draftServices],
  );

  const partsTotal = useMemo(
    () => draftParts.reduce((sum, p) => sum + p.unitPrice * p.quantity, 0),
    [draftParts],
  );

  const grandTotal = laborTotal + partsTotal;

  if (!isOpen) return null;

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    setFormError(null);
    const owned = vehicles.filter((v) => v.customerId === custId);
    if (owned.length === 1) {
      setSelectedVehicleId(owned[0].id);
      setCurrentMileage(owned[0].currentMileage || 0);
      setShowQuickVehicle(false);
    } else {
      setSelectedVehicleId('');
      setCurrentMileage(0);
      if (custId && owned.length === 0) {
        setShowQuickVehicle(true);
      } else {
        setShowQuickVehicle(false);
      }
    }
  };

  const handleSelectVehicle = (vehId: string) => {
    setSelectedVehicleId(vehId);
    setFormError(null);
    const veh = vehicles.find((v) => v.id === vehId);
    if (veh) {
      setCurrentMileage(veh.currentMileage || 0);
    }
  };

  const handleQuickCreateCustomer = async () => {
    if (!newCustName.trim() || !newCustPhone.trim()) {
      setFormError('أدخل اسم العميل ورقم الهاتف لإضافته.');
      return;
    }
    setFormError(null);
    setIsSavingCustomer(true);
    const created = await addCustomer({
      name: newCustName.trim(),
      phone: newCustPhone.trim(),
    });
    setIsSavingCustomer(false);
    if (created) {
      setSelectedCustomerId(created.id);
      setSelectedVehicleId('');
      setCurrentMileage(0);
      setNewCustName('');
      setNewCustPhone('');
      setShowQuickCustomer(false);
      setShowQuickVehicle(true);
    }
  };

  const handleQuickCreateVehicle = async () => {
    if (!selectedCustomerId) {
      setFormError('اختر العميل أولاً قبل إضافة السيارة.');
      return;
    }
    if (!newVehPlate.trim() || !newVehMake.trim() || !newVehModel.trim()) {
      setFormError('أدخل رقم اللوحة والماركة والموديل لإضافة السيارة.');
      return;
    }
    const cust = customers.find((c) => c.id === selectedCustomerId);
    setFormError(null);
    setIsSavingVehicle(true);
    const created = await addVehicle({
      customerId: selectedCustomerId,
      customerName: cust?.name || '',
      plateNumber: newVehPlate.trim(),
      make: newVehMake.trim(),
      model: newVehModel.trim(),
      year: Number(newVehYear) || new Date().getFullYear(),
      chassisNumber: '',
      color: '',
      currentMileage: Number(newVehMileage) || 0,
    });
    setIsSavingVehicle(false);
    if (created) {
      setSelectedVehicleId(created.id);
      setCurrentMileage(created.currentMileage || 0);
      setNewVehPlate('');
      setNewVehMake('');
      setNewVehModel('');
      setNewVehMileage(0);
      setShowQuickVehicle(false);
    }
  };

  const handleAddDraftService = () => {
    const cleanName = srvName.trim();
    const numericCost = parseFloat(srvCost);
    if (!cleanName || Number.isNaN(numericCost) || numericCost < 0) {
      setFormError('أدخل اسم الخدمة وتكلفة صحيحة.');
      return;
    }
    setFormError(null);
    setDraftServices((prev) => [
      ...prev,
      {
        tempId: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        serviceName: cleanName,
        cost: numericCost,
        technicianId,
        technicianName,
      },
    ]);
    setSrvName('');
    setSrvCost('');
  };

  const handleAddDraftPart = () => {
    if (!pickedPartId) return;
    const part = parts.find((p) => p.id === pickedPartId);
    if (!part) return;
    const qty = Math.max(1, Math.floor(Number(pickedPartQty) || 1));

    const existing = draftParts.find((d) => d.partId === part.id);
    const totalRequested = (existing?.quantity || 0) + qty;
    if (totalRequested > part.quantityInStock) {
      setFormError(`الكمية المتاحة من "${part.name}" هي ${part.quantityInStock} فقط.`);
      return;
    }

    setFormError(null);
    if (existing) {
      setDraftParts((prev) =>
        prev.map((d) => (d.partId === part.id ? { ...d, quantity: totalRequested } : d)),
      );
    } else {
      setDraftParts((prev) => [
        ...prev,
        {
          partId: part.id,
          partName: part.name,
          sku: part.sku,
          quantity: qty,
          unitPrice: part.salePrice,
          maxStock: part.quantityInStock,
        },
      ]);
    }
    setPickedPartId('');
    setPickedPartQty(1);
  };

  const handleApplyPackage = (pkg: ServicePackagePreset) => {
    setFormError(null);
    if (!reportedIssues.trim()) {
      setReportedIssues(pkg.issueSummary);
    }

    setDraftServices((prev) => {
      const existingNames = new Set(prev.map((s) => s.serviceName));
      const additions: DraftService[] = pkg.services
        .filter((s) => !existingNames.has(s.serviceName))
        .map((s, idx) => ({
          tempId: `tmp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          serviceName: s.serviceName,
          cost: s.cost,
          technicianId,
          technicianName,
        }));
      return [...prev, ...additions];
    });

    const matchedParts = matchPackageParts(pkg, parts);
    if (matchedParts.length > 0) {
      setDraftParts((prev) => {
        const next = [...prev];
        for (const p of matchedParts) {
          if (!next.some((d) => d.partId === p.id) && p.quantityInStock >= 1) {
            next.push({
              partId: p.id,
              partName: p.name,
              sku: p.sku,
              quantity: 1,
              unitPrice: p.salePrice,
              maxStock: p.quantityInStock,
            });
          }
        }
        return next;
      });
    }
  };

  const handleToggleQuickCheck = (item: string, nextStatus: InspectionCheckStatus) => {
    setQuickChecks((prev) => {
      const updated = { ...prev };
      if (updated[item] === nextStatus) {
        delete updated[item];
      } else {
        updated[item] = nextStatus;
      }
      setInspectionNotes((currNotes) => mergeInspectionChecklistIntoNotes(currNotes, updated));
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomerId || !selectedVehicleId) {
      setFormError('اختر العميل والسيارة أولاً.');
      return;
    }
    if (!reportedIssues.trim()) {
      setFormError('أدخل شكوى العميل أو الأعمال المطلوبة.');
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    const newWO = await addWorkOrder({
      customerId: selectedCustomerId,
      vehicleId: selectedVehicleId,
      reportedIssues: reportedIssues.trim(),
      inspectionNotes: inspectionNotes.trim() || undefined,
      technicianId,
      technicianName,
      status,
      currentMileage: Number(currentMileage) || 0,
      estimatedCompletionDate: estimatedCompletionDate || undefined,
      estimatedCost: grandTotal,
      services: draftServices.map((s) => ({
        serviceId: 'srv-custom',
        serviceName: s.serviceName,
        cost: s.cost,
        technicianId: s.technicianId,
        technicianName: s.technicianName,
        status: status === 'pending' ? 'pending' : 'in_progress',
      })),
      parts: draftParts.map((p) => ({
        partId: p.partId,
        quantity: p.quantity,
      })),
    });
    setIsSubmitting(false);

    if (newWO) {
      resetForm();
      onSuccess(newWO.id);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-3xl w-full my-4 shadow-2xl text-xs text-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/60">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <Wrench className="w-5 h-5 text-orange-400" /> كارت صيانة سريع (إنشاء شامل)
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              سجّل العميل، السيارة، الشكوى، الخدمات وقطع الغيار في شاشة واحدة
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {formError && (
            <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-300 font-bold text-[11px]">
              {formError}
            </div>
          )}

          {/* Section 1: Customer & Vehicle */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            {/* Customer */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-slate-300 font-bold">العميل *</label>
                <button
                  type="button"
                  onClick={() => setShowQuickCustomer((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-400 hover:text-orange-300 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{showQuickCustomer ? 'إلغاء' : 'عميل جديد'}</span>
                </button>
              </div>

              {showQuickCustomer ? (
                <div className="space-y-2 p-3 rounded-xl bg-slate-950/70 border border-orange-500/30">
                  <input
                    type="text"
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                    placeholder="اسم العميل *"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                  />
                  <input
                    type="tel"
                    value={newCustPhone}
                    onChange={(e) => setNewCustPhone(e.target.value)}
                    placeholder="رقم الهاتف / واتساب *"
                    dir="ltr"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold text-right"
                  />
                  <button
                    type="button"
                    onClick={handleQuickCreateCustomer}
                    disabled={isSavingCustomer}
                    className="w-full flex items-center justify-center gap-1.5 bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-white font-bold py-2 rounded-xl cursor-pointer"
                  >
                    {isSavingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>حفظ واختيار العميل</span>
                  </button>
                </div>
              ) : (
                <>
                  {customers.length > 6 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="بحث بالاسم أو الرقم..."
                        className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pr-8 pl-3 py-1.5 text-white placeholder-slate-500 focus:outline-none focus:border-orange-500/40"
                      />
                    </div>
                  )}
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                    required
                  >
                    <option value="">-- اختر عميل --</option>
                    {filteredCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            {/* Vehicle */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-slate-300 font-bold">السيارة *</label>
                {selectedCustomerId && (
                  <button
                    type="button"
                    onClick={() => setShowQuickVehicle((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-400 hover:text-orange-300 cursor-pointer"
                  >
                    <Car className="w-3.5 h-3.5" />
                    <span>{showQuickVehicle ? 'إلغاء' : 'سيارة جديدة'}</span>
                  </button>
                )}
              </div>

              {showQuickVehicle && selectedCustomerId ? (
                <div className="space-y-2 p-3 rounded-xl bg-slate-950/70 border border-orange-500/30">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newVehPlate}
                      onChange={(e) => setNewVehPlate(e.target.value)}
                      placeholder="رقم اللوحة *"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-bold"
                    />
                    <input
                      type="number"
                      value={newVehYear}
                      onChange={(e) => setNewVehYear(parseInt(e.target.value) || new Date().getFullYear())}
                      placeholder="السنة"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-bold"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newVehMake}
                      onChange={(e) => setNewVehMake(e.target.value)}
                      placeholder="الماركة (مثلاً: هيونداي) *"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-bold"
                    />
                    <input
                      type="text"
                      value={newVehModel}
                      onChange={(e) => setNewVehModel(e.target.value)}
                      placeholder="الموديل (مثلاً: إلنترا) *"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-bold"
                    />
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={newVehMileage || ''}
                    onChange={(e) => setNewVehMileage(parseInt(e.target.value) || 0)}
                    placeholder="قراءة العداد الحالية (كم)"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-bold"
                  />
                  <button
                    type="button"
                    onClick={handleQuickCreateVehicle}
                    disabled={isSavingVehicle}
                    className="w-full flex items-center justify-center gap-1.5 bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-white font-bold py-2 rounded-xl cursor-pointer"
                  >
                    {isSavingVehicle ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>حفظ واختيار السيارة</span>
                  </button>
                </div>
              ) : (
                <select
                  value={selectedVehicleId}
                  onChange={(e) => handleSelectVehicle(e.target.value)}
                  disabled={!selectedCustomerId}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold disabled:opacity-50"
                  required
                >
                  <option value="">
                    {selectedCustomerId ? '-- اختر سيارة --' : 'اختر العميل أولاً'}
                  </option>
                  {customerVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.make} {v.model} ({v.year}) - {v.plateNumber}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Section 2: Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-slate-400 font-bold mb-1">الحالة المبدئية</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkOrderStatus)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
              >
                <option value="pending">1. تم الاستلام</option>
                <option value="in_progress">2. جاري الصيانة</option>
                <option value="waiting_parts">3. بانتظار القطع</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 font-bold mb-1">الفني المسؤول</label>
              <select
                value={technicianId}
                onChange={(e) => {
                  const found = users.find((u) => u.id === e.target.value);
                  setTechnicianId(e.target.value);
                  setTechnicianName(found?.name || defaultTech.name);
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
              >
                {users && users.length > 0 ? (
                  users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))
                ) : (
                  <option value={defaultTech.id}>{defaultTech.name}</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-slate-400 font-bold mb-1">قراءة العداد (كم)</label>
              <input
                type="number"
                min="0"
                value={currentMileage}
                onChange={(e) => setCurrentMileage(parseInt(e.target.value) || 0)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
              />
            </div>

            <div>
              <label className="block text-slate-400 font-bold mb-1">موعد التسليم المتوقع</label>
              <input
                type="date"
                value={estimatedCompletionDate}
                onChange={(e) => setEstimatedCompletionDate(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
              />
            </div>
          </div>

          {/* Preset Service Packages */}
          <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-orange-400" /> باقات صيانة جاهزة (إدراج بنقرة واحدة)
              </span>
              <span className="text-[10px] text-slate-500">تضيف الخدمات والقطع المتوفرة تلقائياً</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {SERVICE_PACKAGES.map((pkg) => (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => handleApplyPackage(pkg)}
                  className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-orange-500/15 text-slate-200 hover:text-orange-300 border border-slate-700 hover:border-orange-500/40 font-bold text-[11px] transition-colors cursor-pointer"
                >
                  + {pkg.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 font-bold mb-1">شكوى العميل والأعطال المطلوبة *</label>
              <textarea
                value={reportedIssues}
                onChange={(e) => setReportedIssues(e.target.value)}
                placeholder="مثلاً: تغيير زيت وفلتر، صوت في الفرامل..."
                rows={3}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-white placeholder-slate-500"
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-slate-400 font-bold">ملاحظات الفحص الابتدائي (اختياري)</label>
                <button
                  type="button"
                  onClick={() => setShowQuickInspection((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>{showQuickInspection ? 'إخفاء الفحص السريع' : 'قائمة الفحص السريع'}</span>
                </button>
              </div>
              <textarea
                value={inspectionNotes}
                onChange={(e) => setInspectionNotes(e.target.value)}
                placeholder="ملاحظات الفني عند الاستلام..."
                rows={3}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-white placeholder-slate-500"
              />
            </div>
          </div>

          {/* Quick Vehicle Inspection Checklist */}
          {showQuickInspection && (
            <div className="bg-slate-900/60 p-4 rounded-2xl border border-emerald-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <ClipboardList className="w-4 h-4 text-emerald-400" /> قائمة الفحص السريع للسيارة عند الاستلام
                </span>
                <span className="text-[10px] text-slate-400">يتم إدراج النتائج تلقائياً في تقرير الفحص</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {QUICK_INSPECTION_ITEMS.map((item) => {
                  const val = quickChecks[item];
                  return (
                    <div
                      key={item}
                      className="flex items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2"
                    >
                      <span className="font-bold text-slate-200 text-[11px]">{item}</span>
                      <div className="flex items-center gap-1">
                        {(['ok', 'attention', 'replace'] as InspectionCheckStatus[]).map((st) => {
                          const active = val === st;
                          const activeCls =
                            st === 'ok'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : st === 'attention'
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-red-500/20 text-red-300 border-red-500/40';
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() => handleToggleQuickCheck(item, st)}
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? activeCls
                                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                              }`}
                            >
                              {st === 'ok'
                                ? INSPECTION_STATUS_LABELS.ok
                                : st === 'attention'
                                  ? 'متابعة'
                                  : 'تغيير'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 3: Quick Services */}
          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800 space-y-3">
            <h4 className="font-bold text-white flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-orange-400" /> المصنوعيات والخدمات (اختياري)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={srvName}
                onChange={(e) => setSrvName(e.target.value)}
                placeholder="اسم الخدمة (مثلاً: تغيير زيت، تربيط عفشة)"
                className="sm:col-span-6 bg-slate-950/70 border border-slate-700 rounded-xl px-3 py-2 text-white"
              />
              <input
                type="number"
                min="0"
                value={srvCost}
                onChange={(e) => setSrvCost(e.target.value)}
                placeholder={`التكلفة (${settings.currency})`}
                className="sm:col-span-3 bg-slate-950/70 border border-slate-700 rounded-xl px-3 py-2 text-white"
              />
              <button
                type="button"
                onClick={handleAddDraftService}
                className="sm:col-span-3 flex items-center justify-center gap-1 bg-orange-500/20 hover:bg-orange-500/30 text-orange-300 border border-orange-500/40 font-bold rounded-xl py-2 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> إضافة خدمة
              </button>
            </div>
            {draftServices.length > 0 && (
              <div className="divide-y divide-slate-800 bg-slate-950/50 rounded-xl border border-slate-800">
                {draftServices.map((s) => (
                  <div key={s.tempId} className="flex items-center justify-between px-3 py-2">
                    <span className="font-bold text-slate-200">{s.serviceName}</span>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-emerald-400">
                        {s.cost.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraftServices((prev) => prev.filter((x) => x.tempId !== s.tempId))}
                        aria-label="حذف الخدمة"
                        className="text-red-400 hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 4: Quick Parts */}
          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800 space-y-3">
            <h4 className="font-bold text-white flex items-center gap-1.5">
              <Package className="w-4 h-4 text-blue-400" /> صرف قطع غيار من المخزون (اختياري)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <select
                value={pickedPartId}
                onChange={(e) => setPickedPartId(e.target.value)}
                className="sm:col-span-7 bg-slate-950/70 border border-slate-700 rounded-xl px-3 py-2 text-white"
              >
                <option value="">-- اختر قطعة من المخزون --</option>
                {parts
                  .filter((p) => p.quantityInStock > 0)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku}) - رصيد: {p.quantityInStock} - {p.salePrice} {settings.currency}
                    </option>
                  ))}
              </select>
              <input
                type="number"
                min="1"
                value={pickedPartQty}
                onChange={(e) => setPickedPartQty(parseInt(e.target.value) || 1)}
                placeholder="الكمية"
                className="sm:col-span-2 bg-slate-950/70 border border-slate-700 rounded-xl px-3 py-2 text-white text-center"
              />
              <button
                type="button"
                onClick={handleAddDraftPart}
                disabled={!pickedPartId}
                className="sm:col-span-3 flex items-center justify-center gap-1 bg-blue-500/20 hover:bg-blue-500/30 disabled:opacity-40 text-blue-300 border border-blue-500/40 font-bold rounded-xl py-2 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> صرف قطعة
              </button>
            </div>
            {draftParts.length > 0 && (
              <div className="divide-y divide-slate-800 bg-slate-950/50 rounded-xl border border-slate-800">
                {draftParts.map((p) => (
                  <div key={p.partId} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <span className="font-bold text-slate-200">{p.partName}</span>
                      <span className="text-[10px] text-slate-400 mr-2">× {p.quantity}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-emerald-400">
                        {(p.unitPrice * p.quantity).toLocaleString('ar-EG')} {settings.currency}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraftParts((prev) => prev.filter((x) => x.partId !== p.partId))}
                        aria-label="حذف القطعة"
                        className="text-red-400 hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Summary & Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-800">
            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              <span className="text-slate-400">
                المصنوعيات: <strong className="text-white">{laborTotal.toLocaleString('ar-EG')}</strong>
              </span>
              <span className="text-slate-400">
                القطع: <strong className="text-white">{partsTotal.toLocaleString('ar-EG')}</strong>
              </span>
              <span className="text-orange-400 font-extrabold text-sm">
                الإجمالي: {grandTotal.toLocaleString('ar-EG')} {settings.currency}
              </span>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 text-slate-400 hover:text-white font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex items-center gap-2 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 disabled:opacity-60 text-white font-extrabold px-6 py-2.5 rounded-xl shadow-lg shadow-orange-500/20 cursor-pointer"
              >
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>فتح وحفظ الكارت</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
