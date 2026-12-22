import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useWorkshop } from '../../context/WorkshopContext';

interface LoginScreenProps {
  externalError?: string | null;
}

type AuthTab = 'signin' | 'access';

const USERNAME_RE = /^[A-Za-z0-9._-]{3,40}$/;

export const LoginScreen: React.FC<LoginScreenProps> = ({ externalError }) => {
  const {
    themeMode,
    toggleTheme,
    needsOwnerSetup,
    setupProtected,
    signInWithUsername,
    setupOwnerAccount,
    resetOwnerAccount,
  } = useWorkshop();
  const isDark = themeMode === 'dark';

  const [activeTab, setActiveTab] = useState<AuthTab>('signin');
  const [step, setStep] = useState<1 | 2>(1);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);

  // Login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // One-time owner setup / recovery state
  const [setupDisplayName, setSetupDisplayName] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [isVerifiedPulse, setIsVerifiedPulse] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const displayError = error || externalError;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (activeTab === 'access') {
      setActiveTab('signin');
      return;
    }

    const cleanUsername = username.trim();
    if (step === 1) {
      if (!USERNAME_RE.test(cleanUsername)) {
        setError('اكتب اسم مستخدم صحيح (3 أحرف إنجليزية/أرقام على الأقل).');
        return;
      }
      setStep(2);
      return;
    }

    if (!USERNAME_RE.test(cleanUsername)) {
      setStep(1);
      setError('اسم المستخدم غير صالح.');
      return;
    }
    if (!password) {
      setError('يرجى إدخال كلمة المرور.');
      return;
    }

    setIsLoading(true);
    const result = await signInWithUsername(cleanUsername, password);
    setIsLoading(false);

    if (!result.ok) {
      setIsVerifiedPulse(false);
      setError(result.error || 'اسم المستخدم أو كلمة المرور غير صحيحة.');
      return;
    }

    setIsVerifiedPulse(true);
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUsername = setupUsername.trim();
    if (!USERNAME_RE.test(cleanUsername)) {
      setError('اسم المستخدم يجب أن يكون 3 إلى 40 حرفاً (أحرف إنجليزية وأرقام والنقطة والشرطة فقط).');
      return;
    }
    if (setupPassword.length < 8 || !/[A-Za-z]/.test(setupPassword) || !/\d/.test(setupPassword)) {
      setError('كلمة المرور يجب أن تكون 8 أحرف على الأقل وتحتوي على أحرف إنجليزية وأرقام.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    if (setupProtected && !setupToken.trim()) {
      setError('يرجى إدخال رمز الإعداد السري (OWNER_SETUP_TOKEN).');
      return;
    }

    setIsLoading(true);
    const result = await setupOwnerAccount(cleanUsername, setupPassword, setupDisplayName, setupToken);
    setIsLoading(false);

    if (!result.ok) {
      setError(result.error || 'تعذّر إنشاء حساب المالك.');
      return;
    }

    setIsVerifiedPulse(true);
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUsername = setupUsername.trim();
    if (!USERNAME_RE.test(cleanUsername)) {
      setError('اسم المستخدم يجب أن يكون 3 إلى 40 حرفاً (أحرف إنجليزية وأرقام والنقطة والشرطة فقط).');
      return;
    }
    if (setupPassword.length < 8 || !/[A-Za-z]/.test(setupPassword) || !/\d/.test(setupPassword)) {
      setError('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل وتحتوي على أحرف إنجليزية وأرقام.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    if (!setupToken.trim()) {
      setError('يرجى إدخال رمز الإعداد السري (OWNER_SETUP_TOKEN).');
      return;
    }

    setIsLoading(true);
    const result = await resetOwnerAccount(cleanUsername, setupPassword, setupToken.trim());
    setIsLoading(false);

    if (!result.ok) {
      setIsVerifiedPulse(false);
      setError(result.error || 'تعذّر إعادة تعيين كلمة مرور المالك.');
      return;
    }

    setIsVerifiedPulse(true);
  };

  const openRecoveryMode = () => {
    setError(null);
    setSetupUsername(username.trim());
    setSetupPassword('');
    setSetupConfirmPassword('');
    setSetupToken('');
    setIsRecoveryMode(true);
  };

  const ringCircumference = 2 * Math.PI * 52;
  const ringOffset = isVerifiedPulse
    ? 0
    : isLoading
      ? ringCircumference * 0.28
      : needsOwnerSetup || isRecoveryMode
        ? ringCircumference * 0.42
        : activeTab === 'access'
          ? ringCircumference * 0.45
          : step === 2
            ? ringCircumference * 0.38
            : USERNAME_RE.test(username.trim())
              ? ringCircumference * 0.56
              : ringCircumference * 0.72;

  const btnCircumference = 2 * Math.PI * 30;
  const btnOffset = isVerifiedPulse
    ? 0
    : isLoading
      ? btnCircumference * 0.3
      : step === 2 || isRecoveryMode
        ? btnCircumference * 0.4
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
          {!needsOwnerSetup && !isRecoveryMode && (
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
          )}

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
                ) : needsOwnerSetup || isRecoveryMode || activeTab === 'access' ? (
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

          {needsOwnerSetup ? (
            /* One-time Owner Username Setup */
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div className="text-center space-y-1.5 mb-4">
                <h1 className="text-[20px] font-extrabold tracking-tight" style={{ color: 'var(--neu-text)' }}>
                  إعداد حساب المالك لأول مرة
                </h1>
                <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--neu-muted)' }}>
                  اختر اسم مستخدم وكلمة مرور لحسابك. بعد الحفظ تُغلق هذه الخطوة تلقائياً.
                </p>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <UserIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="setup-display-name" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    الاسم الظاهر (اختياري)
                  </label>
                  <input
                    id="setup-display-name"
                    type="text"
                    value={setupDisplayName}
                    onChange={(e) => setSetupDisplayName(e.target.value)}
                    placeholder="مثال: م. أحمد عادل"
                    className="w-full bg-transparent text-xs font-bold focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <UserIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="setup-username" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    اسم المستخدم *
                  </label>
                  <input
                    id="setup-username"
                    type="text"
                    dir="ltr"
                    required
                    autoComplete="username"
                    value={setupUsername}
                    onChange={(e) => {
                      setSetupUsername(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="admin"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="setup-password" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    كلمة المرور (8 أحرف على الأقل) *
                  </label>
                  <input
                    id="setup-password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    required
                    autoComplete="new-password"
                    value={setupPassword}
                    onChange={(e) => {
                      setSetupPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="p-1 cursor-pointer opacity-75 hover:opacity-100"
                  style={{ color: 'var(--neu-muted)' }}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="setup-confirm" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    تأكيد كلمة المرور *
                  </label>
                  <input
                    id="setup-confirm"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    required
                    autoComplete="new-password"
                    value={setupConfirmPassword}
                    onChange={(e) => {
                      setSetupConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              {setupProtected && (
                <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                  <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                  <div className="flex-1 min-w-0">
                    <label htmlFor="setup-token" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                      رمز الإعداد السري (OWNER_SETUP_TOKEN) *
                    </label>
                    <input
                      id="setup-token"
                      type="password"
                      dir="ltr"
                      required
                      autoComplete="off"
                      value={setupToken}
                      onChange={(e) => {
                        setSetupToken(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="••••••••••••••••"
                      className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                      style={{ color: 'var(--neu-text)' }}
                    />
                  </div>
                </div>
              )}

              {displayError && (
                <div
                  role="alert"
                  className="neu-well-sm rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs font-bold text-red-500"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{displayError}</span>
                </div>
              )}

              <div className="flex flex-col items-center gap-2.5 pt-2">
                <div className="relative w-[68px] h-[68px] flex items-center justify-center">
                  <svg
                    className={`absolute inset-0 w-full h-full pointer-events-none ${
                      isLoading ? 'neu-ring-spin' : ''
                    }`}
                    viewBox="0 0 68 68"
                    style={{ transform: isLoading ? undefined : 'rotate(-90deg)' }}
                    aria-hidden="true"
                  >
                    <circle cx="34" cy="34" r="30" fill="none" stroke="var(--neu-ring-track)" strokeWidth="2.5" />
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
                    />
                  </svg>
                  <button
                    type="submit"
                    disabled={isLoading}
                    aria-label="حفظ حساب المالك والدخول"
                    className="neu-btn-circle w-14 h-14 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-65"
                    style={{ color: 'var(--neu-text)' }}
                  >
                    <Check className="w-5 h-5" style={{ color: 'var(--neu-accent)' }} />
                  </button>
                </div>
                <span className="text-xs font-extrabold" style={{ color: 'var(--neu-text)' }}>
                  {isLoading ? 'جاري إنشاء الحساب...' : 'حفظ والدخول للورشة'}
                </span>
              </div>
            </form>
          ) : isRecoveryMode ? (
            /* Owner Account Recovery protected by OWNER_SETUP_TOKEN */
            <form onSubmit={handleRecoverySubmit} className="space-y-4">
              <div className="text-center space-y-1.5 mb-4">
                <h1 className="text-[20px] font-extrabold tracking-tight" style={{ color: 'var(--neu-text)' }}>
                  استعادة حساب المالك
                </h1>
                <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--neu-muted)' }}>
                  عيّن اسم المستخدم وكلمة المرور الجديدة باستخدام رمز الإعداد المحفوظ في إعدادات الخادم.
                </p>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <UserIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="recover-username" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    اسم المستخدم للمالك *
                  </label>
                  <input
                    id="recover-username"
                    type="text"
                    dir="ltr"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={setupUsername}
                    onChange={(e) => {
                      setSetupUsername(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="ahmed_01"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="recover-password" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    كلمة المرور الجديدة (8 أحرف وأرقام+) *
                  </label>
                  <input
                    id="recover-password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    required
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={setupPassword}
                    onChange={(e) => {
                      setSetupPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="p-1 cursor-pointer opacity-75 hover:opacity-100"
                  style={{ color: 'var(--neu-muted)' }}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="recover-confirm" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    تأكيد كلمة المرور الجديدة *
                  </label>
                  <input
                    id="recover-confirm"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    required
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={setupConfirmPassword}
                    onChange={(e) => {
                      setSetupConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              <div className="neu-well rounded-[18px] px-4 py-2.5 flex items-center gap-3">
                <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                <div className="flex-1 min-w-0">
                  <label htmlFor="recover-token" className="block text-[10px] font-bold mb-0.5" style={{ color: 'var(--neu-muted)' }}>
                    رمز الإعداد السري *
                  </label>
                  <input
                    id="recover-token"
                    type="password"
                    dir="ltr"
                    required
                    autoComplete="off"
                    value={setupToken}
                    onChange={(e) => {
                      setSetupToken(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="OWNER_SETUP_TOKEN"
                    className="w-full bg-transparent text-xs font-bold text-left focus:outline-none placeholder:opacity-50"
                    style={{ color: 'var(--neu-text)' }}
                  />
                </div>
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="neu-well-sm rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs font-bold text-red-500"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{displayError}</span>
                </div>
              )}

              <div className="flex flex-col items-center gap-2.5 pt-2">
                <div className="flex items-center justify-center gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecoveryMode(false);
                      setError(null);
                    }}
                    aria-label="العودة لتسجيل الدخول"
                    className="neu-raised-sm w-10 h-10 rounded-full flex items-center justify-center cursor-pointer hover:opacity-90"
                    style={{ color: 'var(--neu-muted)' }}
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="relative w-[68px] h-[68px] flex items-center justify-center">
                    <svg
                      className={`absolute inset-0 w-full h-full pointer-events-none ${
                        isLoading ? 'neu-ring-spin' : ''
                      }`}
                      viewBox="0 0 68 68"
                      style={{ transform: isLoading ? undefined : 'rotate(-90deg)' }}
                      aria-hidden="true"
                    >
                      <circle cx="34" cy="34" r="30" fill="none" stroke="var(--neu-ring-track)" strokeWidth="2.5" />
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
                      />
                    </svg>
                    <button
                      type="submit"
                      disabled={isLoading}
                      aria-label="تحديث كلمة مرور المالك والدخول"
                      className="neu-btn-circle w-14 h-14 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-65"
                      style={{ color: 'var(--neu-text)' }}
                    >
                      <Check className="w-5 h-5" style={{ color: 'var(--neu-accent)' }} />
                    </button>
                  </div>
                </div>
                <span className="text-xs font-extrabold" style={{ color: 'var(--neu-text)' }}>
                  {isLoading ? 'جاري التحديث...' : 'تحديث كلمة المرور والدخول'}
                </span>
              </div>
            </form>
          ) : (
            /* Regular Username + Password 2-Step Neumorphic Login */
            <>
              <div className="text-center space-y-1.5 mb-6">
                <h1 className="text-[22px] font-extrabold tracking-tight" style={{ color: 'var(--neu-text)' }}>
                  {isVerifiedPulse
                    ? 'تم الدخول بنجاح'
                    : activeTab === 'access'
                      ? 'دخول مصرح به فقط'
                      : 'أهلاً بعودتك'}
                </h1>
                <p className="text-xs font-medium leading-relaxed" style={{ color: 'var(--neu-muted)' }}>
                  {isVerifiedPulse
                    ? 'جاري تجهيز مساحة عمل الورشة...'
                    : activeTab === 'access'
                      ? 'يتم إنشاء الحسابات من داخل إعدادات الورشة'
                      : step === 1
                        ? 'أدخل اسم المستخدم للمتابعة'
                        : `أدخل كلمة المرور لحساب (${username.trim()})`}
                </p>
              </div>

              <form onSubmit={handleLoginSubmit} className="space-y-5">
                {activeTab === 'signin' ? (
                  step === 1 ? (
                    <div className="neu-well rounded-[20px] px-4 py-2.5 flex items-center gap-3 min-h-[58px]">
                      <UserIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                      <div className="flex-1 min-w-0">
                        <label
                          htmlFor="login-username"
                          className="block text-[10px] font-bold mb-0.5"
                          style={{ color: 'var(--neu-muted)' }}
                        >
                          اسم المستخدم
                        </label>
                        <input
                          id="login-username"
                          type="text"
                          dir="ltr"
                          required
                          autoFocus
                          autoComplete="username"
                          value={username}
                          onChange={(e) => {
                            setUsername(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="username"
                          className="w-full bg-transparent text-sm font-bold text-left focus:outline-none placeholder:opacity-50"
                          style={{ color: 'var(--neu-text)' }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="neu-well rounded-[20px] px-4 py-2.5 flex items-center gap-3 min-h-[58px]">
                      <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--neu-muted)' }} />
                      <div className="flex-1 min-w-0">
                        <label
                          htmlFor="login-password"
                          className="block text-[10px] font-bold mb-0.5"
                          style={{ color: 'var(--neu-muted)' }}
                        >
                          كلمة المرور
                        </label>
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          dir="ltr"
                          required
                          autoFocus
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="••••••••"
                          className="w-full bg-transparent text-sm font-bold text-left focus:outline-none placeholder:opacity-50"
                          style={{ color: 'var(--neu-text)' }}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                        className="p-1 cursor-pointer opacity-75 hover:opacity-100"
                        style={{ color: 'var(--neu-muted)' }}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  )
                ) : (
                  <div className="neu-well rounded-[20px] px-4 py-3.5 space-y-1.5 text-xs leading-relaxed">
                    <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--neu-text)' }}>
                      <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--neu-accent)' }} />
                      <span>إدارة أسماء المستخدمين محصورة بالمالك</span>
                    </div>
                    <p style={{ color: 'var(--neu-muted)' }}>
                      لإضافة مستخدم جديد أو إعادة تعيين كلمة المرور، يقوم مالك الورشة بالدخول إلى الإعدادات ← حسابات الدخول.
                    </p>
                  </div>
                )}

                {displayError && (
                  <div
                    role="alert"
                    className="neu-well-sm rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs font-bold text-red-500"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{displayError}</span>
                  </div>
                )}

                {/* Interactive Step Indicator Dots (mirrors video pill + dots) */}
                <div className="flex items-center justify-center gap-2 py-0.5">
                  <button
                    type="button"
                    aria-label="الانتقال إلى اسم المستخدم"
                    onClick={() => {
                      setActiveTab('signin');
                      setStep(1);
                      setError(null);
                    }}
                    className="h-1.5 rounded-full transition-all duration-300 cursor-pointer"
                    style={{
                      width: activeTab === 'signin' && step === 1 ? '20px' : '6px',
                      backgroundColor:
                        activeTab === 'signin' && step === 1
                          ? 'var(--neu-accent)'
                          : 'var(--neu-ring-track)',
                    }}
                  />
                  <button
                    type="button"
                    aria-label="الانتقال إلى كلمة المرور"
                    onClick={() => {
                      if (USERNAME_RE.test(username.trim())) {
                        setActiveTab('signin');
                        setStep(2);
                        setError(null);
                      }
                    }}
                    className="h-1.5 rounded-full transition-all duration-300 cursor-pointer"
                    style={{
                      width: activeTab === 'signin' && step === 2 ? '20px' : '6px',
                      backgroundColor:
                        activeTab === 'signin' && step === 2
                          ? 'var(--neu-accent)'
                          : 'var(--neu-ring-track)',
                    }}
                  />
                  <span
                    className="w-1.5 h-1.5 rounded-full transition-all duration-300"
                    style={{
                      backgroundColor:
                        isVerifiedPulse || isLoading ? 'var(--neu-accent)' : 'var(--neu-ring-track)',
                    }}
                  />
                </div>

                {/* Primary Circular Tactile Action Button */}
                <div className="flex flex-col items-center gap-3 pt-1">
                  <div className="flex items-center justify-center gap-4">
                    {activeTab === 'signin' && step === 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setStep(1);
                          setError(null);
                        }}
                        aria-label="رجوع لتعديل اسم المستخدم"
                        className="neu-raised-sm w-10 h-10 rounded-full flex items-center justify-center cursor-pointer hover:opacity-90"
                        style={{ color: 'var(--neu-muted)' }}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}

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
                        aria-label={
                          activeTab === 'access'
                            ? 'العودة لتسجيل الدخول'
                            : step === 1
                              ? 'التالي'
                              : 'دخول'
                        }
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
                  </div>

                  <span className="text-xs font-extrabold" style={{ color: 'var(--neu-text)' }}>
                    {isLoading
                      ? 'جاري التحقق من الحساب...'
                      : activeTab === 'access'
                        ? 'العودة لتسجيل الدخول'
                        : step === 1
                          ? 'التالي'
                          : 'تسجيل الدخول'}
                  </span>

                  {activeTab === 'signin' && (
                    <button
                      type="button"
                      onClick={openRecoveryMode}
                      className="text-[11px] font-bold underline-offset-4 hover:underline cursor-pointer opacity-80 hover:opacity-100 pt-1"
                      style={{ color: 'var(--neu-muted)' }}
                    >
                      نسيت كلمة مرور المالك؟ استعادة برمز الإعداد
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
