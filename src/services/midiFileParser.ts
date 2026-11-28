import { AutoSoloPreset, SoloMidiEvent } from '../types';

const NOTE_BASE_MAP: Record<string, number> = {
  C: 0,
  'C#': 1,
  DB: 1,
  D: 2,
  'D#': 3,
  EB: 3,
  E: 4,
  FB: 4,
  'E#': 5,
  F: 5,
  'F#': 6,
  GB: 6,
  G: 7,
  'G#': 8,
  AB: 8,
  A: 9,
  'A#': 10,
  BB: 10,
  B: 11,
  CB: 11,
};

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiNoteToName(midiNote: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midiNote)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${SHARP_NAMES[clamped % 12]}${octave}`;
}

export function parseNoteTokenToMidi(token: string): number | null {
  const trimmed = token.trim().toUpperCase();
  if (!trimmed) return null;
  if (/^\d{1,3}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n >= 0 && n <= 127 ? n : null;
  }
  const m = trimmed.match(/^([A-G][#B]?)(-?\d)$/);
  if (!m) return null;
  const base = NOTE_BASE_MAP[m[1]];
  if (base === undefined) return null;
  const octave = parseInt(m[2], 10);
  const midi = (octave + 1) * 12 + base;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/**
 * Parses a human-readable note sequence string such as:
 * "D4:0.5 Eb4:0.5 F#4:1 G4:0.5 A4:1 R:0.5"
 * into Note On + Note Off SoloMidiEvents (plus lengthBeats).
 */
export function parseNoteSequenceText(
  text: string,
  defaultVelocity: number = 105
): { events: SoloMidiEvent[]; lengthBeats: number } {
  const tokens = text
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const events: SoloMidiEvent[] = [];
  let cursor = 0;

  for (const tok of tokens) {
    const parts = tok.split(':');
    const notePart = parts[0].trim();
    const durPart = parts[1] !== undefined ? parseFloat(parts[1]) : 0.5;
    const duration = Number.isFinite(durPart) && durPart > 0 ? Math.min(16, durPart) : 0.5;

    let vel = defaultVelocity;
    let pitchPart = notePart;
    if (notePart.includes('@')) {
      const [nStr, vStr] = notePart.split('@');
      pitchPart = nStr;
      const vNum = parseInt(vStr, 10);
      if (Number.isFinite(vNum)) {
        vel = Math.max(1, Math.min(127, vNum));
      }
    }

    const upper = pitchPart.toUpperCase();
    if (upper === 'R' || upper === 'REST' || upper === '-') {
      cursor += duration;
      continue;
    }

    const midi = parseNoteTokenToMidi(pitchPart);
    if (midi === null) continue;

    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      note: midi,
      velocity: vel,
    });
    const gateEnd = cursor + Math.max(0.05, duration * 0.92);
    events.push({
      beatOffset: Number(gateEnd.toFixed(4)),
      type: 'note_off',
      note: midi,
    });
    cursor += duration;
  }

  events.sort((a, b) => a.beatOffset - b.beatOffset);
  return {
    events,
    lengthBeats: Math.max(1, Number(cursor.toFixed(3))),
  };
}

/**
 * Formats Note On/Off events back into compact editable notation:
 * "D4:0.5 Eb4:0.5 F#4:1"
 */
export function formatEventsToNoteText(events: SoloMidiEvent[]): string {
  const sorted = [...events].sort((a, b) => a.beatOffset - b.beatOffset);
  const noteOns = sorted.filter((e) => e.type === 'note_on' && typeof e.note === 'number');
  if (noteOns.length === 0) return '';

  const chunks: string[] = [];
  let cursor = 0;

  for (let i = 0; i < noteOns.length; i++) {
    const on = noteOns[i];
    const noteNum = on.note!;
    const start = on.beatOffset;

    if (start - cursor > 0.12) {
      const restDur = Number((start - cursor).toFixed(2));
      chunks.push(`R:${restDur}`);
    }

    // Find matching Note Off
    let offBeat = start + 0.45;
    for (let j = 0; j < sorted.length; j++) {
      const ev = sorted[j];
      if (ev.type === 'note_off' && ev.note === noteNum && ev.beatOffset > start) {
        offBeat = ev.beatOffset;
        break;
      }
    }

    const nextOnBeat = i + 1 < noteOns.length ? noteOns[i + 1].beatOffset : offBeat;
    const rawStep = Math.max(0.1, Math.min(8, Math.max(offBeat - start, Math.min(nextOnBeat - start, offBeat - start + 0.05))));
    // Snap slightly to readable decimals
    const step = Number((Math.round(rawStep * 4) / 4 || rawStep).toFixed(2));
    const name = midiNoteToName(noteNum);
    chunks.push(step === 0.5 ? name : `${name}:${step}`);
    cursor = Math.max(cursor, start + step);
  }

  return chunks.join(' ');
}

function readVarLen(data: Uint8Array, offset: { pos: number }): number {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (offset.pos >= data.length) break;
    const byte = data[offset.pos++];
    value = (value << 7) | (byte & 0x7F);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function readUint16BE(data: Uint8Array, pos: number): number {
  return (data[pos] << 8) | data[pos + 1];
}

function readUint32BE(data: Uint8Array, pos: number): number {
  return (
    ((data[pos] << 24) >>> 0) |
    (data[pos + 1] << 16) |
    (data[pos + 2] << 8) |
    data[pos + 3]
  );
}

/**
 * Parses a Standard MIDI File (.mid Format 0 or 1) ArrayBuffer into SoloMidiEvents.
 * Extracts Note On (0x90), Note Off (0x80), Pitch Bend (0xE0), Modulation (CC#1),
 * and initial Tempo (BPM).
 */
export function parseMidiFileToSoloPreset(
  buffer: ArrayBuffer,
  fileName: string
): AutoSoloPreset {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 14) {
    throw new Error('Invalid MIDI file: too small');
  }

  const headerTag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (headerTag !== 'MThd') {
    throw new Error('Invalid MIDI header (missing MThd)');
  }

  const headerLen = readUint32BE(bytes, 4);
  const trackCount = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);
  const ppqn = (division & 0x8000) === 0 && division > 0 ? division : 480;

  let pos = 8 + headerLen;
  let detectedBpm = 115;
  let detectedTitle = '';
  const allEvents: SoloMidiEvent[] = [];
  let maxBeat = 0;

  for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t++) {
    const tag = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const trackLen = readUint32BE(bytes, pos + 4);
    pos += 8;

    const trackEnd = Math.min(bytes.length, pos + trackLen);
    if (tag !== 'MTrk') {
      pos = trackEnd;
      continue;
    }

    const offset = { pos };
    let absTicks = 0;
    let runningStatus = 0;

    while (offset.pos < trackEnd) {
      const delta = readVarLen(bytes, offset);
      absTicks += delta;
      if (offset.pos >= trackEnd) break;

      let status = bytes[offset.pos];
      if (status < 0x80) {
        if (runningStatus === 0) break;
        status = runningStatus;
      } else {
        offset.pos++;
        if (status < 0xF0) {
          runningStatus = status;
        }
      }

      const beat = Number((absTicks / ppqn).toFixed(4));

      if (status === 0xFF) {
        if (offset.pos >= trackEnd) break;
        const metaType = bytes[offset.pos++];
        const len = readVarLen(bytes, offset);
        if (metaType === 0x51 && len === 3 && offset.pos + 3 <= trackEnd) {
          const usPerBeat =
            (bytes[offset.pos] << 16) |
            (bytes[offset.pos + 1] << 8) |
            bytes[offset.pos + 2];
          if (usPerBeat > 0) {
            detectedBpm = Math.max(40, Math.min(240, Math.round(60_000_000 / usPerBeat)));
          }
        } else if (metaType === 0x03 && len > 0 && !detectedTitle && offset.pos + len <= trackEnd) {
          try {
            const rawName = new TextDecoder('utf-8').decode(
              bytes.slice(offset.pos, offset.pos + len)
            );
            const cleanName = rawName.replace(/[\x00-\x1F]/g, '').trim();
            if (cleanName) detectedTitle = cleanName;
          } catch (_) {}
        }
        offset.pos = Math.min(trackEnd, offset.pos + len);
        continue;
      }

      if (status === 0xF0 || status === 0xF7) {
        const len = readVarLen(bytes, offset);
        offset.pos = Math.min(trackEnd, offset.pos + len);
        continue;
      }

      const cmd = status & 0xF0;
      const twoByteCmd = cmd === 0xC0 || cmd === 0xD0;
      const d1 = offset.pos < trackEnd ? bytes[offset.pos++] : 0;
      const d2 = !twoByteCmd && offset.pos < trackEnd ? bytes[offset.pos++] : 0;

      if (cmd === 0x90) {
        if (d2 > 0) {
          allEvents.push({
            beatOffset: beat,
            type: 'note_on',
            note: d1 & 0x7F,
            velocity: Math.max(1, Math.min(127, d2)),
          });
        } else {
          allEvents.push({
            beatOffset: beat,
            type: 'note_off',
            note: d1 & 0x7F,
          });
        }
        if (beat > maxBeat) maxBeat = beat;
      } else if (cmd === 0x80) {
        allEvents.push({
          beatOffset: beat,
          type: 'note_off',
          note: d1 & 0x7F,
        });
        if (beat > maxBeat) maxBeat = beat;
      } else if (cmd === 0xE0) {
        const val14 = ((d2 & 0x7F) << 7) | (d1 & 0x7F);
        allEvents.push({
          beatOffset: beat,
          type: 'pitch_bend',
          value: val14,
        });
        if (beat > maxBeat) maxBeat = beat;
      } else if (cmd === 0xB0 && d1 === 1) {
        allEvents.push({
          beatOffset: beat,
          type: 'modulation',
          value: d2 & 0x7F,
        });
        if (beat > maxBeat) maxBeat = beat;
      }
    }

    pos = trackEnd;
  }

  if (allEvents.length === 0) {
    throw new Error('No playable MIDI notes found in file');
  }

  // Normalize start so the first Note On starts cleanly near beat 0 if leading silence > 0
  allEvents.sort((a, b) => a.beatOffset - b.beatOffset);
  const firstBeat = allEvents[0].beatOffset;
  if (firstBeat > 0.25) {
    for (const ev of allEvents) {
      ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
    }
    maxBeat = Math.max(0, maxBeat - firstBeat);
  }

  const cleanFileName = fileName.replace(/\.(mid|midi)$/i, '').trim();
  const finalName = (cleanFileName || detectedTitle || 'MIDI Solo').slice(0, 28);
  const roundedLength = Math.max(1, Math.ceil(maxBeat * 4) / 4);

  return {
    id: `solo_mid_${Date.now()}`,
    name: finalName,
    category: 'imported',
    channel: 1, // Default to Ch 1 so Arranger Ch 16 is never disturbed
    bpm: detectedBpm,
    lengthBeats: roundedLength,
    color: 'cyan',
    events: allEvents,
  };
}

/**
 * Helper to create expressive Oriental solo presets with real Note On/Off,
 * Pitch Bend slides (0xE0), and Modulation vibrato (CC#1).
 */
function buildPhraseWithOrnaments(
  notes: Array<{ note: string; dur: number; vel?: number; bendStart?: number; modPeak?: number }>,
  gapRatio: number = 0.92
): { events: SoloMidiEvent[]; lengthBeats: number } {
  const events: SoloMidiEvent[] = [];
  let cursor = 0;

  for (const step of notes) {
    const midi = parseNoteTokenToMidi(step.note);
    if (midi === null) {
      cursor += step.dur;
      continue;
    }

    if (step.bendStart !== undefined) {
      events.push({
        beatOffset: Number(cursor.toFixed(4)),
        type: 'pitch_bend',
        value: step.bendStart,
      });
      events.push({
        beatOffset: Number((cursor + Math.min(0.18, step.dur * 0.35)).toFixed(4)),
        type: 'pitch_bend',
        value: 8192,
      });
    }

    if (step.modPeak !== undefined) {
      events.push({
        beatOffset: Number((cursor + step.dur * 0.25).toFixed(4)),
        type: 'modulation',
        value: step.modPeak,
      });
      events.push({
        beatOffset: Number((cursor + step.dur * 0.85).toFixed(4)),
        type: 'modulation',
        value: 0,
      });
    }

    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      note: midi,
      velocity: step.vel ?? 108,
    });
    events.push({
      beatOffset: Number((cursor + step.dur * gapRatio).toFixed(4)),
      type: 'note_off',
      note: midi,
    });

    cursor += step.dur;
  }

  events.sort((a, b) => a.beatOffset - b.beatOffset);
  return { events, lengthBeats: Number(cursor.toFixed(3)) };
}

const bayatiPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 105 },
  { note: 'E4', dur: 0.5, vel: 102, bendStart: 7100 },
  { note: 'F4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 1.0, vel: 118, modPeak: 58 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'F4', dur: 0.5, vel: 102 },
  { note: 'E4', dur: 0.5, vel: 98, bendStart: 7300 },
  { note: 'D4', dur: 1.5, vel: 112, modPeak: 42 },
]);

const hijazPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 108 },
  { note: 'Eb4', dur: 0.5, vel: 104 },
  { note: 'F#4', dur: 0.75, vel: 116, bendStart: 7000 },
  { note: 'G4', dur: 0.25, vel: 108 },
  { note: 'A4', dur: 1.0, vel: 120, modPeak: 64 },
  { note: 'Bb4', dur: 0.5, vel: 106 },
  { note: 'A4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'F#4', dur: 0.5, vel: 106, bendStart: 7400 },
  { note: 'Eb4', dur: 0.5, vel: 100 },
  { note: 'D4', dur: 1.5, vel: 115, modPeak: 48 },
]);

const rastPhrase = buildPhraseWithOrnaments([
  { note: 'C4', dur: 0.5, vel: 106 },
  { note: 'D4', dur: 0.5, vel: 108 },
  { note: 'E4', dur: 0.5, vel: 105, bendStart: 7200 },
  { note: 'F4', dur: 0.5, vel: 112 },
  { note: 'G4', dur: 1.0, vel: 118, modPeak: 50 },
  { note: 'A4', dur: 0.5, vel: 110 },
  { note: 'B4', dur: 0.5, vel: 106, bendStart: 7200 },
  { note: 'C5', dur: 1.0, vel: 120, modPeak: 62 },
  { note: 'G4', dur: 0.5, vel: 108 },
  { note: 'E4', dur: 0.5, vel: 102 },
  { note: 'C4', dur: 1.0, vel: 114 },
]);

const kurdPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 106 },
  { note: 'Eb4', dur: 0.5, vel: 104 },
  { note: 'F4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 1.0, vel: 118, modPeak: 55 },
  { note: 'Bb4', dur: 0.5, vel: 110 },
  { note: 'C5', dur: 0.5, vel: 115 },
  { note: 'D5', dur: 1.0, vel: 122, bendStart: 7500, modPeak: 70 },
  { note: 'C5', dur: 0.5, vel: 108 },
  { note: 'Bb4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 1.0, vel: 112 },
]);

const sabaPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 105 },
  { note: 'E4', dur: 0.5, vel: 102, bendStart: 7100 },
  { note: 'F4', dur: 0.75, vel: 114 },
  { note: 'Gb4', dur: 0.75, vel: 116, bendStart: 6900, modPeak: 60 },
  { note: 'F4', dur: 0.5, vel: 104 },
  { note: 'E4', dur: 0.5, vel: 100 },
  { note: 'D4', dur: 1.5, vel: 110, modPeak: 45 },
]);

const chaabiGroove = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.25, vel: 118 },
  { note: 'F4', dur: 0.25, vel: 112 },
  { note: 'G4', dur: 0.5, vel: 120, bendStart: 7300 },
  { note: 'A4', dur: 0.25, vel: 116 },
  { note: 'G4', dur: 0.25, vel: 108 },
  { note: 'F4', dur: 0.5, vel: 112 },
  { note: 'E4', dur: 0.5, vel: 108, bendStart: 7100 },
  { note: 'D4', dur: 0.5, vel: 122 },
  { note: 'A3', dur: 0.5, vel: 110 },
  { note: 'D4', dur: 0.5, vel: 120 },
], 0.78);

const nayTaqsim = buildPhraseWithOrnaments([
  { note: 'A4', dur: 1.5, vel: 95, bendStart: 7200, modPeak: 75 },
  { note: 'G4', dur: 0.75, vel: 92 },
  { note: 'F4', dur: 0.75, vel: 96, bendStart: 7500 },
  { note: 'E4', dur: 1.0, vel: 90, modPeak: 60 },
  { note: 'F4', dur: 0.5, vel: 98 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 2.0, vel: 106, bendStart: 7000, modPeak: 82 },
]);

const stringArpeggio = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 102 },
  { note: 'F4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 0.5, vel: 108 },
  { note: 'D5', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 0.5, vel: 106 },
  { note: 'F4', dur: 0.5, vel: 102 },
  { note: 'E4', dur: 0.5, vel: 104 },
  { note: 'G4', dur: 0.5, vel: 108 },
]);

export const DEFAULT_AUTO_SOLO_PRESETS: AutoSoloPreset[] = [
  {
    id: 'solo_bayati_d',
    name: 'درجة بياتي ري',
    category: 'preset',
    channel: 1,
    bpm: 112,
    lengthBeats: bayatiPhrase.lengthBeats,
    color: 'gold',
    events: bayatiPhrase.events,
  },
  {
    id: 'solo_hijaz_d',
    name: 'سولو حجاز',
    category: 'preset',
    channel: 1,
    bpm: 108,
    lengthBeats: hijazPhrase.lengthBeats,
    color: 'amber',
    events: hijazPhrase.events,
  },
  {
    id: 'solo_rast_c',
    name: 'درجة راست دو',
    category: 'preset',
    channel: 1,
    bpm: 115,
    lengthBeats: rastPhrase.lengthBeats,
    color: 'cyan',
    events: rastPhrase.events,
  },
  {
    id: 'solo_kurd_d',
    name: 'سولو كرد',
    category: 'preset',
    channel: 1,
    bpm: 118,
    lengthBeats: kurdPhrase.lengthBeats,
    color: 'purple',
    events: kurdPhrase.events,
  },
  {
    id: 'solo_saba_d',
    name: 'درجة صبا',
    category: 'preset',
    channel: 1,
    bpm: 96,
    lengthBeats: sabaPhrase.lengthBeats,
    color: 'crimson',
    events: sabaPhrase.events,
  },
  {
    id: 'solo_chaabi',
    name: 'سولو شعبي / راي',
    category: 'preset',
    channel: 1,
    bpm: 126,
    lengthBeats: chaabiGroove.lengthBeats,
    color: 'emerald',
    events: chaabiGroove.events,
  },
  {
    id: 'solo_nay_taqsim',
    name: 'تقسيم ناي حي',
    category: 'preset',
    channel: 1,
    bpm: 84,
    lengthBeats: nayTaqsim.lengthBeats,
    color: 'silver',
    events: nayTaqsim.events,
  },
  {
    id: 'solo_arp_strings',
    name: 'أربيجيو وتر',
    category: 'preset',
    channel: 1,
    bpm: 120,
    lengthBeats: stringArpeggio.lengthBeats,
    color: 'magenta',
    events: stringArpeggio.events,
  },
];
