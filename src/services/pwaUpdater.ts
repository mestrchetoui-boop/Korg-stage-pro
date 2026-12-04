/**
 * Automatic Version-Check & 100% Offline-First Service Worker Updater.
 * - Registers /sw.js for full offline execution.
 * - Polls /version.json?t=Date.now() (no-store) on startup & every 3 minutes when online.
 * - Silently ignores offline/network errors without any UI error messages.
 * - Shows prominent Auto-Update Alert + Header indicator when a newer buildTime is found,
 *   refreshes local caches with live progress, persists new buildTime, and reloads without
 *   erasing any saved settings, presets, audio clips, or PRO activation.
 */

export const APP_BUILD_TIME_STORAGE_KEY = 'korg_app_build_time_v1';
const CHECK_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes

export interface AppVersionPayload {
  version: string;
  buildTime: string;
  notes: string;
}

export interface AutoUpdateState {
  updateAvailable: boolean;
  modalVisible: boolean;
  isUpdating: boolean;
  progress: number;
  latestInfo: AppVersionPayload | null;
  isPreview?: boolean;
}

type UpdateListener = (state: AutoUpdateState) => void;

export function evaluateVersionComparison(
  remote: Partial<AppVersionPayload> | null | undefined,
  savedBuildTime: string | null
): { shouldSaveBaseline: boolean; hasUpdate: boolean; cleanInfo: AppVersionPayload | null } {
  if (!remote || typeof remote.buildTime !== 'string' || !remote.buildTime.trim()) {
    return { shouldSaveBaseline: false, hasUpdate: false, cleanInfo: null };
  }
  const cleanInfo: AppVersionPayload = {
    version:
      typeof remote.version === 'string' && remote.version.trim()
        ? remote.version.trim()
        : '1.0.1',
    buildTime: remote.buildTime.trim(),
    notes:
      typeof remote.notes === 'string' && remote.notes.trim()
        ? remote.notes.trim()
        : 'تحسينات جديدة وإصلاحات شاملة',
  };

  if (!savedBuildTime) {
    return { shouldSaveBaseline: true, hasUpdate: false, cleanInfo };
  }

  if (cleanInfo.buildTime !== savedBuildTime) {
    return { shouldSaveBaseline: false, hasUpdate: true, cleanInfo };
  }

  return { shouldSaveBaseline: false, hasUpdate: false, cleanInfo };
}

class AppAutoUpdateManager {
  private listeners = new Set<UpdateListener>();
  private swRegistration: ServiceWorkerRegistration | null = null;
  private initialized = false;
  private lastCheckAt = 0;
  private lastDismissedBuildTime: string | null = null;

  private state: AutoUpdateState = {
    updateAvailable: false,
    modalVisible: false,
    isUpdating: false,
    progress: 0,
    latestInfo: null,
    isPreview: false,
  };

  public getState(): AutoUpdateState {
    return { ...this.state };
  }

  public subscribe(cb: UpdateListener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit() {
    const snap = this.getState();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {}
    });
  }

  private setState(patch: Partial<AutoUpdateState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  public register(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    if (window.location.pathname.endsWith('korg-offline.html')) return;

    const boot = async () => {
      if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
        try {
          const registration = await navigator.serviceWorker.register('/sw.js', {
            scope: '/',
            updateViaCache: 'none',
          });
          this.swRegistration = registration;

          if (registration.waiting) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                installing.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          });
        } catch {
          // Silently ignore if SW registration is unavailable
        }
      }

      // Check immediately on startup
      void this.checkNow(true);
    };

    if (document.readyState === 'complete') {
      void boot();
    } else {
      window.addEventListener('load', () => void boot(), { once: true });
    }

    // Silent background check every 3 minutes when online
    window.setInterval(() => {
      if (navigator.onLine && !this.state.isUpdating) {
        void this.checkNow(false);
      }
    }, CHECK_INTERVAL_MS);

    // Silent re-check when connection is restored or app returns to foreground
    window.addEventListener('online', () => {
      void this.checkNow(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - this.lastCheckAt >= 20_000) {
          void this.checkNow(false);
        }
      }
    });
  }

  public async checkNow(force = false): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (this.state.isUpdating) return false;
    if (!navigator.onLine) return false;
    if (!window.location.protocol.startsWith('http')) return false;

    const now = Date.now();
    if (!force && now - this.lastCheckAt < 10_000) {
      return this.state.updateAvailable;
    }
    this.lastCheckAt = now;

    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 8000) : null;

      const res = await fetch(`/version.json?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        signal: controller?.signal,
      });

      if (timer !== null) window.clearTimeout(timer);
      if (!res.ok) return false;

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('json') && !contentType.includes('text/plain')) {
        // Still try parsing JSON safely
      }
      const remote = (await res.json()) as Partial<AppVersionPayload>;

      let savedBuildTime: string | null = null;
      try {
        savedBuildTime = localStorage.getItem(APP_BUILD_TIME_STORAGE_KEY);
      } catch {}

      const evaluated = evaluateVersionComparison(remote, savedBuildTime);
      if (evaluated.shouldSaveBaseline && evaluated.cleanInfo) {
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, evaluated.cleanInfo.buildTime);
        } catch {}
        return false;
      }

      if (evaluated.hasUpdate && evaluated.cleanInfo) {
        const dismissedSame = this.lastDismissedBuildTime === evaluated.cleanInfo.buildTime;
        this.setState({
          updateAvailable: true,
          latestInfo: evaluated.cleanInfo,
          modalVisible: dismissedSame ? this.state.modalVisible : true,
        });
        return true;
      }

      return false;
    } catch {
      // Offline or unreachable — ignore completely silently without any error UI
      return false;
    }
  }

  public dismissForLater(): void {
    if (this.state.isUpdating) return;
    if (this.state.isPreview) {
      this.setState({
        updateAvailable: false,
        modalVisible: false,
        isUpdating: false,
        progress: 0,
        latestInfo: null,
        isPreview: false,
      });
      return;
    }
    if (this.state.latestInfo?.buildTime) {
      this.lastDismissedBuildTime = this.state.latestInfo.buildTime;
    }
    this.setState({ modalVisible: false });
  }

  public openUpdateModal(): void {
    if (!this.state.updateAvailable) return;
    this.setState({ modalVisible: true });
  }

  public triggerPreviewUpdateAlert(isAr = true): void {
    if (this.state.isUpdating) return;
    this.setState({
      updateAvailable: true,
      modalVisible: true,
      isUpdating: false,
      progress: 0,
      isPreview: true,
      latestInfo: {
        version: '1.0.2',
        buildTime: new Date().toISOString(),
        notes: isAr
          ? 'معاينة تجريبية لبطاقة التحديث التلقائي وشريط التقدم الذهبي وتحسينات الأوفلاين 100%.'
          : 'Live preview of the Auto-Update Alert, golden progress bar, and 100% offline cache refresh.',
      },
    });
  }

  private collectCurrentDocumentAssetUrls(): string[] {
    const urls = new Set<string>(['/', '/index.html', '/manifest.json']);
    try {
      document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="icon"][href], link[rel="apple-touch-icon"][href]').forEach((el) => {
        const raw = el.getAttribute('src') || el.getAttribute('href');
        if (!raw) return;
        try {
          const parsed = new URL(raw, window.location.origin);
          if (parsed.origin === window.location.origin && !parsed.pathname.endsWith('/version.json')) {
            urls.add(parsed.pathname + parsed.search);
          }
        } catch {}
      });
    } catch {}
    return Array.from(urls);
  }

  private async refreshCacheViaSw(urls: string[]): Promise<boolean> {
    const targetWorker =
      navigator.serviceWorker?.controller ||
      this.swRegistration?.active ||
      this.swRegistration?.waiting;
    if (!targetWorker) return false;

    return await new Promise<boolean>((resolve) => {
      const channel = new MessageChannel();
      const timeoutId = window.setTimeout(() => resolve(true), 7000);

      channel.port1.onmessage = (event) => {
        const msg = event.data || {};
        if (msg.type === 'CACHE_PROGRESS' && typeof msg.progress === 'number') {
          this.setState({ progress: Math.max(this.state.progress, Math.min(98, msg.progress)) });
        } else if (msg.type === 'CACHE_DONE') {
          window.clearTimeout(timeoutId);
          resolve(true);
        }
      };

      try {
        targetWorker.postMessage({ type: 'REFRESH_CACHE', urls }, [channel.port2]);
      } catch {
        window.clearTimeout(timeoutId);
        resolve(false);
      }
    });
  }

  private async refreshCacheDirectly(urls: string[]): Promise<void> {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
        const cache = await caches.open('korg-pro-offline-v1');
        const total = Math.max(1, urls.length);
        let done = 0;
        for (const u of urls) {
          try {
            const res = await fetch(new Request(u, { cache: 'reload' }));
            if (res && res.ok) {
              await cache.put(u, res);
            }
          } catch {}
          done++;
          this.setState({
            progress: Math.max(this.state.progress, Math.min(95, Math.round((done / total) * 90))),
          });
        }
      }
    } catch {}
  }

  public async applyUpdateNow(): Promise<void> {
    if (this.state.isUpdating) return;

    if (this.state.isPreview) {
      this.setState({ isUpdating: true, modalVisible: true, progress: 12 });
      for (const pct of [28, 46, 65, 84, 100]) {
        await new Promise((r) => setTimeout(r, 220));
        this.setState({ progress: pct });
      }
      await new Promise((r) => setTimeout(r, 650));
      this.setState({
        updateAvailable: false,
        modalVisible: false,
        isUpdating: false,
        progress: 0,
        latestInfo: null,
        isPreview: false,
      });
      return;
    }

    this.setState({ isUpdating: true, modalVisible: true, progress: 10 });

    const assetUrls = this.collectCurrentDocumentAssetUrls();

    // Gentle visual progress floor while updating Service Worker & caches
    let smoothTimer: number | null = window.setInterval(() => {
      if (this.state.progress < 88) {
        this.setState({ progress: Math.min(88, this.state.progress + 12) });
      }
    }, 120);

    try {
      if (this.swRegistration) {
        await this.swRegistration.update().catch(() => {});
      }

      const swHandled = await this.refreshCacheViaSw(assetUrls);
      if (!swHandled) {
        await this.refreshCacheDirectly(assetUrls);
      }

      // Fetch latest version.json one final time with no-store to save exact buildTime
      let nextBuildTime = this.state.latestInfo?.buildTime || '';
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const parsed = (await res.json()) as Partial<AppVersionPayload>;
          if (typeof parsed.buildTime === 'string' && parsed.buildTime.trim()) {
            nextBuildTime = parsed.buildTime.trim();
          }
        }
      } catch {}

      if (nextBuildTime) {
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, nextBuildTime);
        } catch {}
      }

      if (smoothTimer !== null) {
        window.clearInterval(smoothTimer);
        smoothTimer = null;
      }

      this.setState({ progress: 100 });
      await new Promise((r) => setTimeout(r, 420));
      window.location.reload();
    } catch {
      if (smoothTimer !== null) window.clearInterval(smoothTimer);
      if (this.state.latestInfo?.buildTime) {
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, this.state.latestInfo.buildTime);
        } catch {}
      }
      this.setState({ progress: 100 });
      window.location.reload();
    }
  }
}

export const appAutoUpdater = new AppAutoUpdateManager();

export function registerPwaAutoUpdate(): void {
  appAutoUpdater.register();
}
