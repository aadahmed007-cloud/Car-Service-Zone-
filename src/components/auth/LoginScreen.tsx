import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Fingerprint,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { signInWithGoogle, signInWithGoogleRedirect } from '../../lib/firebase';
import { useWorkshop } from '../../context/WorkshopContext';

interface LoginScreenProps {
  externalError?: string | null;
}

type AuthTab = 'signin' | 'access';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LoginScreen: React.FC<LoginScreenProps> = ({ externalError }) => {
  const { themeMode, toggleTheme } = useWorkshop();
  const isDark = themeMode === 'dark';

  const [activeTab, setActiveTab] = useState<AuthTab>('signin');
  const [emailHint, setEmailHint] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifiedPulse, setIsVerifiedPulse] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRedirectFallback, setShowRedirectFallback] = useState(false);

  const isElectronEnv =
    typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);

  const trimmedEmail = emailHint.trim();
  const isEmailValid = trimmedEmail.length === 0 || EMAIL_RE.test(trimmedEmail);

  const triggerRedirectSignIn = async () => {
    setError(null);
    if (activeTab === 'signin' && trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setError('يرجى كتابة بريد إلكتروني صحيح أو ترك الحقل فارغاً لاختيار الحساب مباشرة.');
      return;
    }
    setIsLoading(true);
    try {
      try {
        window.sessionStorage.setItem('csz_redirect_pending', '1');
      } catch {
        // ignore storage errors
      }
      await signInWithGoogleRedirect(trimmedEmail || undefined);
    } catch {
      try {
        window.sessionStorage.removeItem('csz_redirect_pending');
      } catch {
        // ignore storage errors
      }
      setError('تعذّر بدء تسجيل الدخول. جرّب فتح الرابط في متصفح Chrome مباشرة.');
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setShowRedirectFallback(false);

    if (activeTab === 'signin' && trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setError('يرجى كتابة بريد إلكتروني صحيح أو ترك الحقل فارغاً لاختيار الحساب مباشرة.');
      return;
    }

    setIsLoading(true);
    try {
      await signInWithGoogle(trimmedEmail || undefined);
      setIsVerifiedPulse(true);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        !isElectronEnv &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment')
      ) {
        await triggerRedirectSignIn();
        return;
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        if (!isElectronEnv) {
          setShowRedirectFallback(true);
          setError(
            'تم إغلاق نافذة Google قبل إكمال التحقق. إذا كنت تفتح التطبيق من متصفح مدمج على الهاتف، جرّب «الدخول بدون نافذة منبثقة» بالأسفل أو افتح الرابط في Chrome (⋮ ← فتح في Chrome).',
          );
        } else {
          setError('تم إغلاق نافذة تسجيل الدخول قبل إكمال التحقق.');
        }
      } else if (code === 'auth/popup-blocked') {
        setError('تم حظر نافذة Google المنبثقة. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مجدداً.');
      } else if (code === 'auth/unauthorized-domain') {
        setError('هذا النطاق غير مضاف في إعدادات المصادقة المسموح بها.');
      } else {
        setError('تعذّر إتمام تسجيل الدخول. يرجى المحاولة مرة أخرى.');
      }
      setIsVerifiedPulse(false);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleGoogleSignIn();
  };

  const displayError = error || externalError;
  const ringCircumference = 2 * Math.PI * 52;
  const ringOffset = isVerifiedPulse
    ? 0
    : isLoading
      ? ringCircumference * 0.28
      : activeTab === 'access'
        ? ringCircumference * 0.45
        : trimmedEmail.length > 0 && isEmailValid
          ? ringCircumference * 0.52
          : ringCircumference * 0.72;

  const btnCircumference = 2 * Math.PI * 30;
  const btnOffset = isVerifiedPulse
    ? 0
    : isLoading
      ? btnCircumference * 0.3
      : btnCircumference * 0.76;

  return (
    <div
      className={`neu-login-root ${isDark ? 'neu-login-dark' : ''} min-h-screen w-full flex items-center justify-center p-4 sm:p-6 font-cairo transition-colors duration-300`}
      dir="rtl"
    >
      <div className="w-full max-w-[390px] flex flex-col items-stretch">
        {/* Top Light / Dark Neumorphic Theme Toggle */}
        <div className="flex items-center justify-between mb-4 px-1">
          <span className="text-xs font-bold tracking-wide" style={{ color: 'var(--neu-muted)' }}>
            Car Service Zone
          </span>

          <button
            type="button"
            onClick={toggleTheme}
            role="switch"
            aria-checked={isDark}
            aria-label={isDark ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
            className="neu-well-sm relative inline-flex items-center w-[70px] h-[36px] rounded-full p-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#eb5e28]"
          >
            <span
              className="neu-raised-sm w-7 h-7 rounded-full flex items-center justify-center transition-transform duration-300"
              style={{
                transform: isDark ? 'translateX(-34px)' : 'translateX(0px)',
                color: 'var(--neu-accent)',
              }}
            >
              {isDark ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </span>
          </button>
        </div>

        {/* Main Soft Neumorphic Card */}
        <div className="neu-card rounded-[36px] px-7 py-8 sm:px-8 sm:py-9 transition-all duration-300">
          {/* Segmented Tabs inside Inset Track */}
          <div
            className="neu-well-sm rounded-full p-1.5 grid grid-cols-2 gap-1.5 mb-7"
            role="tablist"
            aria-label="خيارات الدخول"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'signin'}
              onClick={() => {
                setActiveTab('signin');
                setError(null);
              }}
              className={`h-10 rounded-full text-xs font-extrabold whitespace-nowrap transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#eb5e28] ${
                activeTab === 'signin' ? 'neu-raised-sm' : ''
              }`}
              style={{
                color: activeTab === 'signin' ? 'var(--neu-text)' : 'var(--neu-muted)',
              }}
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'access'}
              onClick={() => {
                setActiveTab('access');
                setError(null);
              }}
              className={`h-10 rounded-full text-xs font-extrabold whitespace-nowrap transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#eb5e28] ${
                activeTab === 'access' ? 'neu-raised-sm' : ''
              }`}
              style={{
                color: activeTab === 'access' ? 'var(--neu-text)' : 'var(--neu-muted)',
              }}
            >
              حماية الورشة
            </button>
          </div>

          {/* Central Neumorphic Circular Ring + Animated Accent Arc */}
          <div className="flex justify-center mb-6">
            <div className="neu-well relative w-[124px] h-[124px] rounded-full flex items-center justify-center">
              <svg
                className={`absolute inset-0 w-full h-full pointer-events-none ${
                  isLoading ? 'neu-ring-spin' : ''
                }`}
                viewBox="0 0 124 124"
                style={{ transform: isLoading ? undefined : 'rotate(-90deg)' }}
                aria-hidden="true"
              >
                <circle
                  cx="62"
                  cy="62"
                  r="52"
                  fill="none"
                  stroke="var(--neu-ring-track)"
                  strokeWidth="3.5"
                />
                <circle
                  cx="62"
                  cy="62"
                  r="52"
                  fill="none"
                  stroke={displayError ? '#ef4444' : 'var(--neu-accent)'}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                />
              </svg>

              <div className="neu-raised w-[86px] h-[86px] rounded-full flex items-center justify-center">
                {isVerifiedPulse ? (
                  <Check className="w-8 h-8" style={{ color: 'var(--neu-accent)' }} />
                ) : displayError ? (
                  <AlertCircle className="w-8 h-8 text-red-500" />
                ) : activeTab === 'access' ? (
                  <ShieldCheck className="w-8 h-8" style={{ color: 'var(--neu-text)' }} />
                ) : (
                  <Fingerprint
                    className="w-8 h-8 transition-colors duration-200"
                    style={{
                      color: isLoading ? 'var(--neu-accent)' : 'var(--neu-text)',
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Title & Subtitle */}
          <div className="text-center space-y-1.5 mb-6">
            <h1 className="text-[22px] font-extrabold tracking-tight" style={{ color: 'var(--neu-text)' }}>
              {isVerifiedPulse
                ? 'تم التحقق بنجاح'
                : activeTab === 'access'
                  ? 'دخول مصرح به فقط'
                  : 'أهلاً بعودتك'}
            </h1>
            <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--neu-muted)' }}>
              {isVerifiedPulse
                ? 'جاري تجهيز مساحة عمل الورشة...'
                : activeTab === 'access'
                  ? 'البيانات معزولة ومحمية لكل ورشة'
                  : 'سجّل دخولك لمتابعة إدارة الورشة'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {activeTab === 'signin' ? (
              <div className="neu-well rounded-[20px] px-4 py-2.5 flex items-center gap-3 min-h-[58px]">
                <Mail className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="login-email-hint"
                    className="block text-[10px] font-bold mb-0.5"
                    style={{ color: 'var(--neu-muted)' }}
                  >
                    البريد الإلكتروني (اختياري لتسريع اختيار الحساب)
                  </label>
                  <input
                    id="login-email-hint"
                    type="email"
                    dir="ltr"
                    value={emailHint}
                    onChange={(e) => {
                      setEmailHint(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="name@workshop.com"
                    autoComplete="email"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
                {emailHint && (
                  <button
                    type="button"
                    onClick={() => setEmailHint('')}
                    aria-label="مسح البريد"
                    className="p-1 rounded-full cursor-pointer opacity-70 hover:opacity-100"
                    style={{ color: 'var(--neu-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="neu-well rounded-[20px] px-4 py-3.5 space-y-1.5 text-xs leading-relaxed">
                <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--neu-text)' }}>
                  <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--neu-accent)' }} />
                  <span>تسجيل الدخول مقصور على الحسابات المعتمدة</span>
                </div>
                <p style={{ color: 'var(--neu-muted)' }}>
                  يتم التحقق من صلاحية الحساب والتوكن على الخادم في كل طلب، ولا يُسمح بإنشاء حسابات جديدة من خارج القائمة المصرح بها.
                </p>
              </div>
            )}

            {/* Inline Error Message */}
            {displayError && (
              <div
                role="alert"
                className="neu-well-sm rounded-2xl px-3.5 py-2.5 space-y-2 text-xs font-bold text-red-500"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{displayError}</span>
                </div>
                {showRedirectFallback && !isElectronEnv && (
                  <button
                    type="button"
                    onClick={() => void triggerRedirectSignIn()}
                    disabled={isLoading}
                    className="neu-raised-sm w-full py-2 px-3 rounded-xl text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                    style={{ color: 'var(--neu-accent)' }}
                  >
                    الدخول بدون نافذة منبثقة (مناسب للهاتف)
                  </button>
                )}
              </div>
            )}

            {/* Step / Status Indicator Bar (matches video pill + dots) */}
            <div className="flex items-center justify-center gap-2 py-0.5" aria-hidden="true">
              <span
                className="h-1.5 rounded-full transition-all duration-300"
                style={{
                  width: activeTab === 'signin' ? '20px' : '6px',
                  backgroundColor:
                    activeTab === 'signin' ? 'var(--neu-accent)' : 'var(--neu-ring-track)',
                }}
              />
              <span
                className="h-1.5 rounded-full transition-all duration-300"
                style={{
                  width: activeTab === 'access' ? '20px' : '6px',
                  backgroundColor:
                    activeTab === 'access' ? 'var(--neu-accent)' : 'var(--neu-ring-track)',
                }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full transition-all duration-300"
                style={{
                  backgroundColor: isLoading ? 'var(--neu-accent)' : 'var(--neu-ring-track)',
                }}
              />
            </div>

            {/* Primary Circular Tactile Action Button + Label */}
            <div className="flex flex-col items-center gap-3 pt-1">
              <div className="relative w-[68px] h-[68px] flex items-center justify-center">
                <svg
                  className={`absolute inset-0 w-full h-full pointer-events-none ${
                    isLoading ? 'neu-ring-spin' : ''
                  }`}
                  viewBox="0 0 68 68"
                  style={{ transform: isLoading ? undefined : 'rotate(-90deg)' }}
                  aria-hidden="true"
                >
                  <circle
                    cx="34"
                    cy="34"
                    r="30"
                    fill="none"
                    stroke="var(--neu-ring-track)"
                    strokeWidth="2.5"
                  />
                  <circle
                    cx="34"
                    cy="34"
                    r="30"
                    fill="none"
                    stroke="var(--neu-accent)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={btnCircumference}
                    strokeDashoffset={btnOffset}
                    style={{ transition: 'stroke-dashoffset 350ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                  />
                </svg>

                <button
                  type="submit"
                  disabled={isLoading}
                  aria-label="تسجيل الدخول باستخدام Google"
                  className="neu-btn-circle w-14 h-14 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#eb5e28]"
                  style={{ color: 'var(--neu-text)' }}
                >
                  {isVerifiedPulse ? (
                    <Check className="w-5 h-5" style={{ color: 'var(--neu-accent)' }} />
                  ) : (
                    <ArrowLeft className="w-5 h-5" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={isLoading}
                className="inline-flex items-center gap-2 text-xs font-extrabold whitespace-nowrap cursor-pointer disabled:opacity-60 hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-[#eb5e28] rounded-lg px-2 py-1"
                style={{ color: 'var(--neu-text)' }}
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
                <span>{isLoading ? 'جاري التحقق من الحساب...' : 'تسجيل الدخول باستخدام Google'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
