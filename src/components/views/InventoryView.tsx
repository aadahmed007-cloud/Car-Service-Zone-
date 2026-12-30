import React, { useState } from 'react';
import {
  Package, Search, Plus, AlertTriangle, Trash2, TrendingUp,
  RefreshCw, ShoppingCart, Download, CheckCircle2
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import { Part, StockStatus } from '../../types';
import { ConfirmModal } from '../modals/ConfirmModal';
import { buildSafeCsv } from '../../utils/urlSecurity';
import { getCairoDateString } from '../../utils/dateTime';

interface InventoryViewProps {
  onOpenNewPart: () => void;
  onOpenNewPO: () => void;
}

const triggerCsvDownload = (csvContent: string, fileName: string) => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const InventoryView: React.FC<InventoryViewProps> = ({ onOpenNewPart, onOpenNewPO }) => {
  const { parts, deletePart, adjustPartStock, settings } = useWorkshop();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [showLowStockOnly, setShowLowStockOnly] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Confirmation Modal State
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

  const handleDeletePartClick = (part: Part) => {
    setConfirmConfig({
      isOpen: true,
      title: `حذف قطعة الغيار: ${part.name}`,
      message: `هل أنت متأكد من حذف صنف قطعة الغيار (${part.name}) كود (${part.sku})؟ سيتم إزالته نهائياً من المستودع.`,
      onConfirm: () => deletePart(part.id),
    });
  };

  // Stock Movement Modal State
  const [adjustingPart, setAdjustingPart] = useState<Part | null>(null);
  const [adjType, setAdjType] = useState<'in' | 'out'>('in');
  const [adjQty, setAdjQty] = useState(1);
  const [adjReason, setAdjReason] = useState('شراء بضاعة مباشرة');

  // Stats
  const totalItemsCount = parts.length;
  const totalStockValue = parts.reduce((sum, p) => sum + p.quantityInStock * p.purchasePrice, 0);
  const expectedProfitValue = parts.reduce(
    (sum, p) => sum + p.quantityInStock * (p.salePrice - p.purchasePrice),
    0,
  );
  const lowStockParts = parts.filter((p) => p.status === 'low_stock' || p.status === 'out_of_stock');
  const criticalItemsCount = lowStockParts.length;

  const categories = Array.from(new Set(parts.map((p) => p.category)));

  // Filtered Parts (case-insensitive & trimmed)
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredParts = parts.filter((p) => {
    const matchesSearch =
      !normalizedQuery ||
      p.name.toLowerCase().includes(normalizedQuery) ||
      p.sku.toLowerCase().includes(normalizedQuery) ||
      p.category.toLowerCase().includes(normalizedQuery) ||
      (p.supplierName || '').toLowerCase().includes(normalizedQuery);
    const matchesCategory = selectedCategory === 'all' || p.category === selectedCategory;
    const matchesLowStock = !showLowStockOnly || p.status === 'low_stock' || p.status === 'out_of_stock';
    return matchesSearch && matchesCategory && matchesLowStock;
  });

  const statusBadges: Record<StockStatus, { label: string; bg: string; text: string }> = {
    in_stock: { label: 'متوفر', bg: 'bg-emerald-500/20 border-emerald-500/30', text: 'text-emerald-400' },
    low_stock: { label: 'منخفض', bg: 'bg-orange-500/20 border-orange-500/30', text: 'text-orange-400' },
    out_of_stock: { label: 'نفذ من المخزون', bg: 'bg-red-500/20 border-red-500/30', text: 'text-red-400' },
  };

  const handleExportLowStockCsv = () => {
    if (lowStockParts.length === 0) {
      showToast('ممتاز! لا توجد نواقص حالياً لتصديرها.');
      return;
    }
    const headers = [
      'كود القطعة',
      'اسم القطعة',
      'التصنيف',
      'المخزون الحالي',
      'الحد الأدنى',
      'الكمية المقترحة للطلب',
      `سعر الشراء (${settings.currency})`,
      `التكلفة التقديرية (${settings.currency})`,
      'المورد',
      'الحالة',
    ];
    const rows = lowStockParts.map((p) => {
      const suggestedQty = Math.max(1, p.reorderLevel * 2 - p.quantityInStock);
      const estCost = Math.round(suggestedQty * p.purchasePrice * 100) / 100;
      return [
        p.sku,
        p.name,
        p.category,
        p.quantityInStock,
        p.reorderLevel,
        suggestedQty,
        p.purchasePrice,
        estCost,
        p.supplierName || '',
        statusBadges[p.status]?.label || p.status,
      ];
    });
    const dateTag = getCairoDateString();
    triggerCsvDownload(buildSafeCsv(headers, rows), `low-stock-${dateTag}.csv`);
    showToast(`تم تصدير قائمة النواقص (${lowStockParts.length} صنف) بصيغة CSV.`);
  };

  const handleExportAllInventoryCsv = () => {
    if (filteredParts.length === 0) {
      showToast('لا توجد أصناف مطابقة لتصديرها.');
      return;
    }
    const headers = [
      'كود القطعة',
      'اسم القطعة',
      'التصنيف',
      'المخزون الحالي',
      'الحد الأدنى',
      `سعر الشراء (${settings.currency})`,
      `سعر البيع (${settings.currency})`,
      `ربح القطعة (${settings.currency})`,
      'هامش الربح %',
      'الحالة',
    ];
    const rows = filteredParts.map((p) => {
      const unitProfit = Math.round((p.salePrice - p.purchasePrice) * 100) / 100;
      const marginPct = p.salePrice > 0 ? Math.round(((p.salePrice - p.purchasePrice) / p.salePrice) * 100) : 0;
      return [
        p.sku,
        p.name,
        p.category,
        p.quantityInStock,
        p.reorderLevel,
        p.purchasePrice,
        p.salePrice,
        unitProfit,
        `${marginPct}%`,
        statusBadges[p.status]?.label || p.status,
      ];
    });
    const dateTag = getCairoDateString();
    triggerCsvDownload(buildSafeCsv(headers, rows), `inventory-${dateTag}.csv`);
    showToast(`تم تصدير المخزون (${filteredParts.length} صنف) بصيغة CSV.`);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-orange-400" /> إدارة المخزون وقطع الغيار
          </h2>
          <p className="text-xs text-slate-400">
            متابعة الأرصدة، هامش الربح لكل قطعة، وتصدير قائمة النواقص بصيغة CSV
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportLowStockCsv}
            className="flex items-center gap-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/35 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all"
          >
            <Download className="w-4 h-4" />
            <span>تصدير النواقص CSV ({criticalItemsCount})</span>
          </button>

          <button
            type="button"
            onClick={handleExportAllInventoryCsv}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all"
          >
            <Download className="w-4 h-4 text-blue-400" />
            <span>تصدير المخزون</span>
          </button>

          <button
            onClick={onOpenNewPO}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl cursor-pointer transition-all"
          >
            <ShoppingCart className="w-4 h-4 text-emerald-400" />
            <span>طلب شراء للموردين</span>
          </button>

          <button
            onClick={onOpenNewPart}
            className="flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة صنف جديد</span>
          </button>
        </div>
      </div>

      {/* Quick Stats Mini-Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 block font-bold">إجمالي الأصناف بالمستودع</span>
            <span className="text-2xl font-extrabold text-white">{totalItemsCount}</span>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-slate-800 flex items-center justify-center text-orange-400">
            <Package className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 block font-bold">قيمة المخزون بالتكلفة</span>
            <span className="text-2xl font-extrabold text-emerald-400">
              {totalStockValue.toLocaleString('ar-EG')} <span className="text-xs">{settings.currency}</span>
            </span>
            <span
              className={`block text-[11px] font-bold mt-0.5 ${
                expectedProfitValue >= 0 ? 'text-emerald-300/80' : 'text-red-400'
              }`}
            >
              ربح بيع متوقع: {expectedProfitValue >= 0 ? '+' : ''}
              {expectedProfitValue.toLocaleString('ar-EG')} {settings.currency}
            </span>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-400">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#0F172A] border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 block font-bold">أصناف تحت الحد الأدنى / حرجة</span>
            <span className="text-2xl font-extrabold text-red-400">{criticalItemsCount}</span>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-red-500/10 flex items-center justify-center text-red-400">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-[#0F172A] border border-slate-800 p-4 rounded-3xl flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
          >
            <option value="all">جميع الفئات والتصنيفات</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-300 bg-slate-900 px-3 py-2 rounded-xl border border-slate-800">
            <input
              type="checkbox"
              checked={showLowStockOnly}
              onChange={(e) => setShowLowStockOnly(e.target.checked)}
              className="rounded text-orange-500 focus:ring-0"
            />
            <span>عرض المخزون المنخفض فقط</span>
          </label>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث بالكود / الاسم / التصنيف / المورد..."
            className="w-full bg-slate-900 border border-slate-800 focus:border-orange-500/50 rounded-xl pr-9 pl-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Inventory Items Table */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                <th className="py-3 px-3">كود القطعة</th>
                <th className="py-3 px-3">اسم القطعة</th>
                <th className="py-3 px-3">التصنيف</th>
                <th className="py-3 px-3 text-center">المخزون الحالي</th>
                <th className="py-3 px-3 text-center">الحد الأدنى</th>
                <th className="py-3 px-3">سعر الشراء</th>
                <th className="py-3 px-3">سعر البيع</th>
                <th className="py-3 px-3">هامش الربح</th>
                <th className="py-3 px-3">الحالة</th>
                <th className="py-3 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredParts.map((part) => {
                const badge = statusBadges[part.status] || statusBadges.in_stock;
                const unitProfit = part.salePrice - part.purchasePrice;
                const marginPct = part.salePrice > 0 ? Math.round((unitProfit / part.salePrice) * 100) : 0;

                return (
                  <tr key={part.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3.5 px-3 font-mono font-bold text-orange-400">{part.sku}</td>
                    <td className="py-3.5 px-3 font-bold text-slate-100">{part.name}</td>
                    <td className="py-3.5 px-3 text-slate-400">{part.category}</td>
                    <td className="py-3.5 px-3 text-center font-extrabold text-white text-sm">
                      {part.quantityInStock}
                    </td>
                    <td className="py-3.5 px-3 text-center text-slate-500">{part.reorderLevel}</td>
                    <td className="py-3.5 px-3 text-slate-300">
                      {part.purchasePrice.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3.5 px-3 font-bold text-emerald-400">
                      {part.salePrice.toLocaleString('ar-EG')} {settings.currency}
                    </td>
                    <td className="py-3.5 px-3">
                      <span
                        className={`font-extrabold ${
                          unitProfit > 0 ? 'text-emerald-400' : unitProfit < 0 ? 'text-red-400' : 'text-slate-400'
                        }`}
                      >
                        {unitProfit > 0 ? '+' : ''}
                        {unitProfit.toLocaleString('ar-EG')} {settings.currency}
                      </span>
                      <span
                        className={`block text-[10px] font-bold ${
                          marginPct >= 20
                            ? 'text-emerald-300/80'
                            : marginPct > 0
                              ? 'text-amber-300'
                              : 'text-red-400'
                        }`}
                      >
                        ({marginPct}%)
                      </span>
                    </td>
                    <td className="py-3.5 px-3">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold border whitespace-nowrap ${badge.bg} ${badge.text}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-left">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setAdjustingPart(part)}
                          title="تعديل الرصيد والحركة"
                          aria-label="تعديل الرصيد والحركة"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeletePartClick(part)}
                          title="حذف الصنف"
                          aria-label="حذف الصنف"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-500/20 text-red-400 cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredParts.length === 0 && (
          <div className="py-12 text-center text-xs text-slate-500">
            لا توجد أصناف مطابقة للبحث أو الفلتر المحدد
          </div>
        )}
      </div>

      {/* Adjust Stock Movement Modal */}
      {adjustingPart && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-md w-full p-6 space-y-4 text-xs text-slate-200">
            <h3 className="text-base font-bold text-white">تسجيل حركة مخزنية: {adjustingPart.name}</h3>

            <div className="space-y-3">
              <div>
                <label className="block text-slate-400 mb-1">نوع الحركة</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setAdjType('in')}
                    className={`py-2 rounded-xl font-bold cursor-pointer ${
                      adjType === 'in' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    وارد (+) إضافة
                  </button>
                  <button
                    onClick={() => setAdjType('out')}
                    className={`py-2 rounded-xl font-bold cursor-pointer ${
                      adjType === 'out' ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    صادر (-) خصم
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">الكمية</label>
                <input
                  type="number"
                  min="1"
                  value={adjQty}
                  onChange={(e) => setAdjQty(parseInt(e.target.value) || 1)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">السبب / البيان</label>
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button onClick={() => setAdjustingPart(null)} className="px-4 py-2 text-slate-400 hover:text-white cursor-pointer">
                إلغاء
              </button>
              <button
                onClick={() => {
                  const newQty =
                    adjType === 'in'
                      ? adjustingPart.quantityInStock + adjQty
                      : Math.max(0, adjustingPart.quantityInStock - adjQty);
                  adjustPartStock(adjustingPart.id, newQty, adjReason);
                  setAdjustingPart(null);
                }}
                className="bg-orange-500 text-white font-bold px-5 py-2 rounded-xl cursor-pointer"
              >
                حفظ الحركة
              </button>
            </div>
          </div>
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

      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white font-bold text-xs px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2 border border-emerald-500/40">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-slate-100">{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
