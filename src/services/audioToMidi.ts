import { AutoSoloPreset, SoloMidiEvent } from '../types';

/**
 * 2nd-order Butterworth Biquad Filter (in-place on Float32Array).
 * Used sequentially for Pre-Analysis Band-Pass filtering (180 Hz High-Pass -> 1800 Hz Low-Pass).
 */
function applyBiquadFilter(
  samples: Float32Array,
  sampleRate: number,
  type: 'highpass' | 'lowpass',
  cutoffHz: number,
  q = Math.SQRT1_2
): void {
  const safeFs = Math.max(8000, sampleRate);
  const safeFc = Math.max(20, Math.min(safeFs * 0.45, cutoffHz));
  const omega = (2 * Math.PI * safeFc) / safeFs;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;

  if (type === 'highpass') {
    b0 = (1 + cosW) / 2;
    b1 = -(1 + cosW);
    b2 = (1 + cosW) / 2;
  } else {
    b0 = (1 - cosW) / 2;
    b1 = 1 - cosW;
    b2 = (1 - cosW) / 2;
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}

/**
 * Pre-Analysis Band-Pass Filter (180 Hz - 1800 Hz):
 * Isolates the melodic lead instrument while rejecting bass/kick (<180 Hz)
 * and cymbals/upper overtones (>1800 Hz).
 */
function applyPreAnalysisBandPass(samples: Float32Array, sampleRate: number): void {
  applyBiquadFilter(samples, sampleRate, 'highpass', 180, Math.SQRT1_2);
  applyBiquadFilter(samples, sampleRate, 'lowpass', 1800, Math.SQRT1_2);
}

/**
 * YIN Cumulative Mean Normalized Difference pitch detector tuned for 180 Hz - 1800 Hz lead solos.
 * Eliminates octave-jump artifacts and returns accurate fundamental frequency in Hz or null.
 */
function detectPitchHzYin(frame: Float32Array, sampleRate: number, minRms: number): number | null {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) {
    rms += frame[i] * frame[i];
  }
  rms = Math.sqrt(rms / n);
  if (rms < minRms) return null;

  const minLag = Math.max(8, Math.floor(sampleRate / 1800)); // 1800 Hz upper bound
  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 180)); // 180 Hz lower bound
  if (maxLag <= minLag + 2) return null;

  const windowLen = n - maxLag;
  if (windowLen < 64) return null;

  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let runningSum = 0;

  for (let tau = 1; tau <= maxLag; tau++) {
    let diffSum = 0;
    for (let i = 0; i < windowLen; i++) {
      const d = frame[i] - frame[i + tau];
      diffSum += d * d;
    }
    runningSum += diffSum;
    cmnd[tau] = runningSum > 1e-9 ? (diffSum * tau) / runningSum : 1;
  }

  // First local dip below absolute threshold (prevents picking 2x sub-octave period)
  const threshold = 0.18;
  let bestLag = -1;

  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestLag = tau;
      break;
    }
  }

  // Fallback to best global minimum if strongly periodic (< 0.30)
  if (bestLag === -1) {
    let minVal = 0.30;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        bestLag = tau;
      }
    }
  }

  if (bestLag < minLag) return null;

  // Parabolic interpolation around bestLag for sub-sample precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const prev = cmnd[bestLag - 1];
    const curr = cmnd[bestLag];
    const next = cmnd[bestLag + 1];
    const denom = 2 * (2 * curr - prev - next);
    if (Math.abs(denom) > 1e-6) {
      refinedLag += (prev - next) / denom;
    }
  }

  if (refinedLag <= 0) return null;
  const hz = sampleRate / refinedLag;
  if (hz < 180 || hz > 1800) return null;
  return hz;
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Decodes a trimmed phone audio clip [startTime, endTime], applies a 180Hz-1800Hz Band-Pass filter,
 * merges consecutive identical note frames, discards transient noise < 75ms, and emits smooth
 * Monophonic Legato MIDI (previous Note Off at exact timestamp of next Note On) on Ch 6 (Global).
 */
export async function convertAudioClipToMidiSolo(
  blob: Blob,
  name: string,
  startTime: number,
  endTime: number,
  channel: number = 6
): Promise<AutoSoloPreset> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API unavailable');
  }

  const targetChannel = Math.max(1, Math.min(16, Math.round(channel || 6)));
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));

    const sr = audioBuffer.sampleRate;
    const safeStart = Math.max(0, Math.min(audioBuffer.duration - 0.1, startTime));
    const safeEnd = Math.max(safeStart + 0.1, Math.min(audioBuffer.duration, endTime));
    const startSample = Math.floor(safeStart * sr);
    const endSample = Math.floor(safeEnd * sr);
    const totalSamples = Math.max(2048, endSample - startSample);

    // 1. Mix down to mono & apply Pre-Analysis Band-Pass Filter (180Hz - 1800Hz)
    const mono = new Float32Array(totalSamples);
    const chCount = audioBuffer.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const chData = audioBuffer.getChannelData(c);
      for (let i = 0; i < totalSamples; i++) {
        mono[i] += chData[startSample + i] / chCount;
      }
    }
    applyPreAnalysisBandPass(mono, sr);

    const frameSize = Math.max(2048, Math.min(4096, Math.floor(sr * 0.042)));
    const hopSec = 0.015; // 15ms resolution for smooth legato boundaries
    const hopSize = Math.max(256, Math.floor(sr * hopSec));
    const bpm = 120;
    const beatsPerSec = bpm / 60;

    // Compute peak RMS across the band-passed clip for adaptive noise gating
    let clipPeakRms = 0;
    const buf = new Float32Array(frameSize);
    for (let pos = 0; pos + frameSize <= mono.length; pos += hopSize) {
      let sumSq = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = mono[pos + i];
        sumSq += s * s;
      }
      const r = Math.sqrt(sumSq / frameSize);
      if (r > clipPeakRms) clipPeakRms = r;
    }
    const adaptiveMinRms = Math.max(0.008, clipPeakRms * 0.11);

    interface DetectedFrame {
      timeSec: number;
      midi: number | null;
      rms: number;
    }

    const frames: DetectedFrame[] = [];
    let stickyMidi: number | null = null;

    for (let pos = 0; pos + frameSize <= mono.length; pos += hopSize) {
      let rms = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = mono[pos + i];
        buf[i] = s;
        rms += s * s;
      }
      rms = Math.sqrt(rms / frameSize);

      const hz = detectPitchHzYin(buf, sr, adaptiveMinRms);
      if (hz !== null) {
        const mFloat = hzToMidiFloat(hz);
        let mInt = Math.max(53, Math.min(94, Math.round(mFloat)));
        // Pitch hysteresis (±0.62 semitones) so vibrato doesn't chatter between adjacent notes
        if (stickyMidi !== null && Math.abs(mFloat - stickyMidi) < 0.62) {
          mInt = stickyMidi;
        }
        stickyMidi = mInt;
        frames.push({
          timeSec: pos / sr,
          midi: mInt,
          rms,
        });
      } else {
        stickyMidi = null;
        frames.push({
          timeSec: pos / sr,
          midi: null,
          rms,
        });
      }
    }

    // 2. Smooth 1-frame pitch glitches (A - B - A -> A) & fill tiny <=30ms dropouts (A - null - A -> A)
    for (let i = 1; i < frames.length - 1; i++) {
      const prev = frames[i - 1].midi;
      const curr = frames[i].midi;
      const next = frames[i + 1].midi;
      if (prev !== null && prev === next && curr !== prev) {
        frames[i].midi = prev;
      }
    }
    for (let i = 1; i < frames.length - 2; i++) {
      const prev = frames[i - 1].midi;
      if (
        prev !== null &&
        frames[i].midi === null &&
        frames[i + 1].midi === null &&
        frames[i + 2].midi === prev
      ) {
        frames[i].midi = prev;
        frames[i + 1].midi = prev;
      }
    }

    // 3. Merge consecutive frames with the exact same MIDI note into continuous spans
    interface NoteSpan {
      startSec: number;
      endSec: number;
      note: number;
      peakRms: number;
    }

    const rawSpans: NoteSpan[] = [];
    const frameDurSec = hopSize / sr;
    let activeSpan: NoteSpan | null = null;

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (f.midi === null) {
        if (activeSpan) {
          activeSpan.endSec = f.timeSec;
          rawSpans.push(activeSpan);
          activeSpan = null;
        }
        continue;
      }

      if (!activeSpan) {
        activeSpan = {
          startSec: f.timeSec,
          endSec: f.timeSec + frameDurSec,
          note: f.midi,
          peakRms: f.rms,
        };
      } else if (activeSpan.note === f.midi) {
        activeSpan.endSec = f.timeSec + frameDurSec;
        if (f.rms > activeSpan.peakRms) activeSpan.peakRms = f.rms;
      } else {
        activeSpan.endSec = f.timeSec;
        rawSpans.push(activeSpan);
        activeSpan = {
          startSec: f.timeSec,
          endSec: f.timeSec + frameDurSec,
          note: f.midi,
          peakRms: f.rms,
        };
      }
    }

    const clipDurationSec = safeEnd - safeStart;
    if (activeSpan) {
      activeSpan.endSec = Math.min(clipDurationSec, Math.max(activeSpan.startSec + frameDurSec, activeSpan.endSec));
      rawSpans.push(activeSpan);
    }

    // 4. Reject short transient noise notes (< 75ms) & re-merge adjacent identical notes
    const MIN_NOTE_DURATION_SEC = 0.075; // 75ms minimum note length
    const filteredSpans = rawSpans.filter(
      (sp) => sp.endSec - sp.startSec >= MIN_NOTE_DURATION_SEC
    );

    const mergedSpans: NoteSpan[] = [];
    for (const sp of filteredSpans) {
      const prev = mergedSpans[mergedSpans.length - 1];
      // If consecutive surviving spans share the exact same MIDI note within 75ms, merge into one smooth note
      if (prev && prev.note === sp.note && sp.startSec - prev.endSec <= 0.075) {
        prev.endSec = sp.endSec;
        if (sp.peakRms > prev.peakRms) prev.peakRms = sp.peakRms;
      } else {
        mergedSpans.push({ ...sp });
      }
    }

    if (mergedSpans.length === 0) {
      throw new Error('No clear melodic lead notes (>= 75ms) detected in trimmed clip');
    }

    // 5. Monophonic Legato Phrasing:
    // Send Note Off of previous note at the EXACT timestamp of Note On of the next note (zero choppy gaps)
    const LEGATO_BRIDGE_MAX_SEC = 0.14;
    const events: SoloMidiEvent[] = [];

    for (let i = 0; i < mergedSpans.length; i++) {
      const curr = mergedSpans[i];
      const next = mergedSpans[i + 1];

      let endSec = curr.endSec;
      if (next) {
        const gap = next.startSec - curr.endSec;
        if (gap <= LEGATO_BRIDGE_MAX_SEC) {
          // Seamless legato connection: prev Note Off == next Note On
          endSec = next.startSec;
        }
      }

      const startBeat = Number((curr.startSec * beatsPerSec).toFixed(4));
      const endBeat = Number(Math.max(startBeat + 0.02, endSec * beatsPerSec).toFixed(4));
      const normLoudness = clipPeakRms > 0 ? Math.min(1, curr.peakRms / clipPeakRms) : 0.7;
      const vel = Math.max(68, Math.min(122, Math.round(68 + normLoudness * 54)));

      events.push({
        beatOffset: startBeat,
        type: 'note_on',
        note: curr.note,
        velocity: vel,
      });
      events.push({
        beatOffset: endBeat,
        type: 'note_off',
        note: curr.note,
      });
    }

    // Strict chronological order: Note Off BEFORE Note On at identical timestamps
    events.sort((a, b) => {
      if (a.beatOffset !== b.beatOffset) return a.beatOffset - b.beatOffset;
      if (a.type === 'note_off' && b.type === 'note_on') return -1;
      if (a.type === 'note_on' && b.type === 'note_off') return 1;
      return 0;
    });

    const firstBeat = events[0].beatOffset;
    if (firstBeat > 0.05) {
      for (const ev of events) {
        ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
      }
    }

    const maxBeat = events.reduce((m, ev) => Math.max(m, ev.beatOffset), 1);

    return {
      id: `solo_a2m_${Date.now()}`,
      name: `${name.slice(0, 20)} (Legato)`,
      category: 'imported',
      channel: targetChannel, // Defaults to Ch 6 (Global)
      bpm,
      lengthBeats: Math.max(1, Number((Math.ceil(maxBeat * 4) / 4).toFixed(2))),
      color: 'cyan',
      events,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
