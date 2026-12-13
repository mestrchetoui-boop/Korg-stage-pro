import React from 'react';
import { AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  lang?: 'ar' | 'en';
  sectionName?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorDetail: string;
  errorStack: string;
  isNonCritical: boolean;
  recoveryAttempts: number;
  forceOpened: boolean;
}

const NON_CRITICAL_ERROR_RE =
  /requestMIDIAccess|Web\s*MIDI|MIDI|AudioContext|webkitAudioContext|ResizeObserver|IntersectionObserver|wakeLock|requestFullscreen|fullscreen|ServiceWorker|localStorage|sessionStorage|indexedDB|matchMedia|AbortController|NotAllowedError|SecurityError|QuotaExceededError|NetworkError|Failed to fetch|Script error/i;

function extractDetailedErrorInfo(error: unknown): {
  summary: string;
  detail: string;
  stack: string;
  isNonCritical: boolean;
} {
  try {
    if (error instanceof Error) {
      const name = (error.name || 'Error').trim();
      const rawMsg = (error.message || '').trim();
      const fullStack = (error.stack || '').trim();
      const stackLines = fullStack
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const firstStack = stackLines.slice(0, 3).join(' | ');
      const meaningfulMsg =
        rawMsg && !/^uncaught$/i.test(rawMsg)
          ? rawMsg
          : firstStack || `${name} (no message provided)`;
      const summary =
        name && !meaningfulMsg.startsWith(name) ? `${name}: ${meaningfulMsg}` : meaningfulMsg;
      const combined = `${summary} ${fullStack}`;
      return {
        summary,
        detail: firstStack && firstStack !== summary ? firstStack : summary,
        stack: fullStack,
        isNonCritical: NON_CRITICAL_ERROR_RE.test(combined),
      };
    }
    const rawStr = typeof error === 'string' ? error.trim() : JSON.stringify(error || '');
    const summary =
      rawStr && !/^uncaught$/i.test(rawStr)
        ? rawStr
        : 'Unexpected UI exception (no detailed message provided by WebView)';
    return {
      summary,
      detail: summary,
      stack: '',
      isNonCritical: NON_CRITICAL_ERROR_RE.test(summary),
    };
  } catch {
    return {
      summary: 'Unexpected runtime exception',
      detail: '',
      stack: '',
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
    errorStack: '',
    isNonCritical: false,
    recoveryAttempts: 0,
    forceOpened: false,
  };

  public static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const info = extractDetailedErrorInfo(error);
    return {
      hasError: true,
      errorMessage: info.summary,
      errorDetail: info.detail,
      errorStack: info.stack,
      isNonCritical: info.isNonCritical,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    try {
      console.error('[ErrorBoundary] Safe UI recovery caught error:', error, info?.componentStack);
    } catch {}

    const componentStack = (info?.componentStack || '').trim();

    if ((this.state.isNonCritical && this.state.recoveryAttempts < 2) || this.state.forceOpened) {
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

    if (componentStack) {
      this.setState((prev) => ({
        errorStack: prev.errorStack
          ? `${prev.errorStack}\n\nComponent Stack:\n${componentStack}`
          : componentStack,
      }));
    }
  }

  public componentWillUnmount(): void {
    if (this.autoRecoveryTimer !== null) {
      window.clearTimeout(this.autoRecoveryTimer);
      this.autoRecoveryTimer = null;
    }
  }

  private handleForceOpen = () => {
    this.setState({
      hasError: false,
      errorMessage: '',
      errorDetail: '',
      errorStack: '',
      isNonCritical: false,
      forceOpened: true,
    });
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
    const fullTrace =
      this.state.errorStack ||
      (this.state.errorDetail && this.state.errorDetail !== this.state.errorMessage
        ? this.state.errorDetail
        : '');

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
              {isAr ? 'حدث تعثر مؤقت أثناء تحميل الواجهة' : 'Temporary UI Loading Issue'}
            </h2>
            <p className="text-xs text-[#FDE68A]/85 leading-relaxed">
              {isAr
                ? 'جميع أصواتك وإيقاعاتك وإعدادات القنوات والتفعيل محفوظة بالكامل 100%.'
                : 'All your sounds, styles, channels, and activation remain 100% preserved.'}
            </p>
            {(this.state.errorMessage || fullTrace) && (
              <div
                dir="ltr"
                className="mt-2 px-3 py-2 rounded-lg bg-[#050507] border border-[#F5D061]/25 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-[10px] font-mono text-neutral-200 break-words text-left max-h-44 overflow-y-auto"
              >
                <div className="text-[#FDE68A] font-bold">{this.state.errorMessage}</div>
                {fullTrace && (
                  <pre className="mt-1.5 text-[9px] text-neutral-400 whitespace-pre-wrap break-all font-mono">
                    {fullTrace}
                  </pre>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2.5 w-full pt-1">
            <button
              type="button"
              onClick={this.handleSafeReload}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[12px] hardware-keycap-gold text-[#0B0D12] shadow-[0_6px_16px_rgba(245,208,97,0.3)] text-xs font-black active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة تحميل سريع (Reload)' : 'Quick Reload'}</span>
            </button>
            <button
              type="button"
              onClick={this.handleForceOpen}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[12px] bg-[#12131A] hover:bg-[#1A1C26] border border-[#F5D061]/35 text-[#F5D061] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.75)] text-xs font-black active:scale-95"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{isAr ? 'تجاهل ومتابعة الدخول (Force Open)' : 'Force Open (Ignore & Continue)'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
