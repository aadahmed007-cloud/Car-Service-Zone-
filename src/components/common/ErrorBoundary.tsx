/// <reference types="vite/client" />
import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  scopeLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  showDetails: boolean;
}

function formatSafeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.slice(0, 300);
  }
  return 'خطأ غير متوقع أثناء عرض الواجهة.';
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  declare props: Readonly<ErrorBoundaryProps>;
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    showDetails: false,
  };
  declare setState: (
    state: Partial<ErrorBoundaryState> | ((prevState: Readonly<ErrorBoundaryState>) => Partial<ErrorBoundaryState>),
  ) => void;

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: formatSafeErrorMessage(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('UI ErrorBoundary caught an error:', error.message, info.componentStack?.slice(0, 300));
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '', showDetails: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '', showDetails: false });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const label = this.props.scopeLabel || 'الواجهة';

    return (
      <div
        className="min-h-[60vh] w-full flex items-center justify-center p-6 font-cairo"
        style={{ backgroundColor: '#020617', color: '#f8fafc' }}
        dir="rtl"
      >
        <div
          className="w-full max-w-md border border-red-500/30 rounded-3xl p-7 shadow-2xl space-y-5 text-center"
          style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
        >
          <div className="mx-auto w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7 text-red-400" />
          </div>

          <div className="space-y-1.5">
            <h2 className="text-lg font-extrabold text-white">تعذّر عرض {label}</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              حدث خطأ غير متوقع أثناء التشغيل. بدلاً من عرض شاشة فارغة، يمكنك المحاولة مجدداً أو إعادة تحميل الصفحة.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة تحميل الصفحة</span>
            </button>
          </div>

          {import.meta.env.DEV && this.state.errorMessage && (
            <div className="pt-2 border-t border-slate-800 text-right">
              <button
                type="button"
                onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                className="text-[11px] font-bold text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {this.state.showDetails ? 'إخفاء تفاصيل الخطأ' : 'عرض سبب الخطأ'}
              </button>
              {this.state.showDetails && (
                <pre
                  dir="ltr"
                  className="mt-2 p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-red-300 text-left whitespace-pre-wrap break-words overflow-auto max-h-32"
                >
                  {this.state.errorMessage}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
}
