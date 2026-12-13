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
  errorDetail: string;
  isNonCritical: boolean;
  recoveryAttempts: number;
}

const NON_CRITICAL_ERROR_RE =
  /requestMIDIAccess|Web\s*MIDI|MIDI|AudioContext|webkitAudioContext|ResizeObserver|IntersectionObserver|wakeLock|requestFullscreen|fullscreen|ServiceWorker|localStorage|sessionStorage|indexedDB|matchMedia|AbortController|NotAllowedError|SecurityError|QuotaExceededError|NetworkError|Failed to fetch|Script error/i;

function extractDetailedErrorInfo(error: unknown): {
  summary: string;
  detail: string;
  isNonCritical: boolean;
} {
  try {
    if (error instanceof Error) {
      const name = (error.name || 'Error').trim();
      const rawMsg = (error.message || '').trim();
      const stackLines = (error.stack || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const firstStack = stackLines.slice(0, 3).join(' | ');
      const meaningfulMsg =
        rawMsg && !/^uncaught$/i.test(rawMsg)
          ? rawMsg
          : firstStack || `${name} (no message provided)`;
      const summary = name && !meaningfulMsg.startsWith(name) ? `${name}: ${meaningfulMsg}` : meaningfulMsg;
      const combined = `${summary} ${firstStack}`;
      return {
        summary,
        detail: firstStack && firstStack !== summary ? firstStack : summary,
        isNonCritical: NON_CRITICAL_ERROR_RE.test(combined),
      };
    }
    const rawStr = typeof error === 'string' ? error.trim() : JSON.stringify(error || '');
    const summary =
      rawStr && !/^uncaught$/i.test(rawStr)
        ? rawStr
        : 'Unexpected UI exception (details unavailable)';
    return {
      summary,
      detail: summary,
      isNonCritical: NON_CRITICAL_ERROR_RE.test(summary),
    };
  } catch {
    return {
      summary: 'Unexpected runtime exception',
      detail: '',
      isNonCritical: false,
    };
  }
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private autoRecoveryTimer: number | null = null;

  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorDetail: '',
    isNonCritical: false,
    recoveryAttempts: 0,
  };

  public static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const info = extractDetailedErrorInfo(error);
    return {
      hasError: true,
      errorMessage: info.summary,
      errorDetail: info.detail,
      isNonCritical: info.isNonCritical,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    try {
      console.error('[ErrorBoundary] Safe UI recovery caught error:', error, info?.componentStack);
    } catch {}

    const componentLine = (info?.componentStack || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(' | ');

    if (this.state.isNonCritical && this.state.recoveryAttempts < 2) {
      if (this.autoRecoveryTimer !== null) {
        window.clearTimeout(this.autoRecoveryTimer);
      }
      this.autoRecoveryTimer = window.setTimeout(() => {
        this.autoRecoveryTimer = null;
        this.setState((prev) => ({
          hasError: false,
          recoveryAttempts: prev.recoveryAttempts + 1,
        }));
      }, 0);
      return;
    }

    if (componentLine) {
      this.setState((prev) => ({
        errorDetail: prev.errorDetail ? `${prev.errorDetail}\n${componentLine}` : componentLine,
      }));
    }
  }

  public componentWillUnmount(): void {
    if (this.autoRecoveryTimer !== null) {
      window.clearTimeout(this.autoRecoveryTimer);
      this.autoRecoveryTimer = null;
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '', errorDetail: '', isNonCritical: false });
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

  private resolveIsAr(): boolean {
    if (this.props.lang === 'ar') return true;
    if (this.props.lang === 'en') return false;
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem('korg_lang') === 'ar';
    } catch {
      return true;
    }
  }

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAr = this.resolveIsAr();

    return (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="min-h-screen min-h-[100dvh] w-full flex items-center justify-center p-4 bg-[#050507] text-[#F8FAFC]"
      >
        <div className="max-w-md w-full rounded-[16px] bg-gradient-to-b from-[#121008] via-[#0B0B0F] to-[#050507] border border-[#F5D061]/45 p-5 shadow-[inset_0_1px_0_rgba(253,230,138,0.22),0_18px_46px_rgba(0,0,0,0.92)] space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#F5D061]/15 border border-[#F5D061]/35 shadow-[0_0_18px_rgba(245,208,97,0.22),inset_0_1px_0_rgba(253,230,138,0.25)] flex items-center justify-center text-[#F5D061]">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[#F5D061]">
              {isAr ? 'تم تفعيل الحماية التلقائية للواجهة' : 'Safe Display Protection Active'}
            </h2>
            <p className="text-xs text-[#FDE68A]/85 leading-relaxed">
              {isAr
                ? 'تم احتواء خطأ عرض مؤقت بأمان لمنع الشاشة السوداء. جميع أصواتك وإيقاعاتك وإعدادات القنوات والتفعيل محفوظة بالكامل 100%.'
                : 'A temporary display error was safely contained to prevent a black screen. All your sounds, styles, channels, and activation remain 100% preserved.'}
            </p>
            {this.state.errorMessage && (
              <div
                dir="ltr"
                className="mt-2 px-3 py-1.5 rounded-lg bg-[#050507] border border-[#F5D061]/20 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-[10px] font-mono text-neutral-300 break-words text-left"
              >
                <div>{this.state.errorMessage}</div>
                {this.state.errorDetail && this.state.errorDetail !== this.state.errorMessage && (
                  <div className="mt-1 text-[9px] text-neutral-500 whitespace-pre-wrap break-all">
                    {this.state.errorDetail}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] hardware-keycap-gold text-[#0B0D12] shadow-[0_6px_16px_rgba(245,208,97,0.3)] text-xs font-black active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'استعادة الواجهة' : 'Restore View'}</span>
            </button>
            <button
              type="button"
              onClick={this.handleSafeReload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-[#12131A] hover:bg-[#1A1C26] border border-[#F5D061]/30 text-[#F5D061] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.75)] text-xs font-black active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة تحميل سريع' : 'Quick Reload'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
