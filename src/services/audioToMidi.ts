import { AutoSoloPreset, SoloMidiEvent } from '../types';
import { enforceMonophonicLead } from './midiFileParser';

/**
 * First-order High-Pass Filter (~145 Hz) to reject kick drums, sub-bass,
 * and low accompaniment rumble before lead pitch tracking.
 */
function applyHighPassFilter(samples: Float32Array, sampleRate: number, cutoffHz = 145): void {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / Math.max(8000, sampleRate);
  const alpha = rc / (rc + dt);
  let prevY = 0;
  let prevX = samples.length > 0 ? samples[0] : 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = alpha * (prevY + x - prevX);
    prevX = x;
    prevY = y;
    samples[i] = y;
  }
}

/**
 * Autocorrelation pitch detector for monophonic/lead solo segments.
 * Ignores bass/kick range (<140 Hz) and returns frequency in Hz or null if unpitched/silent.
 */
function detectPitchHz(frame: Float32Array, sampleRate: number): number | null {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) {
    rms += frame[i] * frame[i];
  }
  rms = Math.sqrt(rms / n);
  if (rms < 0.012) return null;

  const minLag = Math.max(16, Math.floor(sampleRate / 1200)); // ~1200 Hz (D6)
  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 140)); // ~140 Hz (C#3) — ignores bass/kick
  if (maxLag <= minLag) return null;

  let zeroLagEnergy = 0;
  for (let i = 0; i < n - maxLag; i++) {
    zeroLagEnergy += frame[i] * frame[i];
  }
  if (zeroLagEnergy < 1e-6) return null;

  const corr = new Float32Array(maxLag + 1);
  let bestLag = -1;
  let bestNorm = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let energyLag = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = frame[i];
      const b = frame[i + lag];
      sum += a * b;
      energyLag += b * b;
    }
    const denom = Math.sqrt(zeroLagEnergy * energyLag) || 1;
    const norm = sum / denom;
    corr[lag] = norm;
    if (norm > bestNorm) {
      bestNorm = norm;
      bestLag = lag;
    }
  }

  if (bestLag < minLag || bestNorm < 0.58) return null;

  // Parabolic interpolation around bestLag for sub-sample precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const prev = corr[bestLag - 1];
    const curr = corr[bestLag];
    const next = corr[bestLag + 1];
    const denom = 2 * (2 * curr - prev - next);
    if (Math.abs(denom) > 1e-6) {
      refinedLag += (prev - next) / denom;
    }
  }

  return sampleRate / refinedLag;
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Decodes a trimmed phone audio clip [startTime, endTime] and extracts clean
 * Monophonic Lead MIDI Note On / Note Off events routed to Ch 1 (no bass/kick/chords).
 */
export async function convertAudioClipToMidiSolo(
  blob: Blob,
  name: string,
  startTime: number,
  endTime: number,
  _channel: number = 1
): Promise<AutoSoloPreset> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API unavailable');
  }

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

    // Mix down channels to mono & attenuate sub-bass/kick frequencies (<145 Hz)
    const mono = new Float32Array(totalSamples);
    const chCount = audioBuffer.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const chData = audioBuffer.getChannelData(c);
      for (let i = 0; i < totalSamples; i++) {
        mono[i] += chData[startSample + i] / chCount;
      }
    }
    applyHighPassFilter(mono, sr, 145);

    const frameSize = 2048;
    const hopSize = Math.max(256, Math.floor(sr * 0.025)); // 25ms analysis frames
    const bpm = 120;
    const beatsPerSec = bpm / 60;

    interface DetectedFrame {
      timeSec: number;
      midi: number | null;
      centsOffset: number;
      rms: number;
    }

    const frames: DetectedFrame[] = [];
    const buf = new Float32Array(frameSize);

    for (let pos = 0; pos + frameSize <= mono.length; pos += hopSize) {
      let rms = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = mono[pos + i];
        buf[i] = s;
        rms += s * s;
      }
      rms = Math.sqrt(rms / frameSize);
      const hz = detectPitchHz(buf, sr);
      if (hz && hz >= 140 && hz <= 1250) {
        const mFloat = hzToMidiFloat(hz);
        const mInt = Math.max(49, Math.min(96, Math.round(mFloat)));
        const cents = (mFloat - mInt) * 100;
        frames.push({
          timeSec: pos / sr,
          midi: mInt,
          centsOffset: cents,
          rms,
        });
      } else {
        frames.push({
          timeSec: pos / sr,
          midi: null,
          centsOffset: 0,
          rms,
        });
      }
    }

    // Median smooth isolated 1-frame glitches
    for (let i = 1; i < frames.length - 1; i++) {
      const prev = frames[i - 1].midi;
      const curr = frames[i].midi;
      const next = frames[i + 1].midi;
      if (prev !== null && prev === next && curr !== prev) {
        frames[i].midi = prev;
      }
    }

    const events: SoloMidiEvent[] = [];
    let currentNote: number | null = null;
    let noteStartSec = 0;
    let peakRms = 0;

    const closeNote = (endSec: number) => {
      if (currentNote === null) return;
      const dur = endSec - noteStartSec;
      if (dur >= 0.045) {
        const startBeat = Number((noteStartSec * beatsPerSec).toFixed(4));
        const endBeat = Number((endSec * beatsPerSec).toFixed(4));
        const vel = Math.max(55, Math.min(125, Math.round(55 + Math.min(1, peakRms * 4) * 70)));
        events.push({
          beatOffset: startBeat,
          type: 'note_on',
          note: currentNote,
          velocity: vel,
        });
        events.push({
          beatOffset: Math.max(startBeat + 0.05, endBeat),
          type: 'note_off',
          note: currentNote,
        });
      }
      currentNote = null;
    };

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (f.midi === null) {
        closeNote(f.timeSec);
        continue;
      }

      if (currentNote === null) {
        currentNote = f.midi;
        noteStartSec = f.timeSec;
        peakRms = f.rms;
      } else if (f.midi !== currentNote) {
        // Confirm pitch change across at least 2 consecutive frames if short
        const nextSame = i + 1 < frames.length && frames[i + 1].midi === f.midi;
        if (nextSame || f.timeSec - noteStartSec > 0.08) {
          closeNote(f.timeSec);
          currentNote = f.midi;
          noteStartSec = f.timeSec;
          peakRms = f.rms;
        }
      } else {
        if (f.rms > peakRms) peakRms = f.rms;
      }
    }

    const clipDurationSec = safeEnd - safeStart;
    closeNote(clipDurationSec);

    if (events.length === 0) {
      throw new Error('No clear melodic lead notes detected in trimmed clip');
    }

    const monoEvents = enforceMonophonicLead(events);
    if (monoEvents.length === 0) {
      throw new Error('No clear monophonic lead notes detected in trimmed clip');
    }

    const firstBeat = monoEvents[0].beatOffset;
    if (firstBeat > 0.05) {
      for (const ev of monoEvents) {
        ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
      }
    }
    const maxBeat = monoEvents.reduce((m, ev) => Math.max(m, ev.beatOffset), 1);

    return {
      id: `solo_a2m_${Date.now()}`,
      name: `${name.slice(0, 20)} (Lead)`,
      category: 'imported',
      channel: 1, // Always route MP3-to-MIDI Monophonic Lead to Ch 1 (no Program Change)
      bpm,
      lengthBeats: Math.max(1, Number((Math.ceil(maxBeat * 4) / 4).toFixed(2))),
      color: 'cyan',
      events: monoEvents,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
