import React, { useState, useRef } from 'react';
import { 
  Settings, Save, Shield, Building, DollarSign, 
  Database, Download, Upload, CheckCircle2, 
  Users, UserPlus, Trash2, Edit3, Wrench, Eraser, ImagePlus, X, AlertTriangle, KeyRound,
  FileSearch, ShieldCheck, Info
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';
import type { UserRole, AppAccount } from '../../types';
import {
  BACKUP_MAX_FILE_BYTES,
  BACKUP_REPLACEMENT_CONFIRM_PHRASE,
  type BackupPreviewResult,
  type BackupRestoreResult,
  type PreRestoreSnapshotResponse,
} from '../../types/backup';
import { sanitizeLogoUrl } from '../../utils/urlSecurity';

export const SettingsView: React.FC = () => {
  const {
    authUser,
    settings, updateSettings, uploadLogo, clearAllDemoData,
    exportFullBackup, previewBackup, createPreRestoreBackup, restoreBackup,
    customers, vehicles, workOrders, parts, suppliers, purchaseOrders, invoices, invoicesPagination,
    payments, expenses, cashBoxes, cashBoxTransfers, shiftClosures, supplierPayments,
    invoiceReturns, serviceBookings, notifications,
    users, addUser, updateUser, deleteUser, activityLogs, activityLogsPagination, loadActivityLogsPage, securityAlertCount,
    appAccounts, loadAppAccounts, createAppAccount, updateAppAccount, deleteAppAccount,
  } = useWorkshop();

  const [isLoadingLogsPage, setIsLoadingLogsPage] = useState(false);

  const [form, setForm] = useState(settings);

  // Keep form in sync if global settings change from context
  React.useEffect(() => {
    setForm(settings);
  }, [settings]);

  // Load login accounts for owner
  React.useEffect(() => {
    void loadAppAccounts();
  }, [loadAppAccounts]);

  const [exportSuccess, setExportSuccess] = useState(false);
  const [exportNotes, setExportNotes] = useState<string[]>([]);
  const [isExporting, setIsExporting] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isCreatingPreBackup, setIsCreatingPreBackup] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedBackupJson, setSelectedBackupJson] = useState<unknown>(null);
  const [backupPreview, setBackupPreview] = useState<BackupPreviewResult | null>(null);
  const [preRestoreSnapshot, setPreRestoreSnapshot] = useState<PreRestoreSnapshotResponse | null>(null);
  const [replaceConfirmedCheck, setReplaceConfirmedCheck] = useState(false);
  const [replaceConfirmPhrase, setReplaceConfirmPhrase] = useState('');
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [replaceConflictError, setReplaceConflictError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);

  // Technicians management state
  const [techForm, setTechForm] = useState<{ name: string; phone: string; username: string; role: UserRole; isActive: boolean }>({
    name: '',
    phone: '',
    username: '',
    role: 'technician',
    isActive: true,
  });
  const [editingTechId, setEditingTechId] = useState<string | null>(null);
  const [showTechForm, setShowTechForm] = useState(false);

  // Login accounts (username/password) management state
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountForm, setAccountForm] = useState<{
    displayName: string;
    username: string;
    password: string;
    role: UserRole;
    isActive: boolean;
  }>({
    displayName: '',
    username: '',
    password: '',
    role: 'receptionist',
    isActive: true,
  });

  const ROLE_LABELS: Record<UserRole, string> = {
    owner: 'مالك / مدير الورشة',
    accountant: 'محاسب',
    receptionist: 'موظف استقبال',
    technician: 'فني',
  };

  // Custom confirmation modal & toast
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    actionType: 'clear_all' | 'restore_backup' | 'delete_user' | 'delete_account' | null;
    pendingData?: unknown;
    targetId?: string;
    targetAccountId?: number;
  }>({
    isOpen: false,
    title: '',
    description: '',
    actionType: null
  });

  const [toast, setToast] = useState<{
    show: boolean;
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast(null);
    }, 4500);
  };

  const executeConfirmAction = async () => {
    if (confirmModal.actionType === 'clear_all') {
      const ok = await clearAllDemoData();
      if (ok) {
        showToast('تم تصفير كافة البيانات بنجاح! التطبيق الآن نظيف وجاهز لاستقبال بيانات ورشتك الحقيقية.', 'success');
      }
    } else if (confirmModal.actionType === 'restore_backup' && confirmModal.pendingData) {
      if (isRestoring) return;
      setIsRestoring(true);
      const result = await restoreBackup({
        backup: confirmModal.pendingData,
        mode: 'empty_workspace',
      });
      setIsRestoring(false);
      if (result.ok && result.result) {
        setRestoreResult(result.result);
        setImportStatus('تمت استعادة النسخة الاحتياطية الكاملة والتحقق من تطابق السجلات والمجاميع بنجاح.');
        showToast('تمت استعادة قاعدة البيانات بنجاح من النسخة الاحتياطية.', 'success');
      } else {
        showToast(result.error || 'تعذّر استعادة ملف النسخة الاحتياطية.', 'error');
      }
    } else if (confirmModal.actionType === 'delete_user' && confirmModal.targetId) {
      deleteUser(confirmModal.targetId);
      showToast('تم حذف الفني بنجاح.', 'success');
    } else if (confirmModal.actionType === 'delete_account' && confirmModal.targetAccountId) {
      const res = await deleteAppAccount(confirmModal.targetAccountId);
      if (res.ok) {
        showToast('تم حذف حساب الدخول بنجاح.', 'success');
      } else {
        showToast(res.error || 'تعذّر حذف حساب الدخول.', 'error');
      }
    }
    setConfirmModal({ isOpen: false, title: '', description: '', actionType: null });
  };

  const resetAccountForm = () => {
    setEditingAccountId(null);
    setAccountForm({
      displayName: '',
      username: '',
      password: '',
      role: 'receptionist',
      isActive: true,
    });
    setShowAccountForm(false);
  };

  const handleEditAccount = (acc: AppAccount) => {
    setEditingAccountId(acc.id);
    setAccountForm({
      displayName: acc.displayName,
      username: acc.username || '',
      password: '',
      role: acc.role,
      isActive: acc.isActive,
    });
    setShowAccountForm(true);
  };

  const handleAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = accountForm.username.trim();
    if (!accountForm.displayName.trim() || !cleanUsername) {
      showToast('يرجى إدخال الاسم الكامل واسم المستخدم.', 'error');
      return;
    }
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(cleanUsername)) {
      showToast('اسم المستخدم يجب أن يكون 3-40 حرفاً إنجليزياً/أرقاماً فقط.', 'error');
      return;
    }
    if (!editingAccountId && accountForm.password.length < 8) {
      showToast('كلمة المرور يجب أن تكون 8 أحرف على الأقل.', 'error');
      return;
    }
    if (editingAccountId && accountForm.password && accountForm.password.length < 8) {
      showToast('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل.', 'error');
      return;
    }

    setAccountSaving(true);
    if (editingAccountId) {
      const res = await updateAppAccount(editingAccountId, {
        displayName: accountForm.displayName.trim(),
        username: cleanUsername,
        role: accountForm.role,
        isActive: accountForm.isActive,
        ...(accountForm.password ? { newPassword: accountForm.password } : {}),
      });
      setAccountSaving(false);
      if (res.ok) {
        showToast(accountForm.password ? 'تم تحديث الحساب وتغيير كلمة المرور بنجاح.' : 'تم تحديث بيانات الحساب بنجاح.', 'success');
        resetAccountForm();
      } else {
        showToast(res.error || 'تعذّر تحديث الحساب.', 'error');
      }
      return;
    }

    const res = await createAppAccount({
      displayName: accountForm.displayName.trim(),
      username: cleanUsername,
      password: accountForm.password,
      role: accountForm.role,
      isActive: accountForm.isActive,
    });
    setAccountSaving(false);
    if (res.ok) {
      showToast('تم إنشاء حساب الدخول باسم المستخدم بنجاح!', 'success');
      resetAccountForm();
    } else {
      showToast(res.error || 'تعذّر إنشاء الحساب.', 'error');
    }
  };

  const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      showToast('يسمح فقط بصور PNG أو JPG أو WEBP أو GIF (ممنوع SVG لحماية النظام).', 'error');
      if (logoFileInputRef.current) logoFileInputRef.current.value = '';
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      showToast('حجم الصورة كبير جداً. الحد الأقصى المسموح به هو 2 ميجابايت.', 'error');
      if (logoFileInputRef.current) logoFileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const result = event.target?.result as string;
      if (!result) return;
      const uploaded = await uploadLogo(result);
      if (uploaded.ok && uploaded.logoUrl) {
        setForm(prev => ({ ...prev, logoUrl: uploaded.logoUrl }));
        showToast('تم التحقق من الصورة وحفظ الشعار بأمان على الخادم!', 'success');
      } else {
        showToast(uploaded.error || 'تم رفض الصورة لعدم مطابقتها معايير الأمان.', 'error');
      }
    };
    reader.readAsDataURL(file);

    if (logoFileInputRef.current) {
      logoFileInputRef.current.value = '';
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const rawLogo = (form.logoUrl || '').trim();
    if (rawLogo && !sanitizeLogoUrl(rawLogo)) {
      showToast('رابط الشعار غير آمن أو غير مدعوم. استخدم رابط https/http أو ارفع صورة PNG/JPG/WEBP.', 'error');
      return;
    }
    updateSettings({ ...form, logoUrl: rawLogo });
    showToast('تم حفظ إعدادات الورشة بنجاح.', 'success');
  };

  const handleExport = async () => {
    if (isExporting || isRestoring) return;
    setIsExporting(true);
    const res = await exportFullBackup();
    setIsExporting(false);
    if (res.ok) {
      setExportNotes(res.notes || []);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 6000);
    }
  };

  const resetPendingBackupSelection = () => {
    setSelectedFileName(null);
    setSelectedBackupJson(null);
    setBackupPreview(null);
    setPreRestoreSnapshot(null);
    setReplaceConfirmedCheck(false);
    setReplaceConfirmPhrase('');
    setReplaceConflictError(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || isPreviewing || isRestoring) return;

    if (file.size > BACKUP_MAX_FILE_BYTES) {
      showToast('حجم ملف النسخة الاحتياطية يتجاوز الحد المسموح به (10 ميجابايت).', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          throw new Error('invalid');
        }
        setIsPreviewing(true);
        setRestoreResult(null);
        setImportStatus(null);
        setPreRestoreSnapshot(null);
        setReplaceConfirmedCheck(false);
        setReplaceConfirmPhrase('');
        setReplaceConflictError(null);
        setSelectedFileName(file.name);
        setSelectedBackupJson(json);

        const previewRes = await previewBackup(json);
        setIsPreviewing(false);
        if (previewRes.ok && previewRes.preview) {
          setBackupPreview(previewRes.preview);
          if (previewRes.preview.isValidForRestore) {
            showToast('تم فحص الملف بنجاح. راجع المعاينة قبل تأكيد الاستعادة.', 'success');
          } else {
            showToast('تم فحص الملف وتبيّن وجود أخطاء أو نقص يمنع الاستعادة.', 'error');
          }
        } else {
          resetPendingBackupSelection();
          showToast(previewRes.error || 'تعذّر فحص ملف النسخة الاحتياطية.', 'error');
        }
      } catch {
        setIsPreviewing(false);
        resetPendingBackupSelection();
        showToast('ملف غير صالح. يرجى اختيار ملف JSON صحيح مسبق تصديره من النظام.', 'error');
      }
    };
    reader.readAsText(file);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleGeneratePreRestoreBackup = async () => {
    if (isCreatingPreBackup || isRestoring) return;
    setReplaceConflictError(null);
    setIsCreatingPreBackup(true);
    const res = await createPreRestoreBackup();
    setIsCreatingPreBackup(false);
    if (res.ok && res.snapshot) {
      setPreRestoreSnapshot(res.snapshot);
      showToast('تم إنشاء وتنزيل نسخة الأمان المسبقة وتوثيقها بنجاح.', 'success');
    } else {
      showToast(res.error || 'تعذّر إنشاء نسخة الأمان المسبقة.', 'error');
    }
  };

  const handleExecuteReplacementRestore = async () => {
    if (!selectedBackupJson || !backupPreview?.isValidForRestore || isRestoring) return;
    if (!preRestoreSnapshot?.preRestoreToken) {
      showToast('يرجى أولاً إنشاء وتنزيل نسخة الأمان قبل تنفيذ الاستبدال.', 'error');
      return;
    }
    if (!replaceConfirmedCheck || replaceConfirmPhrase.trim() !== BACKUP_REPLACEMENT_CONFIRM_PHRASE) {
      showToast(`يرجى تأكيد الإقرار وكتابة عبارة "${BACKUP_REPLACEMENT_CONFIRM_PHRASE}" للمتابعة.`, 'error');
      return;
    }

    setReplaceConflictError(null);
    setIsRestoring(true);
    const res = await restoreBackup({
      backup: selectedBackupJson,
      mode: 'replace_existing',
      preRestoreToken: preRestoreSnapshot.preRestoreToken,
      confirmReplace: true,
      confirmationPhrase: replaceConfirmPhrase.trim(),
    });
    setIsRestoring(false);
    if (res.ok && res.result) {
      setRestoreResult(res.result);
      setImportStatus('تم استبدال بيانات الورشة بالنسخة الاحتياطية والتحقق من سلامة كافة السجلات والمجاميع المالية بنجاح.');
      resetPendingBackupSelection();
      showToast('تم استبدال واستعادة قاعدة البيانات بنجاح.', 'success');
    } else {
      const errorMsg = res.error || 'فشلت عملية الاستبدال وتم التراجع عن كافة التغييرات.';
      const requiresFreshSnapshot =
        res.requiresNewPreRestoreBackup === true ||
        res.code === 'WORKSPACE_STATE_CHANGED' ||
        res.code === 'PRE_RESTORE_TOKEN_INVALID' ||
        res.statusCode === 409 ||
        errorMsg.includes('تم تعديل بيانات الورشة بعد إنشاء نسخة الأمان');

      if (requiresFreshSnapshot) {
        setPreRestoreSnapshot(null);
        setReplaceConfirmedCheck(false);
        setReplaceConfirmPhrase('');
      }
      setReplaceConflictError(errorMsg);
      showToast(errorMsg, 'error');
    }
  };

  return (
    <div className="space-y-6 pb-12">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0F172A] p-5 rounded-3xl border border-slate-800">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Settings className="w-5 h-5 text-orange-400" /> إعدادات النظام وصلاحيات الورشة
          </h2>
          <p className="text-xs text-slate-400">تعديل بيانات الورشة، الفواتير، نسبة الضريبة، والعملة المستخدمة</p>
        </div>

        <button
          onClick={handleSave}
          className="flex items-center justify-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-xs px-5 py-2.5 rounded-2xl shadow-lg shadow-orange-500/20 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>حفظ التغييرات</span>
        </button>
      </div>

      {/* Workshop Profile Form */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
        <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-3 flex items-center gap-2">
          <Building className="w-4 h-4 text-orange-400" /> الهوية والبيانات الرئيسية للورشة
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="sm:col-span-2 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 flex flex-col sm:flex-row items-center gap-5">
            <div className="relative group w-24 h-24 rounded-2xl bg-slate-950 border border-slate-700/80 overflow-hidden flex items-center justify-center shrink-0 shadow-lg">
              {sanitizeLogoUrl(form.logoUrl) ? (
                <img
                  src={sanitizeLogoUrl(form.logoUrl)}
                  alt="شعار المركز"
                  className="w-full h-full object-contain p-1"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="font-extrabold text-orange-400 text-base">CSZ</span>
              )}
            </div>

            <div className="flex-1 space-y-3 w-full">
              <div className="flex items-center justify-between">
                <label className="block text-slate-200 font-bold text-xs">شعار المركز (Logo)</label>
                {form.logoUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const updatedForm = { ...form, logoUrl: '' };
                      setForm(updatedForm);
                      updateSettings(updatedForm);
                      showToast('تم حذف الشعار بنجاح.', 'success');
                    }}
                    className="text-red-400 hover:text-red-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>حذف الشعار</span>
                  </button>
                )}
              </div>

              <input
                type="file"
                ref={logoFileInputRef}
                onChange={handleLogoUpload}
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => logoFileInputRef.current?.click()}
                  className="flex items-center gap-2 bg-orange-500/20 hover:bg-orange-500/30 text-orange-400 border border-orange-500/40 font-bold text-xs px-4 py-2 rounded-xl cursor-pointer transition-all shadow-sm"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>اختيار صورة من الجهاز</span>
                </button>

                <span className="text-slate-500 text-xs font-bold">أو</span>

                <input
                  type="text"
                  value={form.logoUrl || ''}
                  onChange={e => setForm({ ...form, logoUrl: e.target.value })}
                  placeholder="إدخال رابط صورة مباشرة (URL)..."
                  className="flex-1 min-w-[200px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-white font-mono text-xs"
                />
              </div>

              <p className="text-[11px] text-slate-400">
                يمكنك رفع صورة من جهازك بصيغة (PNG, JPG, WEBP) لتظهر في شريط التنقل، القوائم، والمطبوعات الرسمية.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">اسم الورشة</label>
            <input
              type="text"
              value={form.name}
              onChange={e => setForm({ ...form, name: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">الشعار / السلوجان</label>
            <input
              type="text"
              value={form.tagline}
              onChange={e => setForm({ ...form, tagline: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">رقم الهاتف</label>
            <input
              type="text"
              value={form.phone}
              onChange={e => setForm({ ...form, phone: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">البريد الإلكتروني</label>
            <input
              type="email"
              value={form.email}
              onChange={e => setForm({ ...form, email: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-slate-400 mb-1 font-bold">العنوان التفصيلي</label>
            <input
              type="text"
              value={form.address}
              onChange={e => setForm({ ...form, address: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>
        </div>
      </div>

      {/* Tax & Financial Config */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
        <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-3 flex items-center gap-2">
          <DollarSign className="w-4 h-4 text-emerald-400" /> إعدادات الضريبة والعملة
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block text-slate-400 mb-1 font-bold">العملة الافتراضية</label>
            <select
              value={form.currency}
              onChange={e => setForm({ ...form, currency: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
            >
              <option value="د.إ">درهم إماراتي (د.إ)</option>
              <option value="ر.س">ريال سعودي (ر.س)</option>
              <option value="ج.م">جنيه مصري (ج.م)</option>
              <option value="$">دولار أمريكي ($)</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">نسبة ضريبة القيمة المضافة (%)</label>
            <input
              type="number"
              value={form.vatPercentage}
              onChange={e => setForm({ ...form, vatPercentage: parseFloat(e.target.value) || 0 })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-bold">الرقم الضريبي للمنشأة</label>
            <input
              type="text"
              value={form.vatNumber}
              onChange={e => setForm({ ...form, vatNumber: e.target.value })}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>
        </div>
      </div>

      {/* Login Accounts Management (Username & Password) */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-orange-400" /> أداة إدارة حسابات الدخول (اسم المستخدم)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              أنشئ حسابات دخول بأسماء مستخدمين وكلمات مرور، وحدد صلاحية كل مستخدم أو أوقف حسابه أو غيّر كلمة مروره.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              if (showAccountForm && !editingAccountId) {
                resetAccountForm();
              } else {
                setEditingAccountId(null);
                setAccountForm({
                  displayName: '',
                  username: '',
                  password: '',
                  role: 'receptionist',
                  isActive: true,
                });
                setShowAccountForm(true);
              }
            }}
            className="flex items-center justify-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs px-4 py-2.5 rounded-2xl cursor-pointer transition-all shadow-lg shadow-orange-500/15"
          >
            <UserPlus className="w-4 h-4" />
            <span>{showAccountForm && !editingAccountId ? 'إغلاق النموذج' : 'إنشاء اسم مستخدم جديد'}</span>
          </button>
        </div>

        {showAccountForm && (
          <form
            onSubmit={(e) => void handleAccountSubmit(e)}
            className="bg-slate-900/50 border border-slate-800 p-4 rounded-2xl space-y-4 text-xs"
          >
            <h4 className="font-bold text-white flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-orange-400" />
              {editingAccountId ? 'تعديل حساب الدخول / إعادة تعيين كلمة المرور' : 'إنشاء حساب دخول جديد'}
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-bold">الاسم الكامل *</label>
                <input
                  type="text"
                  required
                  value={accountForm.displayName}
                  onChange={(e) => setAccountForm({ ...accountForm, displayName: e.target.value })}
                  placeholder="مثال: أحمد علي"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">اسم المستخدم *</label>
                <input
                  type="text"
                  dir="ltr"
                  required
                  value={accountForm.username}
                  onChange={(e) => setAccountForm({ ...accountForm, username: e.target.value })}
                  placeholder="ahmed_01"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono text-left"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">
                  {editingAccountId ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور (8 أحرف+) *'}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  required={!editingAccountId}
                  value={accountForm.password}
                  onChange={(e) => setAccountForm({ ...accountForm, password: e.target.value })}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono text-left"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">الصلاحية</label>
                <select
                  value={accountForm.role}
                  onChange={(e) => setAccountForm({ ...accountForm, role: e.target.value as UserRole })}
                  disabled={editingAccountId === authUser?.id}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold disabled:opacity-60"
                >
                  <option value="owner">مالك / مدير الورشة</option>
                  <option value="accountant">محاسب</option>
                  <option value="receptionist">موظف استقبال</option>
                  <option value="technician">فني</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">الحالة</label>
                <select
                  value={accountForm.isActive ? 'true' : 'false'}
                  onChange={(e) => setAccountForm({ ...accountForm, isActive: e.target.value === 'true' })}
                  disabled={editingAccountId === authUser?.id}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold disabled:opacity-60"
                >
                  <option value="true">مفعّل</option>
                  <option value="false">موقوف</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={resetAccountForm}
                className="px-4 py-2 rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={accountSaving}
                className="bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white font-bold px-5 py-2 rounded-xl cursor-pointer"
              >
                {accountSaving ? 'جاري الحفظ...' : editingAccountId ? 'حفظ التعديلات' : 'إنشاء الحساب'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                <th className="py-2.5 px-3">الاسم</th>
                <th className="py-2.5 px-3">اسم المستخدم</th>
                <th className="py-2.5 px-3">الصلاحية</th>
                <th className="py-2.5 px-3 text-center">كلمة المرور</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
                <th className="py-2.5 px-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {appAccounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    لا توجد حسابات دخول مسجلة بعد.
                  </td>
                </tr>
              ) : (
                appAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-900/30 transition-colors">
                    <td className="py-3 px-3 font-bold text-white">
                      {acc.displayName}
                      {acc.id === authUser?.id && (
                        <span className="mr-2 text-[10px] text-orange-400 font-bold">(أنت)</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-300" dir="ltr">
                      {acc.username ? `@${acc.username}` : 'غير محدد'}
                    </td>
                    <td className="py-3 px-3 text-slate-300">{ROLE_LABELS[acc.role] || acc.role}</td>
                    <td className="py-3 px-3 text-center">
                      <span className={acc.hasPassword ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                        {acc.hasPassword ? 'مضبوطة' : 'تحتاج تعيين'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className={acc.isActive ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>
                        {acc.isActive ? 'مفعّل' : 'موقوف'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleEditAccount(acc)}
                          className="p-1.5 bg-slate-800 hover:bg-slate-700 text-blue-400 rounded-lg cursor-pointer"
                          title="تعديل أو تغيير كلمة المرور"
                          aria-label="تعديل أو تغيير كلمة المرور"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {acc.id !== authUser?.id && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmModal({
                                isOpen: true,
                                title: 'حذف حساب الدخول',
                                description: `هل أنت متأكد من حذف حساب "${acc.username || acc.displayName}"؟ لن يتمكن من تسجيل الدخول بعد الحذف.`,
                                actionType: 'delete_account',
                                targetAccountId: acc.id,
                              });
                            }}
                            className="p-1.5 bg-slate-800 hover:bg-slate-700 text-red-400 rounded-lg cursor-pointer"
                            title="حذف الحساب"
                            aria-label="حذف الحساب"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Technicians & Staff Management */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-orange-400" /> إدارة الفنيين وموظفي الورشة
            </h3>
            <p className="text-xs text-slate-400 mt-1">تعديل وإضافة الطاقم الفني والمهندسين الذين يعملون بالمركز والتحكم بصلاحياتهم</p>
          </div>

          <button
            onClick={() => {
              setEditingTechId(null);
              setTechForm({ name: '', phone: '', username: '', role: 'owner', isActive: true });
              setShowTechForm(!showTechForm);
            }}
            className="flex items-center justify-center gap-1.5 bg-slate-850 hover:bg-slate-800 text-slate-200 border border-slate-700 font-bold text-xs px-4 py-2 rounded-2xl cursor-pointer transition-all"
          >
            <UserPlus className="w-4 h-4 text-orange-400" />
            <span>{showTechForm ? 'إغلاق النموذج' : 'إضافة فني جديد'}</span>
          </button>
        </div>

        {/* Technician Form */}
        {showTechForm && (
          <form 
            onSubmit={(e) => {
              e.preventDefault();
              if (!techForm.name || !techForm.phone || !techForm.username) {
                showToast('يرجى تعبئة جميع الحقول المطلوبة', 'error');
                return;
              }
              if (editingTechId) {
                updateUser(editingTechId, techForm);
                showToast('تم تعديل بيانات الفني بنجاح');
              } else {
                addUser(techForm);
                showToast('تم إضافة الفني الجديد بنجاح');
              }
              setTechForm({ name: '', phone: '', username: '', role: 'owner', isActive: true });
              setEditingTechId(null);
              setShowTechForm(false);
            }}
            className="bg-slate-900/40 border border-slate-800 p-4 rounded-2xl space-y-4 text-xs animate-fade-in"
          >
            <h4 className="font-bold text-white flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-orange-400" />
              {editingTechId ? 'تعديل بيانات الفني' : 'إدخال فني جديد للورشة'}
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-slate-400 mb-1 font-bold">الاسم الكامل للفني *</label>
                <input
                  type="text"
                  required
                  value={techForm.name}
                  onChange={e => setTechForm({ ...techForm, name: e.target.value })}
                  placeholder="مثال: م. أحمد منصور"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">رقم الهاتف/الجوال *</label>
                <input
                  type="text"
                  required
                  value={techForm.phone}
                  onChange={e => setTechForm({ ...techForm, phone: e.target.value })}
                  placeholder="050XXXXXXXX"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">اسم المستخدم (Username) *</label>
                <input
                  type="text"
                  required
                  value={techForm.username}
                  onChange={e => setTechForm({ ...techForm, username: e.target.value })}
                  placeholder="ahmed_tech"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">الحالة التشغيلية</label>
                <select
                  value={techForm.isActive ? 'true' : 'false'}
                  onChange={e => setTechForm({ ...techForm, isActive: e.target.value === 'true' })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-bold"
                >
                  <option value="true">نشط / على رأس العمل</option>
                  <option value="false">غير نشط / إجازة</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTechId(null);
                  setTechForm({ name: '', phone: '', username: '', role: 'owner', isActive: true });
                  setShowTechForm(false);
                }}
                className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="bg-orange-500 hover:bg-orange-600 text-white font-bold px-5 py-2 rounded-xl cursor-pointer"
              >
                {editingTechId ? 'حفظ التعديلات' : 'إضافة الفني الجديد'}
              </button>
            </div>
          </form>
        )}

        {/* Technicians List Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                <th className="py-2.5 px-3">اسم الفني / الموظف</th>
                <th className="py-2.5 px-3">رقم الهاتف</th>
                <th className="py-2.5 px-3">اسم المستخدم</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
                <th className="py-2.5 px-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {users && users.map(user => (
                <tr key={user.id} className="hover:bg-slate-900/30 transition-colors">
                  <td className="py-3 px-3 font-bold text-white flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-orange-500/10 text-orange-400 flex items-center justify-center font-bold text-[10px]">
                      {user.name.charAt(0)}
                    </div>
                    {user.name}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-400">{user.phone}</td>
                  <td className="py-3 px-3 font-mono text-slate-400">@{user.username}</td>
                  <td className="py-3 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      user.isActive 
                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' 
                        : 'bg-red-500/10 text-red-400 border border-red-500/20'
                    }`}>
                      {user.isActive ? 'نشط' : 'غير نشط'}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => {
                          setEditingTechId(user.id);
                          setTechForm({
                            name: user.name,
                            phone: user.phone,
                            username: user.username,
                            role: user.role,
                            isActive: user.isActive
                          });
                          setShowTechForm(true);
                        }}
                        className="p-1 bg-slate-850 hover:bg-slate-800 text-blue-400 rounded-lg cursor-pointer"
                        title="تعديل"
                        aria-label="تعديل الفني أو الموظف"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          setConfirmModal({
                            isOpen: true,
                            title: 'حذف الفني / الموظف',
                            description: `هل أنت متأكد من حذف الفني "${user.name}" من نظام الورشة؟`,
                            actionType: 'delete_user',
                            targetId: user.id
                          });
                        }}
                        className="p-1 bg-slate-850 hover:bg-slate-800 text-red-400 rounded-lg cursor-pointer"
                        title="حذف"
                        aria-label="حذف الفني أو الموظف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Permissions Matrix Info Card */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-slate-800 pb-3">
          <Shield className="w-4 h-4 text-purple-400" /> مصفوفة أدوار وصلاحيات النظام
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 bg-slate-900/60">
                <th className="py-2.5 px-3">الدور</th>
                <th className="py-2.5 px-3">أوامر الشغل والسيارات</th>
                <th className="py-2.5 px-3">المخزون وقطع الغيار</th>
                <th className="py-2.5 px-3">الفواتير والتحصيل</th>
                <th className="py-2.5 px-3">المصروفات والتقارير</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              <tr>
                <td className="py-3 px-3 font-bold text-orange-400">مالك / مدير الورشة</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">كاملة</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">كاملة</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">كاملة</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">كاملة</td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-bold text-blue-400">المحاسب</td>
                <td className="py-3 px-3 text-slate-300">قراءة/تعديل</td>
                <td className="py-3 px-3 text-slate-300">متابعة/طلبات شراء</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">إصدار وتحصيل</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">كاملة</td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-bold text-emerald-400">موظف الاستقبال</td>
                <td className="py-3 px-3 text-emerald-400 font-bold">إنشاء ومتابعة</td>
                <td className="py-3 px-3 text-slate-300">عرض الأسعار</td>
                <td className="py-3 px-3 text-slate-300">إصدار وتحصيل</td>
                <td className="py-3 px-3 text-red-400">محجوب</td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-bold text-purple-400">الفني</td>
                <td className="py-3 px-3 text-purple-400 font-bold">تحديث مهام الفني فقط</td>
                <td className="py-3 px-3 text-slate-300">صرف قطع للمهمة</td>
                <td className="py-3 px-3 text-red-400">محجوب</td>
                <td className="py-3 px-3 text-red-400">محجوب</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Database Backup & Export Card */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-400" /> النسخ الاحتياطي الكامل والاستعادة الآمنة (v2.0)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              تصدير لقطة متسقة وكاملة بصيغة JSON مُصدّرة بالإصدار لجميع بيانات الورشة المالية والتشغيلية، مع فحص ومعاينة قبل أي استعادة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Export Button */}
            <button
              type="button"
              onClick={handleExport}
              disabled={isExporting || isRestoring}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-lg shadow-blue-500/20 cursor-pointer transition-all whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>{isExporting ? 'جاري التصدير...' : 'تصدير نسخة احتياطية كاملة (JSON)'}</span>
            </button>

            {/* File Select & Read-Only Preview Button */}
            <label
              className={`flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3.5 py-2.5 rounded-2xl transition-all whitespace-nowrap shrink-0 ${
                isPreviewing || isRestoring ? 'opacity-50 cursor-not-allowed pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <Upload className="w-4 h-4 text-slate-400" />
              <span>{isPreviewing ? 'جاري الفحص...' : 'اختيار وفحص ملف استعادة'}</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                disabled={isPreviewing || isRestoring}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Feedback messages */}
        {exportSuccess && (
          <div className="space-y-2 text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3.5 rounded-2xl">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>تم تصدير النسخة الاحتياطية الكاملة (الإصدار 2.0) بنجاح إلى جهازك.</span>
            </div>
            {exportNotes.length > 0 && (
              <ul className="list-disc list-inside text-[11px] text-amber-300 space-y-1 pr-1">
                {exportNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {importStatus && (
          <div className="flex items-center gap-2 text-xs bg-blue-500/10 border border-blue-500/30 text-blue-400 p-3.5 rounded-2xl">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{importStatus}</span>
          </div>
        )}

        {/* Live Database Content Metrics */}
        <div className="space-y-2.5">
          <span className="text-[11px] font-bold text-slate-400 block">
            نطاق البيانات المشمولة في النسخة الاحتياطية الحالية للورشة:
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">العملاء / السيارات</span>
              <span className="text-sm font-extrabold text-white font-mono tabular-nums">
                {customers.length} / {vehicles.length}
              </span>
            </div>
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">كروت الصيانة / الحجوزات</span>
              <span className="text-sm font-extrabold text-orange-400 font-mono tabular-nums">
                {workOrders.length} / {serviceBookings.length}
              </span>
            </div>
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">الفواتير / المدفوعات</span>
              <span className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums">
                {invoices.length} / {payments.length}
              </span>
            </div>
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">قطع الغيار / المشتريات</span>
              <span className="text-sm font-extrabold text-white font-mono tabular-nums">
                {parts.length} / {purchaseOrders.length}
              </span>
            </div>
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">المرتجعات / سداد الموردين</span>
              <span className="text-sm font-extrabold text-white font-mono tabular-nums">
                {invoiceReturns.length} / {supplierPayments.length}
              </span>
            </div>
            <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-2xl text-center">
              <span className="text-slate-400 block text-[10px]">الخزائن / المصروفات / الورديات</span>
              <span className="text-sm font-extrabold text-white font-mono tabular-nums">
                {cashBoxes.length} / {expenses.length} / {shiftClosures.length}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 pt-1">
            <span>الموردون: <strong className="text-slate-200 font-mono tabular-nums">{suppliers.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>تحويلات الخزائن: <strong className="text-slate-200 font-mono tabular-nums">{cashBoxTransfers.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>الطاقم الفني: <strong className="text-slate-200 font-mono tabular-nums">{users.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>الإشعارات: <strong className="text-slate-200 font-mono tabular-nums">{notifications.length}</strong></span>
            <span aria-hidden="true">·</span>
            <span>سجلات النشاط: <strong className="text-slate-200 font-mono tabular-nums">{activityLogsPagination.total}</strong></span>
            <span aria-hidden="true">·</span>
            <span>الفواتير: <strong className="text-slate-200 font-mono tabular-nums">{invoicesPagination.total}</strong></span>
            <span aria-hidden="true">·</span>
            <span>الشعار: <strong className="text-slate-200">{settings.logoUrl ? 'محفوظ بالبيانات الوصفية' : 'غير مضبوط'}</strong></span>
          </div>
        </div>

        {/* Included & Excluded Scope Explanation */}
        <div className="border-t border-slate-800 pt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-[11px]">
          <div className="space-y-1.5">
            <p className="font-bold text-slate-200 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-blue-400" /> البيانات المشمولة في النسخة (19 كيان أعمال)
            </p>
            <p className="text-slate-400 leading-relaxed">
              إعدادات الورشة، العملاء، السيارات، الطاقم الفني، الموردون، قطع الغيار، أوامر الشراء، أوامر الشغل، الفواتير، المدفوعات، المصروفات، الخزائن، التحويلات بين الخزائن، إغلاقات الورديات، مدفوعات الموردين، مرتجعات الفواتير، الحجوزات وعروض الأسعار، الإشعارات، سجلات النشاط التاريخية، والبيانات الوصفية للشعار.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-bold text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" /> البيانات المستبعدة عمداً حفاظاً على الأمان
            </p>
            <p className="text-slate-400 leading-relaxed">
              حسابات الدخول وكلمات المرور المشفرة، الجلسات النشطة، معرّف مساحة العمل بالخادم، حالات الحظر ومعدل الطلبات، بالإضافة إلى ملف الصورة الثنائي للشعار المرفوع على قرص الخادم (تُحفظ بياناته الوصفية ورابطه فقط).
            </p>
          </div>
        </div>

        {/* Read-Only Validation & Preview Panel */}
        {backupPreview && (
          <div className="border-t border-slate-800 pt-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h4 className="text-xs font-bold text-white flex items-center gap-2">
                  <FileSearch className="w-4 h-4 text-blue-400" />
                  معاينة وفحص النسخة المختارة (قراءة فقط — لم يتم تعديل أي بيانات)
                </h4>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400 font-mono tabular-nums">
                  <span>الملف: {selectedFileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>الإصدار: {backupPreview.backupVersion}</span>
                  <span aria-hidden="true">·</span>
                  <span>المخطط: {backupPreview.schemaVersion}</span>
                  <span aria-hidden="true">·</span>
                  <span>تاريخ الإنشاء: {backupPreview.exportedAt ? backupPreview.exportedAt.replace('T', ' ').slice(0, 19) : 'غير محدد'}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={resetPendingBackupSelection}
                disabled={isRestoring}
                className="text-xs text-slate-400 hover:text-white px-3 py-1.5 rounded-xl border border-slate-700 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0 self-start"
              >
                إغلاق المعاينة
              </button>
            </div>

            {/* Format / Eligibility Status Line */}
            <div
              className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
                backupPreview.isValidForRestore
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-red-500/10 border-red-500/30 text-red-400'
              }`}
            >
              {backupPreview.isValidForRestore ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {backupPreview.isValidForRestore
                  ? backupPreview.formatKind === 'legacy_complete'
                    ? 'نسخة قديمة مكتملة وصالحة للاستعادة مع ملاحظات التوافق أدناه.'
                    : 'النسخة صالحة ومكتملة واجتازت فحوصات البنية والعلاقات والقيم المالية.'
                  : backupPreview.formatKind === 'legacy_incomplete'
                    ? 'نسخة قديمة غير مكتملة — مرفوضة للاستعادة الكاملة لمنع فقدان السجلات المالية.'
                    : backupPreview.formatKind === 'unsupported'
                      ? 'إصدار النسخة الاحتياطية غير مدعوم — مرفوض.'
                      : 'فشل التحقق من النسخة الاحتياطية — يرجى مراجعة الأخطاء أدناه.'}
              </span>
            </div>

            {/* Preview Record Counts */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 text-xs">
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">العملاء</span>
                <span className="font-bold text-white font-mono tabular-nums">{backupPreview.summary.customers}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">السيارات</span>
                <span className="font-bold text-white font-mono tabular-nums">{backupPreview.summary.vehicles}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">أوامر الشغل</span>
                <span className="font-bold text-orange-400 font-mono tabular-nums">{backupPreview.summary.workOrders}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">الفواتير</span>
                <span className="font-bold text-emerald-400 font-mono tabular-nums">{backupPreview.summary.invoices}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">المدفوعات</span>
                <span className="font-bold text-emerald-400 font-mono tabular-nums">{backupPreview.summary.payments}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">أصناف المخزون</span>
                <span className="font-bold text-white font-mono tabular-nums">{backupPreview.summary.parts}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">المشتريات والموردين</span>
                <span className="font-bold text-white font-mono tabular-nums">
                  {backupPreview.summary.purchaseOrders} / {backupPreview.summary.suppliers}
                </span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">المرتجعات</span>
                <span className="font-bold text-white font-mono tabular-nums">{backupPreview.summary.invoiceReturns}</span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">السجلات المالية (خزائن/مصروفات/تحويلات/ورديات/موردين)</span>
                <span className="font-bold text-white font-mono tabular-nums">
                  {backupPreview.summary.cashBoxes +
                    backupPreview.summary.expenses +
                    backupPreview.summary.cashBoxTransfers +
                    backupPreview.summary.shiftClosures +
                    backupPreview.summary.supplierPayments}
                </span>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-400 block">حجوزات / طاقم / نشاط تاريخي</span>
                <span className="font-bold text-white font-mono tabular-nums">
                  {backupPreview.summary.serviceBookings} / {backupPreview.summary.staffMembers} / {backupPreview.summary.historicalActivityLogs}
                </span>
              </div>
            </div>

            {/* Financial Totals Summary */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300 bg-slate-900/70 border border-slate-800 rounded-2xl p-3 font-mono tabular-nums">
              <span>إجمالي أرصدة الخزائن: <strong className="text-emerald-400">{backupPreview.financialSummary.totalCashBoxBalance.toLocaleString()}</strong></span>
              <span aria-hidden="true">·</span>
              <span>إجمالي الفواتير: <strong>{backupPreview.financialSummary.totalInvoicesAmount.toLocaleString()}</strong></span>
              <span aria-hidden="true">·</span>
              <span>المدفوع بالفواتير: <strong>{backupPreview.financialSummary.totalInvoicesPaid.toLocaleString()}</strong></span>
              <span aria-hidden="true">·</span>
              <span>المصروفات: <strong>{backupPreview.financialSummary.totalExpensesAmount.toLocaleString()}</strong></span>
              <span aria-hidden="true">·</span>
              <span>سداد الموردين: <strong>{backupPreview.financialSummary.totalSupplierPaymentsAmount.toLocaleString()}</strong></span>
              <span aria-hidden="true">·</span>
              <span>كميات المخزون: <strong>{backupPreview.financialSummary.totalInventoryQuantity.toLocaleString()}</strong></span>
            </div>

            {/* Validation Errors */}
            {backupPreview.errors.length > 0 && (
              <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-3.5 space-y-1.5 text-xs text-red-300">
                <p className="font-bold text-red-400">أخطاء التحقق (تمنع الاستعادة):</p>
                <ul className="list-disc list-inside space-y-1 text-[11px]">
                  {backupPreview.errors.map((errMsg, idx) => (
                    <li key={idx}>{errMsg}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Warnings */}
            {backupPreview.warnings.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3.5 space-y-1.5 text-xs text-amber-200">
                <p className="font-bold text-amber-400">تحذيرات وملاحظات هامة:</p>
                <ul className="list-disc list-inside space-y-1 text-[11px]">
                  {backupPreview.warnings.map((warnMsg, idx) => (
                    <li key={idx}>{warnMsg}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Excluded Entities Disclosure */}
            <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-3.5 space-y-1.5 text-[11px]">
              <p className="font-bold text-slate-200">البيانات المستبعدة ولن تتأثر بالاستعادة:</p>
              <ul className="list-disc list-inside text-slate-400 space-y-0.5">
                {backupPreview.excludedEntities.map((item) => (
                  <li key={item.entity}>
                    <span className="text-slate-200 font-bold">{item.labelAr}:</span> {item.reasonAr}
                  </li>
                ))}
              </ul>
            </div>

            {/* Restore Action Workflow */}
            {backupPreview.isValidForRestore && (
              <div className="pt-2">
                {!backupPreview.requiresReplacementWorkflow ? (
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs space-y-1">
                      <p className="font-bold text-emerald-400">الورشة الحالية فارغة وجاهزة للاستعادة المباشرة</p>
                      <p className="text-slate-300 text-[11px]">
                        سيتم استعادة كافة السجلات داخل معاملة واحدة متكاملة مع التحقق من الأعداد والمجاميع قبل الحفظ النهائي.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() => {
                        setConfirmModal({
                          isOpen: true,
                          title: 'تأكيد استعادة النسخة الاحتياطية الكاملة',
                          description:
                            'سيتم استعادة جميع السجلات المحاسبية والتشغيلية إلى هذه الورشة داخل معاملة قاعدة بيانات واحدة دون إعادة خصم المخزون أو تكرار الأرصدة المالية.\n\nهل تريد المتابعة؟',
                          actionType: 'restore_backup',
                          pendingData: selectedBackupJson,
                        });
                      }}
                      className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs px-5 py-2.5 rounded-2xl cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isRestoring ? 'جاري الاستعادة...' : 'تطبيق الاستعادة على الورشة'}
                    </button>
                  </div>
                ) : (
                  <div className="bg-amber-500/10 border border-amber-500/40 rounded-2xl p-4 space-y-4 text-xs">
                    <div className="space-y-1.5">
                      <p className="font-extrabold text-amber-400 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        الورشة الحالية تحتوي على بيانات قائمة — يتطلب استبدالاً صريحاً مع نسخة أمان مسبقة
                      </p>
                      <p className="text-slate-300 text-[11px] leading-relaxed">
                        لا يُسمح بالدمج العشوائي للبيانات المالية. عند المتابعة سيتم استبدال السجلات الحالية التالية بالكامل (بينما يُحفظ سجل النشاط والأمان الحالي بشكل منفصل دون مسحه):
                      </p>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-amber-200 font-mono tabular-nums pt-1">
                        {backupPreview.destination.willBeReplacedLabelsAr.map((lbl, i) => (
                          <span key={i}>{lbl}</span>
                        ))}
                        <span>إجمالي أرصدة الخزائن الحالية: {backupPreview.destination.totalCashBalance.toLocaleString()}</span>
                      </div>
                    </div>

                    {replaceConflictError && (
                      <div className="bg-red-500/15 border border-red-500/40 rounded-xl p-3 text-xs text-red-200 whitespace-pre-line leading-relaxed">
                        <p className="font-bold text-red-300 mb-1">تم إيقاف الاستبدال حفاظاً على اتساق البيانات:</p>
                        <p>{replaceConflictError}</p>
                      </div>
                    )}

                    {/* Step 1: Mandatory Pre-Restore Safety Backup */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl p-3">
                      <div className="text-[11px] space-y-0.5">
                        <p className="font-bold text-white">الخطوة 1: إنشاء وتنزيل نسخة أمان موثقة للورشة الحالية</p>
                        {preRestoreSnapshot ? (
                          <p className="text-emerald-400 font-mono tabular-nums">
                            تم توثيق نسخة الأمان ({preRestoreSnapshot.exportedAt.replace('T', ' ').slice(0, 19)}) · البصمة: {preRestoreSnapshot.checksum.slice(0, 12)}...
                          </p>
                        ) : (
                          <p className="text-slate-400">إلزامي قبل إتاحة زر الاستبدال الكامل.</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleGeneratePreRestoreBackup}
                        disabled={isCreatingPreBackup || isRestoring}
                        className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs px-4 py-2 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isCreatingPreBackup
                          ? 'جاري تجهيز نسخة الأمان...'
                          : preRestoreSnapshot
                            ? 'إعادة تنزيل نسخة الأمان'
                            : '1. تنزيل نسخة الأمان المسبقة'}
                      </button>
                    </div>

                    {/* Step 2: Explicit Owner Confirmation */}
                    <div className="space-y-3 bg-slate-900/70 border border-slate-800 rounded-xl p-3">
                      <p className="font-bold text-white text-[11px]">الخطوة 2: التأكيد الصريح من مالك الورشة</p>
                      <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={replaceConfirmedCheck}
                          disabled={!preRestoreSnapshot || isRestoring}
                          onChange={(e) => setReplaceConfirmedCheck(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          أقر بأنني قمت بتنزيل نسخة الأمان للبيانات الحالية، وأوافق على استبدال كافة بيانات الورشة الحالية بالنسخة المختارة.
                        </span>
                      </label>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={replaceConfirmPhrase}
                          disabled={!preRestoreSnapshot || isRestoring}
                          onChange={(e) => setReplaceConfirmPhrase(e.target.value)}
                          placeholder={`اكتب عبارة التأكيد: ${BACKUP_REPLACEMENT_CONFIRM_PHRASE}`}
                          className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={handleExecuteReplacementRestore}
                          disabled={
                            !preRestoreSnapshot ||
                            !replaceConfirmedCheck ||
                            replaceConfirmPhrase.trim() !== BACKUP_REPLACEMENT_CONFIRM_PHRASE ||
                            isRestoring
                          }
                          className="bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-extrabold text-xs px-5 py-2 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {isRestoring ? 'جاري الاستبدال والتحقق...' : '2. تنفيذ الاستبدال الكامل'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Restoration Result Summary */}
        {restoreResult && (
          <div className="border-t border-slate-800 pt-4 space-y-2 text-xs bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2 text-emerald-400 font-bold">
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                نتيجة الاستعادة: تمت بنجاح وتطابقت الفحوصات بعد الاستعادة
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {restoreResult.restoredAt.replace('T', ' ').slice(0, 19)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-200 font-mono tabular-nums">
              <span>العملاء: {restoreResult.restoredCounts.customers}</span>
              <span>السيارات: {restoreResult.restoredCounts.vehicles}</span>
              <span>أوامر الشغل: {restoreResult.restoredCounts.workOrders}</span>
              <span>الفواتير: {restoreResult.restoredCounts.invoices}</span>
              <span>المدفوعات: {restoreResult.restoredCounts.payments}</span>
              <span>القطع: {restoreResult.restoredCounts.parts}</span>
              <span>المشتريات: {restoreResult.restoredCounts.purchaseOrders}</span>
              <span>المرتجعات: {restoreResult.restoredCounts.invoiceReturns}</span>
              <span>الخزائن: {restoreResult.restoredCounts.cashBoxes}</span>
              <span>المصروفات: {restoreResult.restoredCounts.expenses}</span>
              <span>سجلات النشاط المحفوظة سابقاً: {restoreResult.preservedExistingAuditLogsCount}</span>
            </div>
          </div>
        )}
      </div>

      {/* Security & Activity Audit Log Card (Owner Only) */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" /> سجل النشاط والأمان
          </h3>
          {securityAlertCount > 0 && (
            <span className="text-red-400 text-[11px] font-bold font-mono tabular-nums">
              {securityAlertCount} تنبيه أمني
            </span>
          )}
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/60 text-xs">
          {activityLogs.length === 0 ? (
            <p className="text-slate-500 py-4 text-center">لا توجد أحداث مسجلة بعد.</p>
          ) : (
            activityLogs.map((log) => (
              <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-bold ${
                        log.severity === 'critical'
                          ? 'text-red-400'
                          : log.severity === 'warning'
                            ? 'text-amber-400'
                            : 'text-slate-200'
                      }`}
                    >
                      {log.action}
                    </span>
                    <span className="text-[10px] text-slate-500">({log.userName})</span>
                    {log.id.startsWith('hist-') && (
                      <span className="text-[10px] text-blue-400">· أرشيف مستعاد</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">{log.details}</p>
                </div>
                <span className="text-[10px] text-slate-500 font-mono tabular-nums shrink-0">{log.timestamp}</span>
              </div>
            ))
          )}
        </div>
        {activityLogsPagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-[11px]">
            <button
              type="button"
              disabled={activityLogsPagination.page <= 1 || isLoadingLogsPage}
              onClick={() => {
                setIsLoadingLogsPage(true);
                void loadActivityLogsPage(activityLogsPagination.page - 1).finally(() =>
                  setIsLoadingLogsPage(false),
                );
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 font-bold cursor-pointer"
            >
              السابق
            </button>
            <span className="text-slate-400 font-mono tabular-nums">
              صفحة {activityLogsPagination.page} من {activityLogsPagination.totalPages} ({activityLogsPagination.total} سجل)
            </span>
            <button
              type="button"
              disabled={activityLogsPagination.page >= activityLogsPagination.totalPages || isLoadingLogsPage}
              onClick={() => {
                setIsLoadingLogsPage(true);
                void loadActivityLogsPage(activityLogsPagination.page + 1).finally(() =>
                  setIsLoadingLogsPage(false),
                );
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 font-bold cursor-pointer"
            >
              التالي
            </button>
          </div>
        )}
      </div>

      {/* System Clean Option */}
      <div className="bg-[#0F172A] border border-orange-500/30 bg-gradient-to-br from-slate-900 to-orange-950/20 rounded-3xl p-6 flex flex-col justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-orange-400 font-bold text-sm mb-1">
            <Eraser className="w-5 h-5" />
            <h4>تصفير النظام ومسح جميع البيانات التشغيلية</h4>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            يقوم هذا الخيار بمسح كافة العملاء، السيارات، كروت الصيانة، المخزون، الفواتير، والمصروفات داخل قاعدة البيانات لبدء العمل النظيف مع الإبقاء على حساب المالك والإعدادات.
          </p>
        </div>

        <button
          onClick={() => {
            setConfirmModal({
              isOpen: true,
              title: 'تصفير النظام ومسح جميع البيانات',
              description: 'تنبيه هام جداً:\n\nهل أنت متأكد من مسح كافة العملاء، السيارات، كروت الصيانة، المخزون، الفواتير، والمصروفات من قاعدة البيانات؟\nلا يمكن التراجع عن هذه الخطوة.',
              actionType: 'clear_all'
            });
          }}
          className="flex items-center justify-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-xs px-5 py-2.5 rounded-2xl cursor-pointer shadow-lg shadow-orange-500/10 transition-all w-fit"
        >
          <Eraser className="w-4 h-4" />
          <span>تصفير ومسح كافة البيانات الحالية</span>
        </button>
      </div>

      {/* Confirmation Modal Component */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-orange-400" />
                {confirmModal.title}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmModal({ isOpen: false, title: '', description: '', actionType: null })}
                aria-label="إغلاق النافذة"
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-300 leading-relaxed space-y-2 whitespace-pre-line bg-slate-900/80 p-4 rounded-2xl border border-slate-800">
              {confirmModal.description}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal({ isOpen: false, title: '', description: '', actionType: null })}
                className="px-4 py-2.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 font-bold text-xs transition-colors"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={executeConfirmAction}
                className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-xs shadow-lg shadow-orange-500/20 cursor-pointer transition-all"
              >
                تأكيد وبدء التنفيذ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification Popup */}
      {toast?.show && (
        <div className={`fixed bottom-6 left-6 z-50 flex items-center gap-3 px-5 py-3.5 rounded-2xl shadow-2xl border text-xs font-bold animate-fade-in ${
          toast.type === 'success' 
            ? 'bg-slate-900 text-emerald-400 border-emerald-500/40 shadow-emerald-500/10' 
            : 'bg-slate-900 text-red-400 border-red-500/40 shadow-red-500/10'
        }`}>
          <CheckCircle2 className={`w-5 h-5 ${toast.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`} />
          <span>{toast.message}</span>
        </div>
      )}

    </div>
  );
};
