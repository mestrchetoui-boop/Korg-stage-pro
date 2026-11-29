import { midiEngine } from './midiEngine';
import { midiNoteToName } from './midiFileParser';

export const DEFAULT_BASS_CHANNEL = 5;
export const SAFE_BASS_CHANNELS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;

export function clampSafeBassChannel(ch: unknown): number {
  const n = Number(ch);
  if (!Number.isFinite(n)) return DEFAULT_BASS_CHANNEL;
  return Math.max(5, Math.min(15, Math.round(n)));
}

export type BassLoopPhase = 'idle' | 'recording' | 'playing';
export type FollowKeyRange = 'left_hand' | 'all_keys';

export interface RecordedBassEvent {
  timeMs: number;
  type: 'note_on' | 'note_off';
  midi: number;
  velocity?: number;
}

export interface RecordedBassLoop {
  id: string;
  channel: number;
  referenceRootMidi: number;
  referenceRootName: string;
  durationMs: number;
  baseBpm: number;
  noteCount: number;
  events: RecordedBassEvent[];
  recordedAt: number;
}

export interface AutoBassState {
  phase: BassLoopPhase;
  isPlaying: boolean;
  isRecording: boolean;
  hasLoop: boolean;
  channel: number;
  bpm: number;
  baseBpm: number;
  beatNumber: 1 | 2 | 3 | 4;
  progressPct: number;
  recordedNoteCount: number;
  loopDurationMs: number;
  loopNoteCount: number;
  referenceRootMidi: number | null;
  referenceRootName: string;
  activeRootName: string;
  transposeSemitones: number;
  followMeEnabled: boolean;
  followRange: FollowKeyRange;
}

type BassListener = (state: AutoBassState) => void;

const LOOP_STORAGE_KEY = 'korg_auto_bass_live_loop_v3';
const CHANNEL_STORAGE_KEY = 'korg_auto_bass_channel_v2';
const FOLLOW_STORAGE_KEY = 'korg_auto_bass_follow_me_v3';
const FOLLOW_RANGE_STORAGE_KEY = 'korg_auto_bass_follow_range_v3';

class AutoBassEngine {
  private phase: BassLoopPhase = 'idle';
  private channel: number = DEFAULT_BASS_CHANNEL;
  private bpm: number = 115;
  private savedLoop: RecordedBassLoop | null = null;
  private transposeSemitones: number = 0;
  private followMeEnabled: boolean = true;
  private followRange: FollowKeyRange = 'left_hand';

  // Playback cursor & scheduler
  private loopCursorMs: number = 0;
  private nextEventIndex: number = 0;
  private lastTickPerfMs: number = 0;
  private tickTimer: number | null = null;
  private activeHeldNotes: Map<string, { channel: number; note: number }> = new Map();

  // Live MIDI Recording
  private recordFirstNotePerfMs: number | null = null;
  private recordRefRootMidi: number | null = null;
  private recordedRawEvents: RecordedBassEvent[] = [];
  private recordedHeldNotes: Set<number> = new Set();
  private recordedNoteCount: number = 0;

  // Shared Web MIDI Input management (Recording + Follow-Me)
  private midiAccessRef: MIDIAccess | null = null;
  private attachedInputs: MIDIInput[] = [];
  private unsubFallbackNotes: (() => void) | null = null;
  private lastFollowEventPerfMs: number = 0;
  private lastFollowMidiNote: number = -1;

  private listeners: Set<BassListener> = new Set();

  constructor() {
    try {
      const savedCh = Number(localStorage.getItem(CHANNEL_STORAGE_KEY));
      this.channel = clampSafeBassChannel(savedCh || DEFAULT_BASS_CHANNEL);
    } catch {
      this.channel = DEFAULT_BASS_CHANNEL;
    }

    try {
      const savedFollow = localStorage.getItem(FOLLOW_STORAGE_KEY);
      if (savedFollow !== null) this.followMeEnabled = savedFollow === 'true';
    } catch {}

    try {
      const savedRange = localStorage.getItem(FOLLOW_RANGE_STORAGE_KEY);
      if (savedRange === 'all_keys' || savedRange === 'left_hand') {
        this.followRange = savedRange;
      }
    } catch {}

    try {
      const rawLoop = localStorage.getItem(LOOP_STORAGE_KEY);
      if (rawLoop) {
        const parsed = JSON.parse(rawLoop) as RecordedBassLoop;
        if (parsed && Array.isArray(parsed.events) && parsed.events.length > 0) {
          this.savedLoop = {
            ...parsed,
            channel: clampSafeBassChannel(this.channel),
            baseBpm: Math.max(40, Math.min(240, Number(parsed.baseBpm) || 115)),
            durationMs: Math.max(250, Number(parsed.durationMs) || 1000),
          };
          this.bpm = this.savedLoop.baseBpm;
        }
      }
    } catch {}
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  private persistLoop(loop: RecordedBassLoop | null) {
    try {
      if (loop) {
        localStorage.setItem(LOOP_STORAGE_KEY, JSON.stringify(loop));
      } else {
        localStorage.removeItem(LOOP_STORAGE_KEY);
      }
    } catch {}
  }

  public getState(): AutoBassState {
    const loop = this.savedLoop;
    const duration = loop ? loop.durationMs : 0;
    const pct =
      this.phase === 'playing' && duration > 0
        ? Math.min(100, Math.round((this.loopCursorMs / duration) * 100))
        : 0;
    const beatNumber: 1 | 2 | 3 | 4 =
      this.phase === 'playing' && duration > 0
        ? ((Math.floor((this.loopCursorMs / duration) * 4) % 4) + 1 as 1 | 2 | 3 | 4)
        : 1;

    const refMidi = loop ? loop.referenceRootMidi : this.recordRefRootMidi;
    const refName = refMidi !== null ? midiNoteToName(refMidi) : '—';
    const activeName =
      refMidi !== null ? midiNoteToName(this.clampNote(refMidi + this.transposeSemitones)) : '—';

    return {
      phase: this.phase,
      isPlaying: this.phase === 'playing',
      isRecording: this.phase === 'recording',
      hasLoop: Boolean(loop && loop.events.length > 0),
      channel: this.channel,
      bpm: this.bpm,
      baseBpm: loop?.baseBpm ?? this.bpm,
      beatNumber,
      progressPct: pct,
      recordedNoteCount: this.recordedNoteCount,
      loopDurationMs: duration,
      loopNoteCount: loop?.noteCount ?? 0,
      referenceRootMidi: refMidi,
      referenceRootName: refName,
      activeRootName: activeName,
      transposeSemitones: this.transposeSemitones,
      followMeEnabled: this.followMeEnabled,
      followRange: this.followRange,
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

  public setChannel(nextCh: number) {
    const safeCh = clampSafeBassChannel(nextCh);
    if (safeCh === this.channel) return;
    if (this.phase === 'playing') {
      this.flushActiveNotes(true, this.channel);
    }
    this.channel = safeCh;
    try {
      localStorage.setItem(CHANNEL_STORAGE_KEY, String(safeCh));
    } catch {}
    if (this.savedLoop) {
      this.savedLoop = { ...this.savedLoop, channel: safeCh };
      this.persistLoop(this.savedLoop);
    }
    this.notify();
  }

  public setBpm(nextBpm: number) {
    this.bpm = Math.max(40, Math.min(240, Math.round(Number(nextBpm) || 115)));
    this.notify();
  }

  public setFollowMeEnabled(enabled: boolean) {
    this.followMeEnabled = enabled;
    try {
      localStorage.setItem(FOLLOW_STORAGE_KEY, String(enabled));
    } catch {}
    if (!enabled && this.phase === 'playing') {
      // Optionally keep listener idle; keep existing transpose unless user resets
      this.detachMidiInputListeners();
    } else if (enabled && this.phase === 'playing') {
      void this.ensureMidiInputListeners();
    }
    this.notify();
  }

  public setFollowRange(range: FollowKeyRange) {
    this.followRange = range;
    try {
      localStorage.setItem(FOLLOW_RANGE_STORAGE_KEY, range);
    } catch {}
    this.notify();
  }

  public resetTranspose() {
    if (this.transposeSemitones === 0) return;
    if (this.phase === 'playing' && this.activeHeldNotes.size > 0) {
      this.flushActiveNotes(false, this.channel);
    }
    this.transposeSemitones = 0;
    this.notify();
  }

  private flushActiveNotes(sendAllNotesOff: boolean, explicitChannel?: number) {
    const channelsToClean = new Set<number>([clampSafeBassChannel(explicitChannel ?? this.channel)]);
    this.activeHeldNotes.forEach(({ channel, note }) => {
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
    this.activeHeldNotes.clear();

    if (sendAllNotesOff) {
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

  // =========================================================================
  // ONE-TAP 3-PHASE CYCLE:
  //   1st Tap (idle)      -> Start Live Recording (captures left-hand Note On/Off only)
  //   2nd Tap (recording) -> Save & Immediately Loop Exact Groove on Ch 5
  //   3rd Tap (playing)   -> Clear Old Loop & Immediately Start Recording New Groove
  // =========================================================================
  public async handleOneTapCycle(): Promise<'recording_started' | 'loop_started' | 'empty_recording'> {
    if (this.phase === 'recording') {
      const captured = this.finishRecordingToLoop();
      if (!captured) {
        return 'empty_recording';
      }
      this.startLoopPlayback();
      return 'loop_started';
    }

    // Either idle or playing -> clear old loop and immediately start fresh recording
    await this.startRecordingFresh();
    return 'recording_started';
  }

  public async startRecordingFresh(): Promise<void> {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.phase === 'playing') {
      this.flushActiveNotes(true, this.channel);
    }

    this.savedLoop = null;
    this.persistLoop(null);
    this.transposeSemitones = 0;

    this.phase = 'recording';
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;
    this.recordedRawEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;

    await this.ensureMidiInputListeners();
    this.notify();
  }

  private finishRecordingToLoop(): RecordedBassLoop | null {
    if (this.recordedRawEvents.length === 0 || this.recordRefRootMidi === null || this.recordFirstNotePerfMs === null) {
      this.phase = 'idle';
      this.detachMidiInputListeners();
      this.recordedRawEvents = [];
      this.recordedHeldNotes.clear();
      this.recordedNoteCount = 0;
      this.recordFirstNotePerfMs = null;
      this.recordRefRootMidi = null;
      this.notify();
      return null;
    }

    const now = performance.now();
    const elapsedSinceFirstMs = Math.max(120, now - this.recordFirstNotePerfMs);
    const lastEventMs = this.recordedRawEvents[this.recordedRawEvents.length - 1].timeMs;

    // Close any still-held notes cleanly at loop end
    this.recordedHeldNotes.forEach((midi) => {
      this.recordedRawEvents.push({
        timeMs: elapsedSinceFirstMs,
        type: 'note_off',
        midi,
      });
    });
    this.recordedHeldNotes.clear();

    const sorted = [...this.recordedRawEvents].sort((a, b) => a.timeMs - b.timeMs);

    // Preserve tight rhythmic phrasing; only trim long dead hesitation tail (> 1.2s after last event)
    const tailGap = Math.max(0, elapsedSinceFirstMs - lastEventMs);
    const loopDurationMs = Math.max(
      250,
      Math.round(tailGap > 1200 ? lastEventMs + 120 : elapsedSinceFirstMs)
    );

    const loop: RecordedBassLoop = {
      id: `bass_live_${Date.now()}`,
      channel: clampSafeBassChannel(this.channel),
      referenceRootMidi: this.recordRefRootMidi,
      referenceRootName: midiNoteToName(this.recordRefRootMidi),
      durationMs: loopDurationMs,
      baseBpm: this.bpm,
      noteCount: this.recordedNoteCount,
      events: sorted,
      recordedAt: Date.now(),
    };

    this.savedLoop = loop;
    this.persistLoop(loop);
    this.transposeSemitones = 0;
    this.recordedRawEvents = [];
    this.recordedNoteCount = 0;
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;

    return loop;
  }

  public startLoopPlayback() {
    if (!this.savedLoop || this.savedLoop.events.length === 0) return;

    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.flushActiveNotes(false, this.channel);

    this.phase = 'playing';
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;
    this.lastTickPerfMs = performance.now();

    if (this.followMeEnabled) {
      void this.ensureMidiInputListeners();
    } else {
      this.detachMidiInputListeners();
    }

    // Immediate Beat 1 dispatch (zero-latency start)
    this.processLoopWindow(1);

    this.tickTimer = window.setInterval(() => {
      this.tick();
    }, 10);

    this.notify();
  }

  public syncToBeatOne() {
    if (!this.savedLoop || this.savedLoop.events.length === 0) return;
    if (this.phase !== 'playing') {
      this.startLoopPlayback();
      return;
    }
    this.flushActiveNotes(false, this.channel);
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;
    this.lastTickPerfMs = performance.now();
    this.processLoopWindow(1);
    this.notify();
  }

  public stopBass(explicitChannel?: number) {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.detachMidiInputListeners();

    this.recordedRawEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;

    this.phase = 'idle';
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;

    this.flushActiveNotes(true, clampSafeBassChannel(explicitChannel ?? this.channel));
    this.notify();
  }

  public clearSavedLoop() {
    this.stopBass(this.channel);
    this.savedLoop = null;
    this.transposeSemitones = 0;
    this.persistLoop(null);
    this.notify();
  }

  private dispatchBassEvent(ev: RecordedBassEvent) {
    const safeCh = clampSafeBassChannel(this.channel);
    const chIdx = safeCh - 1;
    const note = this.clampNote(ev.midi + this.transposeSemitones);
    const key = `${safeCh}:${note}`;

    if (ev.type === 'note_on') {
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 108)));
      if (this.activeHeldNotes.has(key)) {
        midiEngine.sendRaw(
          [0x80 | chIdx, note, 0],
          `Auto-Bass Retrigger Off: ${midiNoteToName(note)} [Ch ${safeCh}]`,
          'note_off',
          safeCh
        );
      }
      this.activeHeldNotes.set(key, { channel: safeCh, note });
      midiEngine.sendRaw(
        [0x90 | chIdx, note, vel],
        `Auto-Bass Note On: ${midiNoteToName(note)} Vel ${vel} [Ch ${safeCh}]`,
        'note_on',
        safeCh
      );
    } else {
      this.activeHeldNotes.delete(key);
      midiEngine.sendRaw(
        [0x80 | chIdx, note, 0],
        `Auto-Bass Note Off: ${midiNoteToName(note)} [Ch ${safeCh}]`,
        'note_off',
        safeCh
      );
    }
  }

  private processLoopWindow(targetMs: number) {
    if (!this.savedLoop) return;
    const events = this.savedLoop.events;
    while (this.nextEventIndex < events.length && events[this.nextEventIndex].timeMs <= targetMs) {
      this.dispatchBassEvent(events[this.nextEventIndex]);
      this.nextEventIndex++;
    }
  }

  private tick() {
    if (this.phase !== 'playing' || !this.savedLoop) return;

    const now = performance.now();
    const dtRealMs = Math.max(0, now - this.lastTickPerfMs);
    this.lastTickPerfMs = now;

    const speedRatio = this.bpm / Math.max(40, this.savedLoop.baseBpm || this.bpm);
    this.loopCursorMs += dtRealMs * speedRatio;

    const durationMs = this.savedLoop.durationMs;
    if (this.loopCursorMs >= durationMs) {
      this.processLoopWindow(durationMs + 2);
      // Clean wrap without hung notes
      this.flushActiveNotes(false, this.channel);
      this.loopCursorMs = this.loopCursorMs % durationMs;
      this.nextEventIndex = 0;
      this.processLoopWindow(this.loopCursorMs + 1);
      this.notify();
      return;
    }

    this.processLoopWindow(this.loopCursorMs);
    this.notify();
  }

  // =========================================================================
  // LIVE MIDI INPUT HANDLER (Used for Recording & Follow-Me on Ch 5)
  // Captures ONLY Note On (0x90) / Note Off (0x80). Ignores Pitch Bend & PC.
  // =========================================================================
  private processIncomingNote(midi: number, velocity: number, isNoteOn: boolean, sourceChannel?: number) {
    // Ignore feedback if keyboard echoes back the exact independent Bass channel
    if (sourceChannel !== undefined && sourceChannel === this.channel) {
      return;
    }

    const now = performance.now();

    if (this.phase === 'recording') {
      if (this.recordFirstNotePerfMs === null) {
        if (!isNoteOn) return;
        this.recordFirstNotePerfMs = now;
        this.recordRefRootMidi = midi;
      }

      const timeMs = Math.max(0, Math.round(now - this.recordFirstNotePerfMs));
      if (isNoteOn) {
        this.recordedHeldNotes.add(midi);
        this.recordedNoteCount++;
        this.recordedRawEvents.push({
          timeMs,
          type: 'note_on',
          midi,
          velocity: Math.max(1, Math.min(127, velocity)),
        });
      } else {
        this.recordedHeldNotes.delete(midi);
        this.recordedRawEvents.push({
          timeMs,
          type: 'note_off',
          midi,
        });
      }
      this.notify();
      return;
    }

    // Live Follow-Me: transpose running loop instantaneously when left-hand key is struck
    if (
      this.phase === 'playing' &&
      this.followMeEnabled &&
      this.savedLoop &&
      isNoteOn
    ) {
      if (this.followRange === 'left_hand' && midi > 60) {
        // Ignore right-hand melody notes above Middle C4 when Left-Hand Split is enabled
        return;
      }
      if (midi === this.lastFollowMidiNote && now - this.lastFollowEventPerfMs < 40) {
        return;
      }
      this.lastFollowMidiNote = midi;
      this.lastFollowEventPerfMs = now;

      let delta = midi - this.savedLoop.referenceRootMidi;
      while (delta > 12) delta -= 12;
      while (delta < -12) delta += 12;

      if (delta !== this.transposeSemitones) {
        if (this.activeHeldNotes.size > 0) {
          this.flushActiveNotes(false, this.channel);
        }
        this.transposeSemitones = delta;
        this.notify();
      }
    }
  }

  private handleRawMidiMessage = (e: MIDIMessageEvent) => {
    if (!e.data || e.data.length < 3) return;
    if (this.phase !== 'recording' && !(this.phase === 'playing' && this.followMeEnabled)) {
      return;
    }

    const status = e.data[0];
    const cmd = status & 0xF0;
    const ch = (status & 0x0F) + 1;
    // Strictly Note On (0x90) / Note Off (0x80) only — Pitch Bend & CC ignored
    if (cmd !== 0x90 && cmd !== 0x80) return;

    const d1 = e.data[1] & 0x7F;
    const d2 = e.data[2] & 0x7F;
    const isNoteOn = cmd === 0x90 && d2 > 0;
    this.processIncomingNote(d1, d2, isNoteOn, ch);
  };

  private handleMidiStateChange = () => {
    if (this.phase === 'recording' || (this.phase === 'playing' && this.followMeEnabled)) {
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

    if (this.midiAccessRef) {
      try {
        this.midiAccessRef.removeEventListener('statechange', this.handleMidiStateChange);
      } catch (_) {}
    }

    if (this.unsubFallbackNotes) {
      this.unsubFallbackNotes();
      this.unsubFallbackNotes = null;
    }
  }

  private async ensureMidiInputListeners() {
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

    if (attachedCount === 0 && !this.unsubFallbackNotes) {
      this.unsubFallbackNotes = midiEngine.subscribeNotes((note, velocity, isNoteOn) => {
        this.processIncomingNote(note, velocity, isNoteOn);
      });
    }
  }
}

export const autoBassEngine = new AutoBassEngine();
