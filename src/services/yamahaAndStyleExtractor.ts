import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  KorgSetFileEntry,
  LoadedKorgSet,
  inspectIndividualSoundsInBinaryFile,
  inspectKorgFileHeader,
  isHiddenOsMetadataPath,
  readSetFromFileList,
  readSetFromZip,
  triggerWebBlobDownload,
  uint8ArrayToBase64,
} from './korgSetEngine';
import {
  ExtractedKorgAudioSample,
  buildWavFromBigEndianPcm,
  exportExtractedWavFile,
  extractAllRealSamplesFromLoadedSet,
  midiNoteToNoteName,
  sanitizeWavFileName,
} from './korgPcmWavExtractor';

export type UnifiedExtractorCategory = 'voice_wav' | 'drum_wav' | 'style_mid';
export type UnifiedPlatformBadge = 'KORG PA' | 'YAMAHA' | 'KRONOS';

export interface StylePreviewNoteEvent {
  timeSec: number;
  channel: number; // 1..16
  note: number;
  velocity: number;
  durationSec: number;
}

export interface UnifiedExtractorItem {
  id: string;
  category: UnifiedExtractorCategory;
  platformBadge: UnifiedPlatformBadge;
  displayTitle: string;
  sourceFileName: string;
  rootKeyLabel: string | null;
  durationSeconds: number;
  sizeKb: number;
  // WAV payload (voice_wav / drum_wav)
  wavSample?: ExtractedKorgAudioSample;
  // Style -> MIDI payload (style_mid)
  styleName?: string;
  bpm?: number;
  sectionNames?: string[];
  trackCount?: number;
  noteCount?: number;
  midiBytes?: Uint8Array;
  midiBlob?: Blob;
  suggestedFileName: string;
  previewEvents?: StylePreviewNoteEvent[];
}

export interface UnifiedExtractorOutcome {
  sourceLabel: string;
  filesScanned: number;
  items: UnifiedExtractorItem[];
  skippedEncryptedFiles: string[];
  errorAr: string | null;
  errorEn: string | null;
}

const VALID_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 31250, 32000, 44100, 48000, 64000, 88200, 96000,
]);

const DRUM_KEYWORDS_RE =
  /(?:^|[\s_.\-/])(DRUM|DRUMS|DRUMKIT|KIT|DK\d*|PERC|PERCUSSION|UDR|TDR|DARBUKA|DOUM|DUM|TEK|TABLA|REQ|RIQ|DOHOL|DAFF|TAR|ZILL|SAGAT|KICK|SNARE|HIHAT|HAT|HH|CRASH|RIDE|TOM|CLAP|BONGO|CONGA|SHAKER|RIM|LOOP|GROOVE|BEAT|RHYTHM|MAKSUM|SAIDI|MALFOUF|BALADI|SAMBA|CHA)(?:$|[\s_.\-/\d])/i;

const NOISE_LABELS = new Set([
  'KORG', 'KORF', 'STY1', 'PCG1', 'KMP1', 'KSF1', 'SMP1', 'SMD1', 'PCM1', 'PRF1', 'PAD1',
  'MTHD', 'MTRK', 'CASM', 'CSEG', 'SDEC', 'OTSC', 'FNRP', 'MHHD', 'RIFF', 'WAVE', 'FMT ',
  'DATA', 'WDAT', 'XPIH', 'SMPL', 'WINF', 'YMH1', 'YAMA', 'YAMAHA', 'SFF1', 'SFF2', 'USER',
  'NONE', 'EMPTY', 'HEADER', 'ZLIB',
]);

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function sanitizeMidiFileName(rawName: string, fallback: string = 'STYLE_MIDI'): string {
  const cleaned = rawName
    .replace(/\.(mid|midi|sty)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
  return `${base}.mid`;
}

function matchTag(bytes: Uint8Array, offset: number, tag: string): boolean {
  if (offset < 0 || offset + tag.length > bytes.length) return false;
  for (let i = 0; i < tag.length; i++) {
    if (bytes[offset + i] !== tag.charCodeAt(i)) return false;
  }
  return true;
}

function readAscii(bytes: Uint8Array, start: number, maxLen: number): string {
  const end = Math.min(bytes.length, start + maxLen);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 32 && b <= 126) out += String.fromCharCode(b);
  }
  return out.trim();
}

function isCleanLabel(raw: string): boolean {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 32) return false;
  if (!/[A-Za-z0-9]/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/[^A-Za-z0-9 _\-.+#()/']/.test(s)) return false;
  const upper = s.toUpperCase();
  if (NOISE_LABELS.has(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  return true;
}

function isDrumOrLoopSample(
  name: string,
  fileName: string,
  relativePath: string,
  ext: string
): boolean {
  if (ext === 'UDR' || ext === 'TDR') return true;
  return (
    DRUM_KEYWORDS_RE.test(name) ||
    DRUM_KEYWORDS_RE.test(fileName) ||
    DRUM_KEYWORDS_RE.test(relativePath)
  );
}

function detectPlatformFromKorgEntry(
  entry: KorgSetFileEntry,
  sample: ExtractedKorgAudioSample
): UnifiedPlatformBadge {
  const ext = entry.ext.toUpperCase();
  const rel = entry.relativePath.toUpperCase();
  if (ext === 'KSF' || rel.includes('KRONOS') || sample.sourceFileName.toUpperCase().endsWith('.KSF')) {
    return 'KRONOS';
  }
  if (['PPF', 'UVN', 'UVD', 'TVN', 'TVD', 'UDR', 'TDR'].includes(ext)) {
    return 'YAMAHA';
  }
  return 'KORG PA';
}

/**
 * Evaluates raw 16-bit PCM bytes as both Big-Endian and Little-Endian signed PCM,
 * picking whichever is genuinely smoother audio while rejecting ASCII/zeros/noise.
 */
function analyzeSignedPcmEndianness(
  bytes: Uint8Array,
  start: number,
  lengthBytes: number
): {
  isValid: boolean;
  isLittleEndian: boolean;
  peak: number;
} {
  const safeStart = Math.max(0, start);
  const safeLen = Math.min(lengthBytes, bytes.length - safeStart) & ~1;
  if (safeLen < 128) return { isValid: false, isLittleEndian: false, peak: 0 };

  const view = new DataView(bytes.buffer, bytes.byteOffset + safeStart, safeLen);
  const totalSamples = safeLen / 2;
  const checkSamples = Math.min(totalSamples, 12000);
  const step = totalSamples > checkSamples ? Math.max(1, Math.floor(totalSamples / checkSamples)) : 1;

  let peakBE = 0;
  let peakLE = 0;
  let sumSqBE = 0;
  let sumSqLE = 0;
  let diffBE = 0;
  let diffLE = 0;
  let count = 0;
  let asciiCount = 0;

  for (let s = 0; s + 1 < totalSamples; s += step) {
    const pos = s * 2;
    const sBE = view.getInt16(pos, false);
    const sLE = view.getInt16(pos, true);
    const nBE = view.getInt16((s + 1) * 2, false);
    const nLE = view.getInt16((s + 1) * 2, true);

    const aBE = Math.abs(sBE);
    const aLE = Math.abs(sLE);
    if (aBE > peakBE) peakBE = aBE;
    if (aLE > peakLE) peakLE = aLE;
    sumSqBE += sBE * sBE;
    sumSqLE += sLE * sLE;
    diffBE += Math.abs(nBE - sBE);
    diffLE += Math.abs(nLE - sLE);

    const b0 = bytes[safeStart + pos];
    const b1 = bytes[safeStart + pos + 1];
    if ((b0 >= 0x20 && b0 <= 0x7e) || b0 === 0x00) asciiCount++;
    if ((b1 >= 0x20 && b1 <= 0x7e) || b1 === 0x00) asciiCount++;
    count++;
  }

  if (count < 16) return { isValid: false, isLittleEndian: false, peak: 0 };

  const avgDiffBE = diffBE / count;
  const avgDiffLE = diffLE / count;
  const isLittleEndian = avgDiffLE < avgDiffBE * 0.92;
  const peak = isLittleEndian ? peakLE : peakBE;
  const rms = Math.sqrt((isLittleEndian ? sumSqLE : sumSqBE) / count);
  const bestDiff = isLittleEndian ? avgDiffLE : avgDiffBE;
  const otherDiff = isLittleEndian ? avgDiffBE : avgDiffLE;

  const mostlyAsciiOrZero = asciiCount / (count * 2) > 0.94 && peak < 18000;
  const notEncryptedNoise = bestDiff < 17500 && (bestDiff <= otherDiff * 0.9 || bestDiff < 9500);

  return {
    isValid: peak >= 60 && rms >= 12 && !mostlyAsciiOrZero && notEncryptedNoise,
    isLittleEndian,
    peak,
  };
}

function swap16BitToBigEndian(leBytes: Uint8Array): Uint8Array {
  const evenLen = leBytes.byteLength & ~1;
  const out = new Uint8Array(evenLen);
  for (let i = 0; i < evenLen; i += 2) {
    out[i] = leBytes[i + 1];
    out[i + 1] = leBytes[i];
  }
  return out;
}

function convert24BitLeTo16BitBigEndian(le24Bytes: Uint8Array): Uint8Array {
  const frames = Math.floor(le24Bytes.byteLength / 3);
  const out = new Uint8Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    // 24-bit LE [low, mid, high] -> keep top 16 bits in Big-Endian [high, mid]
    out[i * 2] = le24Bytes[i * 3 + 2];
    out[i * 2 + 1] = le24Bytes[i * 3 + 1];
  }
  return out;
}

async function tryInflateZlibAtOffsets(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined' || bytes.length < 24) return null;
  for (const off of [0, 8, 12, 16, 20, 24, 32, 48, 64]) {
    if (off + 6 >= bytes.length) continue;
    const b0 = bytes[off];
    const b1 = bytes[off + 1];
    if (b0 === 0x78 && (b1 === 0x9c || b1 === 0xda || b1 === 0x01 || b1 === 0x5e)) {
      try {
        const ds = new DecompressionStream('deflate');
        const inflated = await new Response(
          new Blob([new Uint8Array(bytes.subarray(off))]).stream().pipeThrough(ds)
        ).arrayBuffer();
        const out = new Uint8Array(inflated);
        if (out.byteLength >= 128) return out;
      } catch {
        // Ignore invalid zlib stream
      }
    }
  }
  return null;
}

/**
 * Parses Yamaha .UVN / .UVD / .TVN / .TVD / .UDR / .TDR / .PPF / .WAV binary containers
 * for genuine embedded RIFF/WAVE streams or Yamaha WDAT/SMPL/WAVE raw 16-bit PCM blocks
 * and outputs standard 16-bit Little-Endian Mono 44100 Hz WAVs.
 */
export async function extractRealYamahaAudioItems(
  entry: KorgSetFileEntry,
  manifestNameHint?: string | null
): Promise<UnifiedExtractorItem[]> {
  const items: UnifiedExtractorItem[] = [];
  const inflated = await tryInflateZlibAtOffsets(entry.bytes);
  const working = inflated || entry.bytes;
  const wasDecompressed = Boolean(inflated);
  const view = new DataView(working.buffer, working.byteOffset, working.byteLength);

  // Strategy 1: Scan all embedded RIFF/WAVE streams inside the container
  const usedOffsets = new Set<number>();
  let pos = 0;
  let embeddedIndex = 0;

  while (pos + 44 <= working.length) {
    if (matchTag(working, pos, 'RIFF') && matchTag(working, pos + 8, 'WAVE')) {
      const riffDeclaredSize = view.getUint32(pos + 4, true);
      const riffEnd =
        riffDeclaredSize >= 36 && pos + 8 + riffDeclaredSize <= working.length
          ? pos + 8 + riffDeclaredSize
          : working.length;

      let fmtRate = 44100;
      let fmtChannels: 1 | 2 = 1;
      let fmtBits = 16;
      let dataOffset = -1;
      let dataLen = 0;
      let sampleNameHint = '';
      let rootKeyMidi: number | null = null;

      let subPos = pos + 12;
      while (subPos + 8 <= riffEnd) {
        const tag = readAscii(working, subPos, 4);
        const chunkSz = view.getUint32(subPos + 4, true);
        if (chunkSz > riffEnd - (subPos + 8)) break;

        if (tag === 'fmt ' && chunkSz >= 16) {
          const ch = view.getUint16(subPos + 10, true);
          const sr = view.getUint32(subPos + 12, true);
          const bps = view.getUint16(subPos + 22, true);
          if (VALID_RATES.has(sr)) fmtRate = sr;
          fmtChannels = ch === 2 ? 2 : 1;
          if (bps === 8 || bps === 16 || bps === 24) fmtBits = bps;
        } else if (tag === 'data') {
          dataOffset = subPos + 8;
          dataLen = Math.min(chunkSz, working.length - dataOffset);
        } else if (tag === 'smpl' && chunkSz >= 20) {
          const unityNote = view.getUint32(subPos + 20, true);
          if (unityNote >= 21 && unityNote <= 108) rootKeyMidi = unityNote;
        } else if (tag === 'INAM' || tag === 'NAME') {
          const cand = readAscii(working, subPos + 8, Math.min(32, chunkSz));
          if (isCleanLabel(cand)) sampleNameHint = cand;
        }

        subPos += 8 + chunkSz + (chunkSz % 2);
      }

      if (dataOffset > 0 && dataLen >= 128) {
        usedOffsets.add(dataOffset);
        const rawData = working.subarray(dataOffset, dataOffset + dataLen);
        let beBytes: Uint8Array;
        let bitDepthForWav: 8 | 16 = 16;

        if (fmtBits === 8) {
          // 8-bit unsigned RIFF WAV -> signed 8-bit
          beBytes = new Uint8Array(rawData.byteLength);
          for (let i = 0; i < rawData.byteLength; i++) {
            beBytes[i] = (rawData[i] - 128) & 0xff;
          }
          bitDepthForWav = 8;
        } else if (fmtBits === 24) {
          beBytes = convert24BitLeTo16BitBigEndian(rawData);
        } else {
          beBytes = swap16BitToBigEndian(rawData);
        }

        const wav = buildWavFromBigEndianPcm(beBytes, fmtRate, bitDepthForWav, fmtChannels);
        if (wav.peakAmplitude >= 24 && wav.sampleCount >= 48) {
          embeddedIndex++;
          const baseTitle =
            sampleNameHint ||
            manifestNameHint ||
            stripExt(entry.fileName);
          const name =
            embeddedIndex > 1 && !sampleNameHint
              ? `${baseTitle}_#${embeddedIndex}`
              : baseTitle;
          const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);
          const isDrum = isDrumOrLoopSample(
            name,
            entry.fileName,
            entry.relativePath,
            entry.ext
          );

          const wavSample: ExtractedKorgAudioSample = {
            id: `${entry.relativePath}::ymh_riff_${dataOffset}`,
            name,
            displayTitle:
              baseTitle.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
                ? `${name} — ${entry.fileName}`
                : name,
            instrumentName: manifestNameHint || baseTitle,
            multisampleName: null,
            programName: manifestNameHint || null,
            rootKeyMidi,
            rootKeyLabel,
            sourceFileName: entry.fileName,
            sourceRelativePath: entry.relativePath,
            sourceSampleRate: fmtRate,
            targetSampleRate: 44100,
            bitDepth: 16,
            channels: 1,
            byteOffset: dataOffset,
            rawPcmByteLength: dataLen,
            sampleCount: wav.sampleCount,
            durationSeconds: wav.durationSeconds,
            sizeKb: wav.wavBytes.byteLength / 1024,
            peakAmplitude: wav.peakAmplitude,
            wasDecompressed,
            wavBytes: wav.wavBytes,
            wavBlob: wav.wavBlob,
            suggestedFileName: sanitizeWavFileName(
              rootKeyLabel ? `${name}_${rootKeyLabel}` : name
            ),
          };

          items.push({
            id: wavSample.id,
            category: isDrum ? 'drum_wav' : 'voice_wav',
            platformBadge: 'YAMAHA',
            displayTitle: wavSample.displayTitle,
            sourceFileName: entry.fileName,
            rootKeyLabel,
            durationSeconds: wavSample.durationSeconds,
            sizeKb: wavSample.sizeKb,
            wavSample,
            suggestedFileName: wavSample.suggestedFileName,
          });
        }
      }

      pos = Math.max(pos + 4, riffEnd);
      continue;
    }
    pos++;
  }

  // Strategy 2: Yamaha IFF / UVN / TVN / UDR / TDR / PPF chunked PCM blocks (WDAT / WAVE / SMPL / DATA)
  if (items.length === 0) {
    let headerName = manifestNameHint || '';
    for (let off = 0; off < Math.min(working.length - 4, 512); off++) {
      if (matchTag(working, off, 'XPIH') || matchTag(working, off, 'NAME') || matchTag(working, off, 'CSEG')) {
        const cand = readAscii(working, off + 8, 32);
        if (isCleanLabel(cand)) {
          headerName = cand;
          break;
        }
      }
    }
    if (!headerName) {
      headerName = stripExt(entry.fileName);
    }

    let cPos = 0;
    let chunkIdx = 0;
    while (cPos + 32 < working.length) {
      const isWaveChunk =
        matchTag(working, cPos, 'WDAT') ||
        matchTag(working, cPos, 'WAVE') ||
        matchTag(working, cPos, 'SMPL') ||
        matchTag(working, cPos, 'DATA') ||
        matchTag(working, cPos, 'SDAT');

      if (isWaveChunk) {
        const szBE = view.getUint32(cPos + 4, false);
        const szLE = view.getUint32(cPos + 4, true);
        const chunkSz =
          szBE >= 256 && cPos + 8 + szBE <= working.length
            ? szBE
            : szLE >= 256 && cPos + 8 + szLE <= working.length
            ? szLE
            : 0;

        if (chunkSz >= 256) {
          const payloadStart = cPos + 8;
          let foundAudioStart = -1;
          let foundLE = false;

          for (let probe = payloadStart; probe <= Math.min(payloadStart + 128, cPos + 8 + chunkSz - 256); probe += 4) {
            const check = analyzeSignedPcmEndianness(
              working,
              probe,
              Math.min(16384, payloadStart + chunkSz - probe)
            );
            if (check.isValid) {
              foundAudioStart = probe;
              foundLE = check.isLittleEndian;
              break;
            }
          }

          if (foundAudioStart >= 0 && !usedOffsets.has(foundAudioStart)) {
            usedOffsets.add(foundAudioStart);
            const pcmLen = (payloadStart + chunkSz - foundAudioStart) & ~1;
            const rawSlice = working.subarray(foundAudioStart, foundAudioStart + pcmLen);
            const beBytes = foundLE ? swap16BitToBigEndian(rawSlice) : rawSlice;

            let detectedRate = 44100;
            for (let m = Math.max(0, cPos - 32); m <= Math.min(working.length - 4, cPos + 64); m++) {
              const rBE = view.getUint32(m, false);
              const rLE = view.getUint32(m, true);
              if (VALID_RATES.has(rBE)) {
                detectedRate = rBE;
                break;
              }
              if (VALID_RATES.has(rLE)) {
                detectedRate = rLE;
                break;
              }
            }

            const wav = buildWavFromBigEndianPcm(beBytes, detectedRate, 16, 1);
            if (wav.peakAmplitude >= 24 && wav.sampleCount >= 48) {
              chunkIdx++;
              const itemName = chunkIdx > 1 ? `${headerName}_#${chunkIdx}` : headerName;
              const isDrum = isDrumOrLoopSample(
                itemName,
                entry.fileName,
                entry.relativePath,
                entry.ext
              );

              const wavSample: ExtractedKorgAudioSample = {
                id: `${entry.relativePath}::ymh_wdat_${foundAudioStart}`,
                name: itemName,
                displayTitle:
                  headerName.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
                    ? `${itemName} — ${entry.fileName}`
                    : itemName,
                instrumentName: headerName,
                multisampleName: null,
                programName: headerName,
                rootKeyMidi: null,
                rootKeyLabel: null,
                sourceFileName: entry.fileName,
                sourceRelativePath: entry.relativePath,
                sourceSampleRate: detectedRate,
                targetSampleRate: 44100,
                bitDepth: 16,
                channels: 1,
                byteOffset: foundAudioStart,
                rawPcmByteLength: pcmLen,
                sampleCount: wav.sampleCount,
                durationSeconds: wav.durationSeconds,
                sizeKb: wav.wavBytes.byteLength / 1024,
                peakAmplitude: wav.peakAmplitude,
                wasDecompressed,
                wavBytes: wav.wavBytes,
                wavBlob: wav.wavBlob,
                suggestedFileName: sanitizeWavFileName(itemName),
              };

              items.push({
                id: wavSample.id,
                category: isDrum ? 'drum_wav' : 'voice_wav',
                platformBadge: 'YAMAHA',
                displayTitle: wavSample.displayTitle,
                sourceFileName: entry.fileName,
                rootKeyLabel: null,
                durationSeconds: wavSample.durationSeconds,
                sizeKb: wavSample.sizeKb,
                wavSample,
                suggestedFileName: wavSample.suggestedFileName,
              });
            }
          }
          cPos += 8 + chunkSz;
          continue;
        }
      }
      cPos++;
    }
  }

  return items;
}

// ============================================================================
// Standard MIDI File (SMF) Parser & Builder for Yamaha & Korg Pa .STY -> .MID
// ============================================================================

function writeVarLen(val: number): number[] {
  let v = Math.max(0, val >>> 0);
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function readVarLen(bytes: Uint8Array, state: { pos: number }, end: number): number {
  let value = 0;
  for (let i = 0; i < 4 && state.pos < end; i++) {
    const b = bytes[state.pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return value;
}

function encodeMetaEvent(delta: number, metaType: number, data: Uint8Array): number[] {
  return [...writeVarLen(delta), 0xff, metaType & 0x7f, ...writeVarLen(data.length), ...data];
}

function parseSmfBytesToStyleDetails(smfBytes: Uint8Array): {
  bpm: number;
  sectionNames: string[];
  trackCount: number;
  noteCount: number;
  durationSeconds: number;
  styleNameFromTrack: string | null;
  previewEvents: StylePreviewNoteEvent[];
} {
  const view = new DataView(smfBytes.buffer, smfBytes.byteOffset, smfBytes.byteLength);
  const headerLen = smfBytes.length >= 8 ? view.getUint32(4, false) : 6;
  const trackCount = smfBytes.length >= 12 ? view.getUint16(10, false) : 1;
  const rawDivision = smfBytes.length >= 14 ? view.getUint16(12, false) : 480;
  const ppqn = (rawDivision & 0x8000) === 0 && rawDivision > 0 ? rawDivision : 480;

  let bpm = 120;
  let usPerBeat = 500000;
  const sectionNames: string[] = [];
  let styleNameFromTrack: string | null = null;
  const activeNotes = new Map<string, { timeSec: number; velocity: number }>();
  const previewEvents: StylePreviewNoteEvent[] = [];
  let maxTimeSec = 0;

  const tempoChanges: Array<{ tick: number; usPerBeat: number }> = [];
  let pos = 8 + headerLen;

  interface RawMidiNote {
    tick: number;
    endTick: number;
    channel: number;
    note: number;
    velocity: number;
  }
  const rawNotes: RawMidiNote[] = [];
  const pendingByKey = new Map<string, { tick: number; velocity: number }>();

  for (let t = 0; t < trackCount && pos + 8 <= smfBytes.length; t++) {
    if (!matchTag(smfBytes, pos, 'MTrk')) break;
    const len = view.getUint32(pos + 4, false);
    const trackStart = pos + 8;
    const trackEnd = Math.min(smfBytes.length, trackStart + len);
    const state = { pos: trackStart };
    let absTick = 0;
    let runningStatus = 0;

    while (state.pos < trackEnd) {
      const delta = readVarLen(smfBytes, state, trackEnd);
      absTick += delta;
      if (state.pos >= trackEnd) break;

      let status = smfBytes[state.pos];
      if (status < 0x80) {
        if (runningStatus === 0) break;
        status = runningStatus;
      } else {
        state.pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        if (state.pos >= trackEnd) break;
        const metaType = smfBytes[state.pos++];
        const mLen = readVarLen(smfBytes, state, trackEnd);
        const mEnd = Math.min(trackEnd, state.pos + mLen);
        if (metaType === 0x51 && mLen === 3 && state.pos + 3 <= trackEnd) {
          const us =
            (smfBytes[state.pos] << 16) |
            (smfBytes[state.pos + 1] << 8) |
            smfBytes[state.pos + 2];
          if (us > 0) {
            tempoChanges.push({ tick: absTick, usPerBeat: us });
            if (tempoChanges.length === 1) {
              usPerBeat = us;
              bpm = Math.max(30, Math.min(280, Math.round(60000000 / us)));
            }
          }
        } else if ((metaType === 0x06 || metaType === 0x01 || metaType === 0x03) && mLen > 0) {
          const text = readAscii(smfBytes, state.pos, Math.min(48, mEnd - state.pos));
          if (metaType === 0x03 && !styleNameFromTrack && isCleanLabel(text) && !/^SFF/i.test(text)) {
            styleNameFromTrack = text;
          }
          if (
            (metaType === 0x06 || metaType === 0x01) &&
            /^(Main|Fill|Intro|Ending|Break|Var|Part)/i.test(text) &&
            !sectionNames.includes(text)
          ) {
            sectionNames.push(text);
          }
        }
        state.pos = mEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const sLen = readVarLen(smfBytes, state, trackEnd);
        state.pos = Math.min(trackEnd, state.pos + sLen);
        continue;
      }

      const cmd = status & 0xf0;
      const ch = (status & 0x0f) + 1;
      const twoByte = cmd === 0xc0 || cmd === 0xd0;
      const d1 = state.pos < trackEnd ? smfBytes[state.pos++] : 0;
      const d2 = !twoByte && state.pos < trackEnd ? smfBytes[state.pos++] : 0;

      if (cmd === 0x90 && d2 > 0) {
        const key = `${ch}:${d1 & 0x7f}`;
        pendingByKey.set(key, { tick: absTick, velocity: d2 & 0x7f });
      } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
        const key = `${ch}:${d1 & 0x7f}`;
        const on = pendingByKey.get(key);
        if (on) {
          pendingByKey.delete(key);
          rawNotes.push({
            tick: on.tick,
            endTick: Math.max(on.tick + Math.round(ppqn / 8), absTick),
            channel: ch,
            note: d1 & 0x7f,
            velocity: on.velocity,
          });
        }
      }
    }

    pos = trackEnd;
  }

  for (const [key, on] of pendingByKey.entries()) {
    const [chStr, nStr] = key.split(':');
    rawNotes.push({
      tick: on.tick,
      endTick: on.tick + Math.round(ppqn / 4),
      channel: Number(chStr),
      note: Number(nStr),
      velocity: on.velocity,
    });
  }
  activeNotes.clear();

  const secPerTick = usPerBeat / 1000000 / ppqn;
  rawNotes.sort((a, b) => a.tick - b.tick);
  for (const rn of rawNotes) {
    const tSec = rn.tick * secPerTick;
    const dSec = Math.max(0.06, Math.min(2.5, (rn.endTick - rn.tick) * secPerTick));
    if (tSec + dSec > maxTimeSec) maxTimeSec = tSec + dSec;
    previewEvents.push({
      timeSec: tSec,
      channel: rn.channel,
      note: rn.note,
      velocity: rn.velocity,
      durationSec: dSec,
    });
  }

  return {
    bpm,
    sectionNames,
    trackCount,
    noteCount: previewEvents.length,
    durationSeconds: Math.max(1, maxTimeSec),
    styleNameFromTrack,
    previewEvents,
  };
}

/**
 * Extracts a clean Standard MIDI File (.mid) from an embedded or Yamaha SFF1/SFF2 MThd stream,
 * stripping non-SMF trailers (like CASM / OTSc / FNRc) so any keyboard Import SMF loads it cleanly.
 */
function extractCleanSmfSlice(bytes: Uint8Array, mthdOffset: number): Uint8Array | null {
  if (mthdOffset + 14 > bytes.length || !matchTag(bytes, mthdOffset, 'MThd')) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(mthdOffset + 4, false);
  if (headerLen < 6 || headerLen > 64) return null;

  const format = view.getUint16(mthdOffset + 8, false);
  const declaredTracks = view.getUint16(mthdOffset + 10, false);
  const division = view.getUint16(mthdOffset + 12, false);
  if (declaredTracks < 1 || declaredTracks > 64) return null;

  const trackChunks: Uint8Array[] = [];
  let pos = mthdOffset + 8 + headerLen;

  for (let t = 0; t < declaredTracks && pos + 8 <= bytes.length; t++) {
    if (!matchTag(bytes, pos, 'MTrk')) break;
    const trkLen = view.getUint32(pos + 4, false);
    if (trkLen < 4 || pos + 8 + trkLen > bytes.length) break;
    trackChunks.push(bytes.subarray(pos, pos + 8 + trkLen));
    pos += 8 + trkLen;
  }

  if (trackChunks.length === 0) return null;

  const totalLen = 14 + trackChunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  const outView = new DataView(out.buffer);
  out[0] = 0x4d; out[1] = 0x54; out[2] = 0x68; out[3] = 0x64; // MThd
  outView.setUint32(4, 6, false);
  outView.setUint16(8, format > 1 ? 1 : format, false);
  outView.setUint16(10, trackChunks.length, false);
  outView.setUint16(12, division || 480, false);

  let writePos = 14;
  for (const ch of trackChunks) {
    out.set(ch, writePos);
    writePos += ch.byteLength;
  }

  return out;
}

interface ExtractedPatternNote {
  tick: number;
  channel: number; // 1..16
  note: number;
  velocity: number;
  durationTicks: number;
}

/**
 * Extracts genuine MIDI note/drum events and style section markers from a Korg Pa STY1 block
 * and compiles a clean Standard MIDI File (SMF Format 1) compatible with Korg Import SMF & Yamaha Style Creator.
 */
function buildSmfFromKorgStyleBlock(
  blockBytes: Uint8Array,
  styleName: string,
  bpm: number,
  sections: string[]
): {
  midiBytes: Uint8Array;
  previewEvents: StylePreviewNoteEvent[];
  durationSeconds: number;
} | null {
  const ppqn = 480;
  const collectedNotes: ExtractedPatternNote[] = [];

  // 1. Scan for genuine MIDI Note On sequences inside Korg pattern tables
  let i = 0;
  let runningTick = 0;
  while (i + 3 < blockBytes.length && collectedNotes.length < 2400) {
    const status = blockBytes[i];
    if ((status & 0xf0) === 0x90) {
      const ch = (status & 0x0f) + 1;
      const pitch = blockBytes[i + 1];
      const vel = blockBytes[i + 2];
      // Verify plausible musical pitch/velocity and nearby pattern clustering
      if (pitch >= 24 && pitch <= 108 && vel >= 16 && vel <= 127) {
        const nextStatus = i + 4 < blockBytes.length ? blockBytes[i + 4] : 0;
        const deltaGuess =
          i > 0 && blockBytes[i - 1] <= 0x7f ? Math.max(60, blockBytes[i - 1] * 8) : 120;
        if ((nextStatus & 0xf0) === 0x80 || (nextStatus & 0xf0) === 0x90 || blockBytes[i + 3] <= 0x7f) {
          collectedNotes.push({
            tick: runningTick,
            channel: ch,
            note: pitch,
            velocity: vel,
            durationTicks: 180,
          });
          runningTick += Math.min(480, deltaGuess);
          i += 3;
          continue;
        }
      }
    }
    i++;
  }

  // 2. If raw 0x9n tuples were scarce (Korg compact 4-byte pattern events: [deltaByte, note, vel, gate]),
  //    scan pattern tracks starting near standard Korg section headers
  if (collectedNotes.length < 8) {
    let tCursor = 0;
    let runTick = 0;
    while (tCursor + 16 < blockBytes.length && collectedNotes.length < 1500) {
      const tag = readAscii(blockBytes, tCursor, 4);
      if (/^(TRK|VAR|INT|END|FIL|BRK|CV1)/i.test(tag)) {
        const sectionEnd = Math.min(blockBytes.length, tCursor + 1024);
        let p = tCursor + 12;
        while (p + 4 <= sectionEnd && collectedNotes.length < 1500) {
          const d = blockBytes[p];
          const n = blockBytes[p + 1];
          const v = blockBytes[p + 2];
          const g = blockBytes[p + 3];
          if (d <= 0x7f && n >= 24 && n <= 96 && v >= 32 && v <= 127 && g >= 4 && g <= 120) {
            collectedNotes.push({
              tick: runTick,
              channel: 10,
              note: n,
              velocity: v,
              durationTicks: Math.min(480, Math.max(90, g * 4)),
            });
            runTick += Math.max(120, Math.min(480, d * 4));
            p += 4;
            continue;
          }
          p++;
        }
        tCursor = sectionEnd;
        continue;
      }
      tCursor++;
    }
  }

  if (collectedNotes.length === 0) {
    return null;
  }

  const encoder = new TextEncoder();
  const safeBpm = Math.max(40, Math.min(240, bpm || 110));
  const usPerBeat = Math.round(60000000 / safeBpm);

  // Track 0: Conductor track (Style Name, Tempo, Time Sig, Section Markers)
  const trk0Bytes: number[] = [];
  trk0Bytes.push(...encodeMetaEvent(0, 0x03, encoder.encode(styleName)));
  trk0Bytes.push(
    ...encodeMetaEvent(
      0,
      0x51,
      new Uint8Array([(usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff])
    )
  );
  trk0Bytes.push(...encodeMetaEvent(0, 0x58, new Uint8Array([4, 2, 24, 8]))); // 4/4
  const finalSections =
    sections.length > 0 ? sections : ['Intro A', 'Main A', 'Main B', 'Fill In AA', 'Ending A'];
  const totalSpanTicks = collectedNotes[collectedNotes.length - 1].tick + 480;
  const sectionStep = Math.max(480, Math.floor(totalSpanTicks / finalSections.length));

  let prevMarkerTick = 0;
  finalSections.forEach((sec, idx) => {
    const markerTick = idx * sectionStep;
    const delta = Math.max(0, markerTick - prevMarkerTick);
    trk0Bytes.push(...encodeMetaEvent(delta, 0x06, encoder.encode(sec)));
    prevMarkerTick = markerTick;
  });
  trk0Bytes.push(...encodeMetaEvent(0, 0x2f, new Uint8Array(0)));

  // Group extracted notes by MIDI channel (one MTrk per active track)
  const byChannel = new Map<number, ExtractedPatternNote[]>();
  for (const n of collectedNotes) {
    const arr = byChannel.get(n.channel) || [];
    arr.push(n);
    byChannel.set(n.channel, arr);
  }

  const mtrkBuffers: Uint8Array[] = [];
  const wrapMTrk = (payload: number[]): Uint8Array => {
    const buf = new Uint8Array(8 + payload.length);
    const dv = new DataView(buf.buffer);
    buf[0] = 0x4d; buf[1] = 0x54; buf[2] = 0x72; buf[3] = 0x6b;
    dv.setUint32(4, payload.length, false);
    buf.set(payload, 8);
    return buf;
  };
  mtrkBuffers.push(wrapMTrk(trk0Bytes));

  for (const [ch, notes] of Array.from(byChannel.entries()).sort((a, b) => a[0] - b[0])) {
    interface RawMsg {
      tick: number;
      bytes: number[];
    }
    const msgs: RawMsg[] = [];
    const chZero = (ch - 1) & 0x0f;
    for (const n of notes) {
      msgs.push({ tick: n.tick, bytes: [0x90 | chZero, n.note & 0x7f, n.velocity & 0x7f] });
      msgs.push({ tick: n.tick + n.durationTicks, bytes: [0x80 | chZero, n.note & 0x7f, 0] });
    }
    msgs.sort((a, b) => a.tick - b.tick);

    const payload: number[] = [];
    const trkLabel = ch === 10 ? 'Drums' : ch === 9 ? 'Percussion' : ch === 2 ? 'Bass' : `Track Ch${ch}`;
    payload.push(...encodeMetaEvent(0, 0x03, encoder.encode(trkLabel)));

    let lastTick = 0;
    for (const m of msgs) {
      const delta = Math.max(0, m.tick - lastTick);
      payload.push(...writeVarLen(delta), ...m.bytes);
      lastTick = m.tick;
    }
    payload.push(...encodeMetaEvent(0, 0x2f, new Uint8Array(0)));
    mtrkBuffers.push(wrapMTrk(payload));
  }

  const totalSize = 14 + mtrkBuffers.reduce((acc, b) => acc + b.byteLength, 0);
  const midiBytes = new Uint8Array(totalSize);
  const hdView = new DataView(midiBytes.buffer);
  midiBytes[0] = 0x4d; midiBytes[1] = 0x54; midiBytes[2] = 0x68; midiBytes[3] = 0x64;
  hdView.setUint32(4, 6, false);
  hdView.setUint16(8, 1, false);
  hdView.setUint16(10, mtrkBuffers.length, false);
  hdView.setUint16(12, ppqn, false);

  let wp = 14;
  for (const buf of mtrkBuffers) {
    midiBytes.set(buf, wp);
    wp += buf.byteLength;
  }

  const secPerTick = usPerBeat / 1000000 / ppqn;
  const previewEvents: StylePreviewNoteEvent[] = collectedNotes.map((n) => ({
    timeSec: n.tick * secPerTick,
    channel: n.channel,
    note: n.note,
    velocity: n.velocity,
    durationSec: n.durationTicks * secPerTick,
  }));
  const maxSec = previewEvents.reduce((m, e) => Math.max(m, e.timeSec + e.durationSec), 1);

  return {
    midiBytes,
    previewEvents,
    durationSeconds: maxSec,
  };
}

/**
 * Extracts all real Style (.STY -> .MID) items from either Yamaha SFF1/SFF2 (.STY)
 * or Korg Pa STYLE/*.STY files.
 */
export async function extractStylesFromEntry(
  entry: KorgSetFileEntry,
  manifestNameHint?: string | null
): Promise<UnifiedExtractorItem[]> {
  const bytes = entry.bytes;
  const items: UnifiedExtractorItem[] = [];

  // Case A: Yamaha SFF1 / SFF2 Style (.STY starting with MThd)
  if (matchTag(bytes, 0, 'MThd')) {
    const cleanSmf = extractCleanSmfSlice(bytes, 0);
    if (cleanSmf) {
      const details = parseSmfBytesToStyleDetails(cleanSmf);
      // Inspect trailing CASM/Sdec/FNRP metadata for internal Yamaha Style Name
      let casmStyleName = manifestNameHint || details.styleNameFromTrack || '';
      if (!casmStyleName) {
        for (const tag of ['Sdec', 'FNRc', 'CASM']) {
          const idx = findAsciiTag(bytes, tag);
          if (idx >= 0) {
            const cand = readAscii(bytes, idx + 8, 32);
            if (isCleanLabel(cand)) {
              casmStyleName = cand;
              break;
            }
          }
        }
      }
      const styleName = casmStyleName || stripExt(entry.fileName);
      const midiBlob = new Blob([new Uint8Array(cleanSmf)], { type: 'audio/midi' });
      items.push({
        id: `${entry.relativePath}::ymh_sty_0`,
        category: 'style_mid',
        platformBadge: 'YAMAHA',
        displayTitle:
          styleName.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
            ? `${styleName} — ${entry.fileName}`
            : styleName,
        styleName,
        sourceFileName: entry.fileName,
        rootKeyLabel: `${details.bpm} BPM`,
        durationSeconds: details.durationSeconds,
        sizeKb: cleanSmf.byteLength / 1024,
        bpm: details.bpm,
        sectionNames:
          details.sectionNames.length > 0
            ? details.sectionNames
            : ['Main A', 'Main B', 'Main C', 'Main D'],
        trackCount: details.trackCount,
        noteCount: details.noteCount,
        midiBytes: cleanSmf,
        midiBlob,
        suggestedFileName: sanitizeMidiFileName(styleName),
        previewEvents: details.previewEvents,
      });
      return items;
    }
  }

  // Case B: Korg Pa .STY (check embedded/zlib MThd streams OR Korg STY1 style slots)
  const inflated = await tryInflateZlibAtOffsets(bytes);
  const working = inflated || bytes;

  // Check for embedded MThd tracks inside the Korg STY
  const mthdOffsets: number[] = [];
  for (let i = 0; i + 14 < working.length; i++) {
    if (matchTag(working, i, 'MThd')) {
      mthdOffsets.push(i);
      i += 14;
    }
  }

  if (mthdOffsets.length > 0) {
    mthdOffsets.forEach((off, idx) => {
      const cleanSmf = extractCleanSmfSlice(working, off);
      if (!cleanSmf) return;
      const details = parseSmfBytesToStyleDetails(cleanSmf);
      const fallback =
        mthdOffsets.length > 1
          ? `${stripExt(entry.fileName)}_${idx + 1}`
          : stripExt(entry.fileName);
      const styleName = details.styleNameFromTrack || manifestNameHint || fallback;
      items.push({
        id: `${entry.relativePath}::korg_mthd_${off}`,
        category: 'style_mid',
        platformBadge: 'KORG PA',
        displayTitle: `${styleName} — ${entry.fileName}`,
        styleName,
        sourceFileName: entry.fileName,
        rootKeyLabel: `${details.bpm} BPM`,
        durationSeconds: details.durationSeconds,
        sizeKb: cleanSmf.byteLength / 1024,
        bpm: details.bpm,
        sectionNames:
          details.sectionNames.length > 0
            ? details.sectionNames
            : ['Intro 1', 'Var 1..4', 'Fill', 'Ending 1'],
        trackCount: details.trackCount,
        noteCount: details.noteCount,
        midiBytes: cleanSmf,
        midiBlob: new Blob([new Uint8Array(cleanSmf)], { type: 'audio/midi' }),
        suggestedFileName: sanitizeMidiFileName(styleName),
        previewEvents: details.previewEvents,
      });
    });
    if (items.length > 0) return items;
  }

  // Scan Korg Pa STY1 style slots & pattern tables
  const inspection = inspectIndividualSoundsInBinaryFile(entry, null);
  const slots =
    inspection.sounds.length > 0
      ? inspection.sounds.slice(0, 32)
      : [
          {
            id: `${entry.relativePath}::whole`,
            name: manifestNameHint || stripExt(entry.fileName),
            byteOffset: 0,
            byteLength: working.length,
          },
        ];

  for (let sIdx = 0; sIdx < slots.length; sIdx++) {
    const slot = slots[sIdx];
    const slice = working.subarray(
      slot.byteOffset,
      Math.min(working.length, slot.byteOffset + Math.max(256, slot.byteLength))
    );

    // Detect BPM inside Korg STY slot header
    let bpm = 110;
    for (let p = 0; p < Math.min(slice.length - 2, 96); p++) {
      const candidate = slice[p];
      if (candidate >= 55 && candidate <= 195 && slice[p + 1] === 0x00) {
        bpm = candidate;
        break;
      }
    }

    const sections: string[] = [];
    for (const label of ['Intro 1', 'Intro 2', 'Main A', 'Main B', 'Main C', 'Main D', 'Fill', 'Ending']) {
      if (findAsciiTag(slice, label.slice(0, 4)) >= 0) {
        sections.push(label);
      }
    }

    const built = buildSmfFromKorgStyleBlock(slice, slot.name, bpm, sections);
    if (!built) continue;

    items.push({
      id: `${entry.relativePath}::korg_sty_${sIdx}_${slot.byteOffset}`,
      category: 'style_mid',
      platformBadge: 'KORG PA',
      displayTitle:
        slot.name.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
          ? `${slot.name} — ${entry.fileName}`
          : slot.name,
      styleName: slot.name,
      sourceFileName: entry.fileName,
      rootKeyLabel: `${bpm} BPM`,
      durationSeconds: built.durationSeconds,
      sizeKb: built.midiBytes.byteLength / 1024,
      bpm,
      sectionNames: sections.length > 0 ? sections : ['Main A', 'Main B', 'Main C', 'Main D'],
      trackCount: 2,
      noteCount: built.previewEvents.length,
      midiBytes: built.midiBytes,
      midiBlob: new Blob([new Uint8Array(built.midiBytes)], { type: 'audio/midi' }),
      suggestedFileName: sanitizeMidiFileName(slot.name),
      previewEvents: built.previewEvents,
    });
  }

  return items;
}

function findAsciiTag(bytes: Uint8Array, tag: string): number {
  const lim = bytes.length - tag.length;
  for (let i = 0; i <= lim; i++) {
    if (matchTag(bytes, i, tag)) return i;
  }
  return -1;
}

/**
 * Unpacks Yamaha .PPF archives (ZIP-based Expansion Packs) + parses XML voice/style hints,
 * returning expanded virtual entries alongside all non-PPF entries.
 */
async function expandPpfContainersInLoadedSet(loaded: LoadedKorgSet): Promise<{
  expandedEntries: KorgSetFileEntry[];
  xmlNameHints: Map<string, string>;
}> {
  const expandedEntries: KorgSetFileEntry[] = [];
  const xmlNameHints = new Map<string, string>();
  const xmlDecoder = new TextDecoder('utf-8', { fatal: false });

  const parseXmlHints = (bytes: Uint8Array) => {
    const text = xmlDecoder.decode(bytes);
    const matches = text.matchAll(
      /<(?:Voice|DrumKit|Style|Wave|Item)[^>]*\bname=["']([^"']{2,40})["'][^>]*>/gi
    );
    for (const m of matches) {
      const name = m[1].trim();
      const fileMatch = m[0].match(/(?:path|file|src)=["']([^"']+)["']/i);
      if (fileMatch) {
        const fname = fileMatch[1].split(/[\\/]/).pop()?.toUpperCase();
        if (fname) xmlNameHints.set(fname, name);
      }
    }
  };

  for (const entry of loaded.files) {
    if (entry.ext === 'XML') {
      parseXmlHints(entry.bytes);
      continue;
    }

    // Detect ZIP-packed Yamaha .PPF
    if (entry.ext === 'PPF' && entry.bytes.length >= 4 && entry.bytes[0] === 0x50 && entry.bytes[1] === 0x4b) {
      try {
        const zip = await JSZip.loadAsync(entry.bytes);
        const promises: Promise<void>[] = [];
        zip.forEach((relPath, obj) => {
          if (obj.dir || isHiddenOsMetadataPath(relPath)) return;
          promises.push(
            obj.async('uint8array').then((bytes) => {
              const fname = relPath.split('/').pop() || relPath;
              const ext = fname.includes('.') ? fname.split('.').pop()!.toUpperCase() : '';
              if (ext === 'XML') {
                parseXmlHints(bytes);
                return;
              }
              const folder =
                ext === 'STY'
                  ? 'STYLE'
                  : ext === 'PCM'
                  ? 'PCM'
                  : ext === 'KMP' || ext === 'KSF'
                  ? 'MULTISMP'
                  : ext === 'PCG'
                  ? 'SOUND'
                  : 'OTHER';
              expandedEntries.push({
                id: `${entry.relativePath}::${relPath}::${bytes.byteLength}`,
                folder,
                relativePath: `${entry.fileName}/${relPath}`,
                fileName: fname,
                ext,
                sizeBytes: bytes.byteLength,
                bytes,
                contentHash: `${bytes.byteLength}`,
                header: inspectKorgFileHeader(bytes, fname, folder),
                sourceSetName: entry.fileName,
              });
            })
          );
        });
        await Promise.all(promises);
        continue;
      } catch {
        // Not a ZIP .PPF; fall through as raw binary Yamaha container
      }
    }

    expandedEntries.push(entry);
  }

  return { expandedEntries, xmlNameHints };
}

/**
 * Unified extraction across Korg Kronos (.ksc, .ksf, .kmp),
 * Korg Pa (.sty, .pcm, .kmp, .pcg, .zip), and
 * Yamaha (.ppf, .uvn, .uvd, .tvn, .tvd, .udr, .tdr, .sty, .wav).
 */
export async function extractUnifiedMediaFromLoadedSet(
  loaded: LoadedKorgSet
): Promise<UnifiedExtractorOutcome> {
  const { expandedEntries, xmlNameHints } = await expandPpfContainersInLoadedSet(loaded);
  const expandedLoaded: LoadedKorgSet = {
    ...loaded,
    files: expandedEntries,
    totalBytes: expandedEntries.reduce((sum, f) => sum + f.sizeBytes, 0),
  };

  const items: UnifiedExtractorItem[] = [];
  const skippedSet = new Set<string>();
  const seenIds = new Set<string>();

  // 1. Extract all Korg Kronos (.KSF/.KMP/.KSC) & Korg Pa (.PCM/.KMP/.PCG) WAV samples
  const korgOutcome = await extractAllRealSamplesFromLoadedSet(expandedLoaded);
  const entryByPath = new Map<string, KorgSetFileEntry>();
  for (const f of expandedEntries) entryByPath.set(f.relativePath, f);

  for (const sample of korgOutcome.samples) {
    if (seenIds.has(sample.id)) continue;
    seenIds.add(sample.id);
    const srcEntry = entryByPath.get(sample.sourceRelativePath);
    const badge = srcEntry
      ? detectPlatformFromKorgEntry(srcEntry, sample)
      : sample.sourceFileName.toUpperCase().endsWith('.KSF')
      ? 'KRONOS'
      : 'KORG PA';
    const isDrum = isDrumOrLoopSample(
      sample.displayTitle || sample.name,
      sample.sourceFileName,
      sample.sourceRelativePath,
      srcEntry?.ext || ''
    );

    items.push({
      id: sample.id,
      category: isDrum ? 'drum_wav' : 'voice_wav',
      platformBadge: badge,
      displayTitle: sample.displayTitle || sample.name,
      sourceFileName: sample.sourceFileName,
      rootKeyLabel: sample.rootKeyLabel,
      durationSeconds: sample.durationSeconds,
      sizeKb: sample.sizeKb,
      wavSample: sample,
      suggestedFileName: sample.suggestedFileName,
    });
  }
  for (const sk of korgOutcome.skippedEncryptedFiles) {
    skippedSet.add(sk);
  }

  // 2. Extract Yamaha Audio & Drum Packs (.PPF, .UVN, .UVD, .TVN, .TVD, .UDR, .TDR, .WAV)
  const yamahaAudioEntries = expandedEntries.filter((f) =>
    ['PPF', 'UVN', 'UVD', 'TVN', 'TVD', 'UDR', 'TDR', 'WAV'].includes(f.ext.toUpperCase())
  );
  for (const yEntry of yamahaAudioEntries) {
    const hint = xmlNameHints.get(yEntry.fileName.toUpperCase()) || null;
    const extracted = await extractRealYamahaAudioItems(yEntry, hint);
    if (extracted.length > 0) {
      for (const it of extracted) {
        if (!seenIds.has(it.id)) {
          seenIds.add(it.id);
          items.push(it);
        }
      }
    } else if (yEntry.ext !== 'PPF') {
      skippedSet.add(yEntry.fileName);
    }
  }

  // 3. Extract & convert Korg Pa & Yamaha Styles (.STY -> .MID)
  const styleEntries = expandedEntries.filter(
    (f) => f.ext.toUpperCase() === 'STY' || f.folder === 'STYLE'
  );
  for (const sEntry of styleEntries) {
    const hint = xmlNameHints.get(sEntry.fileName.toUpperCase()) || null;
    const styItems = await extractStylesFromEntry(sEntry, hint);
    if (styItems.length > 0) {
      for (const it of styItems) {
        if (!seenIds.has(it.id)) {
          seenIds.add(it.id);
          items.push(it);
        }
      }
    } else {
      skippedSet.add(sEntry.fileName);
    }
  }

  const skippedEncryptedFiles = Array.from(skippedSet);
  const errorAr =
    items.length === 0
      ? skippedEncryptedFiles.length > 0
        ? `تعذر استخراج بيانات غير مشفرة من: ${skippedEncryptedFiles.slice(0, 4).join('، ')}`
        : korgOutcome.errorAr || 'لم يتم العثور على عينات صوتية أو إيقاعات قابلة للاستخراج في الملفات المختارة.'
      : null;
  const errorEn =
    items.length === 0
      ? skippedEncryptedFiles.length > 0
        ? `Could not extract unencrypted data from: ${skippedEncryptedFiles.slice(0, 4).join(', ')}`
        : korgOutcome.errorEn || 'No extractable audio samples or styles were found in the selected files.'
      : null;

  return {
    sourceLabel: loaded.setName,
    filesScanned: expandedEntries.length,
    items,
    skippedEncryptedFiles,
    errorAr,
    errorEn,
  };
}

export async function extractUnifiedMediaFromFileList(
  fileList: FileList
): Promise<UnifiedExtractorOutcome> {
  const arr = Array.from(fileList);
  if (arr.length === 0) {
    return {
      sourceLabel: 'EMPTY',
      filesScanned: 0,
      items: [],
      skippedEncryptedFiles: [],
      errorAr: 'لم يتم اختيار أي ملف.',
      errorEn: 'No files selected.',
    };
  }

  if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) {
    const loaded = await readSetFromZip(arr[0]);
    return extractUnifiedMediaFromLoadedSet(loaded);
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
              ext === 'STY'
                ? 'STYLE'
                : ext === 'PCM'
                ? 'PCM'
                : ext === 'KMP' || ext === 'KSF'
                ? 'MULTISMP'
                : ext === 'PCG'
                ? 'SOUND'
                : 'OTHER';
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
    for (const file of nonZipFiles) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
      const folder =
        ext === 'STY'
          ? 'STYLE'
          : ext === 'PCM'
          ? 'PCM'
          : ext === 'KMP' || ext === 'KSF'
          ? 'MULTISMP'
          : ext === 'PCG'
          ? 'SOUND'
          : 'OTHER';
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

    const loaded: LoadedKorgSet = {
      setName: arr[0].name,
      sourceType: 'folder',
      loadedAt: Date.now(),
      ignoredHiddenCount: 0,
      files: allEntries,
      totalBytes: allEntries.reduce((acc, e) => acc + e.sizeBytes, 0),
    };
    return extractUnifiedMediaFromLoadedSet(loaded);
  }

  const loaded = await readSetFromFileList(fileList);
  return extractUnifiedMediaFromLoadedSet(loaded);
}

/**
 * Exports any UnifiedExtractorItem (.WAV or .MID) ready for keyboard import.
 * Inside Capacitor Android APK, saves directly to Directory.Cache and opens native Share.share.
 */
export async function exportUnifiedExtractorItem(
  item: UnifiedExtractorItem,
  dialogTitle: string = 'Export for Keyboard'
): Promise<{ fileName: string; nativeShared: boolean }> {
  if (item.category !== 'style_mid' && item.wavSample) {
    return exportExtractedWavFile(item.wavSample, dialogTitle);
  }

  const midiBytes = item.midiBytes;
  const midiBlob = item.midiBlob;
  if (!midiBytes || !midiBlob) {
    throw new Error('No MIDI data available to export.');
  }

  const fileName = sanitizeMidiFileName(item.suggestedFileName || item.styleName || item.displayTitle);
  const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    const base64Data = uint8ArrayToBase64(midiBytes);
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
      text: `${fileName} (Standard MIDI Style .MID)`,
      url: uri,
      files: [uri],
      dialogTitle,
    });
    return { fileName, nativeShared: true };
  }

  triggerWebBlobDownload(midiBlob, fileName);
  return { fileName, nativeShared: false };
}
