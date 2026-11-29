import { AutoSoloPreset, SoloMidiEvent } from '../types';
import { midiEngine } from './midiEngine';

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

class AutoSoloEngine {
  private isPlaying = false;
  private activePreset: AutoSoloPreset | null = null;
  private sortedEvents: SoloMidiEvent[] = [];
  private nextEventIndex = 0;

  private bpm = 112;
  private transpose = 0;
  private isLooping = true;
  private currentBeat = 0;
  private lengthBeats = 4;
  private lastTickTimeMs = 0;
  private tickTimer: number | null = null;

  // Tracks active sounding notes so Note Off + All Notes Off always prevents stuck notes
  private activeNotes = new Map<string, { channel: number; note: number }>();

  // Recording state
  private isRecording = false;
  private recordBpm = 112;
  private recordStartMs: number | null = null;
  private recordedEvents: SoloMidiEvent[] = [];
  private recordedHeldNotes = new Set<number>();
  private recordedNoteCount = 0;
  private recordedBendCount = 0;
  private midiAccessRef: MIDIAccess | null = null;
  private attachedInputs: MIDIInput[] = [];
  private unsubFallbackNotes: (() => void) | null = null;

  private listeners = new Set<StateListener>();

  public getState(): AutoSoloPlaybackState {
    return {
      isPlaying: this.isPlaying,
      activePresetId: this.activePreset?.id ?? null,
      activePresetName: this.activePreset?.name ?? '',
      activeChannel: this.activePreset ? this.clampChannel(this.activePreset.channel) : 1,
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
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(16, Math.round(n)));
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  private flushActiveNotes(sendAllNotesOff: boolean, resetControllers: boolean) {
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

    if (sendAllNotesOff) {
      channelsToClean.forEach((ch) => {
        const chIdx = ch - 1;
        midiEngine.sendRaw(
          [0xB0 | chIdx, 123, 0],
          `Auto-Solo All Notes Off (CC#123) [Ch ${ch}]`,
          'cc',
          ch
        );
        if (resetControllers) {
          midiEngine.sendRaw(
            [0xE0 | chIdx, 0x00, 0x40],
            `Auto-Solo Pitch Bend Center [Ch ${ch}]`,
            'system',
            ch
          );
          midiEngine.sendRaw(
            [0xB0 | chIdx, 1, 0],
            `Auto-Solo Modulation Reset (CC#1=0) [Ch ${ch}]`,
            'cc',
            ch
          );
        }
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
    // Silence any sounding notes at the previous pitch so nothing sticks
    if (this.isPlaying && this.activeNotes.size > 0) {
      this.flushActiveNotes(false, false);
    }
    this.transpose = clamped;
    this.notify();
  }

  public startSolo(preset: AutoSoloPreset, overrideBpm?: number) {
    if (!preset || preset.events.length === 0) return;

    // Cleanly stop any previous solo without hanging notes
    this.flushActiveNotes(false, true);
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    const ch = this.clampChannel(preset.channel);
    this.activePreset = { ...preset, channel: ch };
    this.sortedEvents = [...preset.events].sort((a, b) => a.beatOffset - b.beatOffset);
    this.bpm = Math.max(
      40,
      Math.min(240, Math.round(overrideBpm ?? preset.bpm ?? this.bpm ?? 112))
    );
    const maxEventBeat = this.sortedEvents.reduce((m, ev) => Math.max(m, ev.beatOffset), 0);
    this.lengthBeats = Math.max(0.5, preset.lengthBeats || maxEventBeat || 4);
    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastTickTimeMs = performance.now();
    this.isPlaying = true;

    // Only center pitch bend on start if the preset does not already provide its own initial pitch bend
    const hasInitialBend = this.sortedEvents.some((e) => e.type === 'pitch_bend' && e.beatOffset <= 0.05);
    const chIdx = ch - 1;
    if (!hasInitialBend) {
      midiEngine.sendRaw(
        [0xE0 | chIdx, 0x00, 0x40],
        `Auto-Solo Start: ${preset.name} [Ch ${ch}]`,
        'system',
        ch
      );
    }

    // Fire beat 0 events immediately for zero-latency hardware response
    this.processBeatWindow(0.0001);

    this.tickTimer = window.setInterval(() => {
      this.tick();
    }, 15);

    this.notify();
  }

  public stopSolo() {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    const wasPlaying = this.isPlaying;
    this.isPlaying = false;
    this.currentBeat = 0;
    this.nextEventIndex = 0;

    // Always send Note Off + All Notes Off CC#123 on active solo channel
    this.flushActiveNotes(true, true);

    if (!wasPlaying && !this.activePreset) {
      // Fallback: ensure Ch 1 gets All Notes Off even if pressed while idle
      midiEngine.sendRaw([0xB0, 123, 0], 'Auto-Solo All Notes Off (CC#123) [Ch 1]', 'cc', 1);
    }

    this.activePreset = null;
    this.notify();
  }

  private dispatchSoloEvent(ev: SoloMidiEvent) {
    if (!this.activePreset) return;
    const ch = this.clampChannel(this.activePreset.channel);
    const chIdx = ch - 1;

    if (ev.type === 'note_on' && typeof ev.note === 'number') {
      const note = this.clampNote(ev.note + this.transpose);
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 108)));
      const key = `${ch}:${note}`;
      // Retrigger cleanly if already sounding
      if (this.activeNotes.has(key)) {
        midiEngine.sendRaw(
          [0x80 | chIdx, note, 0],
          `Auto-Solo Retrigger Off: ${note} [Ch ${ch}]`,
          'note_off',
          ch
        );
      }
      this.activeNotes.set(key, { channel: ch, note });
      midiEngine.sendRaw(
        [0x90 | chIdx, note, vel],
        `Auto-Solo Note On: ${note} Vel ${vel} [Ch ${ch}]`,
        'note_on',
        ch
      );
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
      const lsb = raw14 & 0x7F;
      const msb = (raw14 >> 7) & 0x7F;
      midiEngine.sendRaw(
        [0xE0 | chIdx, lsb, msb],
        `Auto-Solo Pitch Bend: ${raw14} [Ch ${ch}]`,
        'system',
        ch
      );
    } else if (ev.type === 'modulation' && typeof ev.value === 'number') {
      const mod = Math.max(0, Math.min(127, Math.round(ev.value)));
      midiEngine.sendRaw(
        [0xB0 | chIdx, 1, mod],
        `Auto-Solo Mod CC#1=${mod} [Ch ${ch}]`,
        'cc',
        ch
      );
    }
  }

  private processBeatWindow(targetBeat: number) {
    while (
      this.nextEventIndex < this.sortedEvents.length &&
      this.sortedEvents[this.nextEventIndex].beatOffset <= targetBeat
    ) {
      this.dispatchSoloEvent(this.sortedEvents[this.nextEventIndex]);
      this.nextEventIndex++;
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
      // Flush remaining events up to lengthBeats
      this.processBeatWindow(this.lengthBeats + 0.05);

      if (this.isLooping) {
        // Clean wrap: turn off any hanging notes while preserving expressive Pitch Bend flow
        this.flushActiveNotes(false, false);
        const hasPitchBends = this.sortedEvents.some((e) => e.type === 'pitch_bend');
        if (!hasPitchBends) {
          const ch = this.clampChannel(this.activePreset.channel);
          midiEngine.sendRaw([0xE0 | (ch - 1), 0x00, 0x40], `Auto-Solo Loop Reset [Ch ${ch}]`, 'system', ch);
        }

        this.currentBeat = this.currentBeat % this.lengthBeats;
        this.nextEventIndex = 0;
        this.processBeatWindow(this.currentBeat + 0.0001);
        this.notify();
        return;
      } else {
        // One-Shot finished cleanly
        this.stopSolo();
        return;
      }
    }

    this.processBeatWindow(this.currentBeat);
    this.notify();
  }

  // =========================================================================
  // LIVE MIDI INPUT RECORDING (Non-destructive Web MIDI listener)
  // Captures Note On (0x90), Note Off (0x80), Pitch Bend (0xE0), Mod (CC#1)
  // =========================================================================
  private handleRawMidiMessage = (e: MIDIMessageEvent) => {
    if (!this.isRecording || !e.data || e.data.length === 0) return;

    const status = e.data[0];
    const cmd = status & 0xF0;
    const d1 = e.data[1] ?? 0;
    const d2 = e.data[2] ?? 0;

    const isNoteOn = cmd === 0x90 && d2 > 0;
    const isNoteOff = cmd === 0x80 || (cmd === 0x90 && d2 === 0);
    const isPitchBend = cmd === 0xE0;
    const isModulation = cmd === 0xB0 && d1 === 1;

    if (!isNoteOn && !isNoteOff && !isPitchBend && !isModulation) return;

    const now = performance.now();
    if (this.recordStartMs === null) {
      // Wait for first musical event (avoid recording initial dead silence)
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
      this.recordedBendCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'pitch_bend',
        value: val14,
      });
    } else if (isModulation) {
      this.recordedEvents.push({
        beatOffset,
        type: 'modulation',
        value: d2 & 0x7F,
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

  public async startRecording(bpm?: number): Promise<void> {
    if (this.isPlaying) {
      this.stopSolo();
    }

    this.isRecording = true;
    this.recordBpm = Math.max(40, Math.min(240, Math.round(bpm ?? this.bpm ?? 112)));
    this.recordStartMs = null;
    this.recordedEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;
    this.recordedBendCount = 0;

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

    // Fallback note subscription ONLY when no WebMIDI hardware input port is attached
    if (attachedCount === 0) {
      this.unsubFallbackNotes = midiEngine.subscribeNotes((note, velocity, isNoteOn) => {
        if (!this.isRecording) return;
        const now = performance.now();
        if (this.recordStartMs === null) {
          if (!isNoteOn) return;
          this.recordStartMs = now;
        }
        const elapsedSec = Math.max(0, (now - this.recordStartMs) / 1000);
        const beatOffset = Number((elapsedSec * (this.recordBpm / 60)).toFixed(4));
        if (isNoteOn) {
          this.recordedHeldNotes.add(note);
          this.recordedNoteCount++;
          this.recordedEvents.push({ beatOffset, type: 'note_on', note, velocity });
        } else {
          this.recordedHeldNotes.delete(note);
          this.recordedEvents.push({ beatOffset, type: 'note_off', note });
        }
        this.notify();
      });
    }

    this.notify();
  }

  public stopRecording(customName?: string): AutoSoloPreset | null {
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

    if (this.recordedEvents.length === 0) {
      this.notify();
      return null;
    }

    const now = performance.now();
    const endBeat = this.recordStartMs !== null
      ? Number((((now - this.recordStartMs) / 1000) * (this.recordBpm / 60)).toFixed(4))
      : this.recordedEvents[this.recordedEvents.length - 1].beatOffset + 0.5;

    // Close any dangling held notes cleanly so nothing hangs on playback
    this.recordedHeldNotes.forEach((note) => {
      this.recordedEvents.push({
        beatOffset: endBeat,
        type: 'note_off',
        note,
      });
    });
    this.recordedHeldNotes.clear();

    const sorted = [...this.recordedEvents].sort((a, b) => a.beatOffset - b.beatOffset);
    const maxBeat = Math.max(endBeat, sorted[sorted.length - 1].beatOffset);
    const roundedLength = Math.max(1, Math.ceil(maxBeat * 4) / 4);

    const preset: AutoSoloPreset = {
      id: `solo_rec_${Date.now()}`,
      name: customName || 'سولو مسجل',
      category: 'recorded',
      channel: 1, // Default to Ch 1 — never interferes with Ch 16 Arranger
      bpm: this.recordBpm,
      lengthBeats: roundedLength,
      color: 'crimson',
      events: sorted,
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
