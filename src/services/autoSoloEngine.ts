import { AutoSoloPreset, SoloMidiEvent } from '../types';
import { midiEngine } from './midiEngine';
import { enforceMonophonicLead } from './midiFileParser';

export interface AutoSoloPlaybackState {
  isPlaying: boolean;
  activePresetId: string | null;
  activePresetName: string;
  activeChannel: number;
  bpm: number;
  transpose: number;
  isLooping: boolean;
  progressBeat: number;
  lengthBeats: number;
  isRecording: boolean;
  recordedNoteCount: number;
  recordedBendCount: number;
}

type StateListener = (state: AutoSoloPlaybackState) => void;

const DEFAULT_SOLO_CHANNEL = 6; // Ch 6 (Global)
const PITCH_BEND_THROTTLE_MS = 25; // Max 1 Pitch Bend (0xE0) every 25ms to prevent USB congestion

class AutoSoloEngine {
  private isPlaying = false;
  private activePreset: AutoSoloPreset | null = null;
  private sortedEvents: SoloMidiEvent[] = [];
  private nextEventIndex = 0;

  private bpm = 112;
  private transpose = 0; // Locked at 0 by default (Exact Pitch & Scale Lock)
  private isLooping = true;
  private currentBeat = 0;
  private lengthBeats = 4;
  private lastTickTimeMs = 0;
  private tickTimer: number | null = null;

  // Tracks active sounding notes so Note Off always cleans up without CC#121/CC#123 or stuck notes
  private activeNotes = new Map<string, { channel: number; note: number }>();
  private lastSentBendPerfMs = 0;

  // Recording state
  private isRecording = false;
  private recordBpm = 112;
  private recordStartMs: number | null = null;
  private lastRecordedBendPerfMs = 0;
  private recordedEvents: SoloMidiEvent[] = [];
  private recordedHeldNotes = new Set<number>();
  private recordedNoteCount = 0;
  private recordedBendCount = 0;
  private unsubRawMidiIn: (() => void) | null = null;

  private listeners = new Set<StateListener>();

  public getState(): AutoSoloPlaybackState {
    return {
      isPlaying: this.isPlaying,
      activePresetId: this.activePreset?.id ?? null,
      activePresetName: this.activePreset?.name ?? '',
      activeChannel: this.activePreset
        ? this.clampChannel(this.activePreset.channel)
        : DEFAULT_SOLO_CHANNEL,
      bpm: this.bpm,
      transpose: this.transpose,
      isLooping: this.isLooping,
      progressBeat: Number(this.currentBeat.toFixed(2)),
      lengthBeats: this.lengthBeats,
      isRecording: this.isRecording,
      recordedNoteCount: this.recordedNoteCount,
      recordedBendCount: this.recordedBendCount,
    };
  }

  public subscribe(cb: StateListener): () => void {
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

  private clampChannel(ch: unknown): number {
    const n = Number(ch);
    if (!Number.isFinite(n)) return DEFAULT_SOLO_CHANNEL;
    return Math.max(1, Math.min(16, Math.round(n)));
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  /**
   * Sends ONLY pure Note Off (0x80) and optional Pitch Bend center (0xE0).
   * Strictly NEVER sends SysEx, RPN/NRPN, CC#121, CC#1, or Program Change.
   */
  private flushActiveNotes(resetPitchBend: boolean) {
    const channelsToClean = new Set<number>();
    if (this.activePreset) {
      channelsToClean.add(this.clampChannel(this.activePreset.channel));
    }

    this.activeNotes.forEach(({ channel, note }) => {
      const chIdx = channel - 1;
      channelsToClean.add(channel);
      midiEngine.sendRaw(
        [0x80 | chIdx, this.clampNote(note), 0],
        `Auto-Solo Note Off: Key ${note} [Ch ${channel}]`,
        'note_off',
        channel
      );
    });
    this.activeNotes.clear();

    if (resetPitchBend) {
      channelsToClean.forEach((ch) => {
        const chIdx = ch - 1;
        midiEngine.sendRaw(
          [0xE0 | chIdx, 0x00, 0x40],
          `Auto-Solo Pitch Bend Center [Ch ${ch}]`,
          'system',
          ch
        );
      });
    }
  }

  public setBpm(nextBpm: number) {
    const clamped = Math.max(40, Math.min(240, Math.round(Number(nextBpm) || 112)));
    this.bpm = clamped;
    this.notify();
  }

  public setLooping(loop: boolean) {
    this.isLooping = loop;
    this.notify();
  }

  public setTranspose(semitones: number) {
    const clamped = Math.max(-12, Math.min(12, Math.round(Number(semitones) || 0)));
    if (clamped === this.transpose) return;
    if (this.isPlaying && this.activeNotes.size > 0) {
      this.flushActiveNotes(false);
    }
    this.transpose = clamped;
    this.notify();
  }

  public startSolo(preset: AutoSoloPreset, overrideBpm?: number) {
    if (!preset || preset.events.length === 0) return;

    this.flushActiveNotes(true);
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    // Always lock default TRP = 0 on start so pitch & quarter-tone scale never shift unexpectedly
    this.transpose = 0;

    const ch = this.clampChannel(preset.channel || DEFAULT_SOLO_CHANNEL);
    this.activePreset = { ...preset, channel: ch };

    // Keep strictly Note On, Note Off, and Pitch Bend events only (never CC/PC/SysEx)
    this.sortedEvents = preset.events
      .filter(
        (ev) =>
          ev.type === 'note_on' ||
          ev.type === 'note_off' ||
          ev.type === 'pitch_bend'
      )
      .sort((a, b) => {
        if (a.beatOffset !== b.beatOffset) return a.beatOffset - b.beatOffset;
        // Monophonic Legato: Note Off strictly before Note On at identical beatOffset
        if (a.type === 'note_off' && b.type === 'note_on') return -1;
        if (a.type === 'note_on' && b.type === 'note_off') return 1;
        return 0;
      });

    this.bpm = Math.max(
      40,
      Math.min(240, Math.round(overrideBpm ?? preset.bpm ?? this.bpm ?? 112))
    );
    const maxEventBeat = this.sortedEvents.reduce((m, ev) => Math.max(m, ev.beatOffset), 0);
    this.lengthBeats = Math.max(0.5, preset.lengthBeats || maxEventBeat || 4);
    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastSentBendPerfMs = 0;
    this.lastTickTimeMs = performance.now();
    this.isPlaying = true;

    // Fire beat 0 events immediately with exact performance.now() timing
    this.processBeatWindow(0.0001);

    this.tickTimer = window.setInterval(() => {
      this.tick();
    }, 10);

    this.notify();
  }

  public stopSolo() {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.isPlaying = false;
    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastSentBendPerfMs = 0;
    this.transpose = 0; // Always return to TRP = 0

    // Cleanly release all held notes with Note Off (0x80) & center Pitch Bend (0xE0) only
    this.flushActiveNotes(true);

    this.activePreset = null;
    this.notify();
  }

  /**
   * Sends a single Note Off (0x80) + Note On (0x90) atomically in ONE sendRaw packet
   * for seamless Zero-Glitch Monophonic Legato without gaps or note dropouts.
   */
  private sendLegatoTransition(
    ch: number,
    prevNotesToClose: number[],
    nextNote: number,
    velocity: number
  ) {
    const chIdx = ch - 1;
    const packet: number[] = [];

    for (const prevNote of prevNotesToClose) {
      const clampedPrev = this.clampNote(prevNote);
      this.activeNotes.delete(`${ch}:${clampedPrev}`);
      packet.push(0x80 | chIdx, clampedPrev, 0);
    }

    const clampedNext = this.clampNote(nextNote);
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    this.activeNotes.set(`${ch}:${clampedNext}`, { channel: ch, note: clampedNext });
    packet.push(0x90 | chIdx, clampedNext, vel);

    const desc =
      prevNotesToClose.length > 0
        ? `Auto-Solo Legato: Off(${prevNotesToClose.join(',')})→On(${clampedNext}) Vel ${vel} [Ch ${ch}]`
        : `Auto-Solo Note On: ${clampedNext} Vel ${vel} [Ch ${ch}]`;

    midiEngine.sendRaw(packet, desc, 'note_on', ch);
  }

  private dispatchSoloEvent(ev: SoloMidiEvent, queuedNoteOffs: number[] = []) {
    if (!this.activePreset) return;
    const ch = this.clampChannel(this.activePreset.channel || DEFAULT_SOLO_CHANNEL);
    const chIdx = ch - 1;

    if (ev.type === 'note_on' && typeof ev.note === 'number') {
      const nextNote = this.clampNote(ev.note + this.transpose);
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 108)));

      // Collect both explicit queued Note Offs from this tick AND any currently open active note(s)
      const prevToClose = new Set<number>(queuedNoteOffs);
      this.activeNotes.forEach((entry) => {
        if (entry.channel === ch) {
          prevToClose.add(entry.note);
        }
      });

      this.sendLegatoTransition(ch, Array.from(prevToClose), nextNote, vel);
    } else if (ev.type === 'note_off' && typeof ev.note === 'number') {
      const note = this.clampNote(ev.note + this.transpose);
      const key = `${ch}:${note}`;
      this.activeNotes.delete(key);
      midiEngine.sendRaw(
        [0x80 | chIdx, note, 0],
        `Auto-Solo Note Off: ${note} [Ch ${ch}]`,
        'note_off',
        ch
      );
    } else if (ev.type === 'pitch_bend' && typeof ev.value === 'number') {
      const raw14 = Math.max(0, Math.min(16383, Math.round(ev.value)));
      const now = performance.now();
      // Throttle Pitch Bend to 1 message per 25ms (always allow center reset 8192)
      if (raw14 !== 8192 && now - this.lastSentBendPerfMs < PITCH_BEND_THROTTLE_MS) {
        return;
      }
      this.lastSentBendPerfMs = now;
      const lsb = raw14 & 0x7F;
      const msb = (raw14 >> 7) & 0x7F;
      midiEngine.sendRaw(
        [0xE0 | chIdx, lsb, msb],
        `Auto-Solo Pitch Bend: ${raw14} [Ch ${ch}]`,
        'system',
        ch
      );
    }
  }

  private processBeatWindow(targetBeat: number) {
    if (!this.activePreset) return;
    const ch = this.clampChannel(this.activePreset.channel || DEFAULT_SOLO_CHANNEL);
    const chIdx = ch - 1;
    const pendingOffNotes: number[] = [];

    while (
      this.nextEventIndex < this.sortedEvents.length &&
      this.sortedEvents[this.nextEventIndex].beatOffset <= targetBeat
    ) {
      const ev = this.sortedEvents[this.nextEventIndex];
      this.nextEventIndex++;

      if (ev.type === 'note_off' && typeof ev.note === 'number') {
        pendingOffNotes.push(this.clampNote(ev.note + this.transpose));
        continue;
      }

      if (ev.type === 'note_on' && typeof ev.note === 'number') {
        // Atomically flush any pending Note Off(s) + this Note On in ONE single sendRaw packet
        this.dispatchSoloEvent(ev, pendingOffNotes);
        pendingOffNotes.length = 0;
        continue;
      }

      // If Pitch Bend occurs after pending Note Offs, flush Note Offs first
      if (pendingOffNotes.length > 0) {
        for (const offNote of pendingOffNotes) {
          this.activeNotes.delete(`${ch}:${offNote}`);
          midiEngine.sendRaw(
            [0x80 | chIdx, offNote, 0],
            `Auto-Solo Note Off: ${offNote} [Ch ${ch}]`,
            'note_off',
            ch
          );
        }
        pendingOffNotes.length = 0;
      }

      this.dispatchSoloEvent(ev);
    }

    // Flush any remaining Note Offs (e.g. rest before next phrase or end of loop)
    if (pendingOffNotes.length > 0) {
      for (const offNote of pendingOffNotes) {
        this.activeNotes.delete(`${ch}:${offNote}`);
        midiEngine.sendRaw(
          [0x80 | chIdx, offNote, 0],
          `Auto-Solo Note Off: ${offNote} [Ch ${ch}]`,
          'note_off',
          ch
        );
      }
    }
  }

  private tick() {
    if (!this.isPlaying || !this.activePreset) return;

    const now = performance.now();
    const dtMs = Math.max(0, now - this.lastTickTimeMs);
    this.lastTickTimeMs = now;

    const dtBeats = (dtMs / 1000) * (this.bpm / 60);
    this.currentBeat += dtBeats;

    if (this.currentBeat >= this.lengthBeats) {
      this.processBeatWindow(this.lengthBeats + 0.05);

      if (this.isLooping) {
        const ch = this.clampChannel(this.activePreset.channel || DEFAULT_SOLO_CHANNEL);
        const nextWrappedBeat = this.currentBeat % this.lengthBeats;
        this.currentBeat = nextWrappedBeat;
        this.nextEventIndex = 0;

        // If the loop wraps directly into a beat-0 note, let processBeatWindow bundle active Note Off + new Note On atomically
        const startsAtZero =
          this.sortedEvents.length > 0 &&
          this.sortedEvents[0].beatOffset <= nextWrappedBeat + 0.0001;
        if (!startsAtZero) {
          this.flushActiveNotes(false);
        }

        const hasPitchBends = this.sortedEvents.some((e) => e.type === 'pitch_bend');
        if (!hasPitchBends) {
          midiEngine.sendRaw(
            [0xE0 | (ch - 1), 0x00, 0x40],
            `Auto-Solo Pitch Bend Center [Ch ${ch}]`,
            'system',
            ch
          );
        }

        this.processBeatWindow(nextWrappedBeat + 0.0001);
        this.notify();
        return;
      } else {
        this.stopSolo();
        return;
      }
    }

    this.processBeatWindow(this.currentBeat);
    this.notify();
  }

  // =========================================================================
  // LIVE MIDI INPUT RECORDING (Web MIDI + Native USB MIDI __onNativeMidiIn)
  // Captures ONLY Note On (0x90), Note Off (0x80), and Pitch Bend (0xE0)
  // across Omni Ch 1..16. Strictly ignores SysEx, RPN/NRPN, CCs, and Program Change.
  // Throttles Pitch Bend to >= 25ms intervals.
  // =========================================================================
  private handleIncomingRawBytes = (bytes: number[], channel: number) => {
    if (!this.isRecording || !bytes || bytes.length === 0) return;
    if (channel < 1 || channel > 16) return;

    const status = bytes[0];
    const cmd = status & 0xF0;
    const d1 = bytes[1] ?? 0;
    const d2 = bytes[2] ?? 0;

    const isNoteOn = cmd === 0x90 && d2 > 0;
    const isNoteOff = cmd === 0x80 || (cmd === 0x90 && d2 === 0);
    const isPitchBend = cmd === 0xE0;

    // Strictly reject all CCs (CC#1, CC#121, RPN/NRPN, Bank), Program Change, Channel Pressure, and SysEx
    if (!isNoteOn && !isNoteOff && !isPitchBend) return;

    const now = performance.now();
    if (this.recordStartMs === null) {
      if (!isNoteOn && !isPitchBend) return;
      this.recordStartMs = now;
    }

    const elapsedSec = Math.max(0, (now - this.recordStartMs) / 1000);
    const beatOffset = Number((elapsedSec * (this.recordBpm / 60)).toFixed(4));

    if (isNoteOn) {
      const note = d1 & 0x7F;
      this.recordedHeldNotes.add(note);
      this.recordedNoteCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'note_on',
        note,
        velocity: Math.max(1, Math.min(127, d2)),
      });
    } else if (isNoteOff) {
      const note = d1 & 0x7F;
      this.recordedHeldNotes.delete(note);
      this.recordedEvents.push({
        beatOffset,
        type: 'note_off',
        note,
      });
    } else if (isPitchBend) {
      const val14 = ((d2 & 0x7F) << 7) | (d1 & 0x7F);
      // Throttle Pitch Bend recording to 1 message per 25ms (always allow center 8192)
      if (val14 !== 8192 && now - this.lastRecordedBendPerfMs < PITCH_BEND_THROTTLE_MS) {
        return;
      }
      this.lastRecordedBendPerfMs = now;
      this.recordedBendCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'pitch_bend',
        value: val14,
      });
    }

    this.notify();
  };

  private detachRecordingListener() {
    if (this.unsubRawMidiIn) {
      this.unsubRawMidiIn();
      this.unsubRawMidiIn = null;
    }
  }

  public async startRecording(bpm?: number): Promise<void> {
    if (this.isPlaying) {
      this.stopSolo();
    }

    this.detachRecordingListener();
    this.isRecording = true;
    this.recordBpm = Math.max(40, Math.min(240, Math.round(bpm ?? this.bpm ?? 112)));
    this.recordStartMs = null;
    this.lastRecordedBendPerfMs = 0;
    this.recordedEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;
    this.recordedBendCount = 0;

    midiEngine.refreshNativeMidiIn();
    if (!midiEngine.getInputs().length && typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator) {
      try {
        await midiEngine.initialize();
      } catch (_) {}
    }

    this.unsubRawMidiIn = midiEngine.subscribeRawMidiIn((bytes, channel) => {
      this.handleIncomingRawBytes(bytes, channel);
    });

    this.notify();
  }

  public stopRecording(customName?: string): AutoSoloPreset | null {
    this.isRecording = false;
    this.detachRecordingListener();

    if (this.recordedEvents.length === 0) {
      this.notify();
      return null;
    }

    const now = performance.now();
    const endBeat =
      this.recordStartMs !== null
        ? Number((((now - this.recordStartMs) / 1000) * (this.recordBpm / 60)).toFixed(4))
        : this.recordedEvents[this.recordedEvents.length - 1].beatOffset + 0.5;

    this.recordedHeldNotes.forEach((note) => {
      this.recordedEvents.push({
        beatOffset: endBeat,
        type: 'note_off',
        note,
      });
    });
    this.recordedHeldNotes.clear();

    const monoEvents = enforceMonophonicLead(this.recordedEvents);
    if (monoEvents.length === 0) {
      this.recordedEvents = [];
      this.recordedNoteCount = 0;
      this.recordedBendCount = 0;
      this.recordStartMs = null;
      this.notify();
      return null;
    }

    const firstBeat = monoEvents[0].beatOffset;
    if (firstBeat > 0.05) {
      for (const ev of monoEvents) {
        ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
      }
    }

    const lastEventBeat = monoEvents[monoEvents.length - 1].beatOffset;
    const maxBeat = Math.max(1, lastEventBeat);
    const roundedLength = Math.max(1, Math.ceil(maxBeat * 4) / 4);

    const preset: AutoSoloPreset = {
      id: `solo_rec_${Date.now()}`,
      name: customName || 'سولو مسجل',
      category: 'recorded',
      channel: DEFAULT_SOLO_CHANNEL, // Always Ch 6 (Global), zero Program Change
      bpm: this.recordBpm,
      lengthBeats: roundedLength,
      color: 'crimson',
      events: monoEvents,
    };

    this.recordedEvents = [];
    this.recordedNoteCount = 0;
    this.recordedBendCount = 0;
    this.recordStartMs = null;
    this.notify();
    return preset;
  }
}

export const autoSoloEngine = new AutoSoloEngine();
