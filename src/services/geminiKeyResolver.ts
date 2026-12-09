/**
 * Keyless Resolver for Maqam Stage Pro
 * The app uses the 100% free open AI engine and local musical brain.
 * No external API keys are required.
 */

export const LOCAL_GEMINI_KEY_STORAGE = 'maqam_stage_pro_gemini_api_key';

export function isValidApiKey(_key: unknown): boolean {
  return true;
}

export function getBuiltInKeyPool(): string[] {
  return [];
}

export function getBuiltInDefaultGeminiKey(): string {
  return '';
}

export function hasCustomSavedApiKey(): boolean {
  return false;
}

export function getResolvedGeminiApiKey(): string {
  return '';
}

export function hasValidGeminiApiKey(): boolean {
  // Always true so no key setup modal or error is ever triggered
  return true;
}

export function saveResolvedGeminiApiKey(_key: string): void {
  // No-op
}
