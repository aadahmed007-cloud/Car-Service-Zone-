import React, { useMemo, useState } from 'react';
import { ShoppingBag, Plus, Search, Truck, Phone, Mail, MapPin, Trash2 } from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { ConfirmModal } from '../modals/ConfirmModal';

interface SuppliersPurchasingViewProps {
  onOpenNewSupplier: () => void;
  onOpenNewPO: () => void;
}

export const SuppliersPurchasingView: React.FC<SuppliersPurchasingViewProps> = ({
  onOpenNewSupplier,
  onOpenNewPO,
}) => {
  const { suppliers, deleteSupplier, purchaseOrders, receivePurchaseOrder, settings } = useWorkshop();

  const [activeTab, setActiveTab] = useState<'pos' | 'suppliers'>('pos');
  const [searchQuery, setSearchQuery] = useState('');
  const [poStatusFilter, setPoStatusFilter] = useState<'all' | 'pending' | 'received'>('all');

  // Confirmation modal state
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

  const handleDeleteSupplierClick = (supId: string, supName: string) => {
    setConfirmConfig({
      isOpen: true,
      title: `حذف المورد: ${supName}`,
      message: `هل أنت متأكد من رغبتك في حذف المورد (${supName}) من دليل الموردين؟`,
      onConfirm: () => deleteSupplier(supId),
    });
  };

  const summary = useMemo(() => {
    const pendingPOs = purchaseOrders.filter((po) => po.status === 'pending');
    const receivedPOs = purchaseOrders.filter((po) => po.status === 'received');
    const pendingAmount = pendingPOs.reduce((s, po) => s + po.totalAmount, 0);
    const totalPurchased = purchaseOrders.reduce((s, po) => s + po.totalAmount, 0);
    return {
      totalCount: purchaseOrders.length,
      pendingCount: pendingPOs.length,
      receivedCount: receivedPOs.length,
      pendingAmount,
      totalPurchased,
    };
  }, [purchaseOrders]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPOs = useMemo(
    () =>
      purchaseOrders.filter((po) => {
        const matchesStatus = poStatusFilter === 'all' || po.status === poStatusFilter;
        const matchesSearch =
          !normalizedQuery ||
          po.id.toLowerCase().includes(normalizedQuery) ||
          po.supplierName.toLowerCase().includes(normalizedQuery) ||
          po.items.some((item) => item.partName.toLowerCase().includes(normalizedQuery));
        return matchesStatus && matchesSearch;
      }),
    [purchaseOrders, poStatusFilter, normalizedQuery],
  );

  const filteredSuppliers = useMemo(
    () =>
      suppliers.filter(
        (sup) =>
          !normalizedQuery ||
          sup.name.toLowerCase().includes(normalizedQuery) ||
          (sup.phone || '').toLowerCase().includes(normalizedQuery) ||
          (sup.address || '').toLowerCase().includes(normalizedQuery),
      ),
    [suppliers, normalizedQuery],
  );

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-orange-400" /> الموردون وأوامر الشراء
          </h2>
          <p className="text-xs text-slate-400">
            إدارة التوريدات، طلبات الشراء، وتغذية المخزون التلقائية عند الاستلام
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewPO}
            className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>إنشاء أمر شراء جديد</span>
          </button>

          <button
            type="button"
            onClick={onOpenNewSupplier}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer whitespace-nowrap"
          >
            <Truck className="w-4 h-4 text-emerald-400" />
            <span>إضافة مورد</span>
          </button>
        </div>
      </div>

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">إجمالي أوامر الشراء</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-white tabular-nums">
              {summary.totalPurchased.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-slate-400">{summary.totalCount} طلب</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">طلبات بانتظار التوريد</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-amber-400 tabular-nums">
              {summary.pendingAmount.toLocaleString('ar-EG')} {settings.currency}
            </span>
            <span className="text-[11px] font-bold text-amber-300">{summary.pendingCount} معلق</span>
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-4">
          <span className="text-xs font-bold text-slate-400 block mb-1.5">طلبات تم استلامها</span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-extrabold text-emerald-400 tabular-nums">
              {summary.receivedCount}
            </span>
            <span className="text-[11px] font-bold text-slate-400">{suppliers.length} مورد مسجل</span>
          </div>
        </div>
      </div>

      {/* Sub-Tabs, Filter & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#0F172A] p-3 rounded-2xl border border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'pos' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              طلبات الشراء ({purchaseOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('suppliers')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'suppliers' ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              دليل الموردين ({suppliers.length})
            </button>
          </div>

          {activeTab === 'pos' && (
            <select
              value={poStatusFilter}
              onChange={(e) => setPoStatusFilter(e.target.value as 'all' | 'pending' | 'received')}
              className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white"
            >
              <option value="all">كل الحالات</option>
              <option value="pending">بانتظار التوريد</option>
              <option value="received">تم الاستلام</option>
            </select>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeTab === 'pos'
                ? 'بحث برقم الطلب، المورد، أو الصنف...'
                : 'بحث باسم المورد أو رقم الهاتف...'
            }
            className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {activeTab === 'pos' ? (
        <div className="space-y-4">
          {filteredPOs.length === 0 ? (
            <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
              لا توجد أوامر شراء مطابقة للبحث أو الحالة المحددة.
            </div>
          ) : (
            filteredPOs.map((po) => (
              <div key={po.id} className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <span className="font-mono text-orange-400 font-bold text-xs">{po.id}</span>
                    <h3 className="font-extrabold text-white text-sm">{po.supplierName}</h3>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      تاريخ الطلب: {po.orderDate}
                      {po.receivedDate ? ` · تاريخ الاستلام: ${po.receivedDate}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold ${
                        po.status === 'received'
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-amber-500/20 text-amber-400'
                      }`}
                    >
                      {po.status === 'received' ? 'تم الاستلام وإضافة البضاعة' : 'معلق / بانتظار التوريد'}
                    </span>

                    {po.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => receivePurchaseOrder(po.id)}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-1.5 rounded-xl shadow-lg cursor-pointer"
                      >
                        استلام البضاعة وتحديث المخزون
                      </button>
                    )}
                  </div>
                </div>

                {/* Items List */}
                <div className="bg-slate-900/80 p-3 rounded-2xl border border-slate-800 text-xs space-y-2">
                  <div className="font-bold text-slate-400 border-b border-slate-800 pb-1">الأصناف المشتراة:</div>
                  {po.items.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between text-slate-200">
                      <span>
                        {item.partName} (<span className="tabular-nums">{item.quantity}</span> قطعة)
                      </span>
                      <span className="font-bold text-emerald-400 tabular-nums">
                        {item.totalCost.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="text-left font-extrabold text-sm text-white pt-1">
                  إجمالي أمر الشراء:{' '}
                  <span className="text-orange-400 tabular-nums">
                    {po.totalAmount.toLocaleString('ar-EG')} {settings.currency}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : filteredSuppliers.length === 0 ? (
        <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
          لا يوجد موردون مطابقون للبحث الحالي.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {filteredSuppliers.map((sup) => (
            <div key={sup.id} className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h3 className="font-extrabold text-white text-sm">{sup.name}</h3>
                <button
                  type="button"
                  onClick={() => handleDeleteSupplierClick(sup.id, sup.name)}
                  title="حذف المورد"
                  className="p-1 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1 text-xs text-slate-300">
                <p className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-500" /> <span dir="ltr">{sup.phone}</span>
                </p>
                {sup.email && (
                  <p className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-500" /> {sup.email}
                  </p>
                )}
                {sup.address && (
                  <p className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-500" /> {sup.address}
                  </p>
                )}
                <p className="text-orange-400 font-bold pt-2 tabular-nums">
                  إجمالي طلبات الشراء: {sup.totalOrders} طلب
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmModal
        isOpen={confirmConfig.isOpen}
        onClose={() => setConfirmConfig((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmConfig.onConfirm}
        title={confirmConfig.title}
        message={confirmConfig.message}
      />

      {/* Floating Action Button (Mobile) */}
      <button
        type="button"
        onClick={activeTab === 'suppliers' ? onOpenNewSupplier : onOpenNewPO}
        className="fixed bottom-20 left-6 z-40 bg-gradient-to-r from-orange-500 to-amber-500 text-white p-4 rounded-full shadow-lg shadow-orange-500/30 flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95 transition-all"
        title={activeTab === 'suppliers' ? 'إضافة مورد جديد' : 'إنشاء أمر شراء'}
      >
        <Plus className="w-6 h-6" />
      </button>
    </div>
  );
};
