import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  KorgSetFileEntry,
  LoadedKorgSet,
  IndividualSoundEntry,
  inspectIndividualSoundsInBinaryFile,
  inspectKorgFileHeader,
  isHiddenOsMetadataPath,
  readSetFromFileList,
  readSetFromZip,
  resolveDependenciesFromSourceSet,
  triggerWebBlobDownload,
  uint8ArrayToBase64,
} from './korgSetEngine';

export interface ExtractedKorgAudioSample {
  id: string;
  name: string;
  displayTitle: string;
  instrumentName: string | null;
  multisampleName: string | null;
  programName: string | null;
  rootKeyMidi: number | null;
  rootKeyLabel: string | null;
  sourceFileName: string;
  sourceRelativePath: string;
  sourceSampleRate: number;
  targetSampleRate: 44100;
  bitDepth: 16;
  channels: 1;
  byteOffset: number;
  rawPcmByteLength: number;
  sampleCount: number;
  durationSeconds: number;
  sizeKb: number;
  peakAmplitude: number;
  wasDecompressed: boolean;
  wavBytes: Uint8Array;
  wavBlob: Blob;
  suggestedFileName: string;
}

export interface KorgPcmExtractionResult {
  sourceEntry: KorgSetFileEntry;
  samples: ExtractedKorgAudioSample[];
  errorAr: string | null;
  errorEn: string | null;
}

export interface BatchExtractorOutcome {
  sourceLabel: string;
  filesScanned: number;
  samples: ExtractedKorgAudioSample[];
  skippedEncryptedFiles: string[];
  errorAr: string | null;
  errorEn: string | null;
}

const VALID_KORG_SAMPLE_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 31250, 32000, 44100, 48000, 64000, 88200, 96000,
]);

const NOISE_SAMPLE_NAMES = new Set([
  'KORG', 'KORF', 'PCM1', 'KMP1', 'KSF1', 'SMP1', 'SMD1', 'KSD1', 'KSD2',
  'DSP1', 'MSP1', 'MNO1', 'RLP1', 'PDL1', 'KSC1',
  'OC31', 'OC32', 'DATA', 'SDAT', 'WAVE', 'RIFF', 'FMT ', 'SMPL', 'HEAD',
  'HEADER', 'ZLIB', 'KCP1', 'COMP', 'ENCR', 'KCRYPT', 'PA3X', 'PA4X',
  'PA5X', 'PA600', 'PA700', 'PA900', 'PA1000', 'KRONOS', 'USER', 'EMPTY', 'NONE',
]);

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiNoteToNoteName(midiNote: number | null | undefined): string | null {
  if (midiNote === null || midiNote === undefined || !Number.isInteger(midiNote)) return null;
  if (midiNote < 12 || midiNote > 115) return null;
  const noteName = NOTE_NAMES_SHARP[midiNote % 12];
  const octave = Math.floor(midiNote / 12) - 1;
  return `${noteName}${octave}`;
}

function parseExplicitNoteFromLabel(label: string): { midi: number; label: string } | null {
  const m = label.match(/(?:^|[\s_\-.(])([A-Ga-g])([#b]?)(-1|[0-8])(?=$|[\s_\-.)])/);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const accidental = m[2];
  const octave = parseInt(m[3], 10);
  const baseMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = baseMap[letter];
  if (semitone === undefined) return null;
  if (accidental === '#') semitone += 1;
  else if (accidental === 'b') semitone -= 1;
  const midi = (octave + 1) * 12 + semitone;
  const canonical = midiNoteToNoteName(midi);
  if (!canonical) return null;
  return { midi, label: canonical };
}

function buildDisplayTitleForSample(
  instrumentName: string | null,
  sampleName: string,
  sourceFileName: string,
  samplesInSameFile: number
): string {
  const cleanInst = instrumentName?.trim() || null;
  const fileStemUpper = stripExtension(sourceFileName).toUpperCase();
  const sampleUpper = sampleName.trim().toUpperCase();
  const isGenericSample =
    !sampleName.trim() ||
    /^SAMPLE_\d+$/i.test(sampleName.trim()) ||
    sampleUpper === fileStemUpper;

  if (cleanInst) {
    if (samplesInSameFile > 1 && !isGenericSample && sampleUpper !== cleanInst.toUpperCase()) {
      return `${cleanInst} — ${sampleName}`;
    }
    if (cleanInst.toUpperCase() !== fileStemUpper) {
      return `${cleanInst} — ${sourceFileName}`;
    }
    return sourceFileName;
  }

  if (!isGenericSample) {
    return `${sampleName} — ${sourceFileName}`;
  }
  return sampleName || sourceFileName;
}

export function sanitizeWavFileName(rawName: string, fallback: string = 'KORG_SAMPLE'): string {
  const cleaned = rawName
    .replace(/\.wav$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
  return `${base}.wav`;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 32 && b <= 126) out += String.fromCharCode(b);
  }
  return out.trim();
}

function isCleanSampleLabel(label: string): boolean {
  const s = label.trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 24) return false;
  if (!/[A-Za-z0-9]/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/[^A-Za-z0-9 _\-.+#()/']/.test(s)) return false;
  const upper = s.toUpperCase();
  if (NOISE_SAMPLE_NAMES.has(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  return true;
}

function matchTagAt(bytes: Uint8Array, offset: number, tag: string): boolean {
  if (offset < 0 || offset + tag.length > bytes.length) return false;
  for (let i = 0; i < tag.length; i++) {
    if (bytes[offset + i] !== tag.charCodeAt(i)) return false;
  }
  return true;
}

function readU32BE(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, false);
}

function readU32LE(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, true);
}

function readU16BE(view: DataView, offset: number): number {
  if (offset < 0 || offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, false);
}

function findTagOffset(bytes: Uint8Array, tag: string, start: number, maxEnd: number): number {
  const limit = Math.min(bytes.length - tag.length, maxEnd);
  for (let i = Math.max(0, start); i <= limit; i++) {
    if (matchTagAt(bytes, i, tag)) return i;
  }
  return -1;
}

/**
 * Verifies whether a byte region contains real 16-bit Big-Endian signed PCM audio
 * rather than ASCII text, zero padding, or high-entropy encrypted/compressed noise.
 */
function analyzeBigEndianPcmRegion(
  bytes: Uint8Array,
  start: number,
  lengthBytes: number
): {
  isValidAudio: boolean;
  peak: number;
  rms: number;
  beScore: number;
  leScore: number;
} {
  const safeStart = Math.max(0, start);
  const safeLen = Math.min(lengthBytes, bytes.length - safeStart) & ~1;
  if (safeLen < 128) {
    return { isValidAudio: false, peak: 0, rms: 0, beScore: 0, leScore: 0 };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset + safeStart, safeLen);
  const totalSamples = safeLen / 2;
  const checkSamples = Math.min(totalSamples, 16384);
  const step = totalSamples > checkSamples ? Math.max(1, Math.floor(totalSamples / checkSamples)) : 1;

  let peak = 0;
  let sumSq = 0;
  let diffBE = 0;
  let diffLE = 0;
  let count = 0;
  let prevBE = view.getInt16(0, false);
  let prevLE = view.getInt16(0, true);
  let asciiCount = 0;

  for (let s = 0; s < totalSamples; s += step) {
    const bytePos = s * 2;
    const sampleBE = view.getInt16(bytePos, false);
    const sampleLE = view.getInt16(bytePos, true);
    const absBE = Math.abs(sampleBE);
    if (absBE > peak) peak = absBE;
    sumSq += sampleBE * sampleBE;

    if (s > 0 && step === 1) {
      diffBE += Math.abs(sampleBE - prevBE);
      diffLE += Math.abs(sampleLE - prevLE);
    } else if (s + 1 < totalSamples) {
      const nextBE = view.getInt16((s + 1) * 2, false);
      const nextLE = view.getInt16((s + 1) * 2, true);
      diffBE += Math.abs(nextBE - sampleBE);
      diffLE += Math.abs(nextLE - sampleLE);
    }
    prevBE = sampleBE;
    prevLE = sampleLE;

    const b0 = bytes[safeStart + bytePos];
    const b1 = bytes[safeStart + bytePos + 1];
    if ((b0 >= 0x20 && b0 <= 0x7e) || b0 === 0x00) asciiCount++;
    if ((b1 >= 0x20 && b1 <= 0x7e) || b1 === 0x00) asciiCount++;
    count++;
  }

  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const avgDiffBE = count > 0 ? diffBE / count : 0;
  const avgDiffLE = count > 0 ? diffLE / count : 0;
  const mostlyAsciiOrZero = count > 0 && asciiCount / (count * 2) > 0.94 && peak < 18000;

  const notEncryptedWhiteNoise = avgDiffBE < 17500 || avgDiffBE <= avgDiffLE * 0.85;
  const isValidAudio = peak >= 48 && rms >= 10 && !mostlyAsciiOrZero && notEncryptedWhiteNoise;

  return {
    isValidAudio,
    peak,
    rms,
    beScore: avgDiffBE,
    leScore: avgDiffLE,
  };
}

/**
 * Decodes genuine raw Korg Big-Endian PCM bytes (16-bit Mono/Stereo or 8-bit Mono/Stereo)
 * into Int16Array Mono, optionally resamples linearly to 44100 Hz if source rate differs,
 * and writes a 100% compliant 16-bit Little-Endian Mono 44100 Hz RIFF/WAVE file.
 */
export function buildWavFromBigEndianPcm(
  pcmBytes: Uint8Array,
  sourceSampleRate: number = 44100,
  sourceBitDepth: 8 | 16 = 16,
  sourceChannels: 1 | 2 = 1
): {
  wavBytes: Uint8Array;
  wavBlob: Blob;
  sampleCount: number;
  durationSeconds: number;
  peakAmplitude: number;
} {
  const bytesPerSample = sourceBitDepth === 8 ? 1 : 2;
  const frameStride = bytesPerSample * sourceChannels;
  const frameCount = Math.floor(pcmBytes.byteLength / frameStride);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, frameCount * frameStride);

  const validSrcRate = VALID_KORG_SAMPLE_RATES.has(sourceSampleRate)
    ? sourceSampleRate
    : 44100;

  const srcSamples = new Int16Array(frameCount);
  let peakAmplitude = 0;

  for (let i = 0; i < frameCount; i++) {
    const off = i * frameStride;
    let monoVal = 0;

    if (sourceBitDepth === 8) {
      if (sourceChannels === 2) {
        const l = view.getInt8(off) * 256;
        const r = view.getInt8(off + 1) * 256;
        monoVal = Math.round((l + r) * 0.5);
      } else {
        monoVal = view.getInt8(off) * 256;
      }
    } else {
      if (sourceChannels === 2) {
        const l = view.getInt16(off, false);
        const r = view.getInt16(off + 2, false);
        monoVal = Math.round((l + r) * 0.5);
      } else {
        monoVal = view.getInt16(off, false);
      }
    }

    const clamped = Math.max(-32768, Math.min(32767, monoVal));
    srcSamples[i] = clamped;
    const absVal = clamped < 0 ? -clamped : clamped;
    if (absVal > peakAmplitude) peakAmplitude = absVal;
  }

  let outSamples: Int16Array;
  if (validSrcRate === 44100 || frameCount < 2) {
    outSamples = srcSamples;
  } else {
    const ratio = 44100 / validSrcRate;
    const outCount = Math.max(1, Math.round(frameCount * ratio));
    outSamples = new Int16Array(outCount);
    const step = (frameCount - 1) / Math.max(1, outCount - 1);
    for (let i = 0; i < outCount; i++) {
      const pos = i * step;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = srcSamples[idx];
      const s1 = idx + 1 < frameCount ? srcSamples[idx + 1] : s0;
      const interp = Math.round(s0 + (s1 - s0) * frac);
      outSamples[i] = Math.max(-32768, Math.min(32767, interp));
    }
  }

  const targetCount = outSamples.length;
  const dataByteLength = targetCount * 2;
  const totalWavBytes = 44 + dataByteLength;
  const wavBuffer = new ArrayBuffer(totalWavBytes);
  const wavView = new DataView(wavBuffer);
  const wavBytes = new Uint8Array(wavBuffer);

  // Standard 44-byte RIFF / WAVE Header (16-bit Little-Endian Mono @ 44100 Hz)
  wavBytes[0] = 0x52; wavBytes[1] = 0x49; wavBytes[2] = 0x46; wavBytes[3] = 0x46; // "RIFF"
  wavView.setUint32(4, 36 + dataByteLength, true);
  wavBytes[8] = 0x57; wavBytes[9] = 0x41; wavBytes[10] = 0x56; wavBytes[11] = 0x45; // "WAVE"
  wavBytes[12] = 0x66; wavBytes[13] = 0x6d; wavBytes[14] = 0x74; wavBytes[15] = 0x20; // "fmt "
  wavView.setUint32(16, 16, true); // PCM fmt chunk size
  wavView.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  wavView.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  wavView.setUint32(24, 44100, true); // SampleRate = 44100 Hz
  wavView.setUint32(28, 88200, true); // ByteRate = 44100 * 1 * 2
  wavView.setUint16(32, 2, true); // BlockAlign = 2
  wavView.setUint16(34, 16, true); // BitsPerSample = 16
  wavBytes[36] = 0x64; wavBytes[37] = 0x61; wavBytes[38] = 0x74; wavBytes[39] = 0x61; // "data"
  wavView.setUint32(40, dataByteLength, true);

  for (let i = 0; i < targetCount; i++) {
    wavView.setInt16(44 + i * 2, outSamples[i], true);
  }

  return {
    wavBytes,
    wavBlob: new Blob([wavBytes], { type: 'audio/wav' }),
    sampleCount: targetCount,
    durationSeconds: targetCount / 44100,
    peakAmplitude,
  };
}

/**
 * Attempts real zlib decompression if a Korg Kronos/Pa4X/Pa1000 container holds
 * standard zlib streams (0x78 0x9C / 0x78 0xDA / 0x78 0x01 / 0x78 0x5E).
 */
async function tryDecompressZlibPcm(bytes: Uint8Array): Promise<{
  bytes: Uint8Array;
  wasDecompressed: boolean;
}> {
  if (typeof DecompressionStream === 'undefined' || bytes.length < 24) {
    return { bytes, wasDecompressed: false };
  }

  const candidateOffsets = [0, 8, 12, 16, 20, 24, 32, 48, 64];
  for (const off of candidateOffsets) {
    if (off + 6 >= bytes.length) continue;
    const b0 = bytes[off];
    const b1 = bytes[off + 1];
    if (b0 === 0x78 && (b1 === 0x9c || b1 === 0xda || b1 === 0x01 || b1 === 0x5e)) {
      try {
        const compressedSlice = new Uint8Array(bytes.subarray(off));
        const ds = new DecompressionStream('deflate');
        const inflated = await new Response(
          new Blob([compressedSlice]).stream().pipeThrough(ds)
        ).arrayBuffer();
        const out = new Uint8Array(inflated);
        if (out.byteLength >= 256) {
          return { bytes: out, wasDecompressed: true };
        }
      } catch {
        // Continue checking other offsets
      }
    }
  }

  return { bytes, wasDecompressed: false };
}

interface RawDetectedSampleBlock {
  name: string;
  byteOffset: number;
  byteLength: number;
  sampleRate: number;
  bitDepth: 8 | 16;
  channels: 1 | 2;
  rootKeyMidi?: number | null;
}

function detectSampleRateInWindow(bytes: Uint8Array, start: number, end: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.length - 4, end);

  for (let i = safeStart; i <= safeEnd; i++) {
    const u32 = view.getUint32(i, false);
    if (VALID_KORG_SAMPLE_RATES.has(u32)) return u32;
    const u16 = view.getUint16(i, false);
    if (VALID_KORG_SAMPLE_RATES.has(u16)) return u16;
  }
  return 44100;
}

function findPcmPayloadStart(bytes: Uint8Array, minOffset: number, maxScanEnd: number): number {
  const limit = Math.min(bytes.length - 256, maxScanEnd);
  const probeSize = 1024;
  for (let off = Math.max(0, minOffset & ~1); off <= limit; off += 16) {
    const check = analyzeBigEndianPcmRegion(
      bytes,
      off,
      Math.min(probeSize, bytes.length - off)
    );
    if (check.isValidAudio && check.beScore <= check.leScore * 1.15) {
      return off;
    }
  }
  return Math.max(0, minOffset & ~1);
}

/**
 * Strategy 1: Official Korg .KSF (Kronos/Triton/OASYS) & Pa IFF chunks:
 * Handles SMP1 + optional DSP1/MSP1/PDL1 + SMD1 (exact 12-byte SMD1 header:
 * sampleRate BE u32, attr u8, bitDepth u8, channels u8, reserved u8, numSamples BE u32)
 * as well as KORG/KORF PCM1/KSF1 chunks.
 */
function scanKorgSmp1Smd1Chunks(bytes: Uint8Array): RawDetectedSampleBlock[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: RawDetectedSampleBlock[] = [];
  let pos = 0;

  while (pos + 16 < bytes.length) {
    if (matchTagAt(bytes, pos, 'SMP1')) {
      const smpSize = readU32BE(view, pos + 4);
      const validSmpSize = smpSize >= 16 && smpSize <= 4096 && pos + 8 + smpSize <= bytes.length;
      const nameCandidate = readAscii(bytes, pos + 8, 16);
      const afterSmp = validSmpSize ? pos + 8 + smpSize + (smpSize % 2) : pos + 32;

      // Walk intermediate chunks (e.g. DSP1 / MSP1 / PDL1) until SMD1 or DATA
      let scanPos = afterSmp;
      let smdPos = -1;
      for (let hops = 0; hops < 6 && scanPos + 8 < bytes.length; hops++) {
        if (
          matchTagAt(bytes, scanPos, 'SMD1') ||
          matchTagAt(bytes, scanPos, 'DATA') ||
          matchTagAt(bytes, scanPos, 'SDAT')
        ) {
          smdPos = scanPos;
          break;
        }
        const tag = readAscii(bytes, scanPos, 4);
        const sz = readU32BE(view, scanPos + 4);
        if (/^[A-Z0-9]{4}$/.test(tag) && sz >= 4 && scanPos + 8 + sz <= bytes.length) {
          scanPos = scanPos + 8 + sz + (sz % 2);
        } else {
          break;
        }
      }

      if (smdPos < 0) {
        const searchMax = Math.min(bytes.length - 12, afterSmp + 256);
        for (let s = Math.max(pos + 12, afterSmp - 8); s <= searchMax; s++) {
          if (matchTagAt(bytes, s, 'SMD1') || matchTagAt(bytes, s, 'DATA') || matchTagAt(bytes, s, 'SDAT')) {
            smdPos = s;
            break;
          }
        }
      }

      if (smdPos >= 0 && smdPos + 20 < bytes.length) {
        const smdSize = readU32BE(view, smdPos + 4);
        const chunkEnd =
          smdSize >= 24 && smdPos + 8 + smdSize <= bytes.length
            ? smdPos + 8 + smdSize
            : bytes.length;

        const hdrRate = readU32BE(view, smdPos + 8);
        const hdrBits = bytes[smdPos + 13];
        const hdrChannels = bytes[smdPos + 14];
        const hdrReservedKey = bytes[smdPos + 15];
        const hdrSamples = readU32BE(view, smdPos + 16);

        const resolvedName = isCleanSampleLabel(nameCandidate)
          ? nameCandidate
          : `SAMPLE_${String(found.length + 1).padStart(2, '0')}`;
        const labelNote = parseExplicitNoteFromLabel(resolvedName)?.midi ?? null;
        const smdKey =
          hdrReservedKey >= 21 && hdrReservedKey <= 108 ? hdrReservedKey : null;
        const rootKeyMidi = smdKey ?? labelNote;

        const isExactSmd1Header =
          matchTagAt(bytes, smdPos, 'SMD1') &&
          VALID_KORG_SAMPLE_RATES.has(hdrRate) &&
          (hdrBits === 8 || hdrBits === 16) &&
          (hdrChannels === 1 || hdrChannels === 2) &&
          hdrSamples >= 64 &&
          smdPos + 20 + hdrSamples * (hdrBits / 8) * hdrChannels <= bytes.length + 16;

        if (isExactSmd1Header) {
          const byteLen = Math.min(
            hdrSamples * (hdrBits / 8) * hdrChannels,
            bytes.length - (smdPos + 20)
          );
          if (byteLen >= 128) {
            found.push({
              name: resolvedName,
              byteOffset: smdPos + 20,
              byteLength: byteLen,
              sampleRate: hdrRate,
              bitDepth: hdrBits as 8 | 16,
              channels: hdrChannels as 1 | 2,
              rootKeyMidi,
            });
            pos = chunkEnd;
            continue;
          }
        }

        const sampleRate = detectSampleRateInWindow(bytes, smdPos + 8, smdPos + 32);
        const payloadStart = findPcmPayloadStart(bytes, smdPos + 16, smdPos + 64);
        const payloadLen = (chunkEnd - payloadStart) & ~1;

        if (payloadLen >= 128) {
          const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(payloadLen, 16384));
          if (check.isValidAudio) {
            found.push({
              name: resolvedName,
              byteOffset: payloadStart,
              byteLength: payloadLen,
              sampleRate,
              bitDepth: 16,
              channels: 1,
              rootKeyMidi,
            });
            pos = chunkEnd;
            continue;
          }
        }
      }
      pos += 4;
      continue;
    }

    if (
      matchTagAt(bytes, pos, 'SMD1') ||
      matchTagAt(bytes, pos, 'PCM1') ||
      matchTagAt(bytes, pos, 'KSF1')
    ) {
      const chunkSize = readU32BE(view, pos + 4);
      if (chunkSize >= 256 && pos + 8 + chunkSize <= bytes.length) {
        const chunkEnd = pos + 8 + chunkSize;
        const maybeName = readAscii(bytes, pos + 8, 24);
        const sampleRate = detectSampleRateInWindow(bytes, pos + 8, pos + 64);
        const payloadStart = findPcmPayloadStart(bytes, pos + 16, pos + 128);
        const payloadLen = (chunkEnd - payloadStart) & ~1;
        if (payloadLen >= 128) {
          const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(payloadLen, 16384));
          if (check.isValidAudio) {
            found.push({
              name: isCleanSampleLabel(maybeName)
                ? maybeName
                : `SAMPLE_${String(found.length + 1).padStart(2, '0')}`,
              byteOffset: payloadStart,
              byteLength: payloadLen,
              sampleRate,
              bitDepth: 16,
              channels: 1,
            });
            pos = chunkEnd;
            continue;
          }
        }
      }
    }

    pos++;
  }

  return found;
}

/**
 * Strategy 2: Korg Pa KORF / Multi-Sample embedded sample header scanner.
 */
function scanKorgPaSampleHeaders(bytes: Uint8Array): RawDetectedSampleBlock[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: RawDetectedSampleBlock[] = [];
  const usedOffsets = new Set<number>();

  let i = 0;
  while (i + 64 < bytes.length) {
    const b = bytes[i];
    const prev = i > 0 ? bytes[i - 1] : 0;
    if (b >= 0x41 && b <= 0x7a && (prev === 0x00 || i % 16 === 0 || prev < 0x20)) {
      let j = i;
      while (j < bytes.length && j - i < 24 && bytes[j] >= 0x20 && bytes[j] <= 0x7e) {
        j++;
      }
      const next = j < bytes.length ? bytes[j] : 0;
      const rawName = readAscii(bytes, i, j - i);
      if ((next === 0x00 || j - i >= 8) && isCleanSampleLabel(rawName)) {
        const metaEnd = Math.min(bytes.length - 8, j + 64);
        let detectedRate = 0;
        let candidateByteLen = 0;

        for (let m = j; m <= metaEnd; m++) {
          const r32 = readU32BE(view, m);
          if (!detectedRate && VALID_KORG_SAMPLE_RATES.has(r32)) {
            detectedRate = r32;
          } else if (!detectedRate) {
            const r16 = readU16BE(view, m);
            if (VALID_KORG_SAMPLE_RATES.has(r16)) {
              detectedRate = r16;
            }
          }
        }

        if (detectedRate > 0) {
          for (let m = j; m <= metaEnd; m += 2) {
            const valBE = readU32BE(view, m);
            const valLE = readU32LE(view, m);
            if (valBE === detectedRate || valLE === detectedRate) continue;

            for (const candidateFrames of [valBE, valBE / 2, valLE, valLE / 2]) {
              if (!Number.isInteger(candidateFrames)) continue;
              const byteLen = candidateFrames * 2;
              if (byteLen >= 512 && i + 32 + byteLen <= bytes.length + 128) {
                candidateByteLen = Math.min(byteLen, bytes.length - (i + 32)) & ~1;
                break;
              }
            }
            if (candidateByteLen > 0) break;
          }

          if (candidateByteLen >= 512) {
            const payloadStart = findPcmPayloadStart(bytes, j + 8, Math.min(bytes.length - 256, j + 128));
            const safeLen = Math.min(candidateByteLen, bytes.length - payloadStart) & ~1;
            if (safeLen >= 256 && !usedOffsets.has(payloadStart)) {
              const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(safeLen, 16384));
              if (check.isValidAudio) {
                usedOffsets.add(payloadStart);
                found.push({
                  name: rawName,
                  byteOffset: payloadStart,
                  byteLength: safeLen,
                  sampleRate: detectedRate,
                  bitDepth: 16,
                  channels: 1,
                });
                i = payloadStart + safeLen;
                continue;
              }
            }
          }
        }
      }
    }
    i++;
  }

  return found;
}

/**
 * Strategy 3: Direct KORG .PCM / .KSF single contiguous 16-bit Big-Endian PCM extractor.
 */
function extractSingleContinuousKorgPcm(
  bytes: Uint8Array,
  entry: KorgSetFileEntry,
  hintNames: string[]
): RawDetectedSampleBlock[] {
  if (bytes.length < 256) return [];

  const headerScanLimit = Math.min(bytes.length, 512);
  let detectedName = '';
  for (let off = 8; off < headerScanLimit - 4; off++) {
    const b = bytes[off];
    const prev = bytes[off - 1];
    if (b >= 0x41 && b <= 0x7a && (prev === 0x00 || prev < 0x20 || off === 8 || off === 16 || off === 32)) {
      const candidate = readAscii(bytes, off, 24);
      if (isCleanSampleLabel(candidate)) {
        detectedName = candidate;
        break;
      }
    }
  }

  if (!detectedName && hintNames.length > 0) {
    detectedName = hintNames[0];
  }
  if (!detectedName) {
    detectedName = stripExtension(entry.fileName);
  }

  const sampleRate = detectSampleRateInWindow(bytes, 0, headerScanLimit);
  const isKorgHeader = matchTagAt(bytes, 0, 'KORF') || matchTagAt(bytes, 0, 'KORG');
  const minStart = isKorgHeader ? 32 : 0;
  const payloadStart = findPcmPayloadStart(bytes, minStart, Math.min(bytes.length - 128, 2048));
  const payloadLen = (bytes.length - payloadStart) & ~1;
  if (payloadLen < 128) return [];

  const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(payloadLen, 32768));
  if (!check.isValidAudio) {
    return [];
  }

  return [
    {
      name: detectedName,
      byteOffset: payloadStart,
      byteLength: payloadLen,
      sampleRate,
      bitDepth: 16,
      channels: 1,
    },
  ];
}

/**
 * Extracts all real, non-synthetic audio samples from a Korg .PCM or Kronos .KSF file
 * and converts each into a real 16-bit Little-Endian Mono 44100 Hz .WAV file.
 */
export async function extractRealSamplesFromPcmEntry(
  entry: KorgSetFileEntry,
  hintNames: string[] = []
): Promise<KorgPcmExtractionResult> {
  const { bytes: workingBytes, wasDecompressed } = await tryDecompressZlibPcm(entry.bytes);

  // Special case: file already wraps a valid RIFF/WAVE stream
  if (matchTagAt(workingBytes, 0, 'RIFF') && matchTagAt(workingBytes, 8, 'WAVE')) {
    const view = new DataView(workingBytes.buffer, workingBytes.byteOffset, workingBytes.byteLength);
    const fmtOff = findTagOffset(workingBytes, 'fmt ', 12, 128);
    const dataOff = findTagOffset(workingBytes, 'data', 12, 512);
    if (fmtOff > 0 && dataOff > 0 && dataOff + 8 < workingBytes.length) {
      const srcRate = readU32LE(view, fmtOff + 12) || 44100;
      const srcChannels = view.getUint16(fmtOff + 10, true) || 1;
      const srcBits = view.getUint16(fmtOff + 22, true) || 16;
      const dataLen = Math.min(readU32LE(view, dataOff + 4), workingBytes.length - (dataOff + 8));
      if (srcBits === 16 && dataLen >= 128) {
        const frameStride = srcChannels * 2;
        const frames = Math.floor(dataLen / frameStride);
        const monoBe = new Uint8Array(frames * 2);
        for (let f = 0; f < frames; f++) {
          const p = dataOff + 8 + f * frameStride;
          monoBe[f * 2] = workingBytes[p + 1];
          monoBe[f * 2 + 1] = workingBytes[p];
        }
        const wav = buildWavFromBigEndianPcm(monoBe, srcRate, 16, 1);
        const name = hintNames[0] || stripExtension(entry.fileName);
        const rootNote =
          parseExplicitNoteFromLabel(name) ||
          parseExplicitNoteFromLabel(entry.fileName);
        return {
          sourceEntry: entry,
          samples: [
            {
              id: `${entry.relativePath}::riff_0`,
              name,
              displayTitle: buildDisplayTitleForSample(hintNames[0] || null, name, entry.fileName, 1),
              instrumentName: hintNames[0] || null,
              multisampleName: null,
              programName: null,
              rootKeyMidi: rootNote?.midi ?? null,
              rootKeyLabel: rootNote?.label ?? null,
              sourceFileName: entry.fileName,
              sourceRelativePath: entry.relativePath,
              sourceSampleRate: srcRate,
              targetSampleRate: 44100,
              bitDepth: 16,
              channels: 1,
              byteOffset: dataOff + 8,
              rawPcmByteLength: dataLen,
              sampleCount: wav.sampleCount,
              durationSeconds: wav.durationSeconds,
              sizeKb: wav.wavBytes.byteLength / 1024,
              peakAmplitude: wav.peakAmplitude,
              wasDecompressed,
              wavBytes: wav.wavBytes,
              wavBlob: wav.wavBlob,
              suggestedFileName: sanitizeWavFileName(name),
            },
          ],
          errorAr: null,
          errorEn: null,
        };
      }
    }
  }

  let rawBlocks = scanKorgSmp1Smd1Chunks(workingBytes);
  if (rawBlocks.length === 0) {
    rawBlocks = scanKorgPaSampleHeaders(workingBytes);
  }
  if (rawBlocks.length === 0) {
    rawBlocks = extractSingleContinuousKorgPcm(workingBytes, entry, hintNames);
  }

  if (rawBlocks.length === 0) {
    const isEncryptedOrCompressed = entry.header.isPa4xCompressedOrEncrypted;
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: isEncryptedOrCompressed
        ? `ملف ${entry.fileName} مشفّر أو مضغوط بتشفير KCRYPT مغلق ولا يحتوي بيانات PCM خطية غير مشفرة.`
        : `لم يتم العثور على كتل صوت PCM حقيقية غير مشفرة داخل ${entry.fileName}.`,
      errorEn: isEncryptedOrCompressed
        ? `${entry.fileName} uses proprietary encryption/compression with no unencrypted linear PCM payload.`
        : `No valid unencrypted linear PCM audio blocks detected inside ${entry.fileName}.`,
    };
  }

  const samples: ExtractedKorgAudioSample[] = [];
  for (let idx = 0; idx < rawBlocks.length; idx++) {
    const blk = rawBlocks[idx];
    const pcmSlice = workingBytes.subarray(
      blk.byteOffset,
      Math.min(workingBytes.length, blk.byteOffset + blk.byteLength)
    );
    const wav = buildWavFromBigEndianPcm(pcmSlice, blk.sampleRate, blk.bitDepth, blk.channels);
    if (wav.peakAmplitude < 24 || wav.sampleCount < 48) continue;

    const noteFromName =
      parseExplicitNoteFromLabel(blk.name) ||
      parseExplicitNoteFromLabel(entry.fileName);
    const rootKeyMidi = blk.rootKeyMidi ?? noteFromName?.midi ?? null;
    const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);
    const hintInst = hintNames[0]?.trim() || null;

    samples.push({
      id: `${entry.relativePath}::smp_${idx}_${blk.byteOffset}`,
      name: blk.name,
      displayTitle: buildDisplayTitleForSample(
        hintInst,
        blk.name,
        entry.fileName,
        rawBlocks.length
      ),
      instrumentName: hintInst,
      multisampleName: null,
      programName: null,
      rootKeyMidi,
      rootKeyLabel,
      sourceFileName: entry.fileName,
      sourceRelativePath: entry.relativePath,
      sourceSampleRate: blk.sampleRate,
      targetSampleRate: 44100,
      bitDepth: 16,
      channels: 1,
      byteOffset: blk.byteOffset,
      rawPcmByteLength: pcmSlice.byteLength,
      sampleCount: wav.sampleCount,
      durationSeconds: wav.durationSeconds,
      sizeKb: wav.wavBytes.byteLength / 1024,
      peakAmplitude: wav.peakAmplitude,
      wasDecompressed,
      wavBytes: wav.wavBytes,
      wavBlob: wav.wavBlob,
      suggestedFileName: sanitizeWavFileName(
        rawBlocks.length === 1 ? blk.name : `${blk.name}_${idx + 1}`
      ),
    });
  }

  if (samples.length === 0) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: `البيانات الصوتية داخل ${entry.fileName} صامتة تماماً أو غير قابلة للفك المباشر.`,
      errorEn: `Audio payload inside ${entry.fileName} is completely silent or unreadable.`,
    };
  }

  return {
    sourceEntry: entry,
    samples,
    errorAr: null,
    errorEn: null,
  };
}

interface ParsedKmpZoneInfo {
  sampleRefUpper: string;
  origKeyMidi: number | null;
  topKeyMidi: number | null;
}

interface ParsedKmpDetailed {
  multiSampleName: string | null;
  referencedSampleNames: string[];
  zones: ParsedKmpZoneInfo[];
}

function isReasonableKeyPair(origCandidate: number, topCandidate: number): boolean {
  const o = origCandidate & 0x7f;
  const t = topCandidate & 0x7f;
  return o >= 21 && o <= 108 && t >= o && t <= 115 && t - o <= 72;
}

/**
 * Parses a Korg Kronos / Triton / Pa .KMP file to extract:
 * 1) Authentic MultiSample title (from MSP1 / KMP1 / header)
 * 2) Referenced .KSF / .PCM filenames and embedded sample tokens
 * 3) Original / Root Key (MIDI note 0..127 -> e.g. C4, A3, D4) from RLP1 keyzones
 */
function parseKmpDetailed(bytes: Uint8Array, fileName: string): ParsedKmpDetailed {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let multiSampleName: string | null = null;
  const zones: ParsedKmpZoneInfo[] = [];
  const refs = new Set<string>();

  // 1. Scan MSP1 + RLP1 IFF chunks (Kronos / Triton / OASYS .KMP format)
  let pos = 0;
  let expectedZones = 0;
  while (pos + 8 < bytes.length) {
    if (matchTagAt(bytes, pos, 'MSP1')) {
      const mspSize = readU32BE(view, pos + 4);
      const nameCandidate = readAscii(bytes, pos + 8, 16);
      if (!multiSampleName && isCleanSampleLabel(nameCandidate)) {
        multiSampleName = nameCandidate;
      }
      if (mspSize >= 18 && pos + 8 + mspSize <= bytes.length) {
        const countCandidate = bytes[pos + 8 + 17];
        if (countCandidate >= 1 && countCandidate <= 128) {
          expectedZones = countCandidate;
        }
        pos += 8 + mspSize + (mspSize % 2);
        continue;
      }
    }

    if (matchTagAt(bytes, pos, 'RLP1')) {
      const rlpSize = readU32BE(view, pos + 4);
      if (rlpSize >= 16 && pos + 8 + rlpSize <= bytes.length) {
        const rlpStart = pos + 8;
        const zoneSizesToTry: number[] = [];
        if (
          expectedZones > 0 &&
          rlpSize >= expectedZones * 14 &&
          rlpSize % expectedZones === 0
        ) {
          zoneSizesToTry.push(rlpSize / expectedZones);
        } else {
          for (const stdSize of [18, 20, 22, 24, 28, 32]) {
            if (rlpSize % stdSize === 0) zoneSizesToTry.push(stdSize);
          }
        }

        let parsedFromFixedRecords = false;
        for (const recSize of zoneSizesToTry) {
          if (recSize < 16 || recSize > 64) continue;
          const numRecs = Math.floor(rlpSize / recSize);
          const tempZones: ParsedKmpZoneInfo[] = [];

          for (let z = 0; z < numRecs; z++) {
            const recStart = rlpStart + z * recSize;
            const b0 = bytes[recStart];
            const b1 = bytes[recStart + 1];
            const nameAt6 = readAscii(bytes, recStart + 6, recSize - 6);
            const nameAt4 = readAscii(bytes, recStart + 4, recSize - 4);
            const nameAt0 = readAscii(bytes, recStart, Math.min(24, recSize - 4));

            let sampleToken = '';
            let origKeyMidi: number | null = null;
            let topKeyMidi: number | null = null;

            if (/\.(KSF|PCM)$/i.test(nameAt6) || isCleanSampleLabel(nameAt6)) {
              sampleToken = nameAt6;
              if (isReasonableKeyPair(b0, b1)) {
                origKeyMidi = b0 & 0x7f;
                topKeyMidi = b1 & 0x7f;
              } else if (isReasonableKeyPair(bytes[recStart + 2], bytes[recStart + 3])) {
                origKeyMidi = bytes[recStart + 2] & 0x7f;
                topKeyMidi = bytes[recStart + 3] & 0x7f;
              }
            } else if (/\.(KSF|PCM)$/i.test(nameAt4) || isCleanSampleLabel(nameAt4)) {
              sampleToken = nameAt4;
              if (isReasonableKeyPair(b0, b1)) {
                origKeyMidi = b0 & 0x7f;
                topKeyMidi = b1 & 0x7f;
              }
            } else if (/\.(KSF|PCM)$/i.test(nameAt0) || isCleanSampleLabel(nameAt0)) {
              sampleToken = nameAt0;
              for (let k = recStart + 12; k + 1 < recStart + recSize; k++) {
                if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                  origKeyMidi = bytes[k] & 0x7f;
                  topKeyMidi = bytes[k + 1] & 0x7f;
                  break;
                }
              }
            }

            if (sampleToken && !/^SKIPPED$/i.test(sampleToken)) {
              const upper = sampleToken.trim().toUpperCase();
              refs.add(upper);
              refs.add(stripExtension(upper));
              tempZones.push({
                sampleRefUpper: upper,
                origKeyMidi,
                topKeyMidi,
              });
            }
          }

          if (tempZones.length > 0) {
            zones.push(...tempZones);
            parsedFromFixedRecords = true;
            break;
          }
        }

        if (parsedFromFixedRecords) {
          pos += 8 + rlpSize + (rlpSize % 2);
          continue;
        }
      }
    }

    if (matchTagAt(bytes, pos, 'KMP1')) {
      const candidate = readAscii(bytes, pos + 8, 24);
      if (!multiSampleName && isCleanSampleLabel(candidate)) {
        multiSampleName = candidate;
      }
    }

    pos++;
  }

  // Fallback header scan for MultiSample name (e.g. Korg Pa KORF .KMP)
  if (!multiSampleName) {
    for (let off = 8; off < Math.min(bytes.length - 4, 256); off++) {
      const b = bytes[off];
      const prev = bytes[off - 1];
      if (b >= 0x41 && b <= 0x7a && (prev === 0x00 || prev < 0x20 || off === 16 || off === 32)) {
        const candidate = readAscii(bytes, off, 24);
        if (isCleanSampleLabel(candidate) && !/\.(KSF|PCM|KMP)$/i.test(candidate)) {
          multiSampleName = candidate;
          break;
        }
      }
    }
  }
  if (!multiSampleName) {
    const stem = stripExtension(fileName).trim();
    if (isCleanSampleLabel(stem)) multiSampleName = stem;
  }

  // 2. General ASCII .KSF / .PCM / sample token scan + nearby root-key inspection
  const maxBytes = Math.min(bytes.length, 512 * 1024);
  let i = 0;
  while (i < maxBytes) {
    if (bytes[i] >= 0x20 && bytes[i] <= 0x7e) {
      let j = i;
      while (j < maxBytes && j - i < 40 && bytes[j] >= 0x20 && bytes[j] <= 0x7e) {
        j++;
      }
      const chunk = readAscii(bytes, i, j - i);
      const extMatch = chunk.match(/[A-Za-z0-9_ .-]+\.(KSF|PCM|KMP)/gi);
      if (extMatch) {
        for (const m of extMatch) {
          const cleanUpper = m.trim().toUpperCase();
          refs.add(cleanUpper);
          refs.add(stripExtension(cleanUpper));

          if (!zones.some((z) => z.sampleRefUpper === cleanUpper)) {
            let detectedOrig: number | null = null;
            let detectedTop: number | null = null;
            for (let k = Math.max(0, i - 8); k <= i - 2; k++) {
              if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                detectedOrig = bytes[k] & 0x7f;
                detectedTop = bytes[k + 1] & 0x7f;
                break;
              }
            }
            if (detectedOrig === null) {
              for (let k = j + 1; k < Math.min(maxBytes - 1, j + 10); k++) {
                if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                  detectedOrig = bytes[k] & 0x7f;
                  detectedTop = bytes[k + 1] & 0x7f;
                  break;
                }
              }
            }
            zones.push({
              sampleRefUpper: cleanUpper,
              origKeyMidi: detectedOrig,
              topKeyMidi: detectedTop,
            });
          }
        }
      } else if (isCleanSampleLabel(chunk) && chunk !== multiSampleName) {
        const cleanUpper = chunk.toUpperCase();
        refs.add(cleanUpper);
        if (!zones.some((z) => z.sampleRefUpper === cleanUpper)) {
          let detectedOrig: number | null = null;
          let detectedTop: number | null = null;
          for (let k = Math.max(0, i - 6); k <= i - 2; k++) {
            if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
              detectedOrig = bytes[k] & 0x7f;
              detectedTop = bytes[k + 1] & 0x7f;
              break;
            }
          }
          if (detectedOrig === null) {
            for (let k = j + 1; k < Math.min(maxBytes - 1, j + 10); k++) {
              if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                detectedOrig = bytes[k] & 0x7f;
                detectedTop = bytes[k + 1] & 0x7f;
                break;
              }
            }
          }
          if (detectedOrig !== null) {
            zones.push({
              sampleRefUpper: cleanUpper,
              origKeyMidi: detectedOrig,
              topKeyMidi: detectedTop,
            });
          }
        }
      }
      i = j + 1;
      continue;
    }
    i++;
  }

  return {
    multiSampleName,
    referencedSampleNames: Array.from(refs),
    zones,
  };
}

/**
 * Parses a Kronos .KSC text script to extract referenced .KMP / .KSF entries.
 */
function parseKscScriptEntries(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const text = decoder.decode(bytes);
  const refs: string[] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const matches = trimmed.match(/[A-Za-z0-9_./\\ -]+\.(KMP|KSF|PCM)/gi);
    if (matches) {
      for (const m of matches) {
        const clean = m.replace(/\\/g, '/').split('/').pop()?.trim();
        if (clean) refs.push(clean.toUpperCase());
      }
    }
  }
  return refs;
}

/**
 * Resolves and extracts real .WAV samples for a MULTISMP/*.KMP or .KSF entry.
 */
export async function extractSamplesForKmpEntry(
  entry: KorgSetFileEntry,
  sourceSet: LoadedKorgSet | null
): Promise<KorgPcmExtractionResult> {
  if (entry.ext === 'PCM' || entry.ext === 'KSF') {
    return extractRealSamplesFromPcmEntry(entry);
  }
  if (!sourceSet) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: 'يرجى فتح مجلد السيت الكامل (.SET أو ملفات .KSF/.PCM) لقراءة عينات الصوت.',
      errorEn: 'Load the accompanying .KSF or .PCM files to extract real audio samples.',
    };
  }

  const { pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, [entry]);
  const parsedKmp = parseKmpDetailed(entry.bytes, entry.fileName);
  const refSet = new Set(parsedKmp.referencedSampleNames);
  const zoneByKey = new Map<string, ParsedKmpZoneInfo>();
  for (const z of parsedKmp.zones) {
    zoneByKey.set(z.sampleRefUpper, z);
    zoneByKey.set(stripExtension(z.sampleRefUpper), z);
  }

  const directKsfOrPcm = sourceSet.files.filter((f) => {
    if (f.ext !== 'KSF' && f.ext !== 'PCM' && f.folder !== 'PCM') return false;
    const upperName = f.fileName.toUpperCase();
    const upperBase = stripExtension(f.fileName).toUpperCase();
    return refSet.has(upperName) || refSet.has(upperBase);
  });

  const candidateAudioFiles =
    directKsfOrPcm.length > 0
      ? directKsfOrPcm
      : pcmFiles.length > 0
      ? pcmFiles
      : sourceSet.files.filter((f) => f.ext === 'KSF' || f.ext === 'PCM' || f.folder === 'PCM');

  if (candidateAudioFiles.length === 0) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: `ملف ${entry.fileName} هو خريطة مفاتيح (KMP) ولا توجد ملفات .KSF أو .PCM صوتية مرفقة معه.`,
      errorEn: `${entry.fileName} is a keymap (KMP) and no .KSF or .PCM sample data files were loaded with it.`,
    };
  }

  const hintStem = parsedKmp.multiSampleName || stripExtension(entry.fileName);
  const allSamples: ExtractedKorgAudioSample[] = [];
  let lastErrorAr: string | null = null;
  let lastErrorEn: string | null = null;

  for (const audioFile of candidateAudioFiles.slice(0, 12)) {
    const res = await extractRealSamplesFromPcmEntry(audioFile, [hintStem]);
    if (res.samples.length > 0) {
      for (const s of res.samples) {
        const z =
          zoneByKey.get(s.sourceFileName.toUpperCase()) ||
          zoneByKey.get(stripExtension(s.sourceFileName).toUpperCase()) ||
          zoneByKey.get(s.name.toUpperCase());
        const finalRootMidi = z?.origKeyMidi ?? s.rootKeyMidi;
        const finalRootLabel = midiNoteToNoteName(finalRootMidi);
        const inst = parsedKmp.multiSampleName || s.instrumentName || hintStem;
        const displayTitle = buildDisplayTitleForSample(
          inst,
          s.name,
          s.sourceFileName,
          res.samples.length
        );
        allSamples.push({
          ...s,
          multisampleName: parsedKmp.multiSampleName || s.multisampleName,
          instrumentName: inst,
          rootKeyMidi: finalRootMidi,
          rootKeyLabel: finalRootLabel,
          displayTitle,
          suggestedFileName: sanitizeWavFileName(
            finalRootLabel
              ? `${inst}_${finalRootLabel}_${stripExtension(s.sourceFileName)}`
              : `${inst}_${stripExtension(s.sourceFileName)}`
          ),
        });
      }
    } else {
      lastErrorAr = res.errorAr;
      lastErrorEn = res.errorEn;
    }
  }

  return {
    sourceEntry: entry,
    samples: allSamples,
    errorAr: allSamples.length > 0 ? null : lastErrorAr,
    errorEn: allSamples.length > 0 ? null : lastErrorEn,
  };
}

/**
 * Extracts all real audio samples across a LoadedKorgSet (supporting Kronos .KSC/.KSF/.KMP/.PCG
 * and Korg Pa .PCM/.KMP/.PCG/.ZIP containers), linking real Instrument / Program / Multisample names
 * and Root Keys (e.g. C4, A3, D4) onto each extracted WAV sample.
 */
export async function extractAllRealSamplesFromLoadedSet(
  loaded: LoadedKorgSet
): Promise<BatchExtractorOutcome> {
  const kscEntries = loaded.files.filter((f) => f.ext === 'KSC');
  const kmpEntries = loaded.files.filter((f) => f.ext === 'KMP');
  const pcgEntries = loaded.files.filter(
    (f) => f.ext === 'PCG' || f.folder === 'SOUND'
  );
  const audioEntries = loaded.files.filter(
    (f) => f.ext === 'KSF' || f.ext === 'PCM' || f.folder === 'PCM'
  );

  // 1. Parse .KSC script load order + .KMP Multisample names & Root Keys (RLP1 / KMP1)
  interface KmpAudioMeta {
    kmpPath: string;
    multisampleName: string;
    rootKeyMidi: number | null;
  }

  const kmpMetaByAudioKey = new Map<string, KmpAudioMeta>();
  const kmpNameByPath = new Map<string, string>();
  const orderedRefFiles: string[] = [];

  for (const ksc of kscEntries) {
    orderedRefFiles.push(...parseKscScriptEntries(ksc.bytes));
  }

  for (const kmp of kmpEntries) {
    const parsed = parseKmpDetailed(kmp.bytes, kmp.fileName);
    const label = parsed.multiSampleName || stripExtension(kmp.fileName);
    kmpNameByPath.set(kmp.relativePath, label);

    for (const z of parsed.zones) {
      const existing = kmpMetaByAudioKey.get(z.sampleRefUpper);
      const nextMeta: KmpAudioMeta = {
        kmpPath: kmp.relativePath,
        multisampleName: existing?.multisampleName || label,
        rootKeyMidi: existing?.rootKeyMidi ?? z.origKeyMidi,
      };
      kmpMetaByAudioKey.set(z.sampleRefUpper, nextMeta);
      const stem = stripExtension(z.sampleRefUpper);
      if (!kmpMetaByAudioKey.has(stem) || (kmpMetaByAudioKey.get(stem)?.rootKeyMidi == null && nextMeta.rootKeyMidi != null)) {
        kmpMetaByAudioKey.set(stem, nextMeta);
      }
    }

    for (const refName of parsed.referencedSampleNames) {
      if (!kmpMetaByAudioKey.has(refName)) {
        kmpMetaByAudioKey.set(refName, {
          kmpPath: kmp.relativePath,
          multisampleName: label,
          rootKeyMidi: null,
        });
      }
      const stem = stripExtension(refName);
      if (!kmpMetaByAudioKey.has(stem)) {
        kmpMetaByAudioKey.set(stem, {
          kmpPath: kmp.relativePath,
          multisampleName: label,
          rootKeyMidi: null,
        });
      }
    }
  }

  // 2. Parse .PCG Program / Instrument names & map them to linked KMPs and PCM/KSF files
  const programByPcmPath = new Map<string, string>();
  const programByKmpPath = new Map<string, string>();
  const programByToken = new Map<string, string>();

  for (const pcg of pcgEntries) {
    try {
      const inspection = inspectIndividualSoundsInBinaryFile(pcg, loaded);
      for (const snd of inspection.sounds) {
        const cleanProg = snd.name.trim();
        if (!cleanProg || NOISE_SAMPLE_NAMES.has(cleanProg.toUpperCase())) continue;

        for (const kmpPath of snd.linkedKmpPaths) {
          if (!programByKmpPath.has(kmpPath)) {
            programByKmpPath.set(kmpPath, cleanProg);
          }
          const kmpLabel = kmpNameByPath.get(kmpPath);
          if (kmpLabel && !programByToken.has(kmpLabel.toUpperCase())) {
            programByToken.set(kmpLabel.toUpperCase(), cleanProg);
          }
        }
        for (const pcmPath of snd.linkedPcmPaths) {
          if (!programByPcmPath.has(pcmPath)) {
            programByPcmPath.set(pcmPath, cleanProg);
          }
        }
        programByToken.set(cleanProg.toUpperCase(), cleanProg);
      }
    } catch {
      // Ignore malformed PCG headers cleanly
    }
  }

  if (audioEntries.length === 0) {
    const hasOnlyMetadata = kscEntries.length > 0 || kmpEntries.length > 0 || pcgEntries.length > 0;
    return {
      sourceLabel: loaded.setName,
      filesScanned: loaded.files.length,
      samples: [],
      skippedEncryptedFiles: [],
      errorAr: hasOnlyMetadata
        ? 'الملفات المختارة (.KSC / .KMP / .PCG) تحتوي أسماء وخرائط الأصوات فقط بدون ملفات الصوت الخام (.KSF أو .PCM). يرجى إضافة مجلد عينات .KSF أو .PCM معها.'
        : 'لم يتم العثور على ملفات عينات صوتية (.KSF أو .PCM) في الملفات المختارة.',
      errorEn: hasOnlyMetadata
        ? 'The selected .KSC / .KMP / .PCG files contain keymaps/metadata only without raw .KSF or .PCM audio data. Include the accompanying .KSF or .PCM files.'
        : 'No .KSF or .PCM audio sample files were found in the selection.',
    };
  }

  const samples: ExtractedKorgAudioSample[] = [];
  const skippedEncryptedFiles: string[] = [];
  const seenIds = new Set<string>();

  for (const audioFile of audioEntries) {
    const upperName = audioFile.fileName.toUpperCase();
    const upperStem = stripExtension(audioFile.fileName).toUpperCase();
    const kmpMeta = kmpMetaByAudioKey.get(upperName) || kmpMetaByAudioKey.get(upperStem);
    const hintList: string[] = [];
    if (kmpMeta?.multisampleName) hintList.push(kmpMeta.multisampleName);
    const directProg = programByPcmPath.get(audioFile.relativePath);
    if (directProg && !hintList.includes(directProg)) hintList.push(directProg);

    const res = await extractRealSamplesFromPcmEntry(audioFile, hintList);
    if (res.samples.length > 0) {
      const sameFileCount = res.samples.length;
      for (const s of res.samples) {
        if (seenIds.has(s.id)) continue;
        seenIds.add(s.id);

        const sampleMeta =
          kmpMeta ||
          kmpMetaByAudioKey.get(s.name.toUpperCase()) ||
          kmpMetaByAudioKey.get(stripExtension(s.name).toUpperCase());

        const multisampleName = sampleMeta?.multisampleName || s.multisampleName || null;
        const progFromKmp = sampleMeta?.kmpPath ? programByKmpPath.get(sampleMeta.kmpPath) : undefined;
        const progFromToken =
          programByToken.get(s.name.toUpperCase()) ||
          (multisampleName ? programByToken.get(multisampleName.toUpperCase()) : undefined);
        const programName = directProg || progFromKmp || progFromToken || null;

        // Prefer authentic Multisample or Program name for the musician-facing instrument label
        const instrumentName =
          programName && multisampleName && programName.toUpperCase() !== multisampleName.toUpperCase()
            ? multisampleName.length >= 3 && !/^USER\d+$/i.test(multisampleName)
              ? multisampleName
              : programName
            : programName || multisampleName || s.instrumentName;

        const rootKeyMidi =
          sampleMeta?.rootKeyMidi ??
          s.rootKeyMidi ??
          parseExplicitNoteFromLabel(s.name)?.midi ??
          parseExplicitNoteFromLabel(audioFile.fileName)?.midi ??
          null;
        const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);

        const displayTitle = buildDisplayTitleForSample(
          instrumentName,
          s.name,
          s.sourceFileName,
          sameFileCount
        );

        const wavBase = instrumentName
          ? rootKeyLabel
            ? `${instrumentName}_${rootKeyLabel}_${stripExtension(s.sourceFileName)}`
            : `${instrumentName}_${stripExtension(s.sourceFileName)}`
          : rootKeyLabel
          ? `${s.name}_${rootKeyLabel}`
          : s.name;

        samples.push({
          ...s,
          instrumentName,
          multisampleName,
          programName,
          rootKeyMidi,
          rootKeyLabel,
          displayTitle,
          suggestedFileName: sanitizeWavFileName(
            sameFileCount > 1 && instrumentName
              ? `${instrumentName}_${s.name}${rootKeyLabel ? `_${rootKeyLabel}` : ''}`
              : wavBase
          ),
        });
      }
    } else {
      skippedEncryptedFiles.push(audioFile.fileName);
    }
  }

  // Prioritize order if a .KSC script was included
  if (orderedRefFiles.length > 0 && samples.length > 1) {
    const rankMap = new Map<string, number>();
    orderedRefFiles.forEach((name, idx) => {
      if (!rankMap.has(name)) rankMap.set(name, idx);
    });
    samples.sort((a, b) => {
      const ra = rankMap.get(a.sourceFileName.toUpperCase()) ?? 99999;
      const rb = rankMap.get(b.sourceFileName.toUpperCase()) ?? 99999;
      return ra - rb;
    });
  }

  return {
    sourceLabel: loaded.setName,
    filesScanned: loaded.files.length,
    samples,
    skippedEncryptedFiles,
    errorAr:
      samples.length === 0
        ? skippedEncryptedFiles.length > 0
          ? `تعذر فك تشفير العينات في: ${skippedEncryptedFiles.slice(0, 4).join('، ')} (قد تكون محمية بتشفير Pa4X/Kronos مغلق).`
          : 'لم يتم العثور على عينات صوتية صالحة داخل الملفات المختارة.'
        : null,
    errorEn:
      samples.length === 0
        ? skippedEncryptedFiles.length > 0
          ? `Could not decode samples in: ${skippedEncryptedFiles.slice(0, 4).join(', ')} (proprietary encryption/compression).`
          : 'No valid linear PCM audio samples detected in the selected files.'
        : null,
  };
}

/**
 * Reads any combination of Kronos (.ksc, .ksf, .kmp) and Korg Pa (.pcm, .kmp, .pcg, .zip)
 * directly from a browser FileList and extracts all real WAV audio samples.
 */
export async function extractAllRealSamplesFromFileList(
  fileList: FileList
): Promise<BatchExtractorOutcome> {
  const arr = Array.from(fileList);
  if (arr.length === 0) {
    return {
      sourceLabel: 'EMPTY',
      filesScanned: 0,
      samples: [],
      skippedEncryptedFiles: [],
      errorAr: 'لم يتم اختيار أي ملف.',
      errorEn: 'No files selected.',
    };
  }

  // Support multi-file selection that may include a .zip alongside individual files
  if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) {
    const loaded = await readSetFromZip(arr[0]);
    return extractAllRealSamplesFromLoadedSet(loaded);
  }

  const allEntries: KorgSetFileEntry[] = [];
  for (const file of arr) {
    if (isHiddenOsMetadataPath(file.name)) continue;
    if (/\.zip$/i.test(file.name)) {
      const zip = await JSZip.loadAsync(file);
      const promises: Promise<void>[] = [];
      zip.forEach((relPath, obj) => {
        if (obj.dir || isHiddenOsMetadataPath(relPath)) return;
        promises.push(
          obj.async('uint8array').then((bytes) => {
            const fname = relPath.split('/').pop() || relPath;
            const ext = fname.includes('.') ? fname.split('.').pop()!.toUpperCase() : '';
            const folder =
              ext === 'PCM' ? 'PCM' : ext === 'KMP' || ext === 'KSF' ? 'MULTISMP' : ext === 'PCG' ? 'SOUND' : 'OTHER';
            allEntries.push({
              id: `${relPath}::${bytes.byteLength}`,
              folder,
              relativePath: relPath,
              fileName: fname,
              ext,
              sizeBytes: bytes.byteLength,
              bytes,
              contentHash: `${bytes.byteLength}`,
              header: inspectKorgFileHeader(bytes, fname, folder),
              sourceSetName: file.name,
            });
          })
        );
      });
      await Promise.all(promises);
    }
  }

  if (allEntries.length > 0) {
    const nonZipFiles = arr.filter((f) => !/\.zip$/i.test(f.name));
    if (nonZipFiles.length > 0) {
      for (const file of nonZipFiles) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
        const folder =
          ext === 'PCM' ? 'PCM' : ext === 'KMP' || ext === 'KSF' ? 'MULTISMP' : ext === 'PCG' ? 'SOUND' : 'OTHER';
        allEntries.push({
          id: `${file.name}::${bytes.byteLength}`,
          folder,
          relativePath: file.name,
          fileName: file.name,
          ext,
          sizeBytes: bytes.byteLength,
          bytes,
          contentHash: `${bytes.byteLength}`,
          header: inspectKorgFileHeader(bytes, file.name, folder),
          sourceSetName: file.name,
        });
      }
    }
    const loaded: LoadedKorgSet = {
      setName: arr[0].name,
      sourceType: 'folder',
      loadedAt: Date.now(),
      ignoredHiddenCount: 0,
      files: allEntries,
      totalBytes: allEntries.reduce((acc, e) => acc + e.sizeBytes, 0),
    };
    return extractAllRealSamplesFromLoadedSet(loaded);
  }

  const loaded = await readSetFromFileList(fileList);
  return extractAllRealSamplesFromLoadedSet(loaded);
}

export async function extractBestSampleForIndividualSound(
  sound: IndividualSoundEntry,
  sourceSet: LoadedKorgSet | null
): Promise<{
  sample: ExtractedKorgAudioSample | null;
  allLinkedSamples: ExtractedKorgAudioSample[];
  errorAr: string | null;
  errorEn: string | null;
}> {
  if (!sourceSet) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: 'السيت المصدر غير محمّل.',
      errorEn: 'Source SET is not loaded.',
    };
  }

  const byPath = new Map<string, KorgSetFileEntry>();
  for (const f of sourceSet.files) {
    byPath.set(f.relativePath, f);
  }

  const pcmEntries: KorgSetFileEntry[] = [];
  for (const p of sound.linkedPcmPaths) {
    const found = byPath.get(p);
    if (found) pcmEntries.push(found);
  }

  if (pcmEntries.length === 0 && sound.linkedKmpPaths.length > 0) {
    const kmpEntries = sound.linkedKmpPaths
      .map((p) => byPath.get(p))
      .filter((f): f is KorgSetFileEntry => Boolean(f));
    const { pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, kmpEntries);
    pcmEntries.push(...pcmFiles);
  }

  if (pcmEntries.length === 0) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: `الصوت "${sound.name}" صوت داخلي من ذاكرة الأورج (ROM) ولا يرتبط بعينة PCM خارجية في هذا السيت.`,
      errorEn: `"${sound.name}" uses internal keyboard ROM waveforms and has no linked external .PCM sample in this SET.`,
    };
  }

  const allLinkedSamples: ExtractedKorgAudioSample[] = [];
  let lastErrorAr: string | null = null;
  let lastErrorEn: string | null = null;

  for (const pcm of pcmEntries.slice(0, 6)) {
    const res = await extractRealSamplesFromPcmEntry(pcm, [sound.name]);
    if (res.samples.length > 0) {
      allLinkedSamples.push(...res.samples);
    } else {
      lastErrorAr = res.errorAr;
      lastErrorEn = res.errorEn;
    }
  }

  if (allLinkedSamples.length === 0) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: lastErrorAr || 'تعذر استخراج عينة WAV صالحة من ملفات PCM المرتبطة.',
      errorEn: lastErrorEn || 'Could not extract a valid WAV sample from linked PCM files.',
    };
  }

  const cleanSoundUpper = sound.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const matched =
    allLinkedSamples.find((s) => {
      const su = s.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return (
        su.length >= 3 &&
        cleanSoundUpper.length >= 3 &&
        (su.includes(cleanSoundUpper) || cleanSoundUpper.includes(su))
      );
    }) || allLinkedSamples[0];

  const renamedSample: ExtractedKorgAudioSample = {
    ...matched,
    suggestedFileName: sanitizeWavFileName(sound.name, stripExtension(matched.suggestedFileName)),
  };

  return {
    sample: renamedSample,
    allLinkedSamples,
    errorAr: null,
    errorEn: null,
  };
}

/**
 * Exports a real 16-bit LE Mono 44100 Hz .WAV file.
 * On Android APK (Capacitor.isNativePlatform()), writes directly to Directory.Cache
 * and immediately invokes Share.share so the musician can save to phone/USB OTG.
 */
export async function exportExtractedWavFile(
  sample: ExtractedKorgAudioSample,
  dialogTitle: string = 'Export KORG .WAV Sample'
): Promise<{ fileName: string; nativeShared: boolean }> {
  const fileName = sanitizeWavFileName(sample.suggestedFileName || sample.name);
  const isNative =
    typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    const base64Data = uint8ArrayToBase64(sample.wavBytes);
    await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });

    const { uri } = await Filesystem.getUri({
      path: fileName,
      directory: Directory.Cache,
    });

    await Share.share({
      title: fileName,
      text: `${fileName} (44100 Hz · 16-bit Mono WAV)`,
      url: uri,
      files: [uri],
      dialogTitle,
    });

    return { fileName, nativeShared: true };
  }

  triggerWebBlobDownload(sample.wavBlob, fileName);
  return { fileName, nativeShared: false };
}
