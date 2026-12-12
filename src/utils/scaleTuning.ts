import { NoteName, NoteTuning } from '../types';

export const DEFAULT_QUARTER_TONE_CENTS = -50;
export const MIN_SCALE_CENTS = -99;
export const MAX_SCALE_CENTS = 99;

export function clampScaleCents(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(MIN_SCALE_CENTS, Math.min(MAX_SCALE_CENTS, Math.round(n)));
}

export function getEffectiveNoteCents(tuning?: NoteTuning): number {
  if (!tuning) return 0;
  if (typeof tuning.cents === 'number' && Number.isFinite(tuning.cents)) {
    const rounded = clampScaleCents(tuning.cents);
    if (rounded !== 0) return rounded;
  }
  return tuning.isQuarterTone ? DEFAULT_QUARTER_TONE_CENTS : 0;
}

export function isNoteDetuned(tuning?: NoteTuning): boolean {
  return getEffectiveNoteCents(tuning) !== 0;
}

export function formatCentsBadge(cents: number, unit: 'c' | '¢' | '' = 'c'): string {
  const rounded = clampScaleCents(cents);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}${unit}`;
}

/**
 * Encodes a -99..+99 cent offset as a signed 8-bit two's-complement byte
 * for Korg Pa 7-bit packed Scale Tuning SysEx (e.g. -50 -> 0xCE, 0 -> 0x00, +14 -> 0x0E).
 */
export function getKorgScaleCentsByte(tuning?: NoteTuning): number {
  const cents = getEffectiveNoteCents(tuning);
  return cents & 0xff;
}

export function applyNoteCentsUpdate(
  tunings: Record<NoteName, NoteTuning>,
  note: NoteName,
  rawCents: number
): Record<NoteName, NoteTuning> {
  const nextCents = clampScaleCents(rawCents);
  const current = tunings[note];
  return {
    ...tunings,
    [note]: {
      ...current,
      isQuarterTone: nextCents !== 0,
      cents: nextCents,
    },
  };
}
