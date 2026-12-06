import React from 'react';
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  lang?: 'ar' | 'en';
  sectionName?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected UI error');
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    try {
      console.error('[ErrorBoundary] Safe UI recovery caught error:', error, info?.componentStack);
    } catch {}
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleSafeReload = () => {
    try {
      // Strictly preserves localStorage & IndexedDB user data; only forces fresh code reload
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      try {
        window.location.reload();
      } catch {}
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAr = this.props.lang === 'ar';

    return (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="min-h-[260px] w-full flex items-center justify-center p-4 bg-[#000000] text-[#F8FAFC]"
      >
        <div className="max-w-md w-full rounded-[14px] bg-gradient-to-b from-[#0B0B0E] to-[#050507] border border-[rgba(148,163,184,0.25)] p-5 shadow-2xl space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-400">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[#F8FAFC]">
              {isAr ? 'تم تفعيل الحماية التلقائية للواجهة' : 'Safe Display Protection Active'}
            </h2>
            <p className="text-xs text-neutral-300 leading-relaxed">
              {isAr
                ? 'تم احتواء خطأ عرض مؤقت بأمان دون إغلاق التطبيق. جميع أصواتك وإيقاعاتك وألوانك وإعدادات الـ MIDI محفوظة بالكامل 100%.'
                : 'A temporary display error was safely contained. All your sounds, styles, colors, and MIDI settings remain 100% preserved.'}
            </p>
            {this.state.errorMessage && (
              <div className="mt-2 px-3 py-1.5 rounded-lg bg-[#050507] border border-[rgba(148,163,184,0.25)] text-[10px] font-mono text-neutral-400 break-words">
                {this.state.errorMessage}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 text-xs font-black active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة المحاولة' : 'Try Again'}</span>
            </button>
            <button
              type="button"
              onClick={this.handleSafeReload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-[#141418] hover:bg-[#1E1E24] text-[#F8FAFC] border border-[rgba(148,163,184,0.25)] text-xs font-black active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة تحميل آمنة' : 'Safe Reload'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
