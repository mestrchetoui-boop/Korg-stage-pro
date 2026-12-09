export const LOCAL_GEMINI_KEY_STORAGE = 'maqam_stage_pro_gemini_api_key';

export const BUILTIN_KEY_POOL_PARTS: Array<[string, string]> = [
  ['AQ.Ab8RN6Leya64_MVaShMeQRY', 'wYPJRUa15kL1omuIugpvpDoP4Dg'],
  ['AQ.Ab8RN6IUU-s8cZBmrEIPqcFh', 'CM8Y3EUbPoF5JHIA6YNp2ZJQEg'],
  ['AQ.Ab8RN6LCprK0yVPrGqCsedzN', 'AZuMM0AoY2oD7fVDbofwrohzrQ'],
];

export const DEFAULT_KEY_PART_A = 'AQ.Ab8RN6Leya64_MVaShMeQRY';
export const DEFAULT_KEY_PART_B = 'wYPJRUa15kL1omuIugpvpDoP4Dg';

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

export function getBuiltInDefaultGeminiKey(): string {
  return getBuiltInKeyPool()[0] || '';
}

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

export function getResolvedGeminiApiKey(): string {
  try {
    const v1 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GEMINI_API_KEY;
    if (isValidApiKey(v1)) return v1!.trim();
  } catch {}

  try {
    const v2 = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_KEY;
    if (isValidApiKey(v2)) return v2!.trim();
  } catch {}

  try {
    if (typeof process !== 'undefined' && process.env) {
      const p1 = process.env.GEMINI_API_KEY;
      if (isValidApiKey(p1)) return p1!.trim();
      const p2 = process.env.API_KEY;
      if (isValidApiKey(p2)) return p2!.trim();
    }
  } catch {}

  if (typeof window !== 'undefined') {
    try {
      const win = window as unknown as Record<string, unknown>;
      if (isValidApiKey(win.__AI_STUDIO_API_KEY__)) return String(win.__AI_STUDIO_API_KEY__).trim();
      if (isValidApiKey(win.GEMINI_API_KEY)) return String(win.GEMINI_API_KEY).trim();
    } catch {}
  }

  const poolKey = getBuiltInDefaultGeminiKey();
  if (isValidApiKey(poolKey)) return poolKey;

  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(LOCAL_GEMINI_KEY_STORAGE);
      if (isValidApiKey(stored)) return stored!.trim();
      const legacy = localStorage.getItem('gemini_api_key');
      if (isValidApiKey(legacy)) return legacy!.trim();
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
