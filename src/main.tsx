import './polyfills';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { registerPwaAutoUpdate } from './services/pwaUpdater.ts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initSecurityShield } from './utils/securityShield';

try {
  initSecurityShield();
} catch {
  // Non-fatal on restricted tablet WebViews
}

if (typeof window !== 'undefined') {
  window.onerror = (message, _source, _lineno, _colno, error) => {
    try {
      const msg = error?.message || String(message || '');
      if (
        /requestMIDIAccess|Web\s*MIDI|MIDI|AudioContext|webkitAudioContext|wakeLock|requestFullscreen|ResizeObserver|ServiceWorker|localStorage|sessionStorage|indexedDB|WebSocket|Script error|AbortError|NotAllowedError|SecurityError/i.test(
          msg
        )
      ) {
        return true;
      }
      console.warn('[GlobalGuard] Caught runtime error:', msg);
    } catch {}
    return true;
  };

  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event?.reason;
      const msg = reason instanceof Error ? reason.message : String(reason || '');
      if (msg) {
        console.warn('[GlobalGuard] Caught unhandled rejection:', msg);
      }
      event.preventDefault();
    } catch {}
  });
}

if (import.meta.env.DEV) {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => {
          void reg.unregister();
        });
      });
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      void caches.keys().then((keys) => {
        keys.forEach((k) => {
          if (k.startsWith('korg-pro-')) {
            void caches.delete(k);
          }
        });
      });
    }
  } catch {
    // Non-fatal in restricted WebViews
  }
} else {
  try {
    registerPwaAutoUpdate();
  } catch {
    // Non-fatal in restricted offline WebViews
  }
}

const rootEl =
  document.getElementById('root') ||
  (() => {
    const el = document.createElement('div');
    el.id = 'root';
    document.body?.appendChild(el);
    return el;
  })();

const dismissBootSplash = () => {
  try {
    const win = window as Window & {
      __hideBootSplash?: () => void;
      __removeFatalOverlay?: () => void;
    };
    win.__hideBootSplash?.();
    win.__removeFatalOverlay?.();
  } catch {}
};

const mountApp = () => {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(dismissBootSplash);
  } else {
    dismissBootSplash();
  }
};

try {
  (window as Window & { __korgRetryMount?: () => void }).__korgRetryMount = () => {
    try {
      mountApp();
    } catch {}
  };
  mountApp();
} catch (bootErr) {
  dismissBootSplash();
  try {
    const msg =
      bootErr instanceof Error
        ? `${bootErr.name ? bootErr.name + ': ' : ''}${bootErr.message || 'Mount failed'}`
        : String(bootErr || 'Mount failed');
    const stack = bootErr instanceof Error && bootErr.stack ? bootErr.stack : '';
    const win = window as Window & {
      __renderBootFallback?: (msg?: string, stack?: string) => void;
    };
    if (win.__renderBootFallback) {
      win.__renderBootFallback(msg, stack);
    } else {
      rootEl.innerHTML =
        '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050507;color:#F5D061;font-family:sans-serif;text-align:center;padding:24px;"><div><p style="font-weight:bold;margin-bottom:12px;">Korg &amp; Yamaha Pro</p><button onclick="window.location.reload()" style="padding:10px 18px;border-radius:10px;border:none;background:#F5D061;color:#050507;font-weight:bold;">Reload</button></div></div>';
    }
  } catch {}
}
