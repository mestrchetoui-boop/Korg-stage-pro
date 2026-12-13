import { NoteName } from '../types';
import { midiEngine } from './midiEngine';

const NOTE_NAMES_12: readonly NoteName[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_NAMES_AR_12 = [
  'دو (C)',
  'دو# (C#)',
  'ري (D)',
  'ري# / ميb (D#/Eb)',
  'مي (E)',
  'فا (F)',
  'فا# (F#)',
  'صول (G)',
  'صول# / لاb (G#/Ab)',
  'لا (A)',
  'سيb (Bb)',
  'سي (B)',
] as const;

export interface DetectedNoteEvent {
  timeSec: number;
  midiFloat: number;
  qStep: number; // 0..23 in 24-TET
  label: string;
  labelAr: string;
  bilingualLabel: string;
  isQuarterTone: boolean;
  quarterBaseNote?: string;
  centsOffset: number;
  clarity: number;
  source: 'mic' | 'midi' | 'audio_track';
}

export interface MaqamMatchCandidate {
  id: string;
  nameAr: string;
  nameEn: string;
  tonicStep: number;
  tonicLabel: string;
  tonicLabelAr: string;
  confidencePct: number;
  quarterNotes: string[];
  quarterNoteNames: NoteName[];
}

export interface MusicalAnalysisTelemetry {
  hasMusicalSignal: boolean;
  durationSec: number;
  detectedNotesCount: number;
  tonicLabel: string | null;
  tonicLabelAr: string | null;
  topMaqam: MaqamMatchCandidate | null;
  runnerUpMaqam: MaqamMatchCandidate | null;
  detectedQuarterTones: string[];
  estimatedTempoBpm: number | null;
  noteSequencePreview: string[];
  bilingualSequenceText: string;
  applyMaqamAction?: {
    nameAr: string;
    quarterNotes: NoteName[];
    isNatural?: boolean;
  };
  sourcesUsed: Array<'mic' | 'midi' | 'audio_track'>;
  summaryTextForGemini: string;
  uiSummaryAr: string;
  uiSummaryEn: string;
}

interface MaqamTemplate {
  id: string;
  nameAr: string;
  nameEn: string;
  intervals24: number[]; // relative to tonic in 24-TET (each 2 = 1 semitone, 1 = quarter-tone)
}

const MAQAM_TEMPLATES: MaqamTemplate[] = [
  { id: 'bayati', nameAr: 'بياتي', nameEn: 'Bayati', intervals24: [0, 3, 6, 10, 14, 16, 20] },
  { id: 'rast', nameAr: 'راست / الذيل التونسي', nameEn: 'Rast / Tunisian Dhil', intervals24: [0, 4, 7, 10, 14, 18, 21] },
  { id: 'kurd', nameAr: 'كرد', nameEn: 'Kurd', intervals24: [0, 2, 6, 10, 14, 16, 20] },
  { id: 'hijaz', nameAr: 'حجاز / الأصبعين', nameEn: 'Hijaz / Isbaein', intervals24: [0, 2, 8, 10, 14, 16, 20] },
  { id: 'hijaz_kar', nameAr: 'حجاز كار', nameEn: 'Hijaz Kar', intervals24: [0, 2, 8, 10, 14, 16, 22] },
  { id: 'saba', nameAr: 'صبا', nameEn: 'Saba', intervals24: [0, 3, 6, 8, 14, 16, 20] },
  { id: 'nahawand', nameAr: 'نهاوند', nameEn: 'Nahawand', intervals24: [0, 4, 6, 10, 14, 16, 20] },
  { id: 'nahawand_harm', nameAr: 'نهاوند حساس', nameEn: 'Harmonic Nahawand', intervals24: [0, 4, 6, 10, 14, 16, 22] },
  { id: 'ajam', nameAr: 'عجم / مزموم', nameEn: 'Ajam / Mazmoum', intervals24: [0, 4, 8, 10, 14, 18, 22] },
  { id: 'sikah', nameAr: 'سيكاه / هزام', nameEn: 'Sikah / Huzam', intervals24: [0, 3, 7, 10, 13, 17, 20] },
  { id: 'nawa_athar', nameAr: 'نوى أثر', nameEn: 'Nawa Athar', intervals24: [0, 4, 6, 12, 14, 16, 22] },
];

export function formatQStepLabel(qStep: number): {
  label: string;
  labelAr: string;
  bilingualLabel: string;
  isQuarterTone: boolean;
  quarterBaseNote?: string;
  quarterNoteName?: NoteName;
} {
  const norm = ((Math.round(qStep) % 24) + 24) % 24;
  if (norm % 2 === 0) {
    const idx12 = norm / 2;
    return {
      label: NOTE_NAMES_12[idx12],
      labelAr: NOTE_NAMES_AR_12[idx12],
      bilingualLabel: NOTE_NAMES_AR_12[idx12],
      isQuarterTone: false,
    };
  }
  // Odd 24-TET step: represent as -50 cents below the upper semitone (Oriental convention, e.g., E -50c, B -50c)
  const upperIdx12 = ((norm + 1) / 2) % 12;
  const baseNoteName = NOTE_NAMES_12[upperIdx12];
  const baseAr = NOTE_NAMES_AR_12[upperIdx12].split(' ')[0];
  return {
    label: `${baseNoteName} -50¢`,
    labelAr: `${baseAr} نصف بيمول (${baseNoteName} -50¢)`,
    bilingualLabel: `${baseAr} -50¢ (${baseNoteName} -50¢)`,
    isQuarterTone: true,
    quarterBaseNote: `${baseNoteName} (-50¢)`,
    quarterNoteName: baseNoteName,
  };
}

/**
 * YIN dominant frequency detector across 85 Hz .. 1400 Hz for acoustic/keyboard pitch tracking.
 */
export function detectPitchYinWide(
  frame: Float32Array,
  sampleRate: number,
  minRms = 0.015
): { hz: number; clarity: number; rms: number } | null {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) {
    rms += frame[i] * frame[i];
  }
  rms = Math.sqrt(rms / n);
  if (rms < minRms) return null;

  const minLag = Math.max(6, Math.floor(sampleRate / 1400));
  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 85));
  if (maxLag <= minLag + 2) return null;

  const windowLen = n - maxLag;
  if (windowLen < 48) return null;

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

  let bestLag = -1;
  let bestCmnd = 1;
  const strictThreshold = 0.16;

  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < strictThreshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestLag = tau;
      bestCmnd = cmnd[tau];
      break;
    }
  }

  if (bestLag === -1) {
    let minVal = 0.25;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        bestLag = tau;
        bestCmnd = minVal;
      }
    }
  }

  if (bestLag < minLag) return null;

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
  if (hz < 80 || hz > 1450) return null;

  return { hz, clarity: Math.max(0, 1 - bestCmnd), rms };
}

function estimateTempoFromEnvelope(envelope: number[], hopSec: number): number | null {
  if (envelope.length < 30) return null;
  // Onset novelty curve (positive half-wave rectified delta)
  const novelty = new Float32Array(envelope.length);
  for (let i = 1; i < envelope.length; i++) {
    novelty[i] = Math.max(0, envelope[i] - envelope[i - 1]);
  }

  const minBpm = 62;
  const maxBpm = 176;
  const minLag = Math.max(4, Math.floor(60 / (maxBpm * hopSec)));
  const maxLag = Math.min(Math.floor(novelty.length / 2), Math.ceil(60 / (minBpm * hopSec)));
  if (maxLag <= minLag + 2) return null;

  let bestLag = -1;
  let bestCorr = 0;
  let totalEnergy = 0;
  for (let i = 0; i < novelty.length; i++) {
    totalEnergy += novelty[i] * novelty[i];
  }
  if (totalEnergy < 1e-6) return null;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i + lag < novelty.length; i++) {
      corr += novelty[i] * novelty[i + lag];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorr / totalEnergy < 0.08) return null;
  const bpm = Math.round(60 / (bestLag * hopSec));
  return bpm >= 60 && bpm <= 185 ? bpm : null;
}

export const UNCLEAR_PLAYING_MESSAGE_AR =
  'لم أسمع عزفاً واضحاً من الميكروفون، قرّب الهاتف من سماعة الأورج وأعد المحاولة';

export function classifyNoteEventsToMaqam(
  events: DetectedNoteEvent[],
  durationSec: number,
  estimatedTempoBpm: number | null,
  sourcesUsed: Array<'mic' | 'midi' | 'audio_track'>
): MusicalAnalysisTelemetry {
  if (events.length < 4) {
    return {
      hasMusicalSignal: false,
      durationSec,
      detectedNotesCount: events.length,
      tonicLabel: null,
      tonicLabelAr: null,
      topMaqam: null,
      runnerUpMaqam: null,
      detectedQuarterTones: [],
      estimatedTempoBpm,
      noteSequencePreview: [],
      bilingualSequenceText: '',
      sourcesUsed,
      summaryTextForGemini:
        '[Musical Pitch Telemetry]: No clear melodic pitch or MIDI note sequence was detected (signal too quiet, noisy, or purely percussive).',
      uiSummaryAr: UNCLEAR_PLAYING_MESSAGE_AR,
      uiSummaryEn: 'No clear melodic notes detected — bring phone closer to keyboard speakers and retry.',
    };
  }

  // Build weighted histogram over 24-TET steps + cadence weights
  const hist = new Float32Array(24);
  const cadenceWeights = new Float32Array(24);
  const totalCount = events.length;

  const compressedSeq: string[] = [];
  const compressedBilingualSeq: string[] = [];
  let lastAdded = '';

  events.forEach((ev, idx) => {
    const weight = 0.6 + ev.clarity * 0.8 + (ev.source === 'midi' ? 0.5 : 0);
    hist[ev.qStep] += weight;
    // Ending phrase notes (last 22%) and very beginning anchor (first 10%) get Tonic cadence weight
    if (idx >= Math.floor(totalCount * 0.78)) {
      cadenceWeights[ev.qStep] += weight * 2.2;
    } else if (idx < Math.max(2, Math.floor(totalCount * 0.1))) {
      cadenceWeights[ev.qStep] += weight * 0.8;
    }

    if (ev.label !== lastAdded && compressedSeq.length < 28) {
      compressedSeq.push(ev.label);
      compressedBilingualSeq.push(ev.bilingualLabel || ev.labelAr || ev.label);
      lastAdded = ev.label;
    }
  });

  const quarterNotesDetected: string[] = [];
  const detectedQuarterNoteNames: NoteName[] = [];
  for (let s = 1; s < 24; s += 2) {
    if (hist[s] > 0) {
      const totalWeight = hist.reduce((a, b) => a + b, 0);
      if (hist[s] / Math.max(1, totalWeight) >= 0.04) {
        const info = formatQStepLabel(s);
        if (info.quarterBaseNote && !quarterNotesDetected.includes(info.quarterBaseNote)) {
          quarterNotesDetected.push(info.quarterBaseNote);
        }
        if (info.quarterNoteName && !detectedQuarterNoteNames.includes(info.quarterNoteName)) {
          detectedQuarterNoteNames.push(info.quarterNoteName);
        }
      }
    }
  }

  // Score all (tonicStep, template) pairs
  const totalHist = hist.reduce((a, b) => a + b, 0) || 1;
  const totalCadence = cadenceWeights.reduce((a, b) => a + b, 0) || 1;
  const candidates: MaqamMatchCandidate[] = [];

  for (let tonic = 0; tonic < 24; tonic++) {
    // Require tonic step or adjacent +-1 to have meaningful presence
    const tonicPresence = (hist[tonic] + 0.3 * (hist[(tonic + 23) % 24] + hist[(tonic + 1) % 24])) / totalHist;
    if (tonicPresence < 0.06) continue;

    const fifthPresence = hist[(tonic + 14) % 24] / totalHist;
    const fourthPresence = hist[(tonic + 10) % 24] / totalHist;
    const cadenceBonus = cadenceWeights[tonic] / totalCadence;

    for (const tmpl of MAQAM_TEMPLATES) {
      const scaleSet = new Set(tmpl.intervals24.map((iv) => (tonic + iv) % 24));
      let inScaleWeight = 0;
      let outScaleWeight = 0;

      for (let step = 0; step < 24; step++) {
        if (hist[step] <= 0) continue;
        if (scaleSet.has(step)) {
          inScaleWeight += hist[step];
        } else {
          // Near-miss quarter-tone penalty vs full chromatic miss
          const nearHit = scaleSet.has((step + 1) % 24) || scaleSet.has((step + 23) % 24);
          outScaleWeight += hist[step] * (nearHit ? 0.55 : 1.0);
        }
      }

      const scaleFit = (inScaleWeight - outScaleWeight * 0.85) / totalHist;
      // Combine scale fit with tonic cadence, 5th/4th stability, and preference for standard 12-TET tonic on non-Sikah
      const standardTonicBonus = tmpl.id === 'sikah' ? (tonic % 2 === 1 ? 0.06 : 0) : tonic % 2 === 0 ? 0.05 : -0.08;
      const rawScore =
        scaleFit * 0.62 +
        tonicPresence * 0.22 +
        cadenceBonus * 0.24 +
        (fifthPresence + fourthPresence) * 0.14 +
        standardTonicBonus;

      const confidencePct = Math.max(15, Math.min(99, Math.round(rawScore * 100)));
      const tonicInfo = formatQStepLabel(tonic);
      const quarterSteps = tmpl.intervals24
        .map((iv) => (tonic + iv) % 24)
        .filter((s) => s % 2 === 1);
      const tmplQuarterNotes = quarterSteps.map((s) => formatQStepLabel(s).quarterBaseNote || formatQStepLabel(s).label);
      const tmplQuarterNoteNames = Array.from(
        new Set(
          quarterSteps
            .map((s) => formatQStepLabel(s).quarterNoteName)
            .filter((n): n is NoteName => Boolean(n))
        )
      );

      candidates.push({
        id: tmpl.id,
        nameAr: `${tmpl.nameAr} ${tonicInfo.labelAr}`,
        nameEn: `${tmpl.nameEn} on ${tonicInfo.label}`,
        tonicStep: tonic,
        tonicLabel: tonicInfo.label,
        tonicLabelAr: tonicInfo.labelAr,
        confidencePct,
        quarterNotes: tmplQuarterNotes,
        quarterNoteNames: tmplQuarterNoteNames,
      });
    }
  }

  candidates.sort((a, b) => b.confidencePct - a.confidencePct);
  const topMaqam = candidates[0] || null;
  const runnerUpMaqam = candidates.find((c) => c.id !== topMaqam?.id) || null;

  const tonicLabel = topMaqam?.tonicLabel || compressedSeq[compressedSeq.length - 1] || null;
  const tonicLabelAr = topMaqam?.tonicLabelAr || tonicLabel;
  const bilingualSequenceText = compressedBilingualSeq.join(' ← ');

  const resolvedQuarterNotesForApply: NoteName[] =
    topMaqam && topMaqam.quarterNoteNames.length > 0
      ? topMaqam.quarterNoteNames
      : detectedQuarterNoteNames;

  const applyMaqamAction = topMaqam
    ? {
        nameAr: topMaqam.nameAr,
        quarterNotes: resolvedQuarterNotesForApply,
        isNatural: resolvedQuarterNotesForApply.length === 0,
      }
    : detectedQuarterNoteNames.length > 0
      ? {
          nameAr: `تشريق العزف (${detectedQuarterNoteNames.join(' + ')})`,
          quarterNotes: detectedQuarterNoteNames,
          isNatural: false,
        }
      : undefined;

  const summaryLines = [
    `[Measured Musical Pitch, Scale & Tempo Telemetry]`,
    `Capture Duration: ${durationSec.toFixed(1)}s | Sources: ${sourcesUsed.join(', ')} | Detected Note Samples: ${events.length}`,
    tonicLabel ? `Estimated Tonic (ركوز): ${tonicLabelAr} (${tonicLabel})` : '',
    topMaqam
      ? `Primary Detected Maqam/Scale: ${topMaqam.nameAr} / ${topMaqam.nameEn} (${topMaqam.confidencePct}% match)`
      : '',
    runnerUpMaqam
      ? `Secondary Candidate: ${runnerUpMaqam.nameAr} / ${runnerUpMaqam.nameEn} (${runnerUpMaqam.confidencePct}% match)`
      : '',
    quarterNotesDetected.length > 0
      ? `Detected Quarter-Tones (-50¢): ${quarterNotesDetected.join(', ')}`
      : `Detected Quarter-Tones (-50¢): None (0¢ Equal Temperament)`,
    estimatedTempoBpm ? `Estimated Tempo: ~${estimatedTempoBpm} BPM` : '',
    bilingualSequenceText ? `Played Note Sequence: ${bilingualSequenceText}` : '',
  ].filter(Boolean);

  const uiSummaryAr = topMaqam
    ? `تم تحليل العزف: ${topMaqam.nameAr}${quarterNotesDetected.length ? ` · تشريق: ${quarterNotesDetected.join('، ')}` : ' · بدون ربع تون'}${estimatedTempoBpm ? ` · ~${estimatedTempoBpm} BPM` : ''}`
    : `تم التقاط ${events.length} نغمة موسيقية.`;

  const uiSummaryEn = topMaqam
    ? `Detected ${topMaqam.nameEn}${quarterNotesDetected.length ? ` · Quarter-tones: ${quarterNotesDetected.join(', ')}` : ''}${estimatedTempoBpm ? ` · ~${estimatedTempoBpm} BPM` : ''}`
    : `Captured ${events.length} musical notes.`;

  return {
    hasMusicalSignal: true,
    durationSec,
    detectedNotesCount: events.length,
    tonicLabel,
    tonicLabelAr,
    topMaqam,
    runnerUpMaqam,
    detectedQuarterTones: quarterNotesDetected,
    estimatedTempoBpm,
    noteSequencePreview: compressedSeq,
    bilingualSequenceText,
    applyMaqamAction,
    sourcesUsed,
    summaryTextForGemini: summaryLines.join('\n'),
    uiSummaryAr,
    uiSummaryEn,
  };
}

/**
 * Analyzes raw mono Float32Array audio samples (e.g. from video audio track or audio file)
 * using YIN pitch detection and 24-TET Maqam/Tubu classification.
 */
export function analyzeAudioSamplesForMaqam(
  samples: Float32Array,
  sampleRate: number,
  sourceTag: 'mic' | 'audio_track' = 'audio_track'
): MusicalAnalysisTelemetry {
  const durationSec = samples.length / Math.max(1, sampleRate);
  const frameSize = Math.max(1024, Math.min(4096, Math.floor(sampleRate * 0.046)));
  const hopSec = 0.025;
  const hopSize = Math.max(200, Math.floor(sampleRate * hopSec));

  let peakRms = 0;
  const envelope: number[] = [];
  for (let pos = 0; pos + frameSize <= samples.length; pos += hopSize) {
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[pos + i];
      sumSq += s * s;
    }
    const r = Math.sqrt(sumSq / frameSize);
    envelope.push(r);
    if (r > peakRms) peakRms = r;
  }

  const noiseGate = Math.max(0.006, peakRms * 0.11);
  const frameBuf = new Float32Array(frameSize);
  const events: DetectedNoteEvent[] = [];

  for (let pos = 0; pos + frameSize <= samples.length; pos += hopSize) {
    for (let i = 0; i < frameSize; i++) {
      frameBuf[i] = samples[pos + i];
    }
    const pitch = detectPitchYinWide(frameBuf, sampleRate, noiseGate);
    if (!pitch || pitch.clarity < 0.64) continue;

    const midiFloat = 69 + 12 * Math.log2(pitch.hz / 440);
    const qStepRaw = Math.round(midiFloat * 2);
    const qStep = ((qStepRaw % 24) + 24) % 24;
    const info = formatQStepLabel(qStep);
    const centsOffset = Math.round((midiFloat * 2 - qStepRaw) * 50);

    events.push({
      timeSec: pos / sampleRate,
      midiFloat,
      qStep,
      label: info.label,
      labelAr: info.labelAr,
      bilingualLabel: info.bilingualLabel,
      isQuarterTone: info.isQuarterTone,
      quarterBaseNote: info.quarterBaseNote,
      centsOffset,
      clarity: pitch.clarity,
      source: sourceTag,
    });
  }

  const tempoBpm = estimateTempoFromEnvelope(envelope, hopSec);
  return classifyNoteEventsToMaqam(events, durationSec, tempoBpm, [sourceTag]);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Downmixes & resamples Float32 samples into a compact 16-bit PCM mono WAV (~12 kHz, <= 12 sec)
 * so both mobile WebView and desktop can send real audible audio clips cleanly to Gemini.
 */
export function encodeMonoFloat32ToWavBase64(
  monoSamples: Float32Array,
  sourceSampleRate: number,
  maxDurationSec = 12,
  targetSampleRate = 12000
): { mimeType: 'audio/wav'; data: string; byteLength: number; durationSec: number } {
  const safeSrcRate = Math.max(8000, sourceSampleRate);
  const maxSrcSamples = Math.min(monoSamples.length, Math.floor(maxDurationSec * safeSrcRate));
  // If track is longer than maxDurationSec, pick the loudest active window rather than dead silence
  let startOffset = 0;
  if (monoSamples.length > maxSrcSamples) {
    let bestOffset = 0;
    let bestEnergy = -1;
    const step = Math.floor(safeSrcRate);
    for (let off = 0; off + maxSrcSamples <= monoSamples.length; off += step) {
      let energy = 0;
      for (let i = off; i < off + maxSrcSamples; i += 64) {
        energy += Math.abs(monoSamples[i]);
      }
      if (energy > bestEnergy) {
        bestEnergy = energy;
        bestOffset = off;
      }
    }
    startOffset = bestOffset;
  }

  const actualDurationSec = maxSrcSamples / safeSrcRate;
  const outCount = Math.max(1, Math.floor(actualDurationSec * targetSampleRate));
  const dataBytesLen = outCount * 2;
  const wavBytes = new Uint8Array(44 + dataBytesLen);
  const view = new DataView(wavBytes.buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      wavBytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytesLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytesLen, true);

  const ratio = maxSrcSamples / outCount;
  for (let i = 0; i < outCount; i++) {
    const srcPos = startOffset + i * ratio;
    const idx0 = Math.min(monoSamples.length - 1, Math.floor(srcPos));
    const idx1 = Math.min(monoSamples.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const sample = monoSamples[idx0] * (1 - frac) + monoSamples[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  return {
    mimeType: 'audio/wav',
    data: uint8ToBase64(wavBytes),
    byteLength: wavBytes.byteLength,
    durationSec: actualDurationSec,
  };
}

export interface LiveMusicalListenProgress {
  elapsedMs: number;
  totalMs: number;
  currentNoteLabel: string | null;
  detectedNotesCount: number;
  levelRms: number;
}

export interface LiveMusicalListenSession {
  stopAndFinish: () => void;
  cancel: () => void;
  resultPromise: Promise<{
    telemetry: MusicalAnalysisTelemetry;
    audioInlineData?: { mimeType: 'audio/wav'; data: string };
    cancelled: boolean;
  }>;
}

/**
 * Starts a combined Live Musical Listening session (Microphone YIN Pitch + Real PCM Audio + Live MIDI IN).
 * Captures notes, Tonic, Maqam/Scale, quarter-tones (-50c), and Tempo over ~5 seconds (or until stopped).
 */
export function startLiveMusicalListening(options: {
  durationMs?: number;
  onProgress?: (progress: LiveMusicalListenProgress) => void;
}): LiveMusicalListenSession {
  const durationMs = options.durationMs ?? 12000;
  let cancelled = false;
  let finished = false;
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let pollTimer: number | null = null;
  let timeoutTimer: number | null = null;
  let unsubscribeMidi: (() => void) | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let micGainNode: GainNode | null = null;

  const events: DetectedNoteEvent[] = [];
  const envelope: number[] = [];
  const recordedChunks: Float32Array[] = [];
  let recordedLength = 0;
  let capturedSampleRate = 16000;
  const sourcesSet = new Set<'mic' | 'midi'>();
  const startedAt = Date.now();
  let lastNoteLabel: string | null = null;

  let resolveResult!: (res: {
    telemetry: MusicalAnalysisTelemetry;
    audioInlineData?: { mimeType: 'audio/wav'; data: string };
    cancelled: boolean;
  }) => void;

  const resultPromise = new Promise<{
    telemetry: MusicalAnalysisTelemetry;
    audioInlineData?: { mimeType: 'audio/wav'; data: string };
    cancelled: boolean;
  }>((resolve) => {
    resolveResult = resolve;
  });

  const cleanup = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (timeoutTimer !== null) {
      window.clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    if (unsubscribeMidi) {
      try {
        unsubscribeMidi();
      } catch {}
      unsubscribeMidi = null;
    }
    if (processorNode) {
      try {
        processorNode.disconnect();
      } catch {}
      processorNode = null;
    }
    if (micGainNode) {
      try {
        micGainNode.disconnect();
      } catch {}
      micGainNode = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {}
      sourceNode = null;
    }
    if (stream) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {}
      stream = null;
    }
    if (audioCtx) {
      try {
        void audioCtx.close();
      } catch {}
      audioCtx = null;
    }
  };

  const finalize = () => {
    if (finished) return;
    finished = true;
    cleanup();

    const elapsedSec = Math.max(0.5, (Date.now() - startedAt) / 1000);
    if (cancelled) {
      resolveResult({
        telemetry: classifyNoteEventsToMaqam([], elapsedSec, null, []),
        cancelled: true,
      });
      return;
    }

    let audioInlineData: { mimeType: 'audio/wav'; data: string } | undefined;
    if (recordedLength > 1024) {
      const merged = new Float32Array(recordedLength);
      let offset = 0;
      for (const ch of recordedChunks) {
        merged.set(ch, offset);
        offset += ch.length;
      }
      const wav = encodeMonoFloat32ToWavBase64(merged, capturedSampleRate, 12, 12000);
      if (wav.byteLength > 1000) {
        audioInlineData = { mimeType: wav.mimeType, data: wav.data };
      }
    }

    const tempoBpm = estimateTempoFromEnvelope(envelope, 0.045);
    const sourcesUsed = Array.from(sourcesSet);
    const telemetry = classifyNoteEventsToMaqam(
      events,
      elapsedSec,
      tempoBpm,
      sourcesUsed.length > 0 ? sourcesUsed : ['mic']
    );

    resolveResult({
      telemetry,
      audioInlineData,
      cancelled: false,
    });
  };

  // Subscribe to incoming Web MIDI / Native MIDI notes immediately
  unsubscribeMidi = midiEngine.subscribeNotes((note, velocity, isNoteOn) => {
    if (!isNoteOn || velocity <= 0 || finished) return;
    sourcesSet.add('midi');
    const qStep = ((note * 2) % 24 + 24) % 24;
    const info = formatQStepLabel(qStep);
    lastNoteLabel = info.bilingualLabel;
    events.push({
      timeSec: (Date.now() - startedAt) / 1000,
      midiFloat: note,
      qStep,
      label: info.label,
      labelAr: info.labelAr,
      bilingualLabel: info.bilingualLabel,
      isQuarterTone: info.isQuarterTone,
      quarterBaseNote: info.quarterBaseNote,
      centsOffset: 0,
      clarity: 0.98,
      source: 'midi',
    });
  });

  // Start Microphone capture + YIN analyzer
  void (async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
        } catch {
          // iOS WKWebView fallback with simple audio: true
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        if (finished) {
          cleanup();
          return;
        }
        const win = window as unknown as {
          AudioContext?: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        };
        const AudioCtx =
          typeof win.AudioContext !== 'undefined'
            ? win.AudioContext
            : typeof win.webkitAudioContext !== 'undefined'
            ? win.webkitAudioContext
            : undefined;
        if (typeof AudioCtx === 'function') {
          audioCtx = new AudioCtx();
          if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
            try {
              void Promise.resolve(audioCtx.resume()).catch(() => {});
            } catch {}
          }
          capturedSampleRate = audioCtx.sampleRate || 44100;
          sourceNode = audioCtx.createMediaStreamSource(stream);
          micGainNode = audioCtx.createGain();
          micGainNode.gain.value = 3.2; // High-sensitivity boost for picking up room keyboard speakers cleanly
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 2048;
          sourceNode.connect(micGainNode);
          micGainNode.connect(analyser);

          // Collect PCM samples cleanly via ScriptProcessor for lightweight WAV upload
          processorNode = audioCtx.createScriptProcessor(2048, 1, 1);
          processorNode.onaudioprocess = (ev) => {
            if (finished) return;
            const input = ev.inputBuffer.getChannelData(0);
            if (recordedLength < capturedSampleRate * 13) {
              const copy = new Float32Array(input.length);
              copy.set(input);
              recordedChunks.push(copy);
              recordedLength += copy.length;
            }
          };
          const silentSink = audioCtx.createGain();
          silentSink.gain.value = 0;
          micGainNode.connect(processorNode);
          processorNode.connect(silentSink);
          silentSink.connect(audioCtx.destination);

          const timeBuf = new Float32Array(analyser.fftSize);
          pollTimer = window.setInterval(() => {
            if (finished) return;
            analyser.getFloatTimeDomainData(timeBuf);

            let rms = 0;
            for (let i = 0; i < timeBuf.length; i++) {
              rms += timeBuf[i] * timeBuf[i];
            }
            rms = Math.sqrt(rms / timeBuf.length);
            envelope.push(rms);

            const pitch = detectPitchYinWide(timeBuf, capturedSampleRate, 0.007);
            if (pitch && pitch.clarity >= 0.65) {
              sourcesSet.add('mic');
              const midiFloat = 69 + 12 * Math.log2(pitch.hz / 440);
              const qStepRaw = Math.round(midiFloat * 2);
              const qStep = ((qStepRaw % 24) + 24) % 24;
              const info = formatQStepLabel(qStep);
              lastNoteLabel = info.bilingualLabel;
              events.push({
                timeSec: (Date.now() - startedAt) / 1000,
                midiFloat,
                qStep,
                label: info.label,
                labelAr: info.labelAr,
                bilingualLabel: info.bilingualLabel,
                isQuarterTone: info.isQuarterTone,
                quarterBaseNote: info.quarterBaseNote,
                centsOffset: Math.round((midiFloat * 2 - qStepRaw) * 50),
                clarity: pitch.clarity,
                source: 'mic',
              });
            }

            options.onProgress?.({
              elapsedMs: Date.now() - startedAt,
              totalMs: durationMs,
              currentNoteLabel: lastNoteLabel,
              detectedNotesCount: events.length,
              levelRms: rms,
            });
          }, 45);
        }
      }
    } catch {
      // If mic unavailable, still keep MIDI note listener active and update progress
      pollTimer = window.setInterval(() => {
        if (finished) return;
        options.onProgress?.({
          elapsedMs: Date.now() - startedAt,
          totalMs: durationMs,
          currentNoteLabel: lastNoteLabel,
          detectedNotesCount: events.length,
          levelRms: 0,
        });
      }, 80);
    }
  })();

  timeoutTimer = window.setTimeout(finalize, durationMs);

  return {
    stopAndFinish: finalize,
    cancel: () => {
      cancelled = true;
      finalize();
    },
    resultPromise,
  };
}
