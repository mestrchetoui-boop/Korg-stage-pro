import { AutoBassPattern, BassDegreeRole, BassPatternEvent } from '../types';
import { midiEngine } from './midiEngine';
import { midiNoteToName, parseNoteTokenToMidi } from './midiFileParser';

export type BassRootKey = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export type BassMaqamId = 'bayati' | 'rast' | 'hijaz' | 'kurd' | 'nahawand' | 'ajam' | 'saba';
export type BassTadreekMode = '3f' | '4f';

export const SAFE_BASS_CHANNELS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
export const DEFAULT_BASS_CHANNEL = 5;

export const BASS_ROOT_SEMITONES: Record<BassRootKey, number> = {
  C: 36, // C2
  D: 38, // D2
  E: 40, // E2
  F: 41, // F2
  G: 43, // G2
  A: 45, // A2
  B: 47, // B2
};

export interface BassMaqamProfile {
  id: BassMaqamId;
  labelAr: string;
  labelEn: string;
  third: number;    // Semitones from root (3 = min3, 4 = maj3)
  fifth: number;    // Semitones from root (7 = perf5, 6 = dim5 for Saba)
  seventh: number;  // Semitones from root (10 = min7, 11 = maj7)
}

export const BASS_MAQAM_PROFILES: Record<BassMaqamId, BassMaqamProfile> = {
  bayati: { id: 'bayati', labelAr: 'بياتي', labelEn: 'Bayati', third: 3, fifth: 7, seventh: 10 },
  rast: { id: 'rast', labelAr: 'راست', labelEn: 'Rast', third: 4, fifth: 7, seventh: 10 },
  hijaz: { id: 'hijaz', labelAr: 'حجاز', labelEn: 'Hijaz', third: 4, fifth: 7, seventh: 10 },
  kurd: { id: 'kurd', labelAr: 'كرد', labelEn: 'Kurd', third: 3, fifth: 7, seventh: 10 },
  nahawand: { id: 'nahawand', labelAr: 'نهاوند', labelEn: 'Nahawand', third: 3, fifth: 7, seventh: 10 },
  ajam: { id: 'ajam', labelAr: 'عجم', labelEn: 'Ajam', third: 4, fifth: 7, seventh: 11 },
  saba: { id: 'saba', labelAr: 'صبا', labelEn: 'Saba', third: 3, fifth: 6, seventh: 10 },
};

export interface AutoBassState {
  isPlaying: boolean;
  activePatternId: string | null;
  activePatternName: string;
  pendingPatternId: string | null;
  activeChannel: number;
  bpm: number;
  rootKey: BassRootKey;
  maqamId: BassMaqamId;
  tadreekMode: BassTadreekMode;
  pendingTadreekMode: BassTadreekMode | null;
  octaveShift: number; // -1, 0, +1
  currentBeat: number; // 0..lengthBeats
  beatNumber: number;  // 1..4 visual bar indicator
  lengthBeats: number;
  tapCount: number;
  isRecording: boolean;
  recordedNoteCount: number;
}

type BassListener = (state: AutoBassState) => void;

export function clampSafeBassChannel(ch: unknown): number {
  const n = Number(ch);
  if (!Number.isFinite(n)) return DEFAULT_BASS_CHANNEL;
  // Strictly stay in empty channels Ch 5..15 so Ch 1, 2, 3, 4 (Lower/Upper/Perf) & Ch 16 (Style) are NEVER touched
  const rounded = Math.round(n);
  if (rounded < 5 || rounded > 15) return DEFAULT_BASS_CHANNEL;
  return rounded;
}

/**
 * Returns live preview note names for 3-finger vs 4-finger Tadreek given Root + Maqam.
 */
export function getTadreekNotesPreview(
  rootKey: BassRootKey,
  octaveShift: number,
  maqamId: BassMaqamId,
  tadreekMode: BassTadreekMode
): string[] {
  const baseMidi = (BASS_ROOT_SEMITONES[rootKey] ?? 36) + octaveShift * 12;
  const maqam = BASS_MAQAM_PROFILES[maqamId] || BASS_MAQAM_PROFILES.bayati;
  const offsets =
    tadreekMode === '3f'
      ? [0, maqam.fifth, 12]
      : [0, maqam.third, maqam.fifth, maqam.seventh, 12];
  return offsets.map((off) => midiNoteToName(Math.max(0, Math.min(127, baseMidi + off))));
}

function buildBassGroove(
  steps: Array<{ degree: BassDegreeRole | null; semitone?: number; dur: number; vel?: number }>,
  gateRatio: number = 0.85
): { events: BassPatternEvent[]; lengthBeats: number } {
  const events: BassPatternEvent[] = [];
  let cursor = 0;

  const fallbackOffset = (d: BassDegreeRole): number => {
    switch (d) {
      case 'root': return 0;
      case 'third': return 3;
      case 'fifth': return 7;
      case 'seventh': return 10;
      case 'octave': return 12;
      case 'low_fifth': return -5;
      default: return 0;
    }
  };

  for (const step of steps) {
    if (step.degree === null) {
      cursor += step.dur;
      continue;
    }
    const off = step.semitone ?? fallbackOffset(step.degree);
    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      semitoneOffset: off,
      degree: step.degree,
      velocity: step.vel ?? 114,
    });
    events.push({
      beatOffset: Number((cursor + Math.max(0.05, step.dur * gateRatio)).toFixed(4)),
      type: 'note_off',
      semitoneOffset: off,
      degree: step.degree,
    });
    cursor += step.dur;
  }

  events.sort((a, b) => a.beatOffset - b.beatOffset);
  return { events, lengthBeats: Math.max(1, Number(cursor.toFixed(3))) };
}

// 6 Numbered Bass Tadreek Patterns (Ch 5 default — NO style names)
// In 3-finger mode: Root + 5th + Octave; in 4-finger mode: unlocks Maqam 3rd & 7th!
const g1 = buildBassGroove([
  { degree: 'root', dur: 0.75, vel: 120 },
  { degree: null, dur: 0.25 },
  { degree: 'third', dur: 0.5, vel: 108 },   // 3f -> root, 4f -> Maqam 3rd
  { degree: 'fifth', dur: 0.5, vel: 114 },
  { degree: 'root', dur: 0.75, vel: 118 },
  { degree: null, dur: 0.25 },
  { degree: 'seventh', dur: 0.5, vel: 110 }, // 3f -> octave, 4f -> Maqam 7th
  { degree: 'octave', dur: 0.5, vel: 114 },
]);

const g2 = buildBassGroove([
  { degree: 'root', dur: 0.5, vel: 120 },
  { degree: 'third', dur: 0.5, vel: 106 },   // 3f -> root, 4f -> Maqam 3rd
  { degree: 'fifth', dur: 0.5, vel: 114 },
  { degree: 'octave', dur: 0.5, vel: 116 },
  { degree: 'seventh', dur: 0.5, vel: 110 }, // 3f -> fifth, 4f -> Maqam 7th
  { degree: 'fifth', dur: 0.5, vel: 110 },
  { degree: 'third', dur: 0.5, vel: 108 },
  { degree: 'fifth', dur: 0.5, vel: 114 },
], 0.82);

const g3 = buildBassGroove([
  { degree: 'root', dur: 1.0, vel: 122 },
  { degree: 'fifth', dur: 0.5, vel: 112 },
  { degree: 'third', dur: 0.5, vel: 108 },
  { degree: 'root', dur: 1.0, vel: 118 },
  { degree: 'seventh', dur: 0.5, vel: 112 },
  { degree: 'octave', dur: 0.5, vel: 116 },
]);

const g4 = buildBassGroove([
  { degree: 'root', dur: 1.5, vel: 122 },
  { degree: 'fifth', dur: 0.5, vel: 114 },
  { degree: 'third', dur: 1.0, vel: 112 },
  { degree: 'seventh', dur: 0.5, vel: 110 },
  { degree: 'low_fifth', dur: 0.5, vel: 112 },
], 0.9);

const g5 = buildBassGroove([
  { degree: 'root', dur: 0.5, vel: 118 },
  { degree: 'third', dur: 0.5, vel: 108 },
  { degree: 'fifth', dur: 0.5, vel: 112 },
  { degree: 'seventh', dur: 0.5, vel: 112 },
  { degree: 'octave', dur: 0.5, vel: 118 },
  { degree: 'seventh', dur: 0.5, vel: 110 },
  { degree: 'fifth', dur: 0.5, vel: 108 },
  { degree: 'third', dur: 0.5, vel: 106 },
], 0.84);

const g6 = buildBassGroove([
  { degree: 'root', dur: 0.25, vel: 120 },
  { degree: 'root', dur: 0.25, vel: 104 },
  { degree: 'octave', dur: 0.5, vel: 116 },
  { degree: 'third', dur: 0.5, vel: 110 },
  { degree: 'fifth', dur: 0.5, vel: 114 },
  { degree: 'root', dur: 0.25, vel: 118 },
  { degree: 'root', dur: 0.25, vel: 104 },
  { degree: 'seventh', dur: 0.5, vel: 112 },
  { degree: 'octave', dur: 0.5, vel: 116 },
  { degree: 'fifth', dur: 0.5, vel: 112 },
], 0.78);

export const DEFAULT_AUTO_BASS_PATTERNS: AutoBassPattern[] = [
  {
    id: 'bass_1',
    slotNumber: 1,
    name: 'BASS 1',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g1.lengthBeats,
    color: 'gold',
    events: g1.events,
  },
  {
    id: 'bass_2',
    slotNumber: 2,
    name: 'BASS 2',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g2.lengthBeats,
    color: 'cyan',
    events: g2.events,
  },
  {
    id: 'bass_3',
    slotNumber: 3,
    name: 'BASS 3',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g3.lengthBeats,
    color: 'emerald',
    events: g3.events,
  },
  {
    id: 'bass_4',
    slotNumber: 4,
    name: 'BASS 4',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g4.lengthBeats,
    color: 'amber',
    events: g4.events,
  },
  {
    id: 'bass_5',
    slotNumber: 5,
    name: 'BASS 5',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g5.lengthBeats,
    color: 'purple',
    events: g5.events,
  },
  {
    id: 'bass_6',
    slotNumber: 6,
    name: 'BASS 6',
    channel: DEFAULT_BASS_CHANNEL,
    lengthBeats: g6.lengthBeats,
    color: 'crimson',
    events: g6.events,
  },
];

function inferDegreeFromSemitone(semitone: number): BassDegreeRole {
  if (semitone === 0) return 'root';
  if (semitone === 3 || semitone === 4) return 'third';
  if (semitone === 6 || semitone === 7) return 'fifth';
  if (semitone === 10 || semitone === 11) return 'seventh';
  if (semitone === 12) return 'octave';
  if (semitone === -5 || semitone === -6) return 'low_fifth';
  return 'custom';
}

export function parseBassNotesText(
  text: string,
  defaultVelocity: number = 114
): { events: BassPatternEvent[]; lengthBeats: number } {
  const tokens = text
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const events: BassPatternEvent[] = [];
  let cursor = 0;

  for (const tok of tokens) {
    const [rawPitch, rawDur] = tok.split(':');
    const parsedDur = rawDur !== undefined ? parseFloat(rawDur) : 0.5;
    const dur = Number.isFinite(parsedDur) && parsedDur > 0 ? Math.min(16, parsedDur) : 0.5;

    const upper = rawPitch.trim().toUpperCase();
    if (upper === 'R' || upper === 'REST' || upper === '-') {
      cursor += dur;
      continue;
    }

    let semitoneOffset: number | null = null;
    if (/^[+-]?\d{1,2}$/.test(upper)) {
      const n = parseInt(upper, 10);
      if (n >= -24 && n <= 36) {
        semitoneOffset = n;
      }
    } else {
      const midi = parseNoteTokenToMidi(upper);
      if (midi !== null) {
        semitoneOffset = midi - 36;
      }
    }

    if (semitoneOffset === null) continue;
    const deg = inferDegreeFromSemitone(semitoneOffset);

    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      semitoneOffset,
      degree: deg,
      velocity: defaultVelocity,
    });
    events.push({
      beatOffset: Number((cursor + Math.max(0.05, dur * 0.85)).toFixed(4)),
      type: 'note_off',
      semitoneOffset,
      degree: deg,
    });
    cursor += dur;
  }

  events.sort((a, b) => a.beatOffset - b.beatOffset);
  return {
    events,
    lengthBeats: Math.max(1, Number(cursor.toFixed(3))),
  };
}

export function formatBassEventsToText(events: BassPatternEvent[]): string {
  const sorted = [...events].sort((a, b) => a.beatOffset - b.beatOffset);
  const noteOns = sorted.filter((e) => e.type === 'note_on');
  if (noteOns.length === 0) return '';

  const parts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < noteOns.length; i++) {
    const on = noteOns[i];
    const start = on.beatOffset;
    if (start - cursor > 0.12) {
      parts.push(`R:${Number((start - cursor).toFixed(2))}`);
    }

    let offBeat = start + 0.45;
    for (let j = 0; j < sorted.length; j++) {
      const ev = sorted[j];
      if (ev.type === 'note_off' && ev.semitoneOffset === on.semitoneOffset && ev.beatOffset > start) {
        offBeat = ev.beatOffset;
        break;
      }
    }

    const nextOn = i + 1 < noteOns.length ? noteOns[i + 1].beatOffset : offBeat;
    const rawStep = Math.max(0.1, Math.min(8, Math.max(offBeat - start, Math.min(nextOn - start, offBeat - start + 0.08))));
    const step = Number((Math.round(rawStep * 4) / 4 || rawStep).toFixed(2));
    const noteName = midiNoteToName(Math.max(0, Math.min(127, 36 + on.semitoneOffset)));
    parts.push(`${noteName}:${step}`);
    cursor = Math.max(cursor, start + step);
  }

  return parts.join(' ');
}

class AutoBassEngine {
  private isPlaying = false;
  private activePattern: AutoBassPattern | null = null;
  private pendingPattern: AutoBassPattern | null = null;
  private sortedEvents: BassPatternEvent[] = [];
  private nextEventIndex = 0;

  private bpm = 115;
  private rootKey: BassRootKey = 'D';
  private maqamId: BassMaqamId = 'bayati';
  private tadreekMode: BassTadreekMode = '3f';
  private pendingTadreekMode: BassTadreekMode | null = null;
  private octaveShift = 0;
  private currentBeat = 0;
  private lengthBeats = 4;
  private lastTickTimeMs = 0;
  private tickTimer: number | null = null;

  // Tap Tempo tracking
  private tapTimestamps: number[] = [];
  private tapResetTimer: number | null = null;

  // Track exact MIDI note played for every Note On so Note Off matches even if Root/Maqam switches mid-note
  private activeNotes = new Map<string, { channel: number; note: number }>();

  // Recording state
  private isRecording = false;
  private recordTargetSlot: 1 | 2 | 3 | 4 | 5 | 6 = 1;
  private recordStartMs: number | null = null;
  private recordRootMidi: number | null = null;
  private recordedRawEvents: Array<{ beatOffset: number; type: 'note_on' | 'note_off'; midi: number; velocity?: number }> = [];
  private recordedHeldNotes = new Set<number>();
  private recordedNoteCount = 0;
  private midiAccessRef: MIDIAccess | null = null;
  private attachedInputs: MIDIInput[] = [];
  private unsubFallbackNotes: (() => void) | null = null;

  private listeners = new Set<BassListener>();

  public getState(): AutoBassState {
    const beatFloor = Math.floor(this.currentBeat) % 4;
    return {
      isPlaying: this.isPlaying,
      activePatternId: this.activePattern?.id ?? null,
      activePatternName: this.activePattern?.name ?? '',
      pendingPatternId: this.pendingPattern?.id ?? null,
      activeChannel: this.activePattern ? clampSafeBassChannel(this.activePattern.channel) : DEFAULT_BASS_CHANNEL,
      bpm: this.bpm,
      rootKey: this.rootKey,
      maqamId: this.maqamId,
      tadreekMode: this.tadreekMode,
      pendingTadreekMode: this.pendingTadreekMode,
      octaveShift: this.octaveShift,
      currentBeat: Number(this.currentBeat.toFixed(2)),
      beatNumber: this.isPlaying ? beatFloor + 1 : 1,
      lengthBeats: this.lengthBeats,
      tapCount: this.tapTimestamps.length,
      isRecording: this.isRecording,
      recordedNoteCount: this.recordedNoteCount,
    };
  }

  public subscribe(cb: BassListener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify() {
    const snap = this.getState();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch (e) {
        console.error(e);
      }
    });
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  /**
   * Computes MIDI note from Root Key, Maqam, and 3-finger vs 4-finger Tadreek mode.
   */
  private resolveBassMidiNote(ev: BassPatternEvent): number {
    const rootMidi = BASS_ROOT_SEMITONES[this.rootKey] ?? 36;
    const maqam = BASS_MAQAM_PROFILES[this.maqamId] || BASS_MAQAM_PROFILES.bayati;
    let offset = ev.semitoneOffset;

    if (ev.degree && ev.degree !== 'custom') {
      if (this.tadreekMode === '3f') {
        // 3-Finger Tadreek: strictly Root (0), Fifth (+7 or +6 in Saba), Octave (+12)
        switch (ev.degree) {
          case 'root':
            offset = 0;
            break;
          case 'third':
            offset = 0; // Collapse 3rd into Root so only 3 fingers play
            break;
          case 'fifth':
            offset = maqam.fifth;
            break;
          case 'low_fifth':
            offset = maqam.fifth - 12;
            break;
          case 'seventh':
            offset = 12; // Collapse 7th into Octave
            break;
          case 'octave':
            offset = 12;
            break;
        }
      } else {
        // 4-Finger Tadreek: unlocks Maqam 3rd & 7th color notes
        switch (ev.degree) {
          case 'root':
            offset = 0;
            break;
          case 'third':
            offset = maqam.third;
            break;
          case 'fifth':
            offset = maqam.fifth;
            break;
          case 'low_fifth':
            offset = maqam.fifth - 12;
            break;
          case 'seventh':
            offset = maqam.seventh;
            break;
          case 'octave':
            offset = 12;
            break;
        }
      }
    }

    return this.clampNote(rootMidi + this.octaveShift * 12 + offset);
  }

  private flushActiveNotes(sendAllNotesOff: boolean, fallbackChannel?: number) {
    const channelsToClean = new Set<number>();
    if (this.activePattern) {
      channelsToClean.add(clampSafeBassChannel(this.activePattern.channel));
    }
    if (fallbackChannel !== undefined) {
      channelsToClean.add(clampSafeBassChannel(fallbackChannel));
    }

    this.activeNotes.forEach(({ channel, note }) => {
      const safeCh = clampSafeBassChannel(channel);
      const chIdx = safeCh - 1;
      channelsToClean.add(safeCh);
      midiEngine.sendRaw(
        [0x80 | chIdx, this.clampNote(note), 0],
        `Auto-Bass Note Off: ${note} [Ch ${safeCh}]`,
        'note_off',
        safeCh
      );
    });
    this.activeNotes.clear();

    if (sendAllNotesOff) {
      // Send CC#123 All Notes Off ONLY on the independent Bass channel (never Ch 1..4 or Ch 16)
      channelsToClean.forEach((ch) => {
        const safeCh = clampSafeBassChannel(ch);
        const chIdx = safeCh - 1;
        midiEngine.sendRaw(
          [0xB0 | chIdx, 123, 0],
          `Auto-Bass All Notes Off (CC#123) [Ch ${safeCh}]`,
          'cc',
          safeCh
        );
      });
    }
  }

  public setBpm(nextBpm: number) {
    const clamped = Math.max(40, Math.min(240, Math.round(Number(nextBpm) || 115)));
    this.bpm = clamped;
    this.notify();
  }

  public setRootKey(key: BassRootKey) {
    if (key === this.rootKey) return;
    if (this.isPlaying && this.activeNotes.size > 0) {
      this.flushActiveNotes(false);
    }
    this.rootKey = key;
    this.notify();
  }

  public setMaqamId(maqam: BassMaqamId) {
    if (maqam === this.maqamId) return;
    if (this.isPlaying && this.activeNotes.size > 0) {
      this.flushActiveNotes(false);
    }
    this.maqamId = maqam;
    this.notify();
  }

  /**
   * Switches between 3-Finger (Root+5th+Oct) and 4-Finger (+3rd/7th by Maqam).
   * If playing, queues seamless switch on Beat 1 so the groove never stumbles!
   */
  public setTadreekMode(mode: BassTadreekMode) {
    if (!this.isPlaying || !this.activePattern) {
      this.tadreekMode = mode;
      this.pendingTadreekMode = null;
      this.notify();
      return;
    }

    if (mode === this.tadreekMode) {
      this.pendingTadreekMode = null;
      this.notify();
      return;
    }

    this.pendingTadreekMode = mode;
    this.notify();
  }

  public setOctaveShift(shift: number) {
    const clamped = Math.max(-1, Math.min(2, Math.round(shift)));
    if (clamped === this.octaveShift) return;
    if (this.isPlaying && this.activeNotes.size > 0) {
      this.flushActiveNotes(false);
    }
    this.octaveShift = clamped;
    this.notify();
  }

  public triggerPattern(pattern: AutoBassPattern) {
    if (!pattern || pattern.events.length === 0) return;

    if (!this.isPlaying || !this.activePattern) {
      this.startPatternImmediate(pattern);
      return;
    }

    if (this.activePattern.id === pattern.id) {
      if (this.pendingPattern) {
        this.pendingPattern = null;
        this.notify();
      }
      return;
    }

    this.pendingPattern = { ...pattern, channel: clampSafeBassChannel(pattern.channel) };
    this.notify();
  }

  public updateActivePatternLive(pattern: AutoBassPattern) {
    if (this.isPlaying && this.activePattern?.id === pattern.id) {
      const nextCh = clampSafeBassChannel(pattern.channel);
      if (nextCh !== clampSafeBassChannel(this.activePattern.channel)) {
        this.flushActiveNotes(false);
      }
      this.activePattern = { ...pattern, channel: nextCh };
      this.sortedEvents = [...pattern.events].sort((a, b) => a.beatOffset - b.beatOffset);
      this.lengthBeats = Math.max(1, pattern.lengthBeats || 4);
      this.notify();
    }
  }

  private startPatternImmediate(pattern: AutoBassPattern) {
    this.flushActiveNotes(false);
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    if (this.pendingTadreekMode) {
      this.tadreekMode = this.pendingTadreekMode;
      this.pendingTadreekMode = null;
    }

    const ch = clampSafeBassChannel(pattern.channel);
    this.activePattern = { ...pattern, channel: ch };
    this.pendingPattern = null;
    this.sortedEvents = [...pattern.events].sort((a, b) => a.beatOffset - b.beatOffset);
    const maxBeat = this.sortedEvents.reduce((m, e) => Math.max(m, e.beatOffset), 0);
    this.lengthBeats = Math.max(1, pattern.lengthBeats || maxBeat || 4);
    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastTickTimeMs = performance.now();
    this.isPlaying = true;

    this.processBeatWindow(0.0001);

    this.tickTimer = window.setInterval(() => {
      this.tick();
    }, 10);

    this.notify();
  }

  public syncToBeatOne(fallbackPattern?: AutoBassPattern) {
    if (!this.isPlaying || !this.activePattern) {
      if (fallbackPattern) {
        this.startPatternImmediate(fallbackPattern);
      }
      return;
    }

    this.flushActiveNotes(false);
    if (this.pendingTadreekMode) {
      this.tadreekMode = this.pendingTadreekMode;
      this.pendingTadreekMode = null;
    }
    if (this.pendingPattern) {
      const next = this.pendingPattern;
      this.pendingPattern = null;
      this.activePattern = { ...next, channel: clampSafeBassChannel(next.channel) };
      this.sortedEvents = [...next.events].sort((a, b) => a.beatOffset - b.beatOffset);
      this.lengthBeats = Math.max(1, next.lengthBeats || 4);
    }

    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastTickTimeMs = performance.now();
    this.processBeatWindow(0.0001);
    this.notify();
  }

  public tapTempo(fallbackPattern?: AutoBassPattern): { bpm: number; locked: boolean; tapCount: number } {
    const now = performance.now();
    if (this.tapTimestamps.length > 0 && now - this.tapTimestamps[this.tapTimestamps.length - 1] > 2200) {
      this.tapTimestamps = [];
    }

    this.tapTimestamps.push(now);
    if (this.tapTimestamps.length > 4) {
      this.tapTimestamps = this.tapTimestamps.slice(-4);
    }

    if (this.tapResetTimer !== null) {
      window.clearTimeout(this.tapResetTimer);
    }
    this.tapResetTimer = window.setTimeout(() => {
      this.tapTimestamps = [];
      this.notify();
    }, 2400);

    let locked = false;
    if (this.tapTimestamps.length >= 3) {
      let totalGap = 0;
      for (let i = 1; i < this.tapTimestamps.length; i++) {
        totalGap += this.tapTimestamps[i] - this.tapTimestamps[i - 1];
      }
      const avgMs = totalGap / (this.tapTimestamps.length - 1);
      if (avgMs > 180) {
        const computedBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
        this.bpm = computedBpm;
        locked = true;
        if (this.isPlaying) {
          this.syncToBeatOne();
        } else if (fallbackPattern) {
          this.startPatternImmediate(fallbackPattern);
        }
      }
    }

    this.notify();
    return {
      bpm: this.bpm,
      locked,
      tapCount: this.tapTimestamps.length,
    };
  }

  public stopBass(explicitChannel?: number) {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    const targetCh = clampSafeBassChannel(explicitChannel ?? this.activePattern?.channel ?? DEFAULT_BASS_CHANNEL);
    this.isPlaying = false;
    this.pendingPattern = null;
    this.pendingTadreekMode = null;
    this.currentBeat = 0;
    this.nextEventIndex = 0;

    // Sends Note Off + All Notes Off (CC#123) strictly on Bass channel (Ch 5..15)
    this.flushActiveNotes(true, targetCh);

    this.activePattern = null;
    this.notify();
  }

  private dispatchBassEvent(ev: BassPatternEvent) {
    if (!this.activePattern) return;
    const ch = clampSafeBassChannel(this.activePattern.channel);
    const chIdx = ch - 1;
    const eventKey = `${ev.degree || 'raw'}:${ev.semitoneOffset}`;

    if (ev.type === 'note_on') {
      const midiNote = this.resolveBassMidiNote(ev);
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 114)));

      const prev = this.activeNotes.get(eventKey);
      if (prev) {
        midiEngine.sendRaw(
          [0x80 | (clampSafeBassChannel(prev.channel) - 1), prev.note, 0],
          `Auto-Bass Note Off: ${prev.note} [Ch ${prev.channel}]`,
          'note_off',
          prev.channel
        );
      }

      this.activeNotes.set(eventKey, { channel: ch, note: midiNote });
      midiEngine.sendRaw(
        [0x90 | chIdx, midiNote, vel],
        `Auto-Bass Note On: ${midiNote} Vel ${vel} [Ch ${ch}]`,
        'note_on',
        ch
      );
    } else if (ev.type === 'note_off') {
      const prev = this.activeNotes.get(eventKey);
      const offNote = prev ? prev.note : this.resolveBassMidiNote(ev);
      const offCh = prev ? clampSafeBassChannel(prev.channel) : ch;
      this.activeNotes.delete(eventKey);
      midiEngine.sendRaw(
        [0x80 | (offCh - 1), offNote, 0],
        `Auto-Bass Note Off: ${offNote} [Ch ${offCh}]`,
        'note_off',
        offCh
      );
    }
  }

  private processBeatWindow(targetBeat: number) {
    while (
      this.nextEventIndex < this.sortedEvents.length &&
      this.sortedEvents[this.nextEventIndex].beatOffset <= targetBeat
    ) {
      this.dispatchBassEvent(this.sortedEvents[this.nextEventIndex]);
      this.nextEventIndex++;
    }
  }

  private tick() {
    if (!this.isPlaying || !this.activePattern) return;

    const now = performance.now();
    const dtMs = Math.max(0, now - this.lastTickTimeMs);
    this.lastTickTimeMs = now;

    const dtBeats = (dtMs / 1000) * (this.bpm / 60);
    this.currentBeat += dtBeats;

    if (this.currentBeat >= this.lengthBeats) {
      this.processBeatWindow(this.lengthBeats + 0.05);
      this.flushActiveNotes(false);

      const overflowBeat = this.currentBeat % this.lengthBeats;

      // Apply pending Tadreek 3f <-> 4f mode right on Beat 1
      if (this.pendingTadreekMode) {
        this.tadreekMode = this.pendingTadreekMode;
        this.pendingTadreekMode = null;
      }

      // Apply pending BASS 1..6 pattern right on Beat 1
      if (this.pendingPattern) {
        const next = this.pendingPattern;
        this.pendingPattern = null;
        this.activePattern = { ...next, channel: clampSafeBassChannel(next.channel) };
        this.sortedEvents = [...next.events].sort((a, b) => a.beatOffset - b.beatOffset);
        const maxBeat = this.sortedEvents.reduce((m, e) => Math.max(m, e.beatOffset), 0);
        this.lengthBeats = Math.max(1, next.lengthBeats || maxBeat || 4);
      }

      this.currentBeat = overflowBeat;
      this.nextEventIndex = 0;
      this.processBeatWindow(this.currentBeat + 0.0001);
      this.notify();
      return;
    }

    this.processBeatWindow(this.currentBeat);
    this.notify();
  }

  // =========================================================================
  // LIVE BASS RECORDING FROM KEYBOARD (Non-destructive Web MIDI Input)
  // =========================================================================
  private handleRawMidiMessage = (e: MIDIMessageEvent) => {
    if (!this.isRecording || !e.data || e.data.length === 0) return;

    const status = e.data[0];
    const cmd = status & 0xF0;
    const d1 = e.data[1] ?? 0;
    const d2 = e.data[2] ?? 0;

    const isNoteOn = cmd === 0x90 && d2 > 0;
    const isNoteOff = cmd === 0x80 || (cmd === 0x90 && d2 === 0);
    if (!isNoteOn && !isNoteOff) return;

    const now = performance.now();
    const midi = d1 & 0x7F;

    if (this.recordStartMs === null) {
      if (!isNoteOn) return;
      this.recordStartMs = now;
      this.recordRootMidi = midi;
    }

    const elapsedSec = Math.max(0, (now - this.recordStartMs) / 1000);
    const beatOffset = Number((elapsedSec * (this.bpm / 60)).toFixed(4));

    if (isNoteOn) {
      this.recordedHeldNotes.add(midi);
      this.recordedNoteCount++;
      this.recordedRawEvents.push({
        beatOffset,
        type: 'note_on',
        midi,
        velocity: Math.max(1, Math.min(127, d2)),
      });
    } else {
      this.recordedHeldNotes.delete(midi);
      this.recordedRawEvents.push({
        beatOffset,
        type: 'note_off',
        midi,
      });
    }

    this.notify();
  };

  private handleMidiStateChange = () => {
    if (this.isRecording) {
      this.attachMidiInputListeners();
    }
  };

  private attachMidiInputListeners(): number {
    this.detachMidiInputListeners();
    if (!this.midiAccessRef) return 0;

    let count = 0;
    this.midiAccessRef.inputs.forEach((input) => {
      if (input.state === 'connected') {
        try {
          if (input.connection !== 'open') {
            void input.open();
          }
        } catch (_) {}
        input.addEventListener('midimessage', this.handleRawMidiMessage as EventListener);
        this.attachedInputs.push(input);
        count++;
      }
    });
    return count;
  }

  private detachMidiInputListeners() {
    this.attachedInputs.forEach((input) => {
      try {
        input.removeEventListener('midimessage', this.handleRawMidiMessage as EventListener);
      } catch (_) {}
    });
    this.attachedInputs = [];
  }

  public async startRecording(targetSlot: 1 | 2 | 3 | 4 | 5 | 6) {
    if (this.isPlaying) {
      this.stopBass();
    }

    this.isRecording = true;
    this.recordTargetSlot = targetSlot;
    this.recordStartMs = null;
    this.recordRootMidi = null;
    this.recordedRawEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;

    let attachedCount = 0;
    if (typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator) {
      try {
        if (!this.midiAccessRef) {
          this.midiAccessRef = await navigator.requestMIDIAccess({ sysex: false });
        }
        attachedCount = this.attachMidiInputListeners();
        this.midiAccessRef.addEventListener('statechange', this.handleMidiStateChange);
      } catch (_) {}
    }

    if (attachedCount === 0) {
      this.unsubFallbackNotes = midiEngine.subscribeNotes((note, velocity, isNoteOn) => {
        if (!this.isRecording) return;
        const now = performance.now();
        if (this.recordStartMs === null) {
          if (!isNoteOn) return;
          this.recordStartMs = now;
          this.recordRootMidi = note;
        }
        const elapsedSec = Math.max(0, (now - this.recordStartMs) / 1000);
        const beatOffset = Number((elapsedSec * (this.bpm / 60)).toFixed(4));
        if (isNoteOn) {
          this.recordedHeldNotes.add(note);
          this.recordedNoteCount++;
          this.recordedRawEvents.push({ beatOffset, type: 'note_on', midi: note, velocity });
        } else {
          this.recordedHeldNotes.delete(note);
          this.recordedRawEvents.push({ beatOffset, type: 'note_off', midi: note });
        }
        this.notify();
      });
    }

    this.notify();
  }

  public stopRecording(existingPattern: AutoBassPattern): AutoBassPattern | null {
    this.isRecording = false;
    this.detachMidiInputListeners();
    if (this.midiAccessRef) {
      try {
        this.midiAccessRef.removeEventListener('statechange', this.handleMidiStateChange);
      } catch (_) {}
    }
    if (this.unsubFallbackNotes) {
      this.unsubFallbackNotes();
      this.unsubFallbackNotes = null;
    }

    if (this.recordedRawEvents.length === 0 || this.recordRootMidi === null) {
      this.notify();
      return null;
    }

    const now = performance.now();
    const endBeat = this.recordStartMs !== null
      ? Number((((now - this.recordStartMs) / 1000) * (this.bpm / 60)).toFixed(4))
      : this.recordedRawEvents[this.recordedRawEvents.length - 1].beatOffset + 0.5;

    this.recordedHeldNotes.forEach((midi) => {
      this.recordedRawEvents.push({ beatOffset: endBeat, type: 'note_off', midi });
    });
    this.recordedHeldNotes.clear();

    const baseMidi = this.recordRootMidi;
    const converted: BassPatternEvent[] = this.recordedRawEvents.map((ev) => {
      const off = ev.midi - baseMidi;
      return {
        beatOffset: ev.beatOffset,
        type: ev.type,
        semitoneOffset: off,
        degree: inferDegreeFromSemitone(off),
        velocity: ev.velocity,
      };
    });
    converted.sort((a, b) => a.beatOffset - b.beatOffset);

    const maxBeat = Math.max(endBeat, converted[converted.length - 1].beatOffset);
    const barBeats = Math.max(4, Math.ceil(maxBeat / 4) * 4);

    const updated: AutoBassPattern = {
      ...existingPattern,
      slotNumber: this.recordTargetSlot,
      channel: clampSafeBassChannel(existingPattern.channel),
      lengthBeats: barBeats,
      events: converted,
    };

    this.recordedRawEvents = [];
    this.recordedNoteCount = 0;
    this.recordStartMs = null;
    this.recordRootMidi = null;
    this.notify();
    return updated;
  }

  public getRecordTargetSlot(): 1 | 2 | 3 | 4 | 5 | 6 {
    return this.recordTargetSlot;
  }
}

export const autoBassEngine = new AutoBassEngine();
