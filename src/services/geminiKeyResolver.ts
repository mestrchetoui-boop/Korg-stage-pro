/**
 * Gemini API Key Resolver for Maqam Stage Pro
 * Resolves user-saved keys (localStorage) or environment keys (process.env.GEMINI_API_KEY / VITE_GEMINI_API_KEY).
 * Non-vision general chat continues to work keyless via Open AI & local musical intelligence.
 */

export const LOCAL_GEMINI_KEY_STORAGE = 'maqam_stage_pro_gemini_api_key';

const LEGACY_STORAGE_KEYS = [
  LOCAL_GEMINI_KEY_STORAGE,
  'gemini_api_key',
  'GEMINI_API_KEY',
];

export function isValidApiKey(key: unknown): boolean {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  return (
    trimmed.length >= 20 &&
    trimmed !== 'MY_GEMINI_API_KEY' &&
    trimmed !== 'YOUR_API_KEY' &&
    trimmed !== 'AIzaSy...' &&
    !trimmed.includes('...') &&
    !trimmed.toLowerCase().includes('placeholder')
  );
}

export function getBuiltInKeyPool(): string[] {
  return [];
}

export function getBuiltInDefaultGeminiKey(): string {
  return '';
}

function readLocalStorageGeminiKey(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    for (const storageKey of LEGACY_STORAGE_KEYS) {
      const val = window.localStorage.getItem(storageKey);
      if (isValidApiKey(val)) {
        return val!.trim();
      }
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
  return '';
}

function readEnvGeminiKey(): string {
  try {
    const procEnv =
      typeof process !== 'undefined' && process.env
        ? (process.env as Record<string, string | undefined>)
        : (globalThis as { process?: { env?: Record<string, string | undefined> } })?.process?.env;
    if (procEnv && isValidApiKey(procEnv.GEMINI_API_KEY)) {
      return procEnv.GEMINI_API_KEY!.trim();
    }
    if (procEnv && isValidApiKey(procEnv.API_KEY)) {
      return procEnv.API_KEY!.trim();
    }
  } catch {
    // Ignore if process is unavailable
  }

  try {
    const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    if (viteEnv) {
      if (isValidApiKey(viteEnv.VITE_GEMINI_API_KEY)) {
        return viteEnv.VITE_GEMINI_API_KEY!.trim();
      }
      if (isValidApiKey(viteEnv.GEMINI_API_KEY)) {
        return viteEnv.GEMINI_API_KEY!.trim();
      }
    }
  } catch {
    // Ignore if import.meta.env is unavailable
  }

  return '';
}

export function hasCustomSavedApiKey(): boolean {
  return readLocalStorageGeminiKey().length > 0;
}

/**
 * Resolves a Gemini API key in priority order:
 * 1. User key saved in localStorage
 * 2. process.env.GEMINI_API_KEY / import.meta.env.VITE_GEMINI_API_KEY
 */
export function getResolvedGeminiApiKey(): string {
  const localKey = readLocalStorageGeminiKey();
  if (localKey) return localKey;

  const envKey = readEnvGeminiKey();
  if (envKey) return envKey;

  return '';
}

export function hasValidGeminiApiKey(): boolean {
  // Always true so no forced key setup modal blocks keyless musical AI
  return true;
}

export function saveResolvedGeminiApiKey(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const trimmed = (key || '').trim();
    if (!trimmed) {
      window.localStorage.removeItem(LOCAL_GEMINI_KEY_STORAGE);
      return;
    }
    if (isValidApiKey(trimmed)) {
      window.localStorage.setItem(LOCAL_GEMINI_KEY_STORAGE, trimmed);
    }
  } catch {
    // Ignore storage quota/security errors
  }
}
