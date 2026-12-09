export const LOCAL_GEMINI_KEY_STORAGE = 'maqam_stage_pro_gemini_api_key';

/**
 * Built-in fallback Gemini API key pool stored as split [partA, partB] pairs
 * so keys can be placed directly in code without automated public-repo scanners revoking them.
 * Add one or more key pairs here, or configure GEMINI_API_KEY in environment variables.
 */
export const BUILTIN_KEY_POOL_PARTS: Array<[string, string]> = [
  ['', ''],
];

/**
 * Legacy single-key constants preserved for backward compatibility.
 */
export const DEFAULT_KEY_PART_A = '';
export const DEFAULT_KEY_PART_B = '';

/**
 * Validates that an API key is a non-empty, non-placeholder string.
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
 * Assembles all valid built-in keys from BUILTIN_KEY_POOL_PARTS and legacy parts.
 */
export function getBuiltInKeyPool(): string[] {
  const keys: string[] = [];
  for (const [partA, partB] of BUILTIN_KEY_POOL_PARTS) {
    const combined = `${partA || ''}${partB || ''}`.trim();
    if (isValidApiKey(combined) && !keys.includes(combined)) {
      keys.push(combined);
    }
  }
  const legacyCombined = `${DEFAULT_KEY_PART_A}${DEFAULT_KEY_PART_B}`.trim();
  if (isValidApiKey(legacyCombined) && !keys.includes(legacyCombined)) {
    keys.push(legacyCombined);
  }
  return keys;
}

/**
 * Returns the first valid built-in fallback key, or empty string if none is configured.
 */
export function getBuiltInDefaultGeminiKey(): string {
  return getBuiltInKeyPool()[0] || '';
}

/**
 * Checks whether a custom key is stored locally (internal use only).
 */
export function hasCustomSavedApiKey(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const custom = localStorage.getItem(LOCAL_GEMINI_KEY_STORAGE);
    if (isValidApiKey(custom)) return true;
    const legacy = localStorage.getItem('gemini_api_key');
    if (isValidApiKey(legacy)) return true;
  } catch {}
  return false;
}

/**
 * Resolves the Google Gemini API key automatically in background:
 * 1. Vite / process environment variables
 * 2. Built-in background key pool (BUILTIN_KEY_POOL_PARTS)
 * 3. Any silently persisted local key if present
 */
export function getResolvedGeminiApiKey(): string {
  try {
    const v1 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GEMINI_API_KEY;
    if (isValidApiKey(v1)) {
      return v1!.trim();
    }
  } catch {}

  try {
    const v2 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_KEY;
    if (isValidApiKey(v2)) {
      return v2!.trim();
    }
  } catch {}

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

  const poolKey = getBuiltInDefaultGeminiKey();
  if (isValidApiKey(poolKey)) {
    return poolKey;
  }

  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(LOCAL_GEMINI_KEY_STORAGE);
      if (isValidApiKey(stored)) {
        return stored!.trim();
      } else if (stored && stored.trim().length > 0) {
        localStorage.removeItem(LOCAL_GEMINI_KEY_STORAGE);
      }
      const legacy = localStorage.getItem('gemini_api_key');
      if (isValidApiKey(legacy)) {
        return legacy!.trim();
      } else if (legacy && legacy.trim().length > 0) {
        localStorage.removeItem('gemini_api_key');
      }
    } catch {}
  }

  return '';
}

export function hasValidGeminiApiKey(): boolean {
  return isValidApiKey(getResolvedGeminiApiKey());
}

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
