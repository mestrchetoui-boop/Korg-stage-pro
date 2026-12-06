import { CapacitorUpdater } from '@capgo/capacitor-updater';

/**
 * Initializes native OTA bundle updates via @capgo/capacitor-updater.
 * Notifies the native wrapper that the app is ready (preventing rollbacks)
 * and performs a silent background check for newer dist.zip updates from GitHub Releases.
 */
export async function initNativeOtaUpdater() {
  try {
    // 1. Notify CapacitorUpdater that app successfully booted up
    await CapacitorUpdater.notifyAppReady();
  } catch (err) {
    console.warn('[OTA] notifyAppReady skipped or not native:', err);
  }

  // 2. Perform silent background check for updates from GitHub Releases
  try {
    const res = await fetch('https://github.com/mestrchetoui-boop/Korg-stage-pro/releases/latest/download/version.json', {
      cache: 'no-store',
    });
    if (!res.ok) return;

    const data = await res.json() as { version?: string; url?: string };
    if (!data || !data.version || !data.url) return;

    const currentInfo = (await CapacitorUpdater.current().catch(() => null)) as { version?: string } | null;
    const currentVersion = currentInfo?.version || '1.0.22';

    if (data.version !== currentVersion) {
      console.log(`[OTA] New version found: ${data.version} (current: ${currentVersion}). Downloading...`);
      const downloadResult = await CapacitorUpdater.download({
        url: data.url,
        version: data.version,
      });

      if (downloadResult && downloadResult.id) {
        await CapacitorUpdater.set({ id: downloadResult.id });
        console.log('[OTA] Successfully applied new bundle version:', data.version);
      }
    }
  } catch (e) {
    console.warn('[OTA] Background update check skipped (offline or network error):', e);
  }
}
