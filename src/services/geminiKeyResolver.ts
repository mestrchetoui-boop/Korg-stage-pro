export const LOCAL_GEMINI_KEY_STORAGE = 'maqam_stage_pro_gemini_api_key';

/**
 * Validates that an API key is a non-empty, non-placeholder string.
 * Standard Google Gemini API keys are ~39 alphanumeric characters starting with 'AIzaSy'.
 */
export function isValidApiKey(key: unknown): boolean {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (trimmed.length < 20) return false;
  if (
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed === 'YOUR_API_KEY' ||
    trimmed === 'undefined' ||
    trimmed === 'null' ||
    trimmed.includes('...') ||
    trimmed === 'AIzaSy...' ||
    trimmed.toLowerCase().includes('placeholder')
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves the Google Gemini API key automatically from all available sources:
 * 1. Primary local storage ('maqam_stage_pro_gemini_api_key')
 * 2. Legacy local storage ('gemini_api_key')
 * 3. Vite client environment (import.meta.env.VITE_GEMINI_API_KEY)
 * 4. Vite client environment (import.meta.env.VITE_API_KEY)
 * 5. Global process.env.GEMINI_API_KEY
 * 6. Global process.env.API_KEY
 * 7. Injected window.__AI_STUDIO_API_KEY__ / window.GEMINI_API_KEY
 */
export function getResolvedGeminiApiKey(): string {
  // 1. Primary local storage key
  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(LOCAL_GEMINI_KEY_STORAGE);
      if (isValidApiKey(stored)) {
        return stored!.trim();
      } else if (stored && stored.trim().length > 0) {
        localStorage.removeItem(LOCAL_GEMINI_KEY_STORAGE);
      }
    } catch {}
  }

  // 2. Legacy local storage key
  if (typeof window !== 'undefined') {
    try {
      const legacy = localStorage.getItem('gemini_api_key');
      if (isValidApiKey(legacy)) {
        return legacy!.trim();
      } else if (legacy && legacy.trim().length > 0) {
        localStorage.removeItem('gemini_api_key');
      }
    } catch {}
  }

  // 3. Vite client environment variable: VITE_GEMINI_API_KEY
  try {
    const v1 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GEMINI_API_KEY;
    if (isValidApiKey(v1)) {
      return v1!.trim();
    }
  } catch {}

  // 4. Vite client environment variable: VITE_API_KEY
  try {
    const v2 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_KEY;
    if (isValidApiKey(v2)) {
      return v2!.trim();
    }
  } catch {}

  // 5. Global process.env (bundled or defined)
  try {
    if (typeof process !== 'undefined' && process.env) {
      const p1 = process.env.GEMINI_API_KEY;
      if (isValidApiKey(p1)) {
        return p1!.trim();
      }
      const p2 = process.env.API_KEY;
      if (isValidApiKey(p2)) {
        return p2!.trim();
      }
    }
  } catch {}

  // 6. Window injected keys (if provided)
  if (typeof window !== 'undefined') {
    try {
      const win = window as unknown as Record<string, unknown>;
      if (isValidApiKey(win.__AI_STUDIO_API_KEY__)) {
        return String(win.__AI_STUDIO_API_KEY__).trim();
      }
      if (isValidApiKey(win.GEMINI_API_KEY)) {
        return String(win.GEMINI_API_KEY).trim();
      }
    } catch {}
  }

  return '';
}

/**
 * Returns true if a valid Gemini API key is currently detected in any source.
 */
export function hasValidGeminiApiKey(): boolean {
  return isValidApiKey(getResolvedGeminiApiKey());
}

/**
 * Saves or clears the user-provided Gemini API key in local storage.
 */
export function saveResolvedGeminiApiKey(key: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = (key || '').trim();
  try {
    if (isValidApiKey(trimmed)) {
      localStorage.setItem(LOCAL_GEMINI_KEY_STORAGE, trimmed);
      localStorage.setItem('gemini_api_key', trimmed);
    } else {
      localStorage.removeItem(LOCAL_GEMINI_KEY_STORAGE);
      localStorage.removeItem('gemini_api_key');
    }
  } catch {}
}
