import { midiEngine } from './midiEngine';
import { getSmartModelSpec, loadSavedSmartModelId } from './protocolRouter';

export interface EqBandState {
  id: number;
  label: string;
  defaultFreqHz: number;
  freqHz: number;
  gainDb: number; // -12.0 .. +12.0
  q: number; // 0.4 .. 10.0
  enabled: boolean;
}

export interface MaxxAudioState {
  enabled: boolean;
  maxxBass: number; // 0 .. 100
  maxxTreble: number; // 0 .. 100
  maxxStereo: number; // 0 .. 100
  maxxVolume: number; // 0 .. 100
  inputTrimDb: number; // -12 .. +12
  outputDb: number; // -12 .. +12
  limiterEnabled: boolean;
}

export interface MasteringState {
  masterEqEnabled: boolean;
  bands: EqBandState[];
  maxxAudio: MaxxAudioState;
}

export const KORG_PA_EQ_FREQS = [43, 76, 215, 575, 2734, 6502, 15464] as const;

export function createDefaultEqBands(): EqBandState[] {
  return KORG_PA_EQ_FREQS.map((freqHz, idx) => ({
    id: idx + 1,
    label: `Band ${idx + 1}`,
    defaultFreqHz: freqHz,
    freqHz,
    gainDb: 0,
    q: idx === 0 || idx === 6 ? 0.7 : 1.4,
    enabled: true,
  }));
}

export function createDefaultMasteringState(): MasteringState {
  return {
    masterEqEnabled: true,
    bands: createDefaultEqBands(),
    maxxAudio: {
      enabled: true,
      maxxBass: 35,
      maxxTreble: 30,
      maxxStereo: 40,
      maxxVolume: 35,
      inputTrimDb: 0,
      outputDb: 0,
      limiterEnabled: true,
    },
  };
}

const clamp7 = (v: number): number => Math.max(0, Math.min(127, Math.round(v)));

/**
 * Converts dB (-12..+12) to MIDI 7-bit byte (centered at 64 = 0dB, ~5.25 steps/dB)
 */
function dbToMidi7(db: number): number {
  const clamped = Math.max(-12, Math.min(12, db));
  return clamp7(64 + (clamped / 12) * 63);
}

/**
 * Logarithmic mapping of 20Hz..20kHz into 0..127 for SysEx parameter transmission
 */
function freqToMidi7(hz: number): number {
  const safeHz = Math.max(20, Math.min(20000, hz));
  const norm = Math.log10(safeHz / 20) / Math.log10(20000 / 20);
  return clamp7(norm * 127);
}

/**
 * Encodes Q (0.4..10.0) into 0..127
 */
function qToMidi7(q: number): number {
  const safeQ = Math.max(0.4, Math.min(10, q));
  return clamp7(((safeQ - 0.4) / 9.6) * 127);
}

/**
 * Sends an individual 7-Band Master EQ band update to the hardware keyboard via raw MIDI (USB + BLE MIDI).
 * Does NOT alter Ch 1..16 voice/style channel routing or send Program Changes.
 */
export function sendMasterEqBandMidi(bandIndex: number, band: EqBandState, masterEqEnabled: boolean): void {
  const smartModel = getSmartModelSpec(loadSavedSmartModelId());
  const idx = Math.max(0, Math.min(6, bandIndex));
  const effectiveGainDb = masterEqEnabled && band.enabled ? band.gainDb : 0;
  const gainByte = dbToMidi7(effectiveGainDb);
  const freqByte = freqToMidi7(band.freqHz);
  const qByte = qToMidi7(band.q);
  const activeByte = masterEqEnabled && band.enabled ? 1 : 0;

  if (smartModel.category === 'yamaha') {
    // Yamaha XG Multi-EQ SysEx (F0 43 10 4C 02 40 [addr] [val] F7)
    const bandBaseAddr = (0x04 + idx * 4) & 0x7f;
    midiEngine.sendRaw(
      [0xf0, 0x43, 0x10, 0x4c, 0x02, 0x40, bandBaseAddr, freqByte, gainByte, qByte, activeByte, 0xf7],
      `Yamaha Master EQ Band ${idx + 1}: ${band.freqHz}Hz ${effectiveGainDb >= 0 ? `+${effectiveGainDb.toFixed(1)}` : effectiveGainDb.toFixed(1)}dB Q=${band.q.toFixed(1)}`,
      'sysex'
    );
    return;
  }

  // Korg PA Global Master EQ Parameter SysEx (F0 42 30 60 01 0E [band] [on] [gain] [freq] [q] F7)
  midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x60, 0x01, 0x0e, idx, activeByte, gainByte, freqByte, qByte, 0xf7],
    `KORG MAXX EQ Band ${idx + 1} (${band.freqHz}Hz): ${activeByte ? `${effectiveGainDb >= 0 ? '+' : ''}${effectiveGainDb.toFixed(1)}dB` : 'BYPASS'} Q=${band.q.toFixed(1)}`,
    'sysex'
  );

  // Standard NRPN Master EQ Mirror on Control/Arranger Channel (safe global parameter)
  const ctrlCh = Math.max(1, Math.min(16, midiEngine.getChannels().arranger || 16));
  const chIdx = ctrlCh - 1;
  const cc = 0xb0 | chIdx;
  midiEngine.sendRaw([cc, 99, 0x20], `[Ch ${ctrlCh}] MAXX EQ NRPN MSB Band ${idx + 1}`, 'cc', ctrlCh);
  midiEngine.sendRaw([cc, 98, idx], `[Ch ${ctrlCh}] MAXX EQ NRPN LSB Band ${idx + 1}`, 'cc', ctrlCh);
  midiEngine.sendRaw([cc, 6, gainByte], `[Ch ${ctrlCh}] MAXX EQ Band ${idx + 1} Gain=${effectiveGainDb.toFixed(1)}dB`, 'cc', ctrlCh);
}

/**
 * Sends all 7 EQ bands + Master EQ bypass status as a clean Global Mastering SysEx packet.
 */
export function sendFullMasterEqMidi(bands: EqBandState[], masterEqEnabled: boolean): void {
  const smartModel = getSmartModelSpec(loadSavedSmartModelId());

  if (smartModel.category === 'yamaha') {
    bands.forEach((band, idx) => sendMasterEqBandMidi(idx, band, masterEqEnabled));
    return;
  }

  // Korg PA 7-Band Master EQ Global Dump SysEx
  const bandPayload: number[] = [];
  bands.slice(0, 7).forEach((b) => {
    const effGain = masterEqEnabled && b.enabled ? b.gainDb : 0;
    bandPayload.push(
      masterEqEnabled && b.enabled ? 1 : 0,
      dbToMidi7(effGain),
      freqToMidi7(b.freqHz),
      qToMidi7(b.q)
    );
  });

  midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x60, 0x01, 0x0f, masterEqEnabled ? 1 : 0, ...bandPayload, 0xf7],
    `KORG GLOBAL MAXX EQ (${masterEqEnabled ? 'ON' : 'BYPASS'}) · 7 Bands`,
    'sysex'
  );

  // Also broadcast Universal GM2 Master Parametric EQ summary (Low/High shelf parity)
  const lowGain = masterEqEnabled && bands[0]?.enabled ? dbToMidi7(bands[0].gainDb) : 64;
  const highGain = masterEqEnabled && bands[6]?.enabled ? dbToMidi7(bands[6].gainDb) : 64;
  midiEngine.sendRaw(
    [0xf0, 0x7f, 0x7f, 0x04, 0x05, 0x00, lowGain, highGain, 0xf7],
    `Universal Master EQ Trim (Low=${bands[0]?.gainDb.toFixed(1)}dB, High=${bands[6]?.gainDb.toFixed(1)}dB)`,
    'sysex'
  );
}

/**
 * Sends Waves MaxxAudio Global Mastering parameters (MaxxBass, MaxxTreble, MaxxStereo, MaxxVolume, Trim/Output)
 * via Korg PA Global Mastering SysEx + Universal Master Volume.
 */
export function sendMaxxAudioMidi(maxx: MaxxAudioState): void {
  const active = maxx.enabled ? 1 : 0;
  const bass = clamp7((maxx.maxxBass / 100) * 127);
  const treble = clamp7((maxx.maxxTreble / 100) * 127);
  const stereo = clamp7((maxx.maxxStereo / 100) * 127);
  const vol = clamp7((maxx.maxxVolume / 100) * 127);
  const inTrim = dbToMidi7(maxx.inputTrimDb);
  const outTrim = dbToMidi7(maxx.outputDb);
  const limiter = maxx.limiterEnabled ? 1 : 0;

  midiEngine.sendRaw(
    [0xf0, 0x42, 0x30, 0x60, 0x01, 0x10, active, bass, treble, stereo, vol, inTrim, outTrim, limiter, 0xf7],
    `KORG MAXX AUDIO (${active ? 'ON' : 'BYPASS'}): Bass ${maxx.maxxBass}% · Treb ${maxx.maxxTreble}% · Stereo ${maxx.maxxStereo}% · Vol ${maxx.maxxVolume}%`,
    'sysex'
  );
}

/**
 * Sends both Master 7-Band EQ and MaxxAudio Mastering state together (e.g. on Preset recall / Default Preset).
 */
export function sendFullMasteringSuiteMidi(state: MasteringState): void {
  sendFullMasterEqMidi(state.bands, state.masterEqEnabled);
  window.setTimeout(() => {
    sendMaxxAudioMidi(state.maxxAudio);
  }, 8);
}

/**
 * Computes acoustic Biquad EQ frequency response (in dB) at a given frequency (Hz)
 * across all enabled bands: Band 1 acts as Low-Shelf, Bands 2..6 as Peaking Bells, Band 7 as High-Shelf.
 */
export function computeTotalEqDbAtFreq(freqHz: number, bands: EqBandState[], masterEqEnabled: boolean): number {
  if (!masterEqEnabled) return 0;
  let totalDb = 0;

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (!b.enabled || Math.abs(b.gainDb) < 0.01) continue;

    const f0 = Math.max(20, Math.min(20000, b.freqHz));
    const q = Math.max(0.4, Math.min(10, b.q));
    const gain = b.gainDb;

    if (i === 0) {
      // Low Shelf smooth transition centered at f0
      const ratio = freqHz / f0;
      const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
      const weight = 1 / (1 + Math.pow(ratio, 2 * slope));
      totalDb += gain * weight;
    } else if (i === bands.length - 1) {
      // High Shelf smooth transition centered at f0
      const ratio = f0 / Math.max(1, freqHz);
      const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
      const weight = 1 / (1 + Math.pow(ratio, 2 * slope));
      totalDb += gain * weight;
    } else {
      // Parametric Bell magnitude response in log-frequency space
      const octaves = Math.log2(freqHz / f0);
      const bandwidth = 1 / (0.65 * q);
      const bell = Math.exp(-Math.pow(octaves / bandwidth, 2) * 2.1);
      totalDb += gain * bell;
    }
  }

  return Math.max(-18, Math.min(18, totalDb));
}

export function computeSingleBandDbAtFreq(freqHz: number, band: EqBandState, index: number): number {
  if (!band.enabled || Math.abs(band.gainDb) < 0.01) return 0;
  const f0 = Math.max(20, Math.min(20000, band.freqHz));
  const q = Math.max(0.4, Math.min(10, band.q));
  if (index === 0) {
    const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
    return band.gainDb / (1 + Math.pow(freqHz / f0, 2 * slope));
  }
  if (index === 6) {
    const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
    return band.gainDb / (1 + Math.pow(f0 / Math.max(1, freqHz), 2 * slope));
  }
  const octaves = Math.log2(freqHz / f0);
  const bandwidth = 1 / (0.65 * q);
  return band.gainDb * Math.exp(-Math.pow(octaves / bandwidth, 2) * 2.1);
}
