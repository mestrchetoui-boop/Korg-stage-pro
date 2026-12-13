import {
  analyzeAudioSamplesForMaqam,
  encodeMonoFloat32ToWavBase64,
} from './musicalScaleAnalyzer';
import {
  readSetFromZip,
  readSetFromRawEntries,
  setActiveLoadedKorgSet,
  indexLoadedKorgSetCatalog,
  IndexedSetCatalog,
} from './korgSetEngine';

export type AttachmentKind = 'image' | 'video' | 'audio' | 'synth' | 'other';

export interface MediaInlineData {
  mimeType: string;
  data: string;
}

export interface SynthAnalysisReport {
  fileName: string;
  extension: string;
  sizeBytes: number;
  sizeLabel: string;
  category: 'midi' | 'korg_pcg' | 'korg_kmp' | 'korg_set_zip' | 'yamaha_style' | 'sysex' | 'audio_wav' | 'audio' | 'text' | 'binary';
  brandGuess: 'Korg' | 'Yamaha' | 'General MIDI' | 'Multi-Brand' | 'Audio' | 'Unknown';
  headerSignature: string;
  details: Record<string, unknown>;
  extractedNames?: string[];
  summaryLinesAr: string[];
  summaryLinesEn: string[];
}

export interface AnalyzedAttachment {
  id: string;
  kind: AttachmentKind;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  sizeLabel: string;
  previewUrl?: string;
  inlineData?: MediaInlineData;
  additionalInlineData?: MediaInlineData[];
  fileAnalysisReport?: SynthAnalysisReport;
  technicalSummaryText?: string;
  indexedCatalog?: IndexedSetCatalog;
  badgeText: string;
}

const MAX_VIDEO_OR_AUDIO_FILE_BYTES = 45 * 1024 * 1024; // 45 MB ceiling for local audio decoding
const MAX_HEAVY_VIDEO_BYTES = 10 * 1024 * 1024; // Block heavy videos > 10 MB to prevent hangs & quota drain
const MAX_SYNTH_DIRECT_READ_BYTES = 2 * 1024 * 1024; // Read up to 2 MB directly for binary inspection
const VISION_MAX_IMAGE_WIDTH = 640;
const VISION_JPEG_QUALITY = 0.65;

const AUDIO_EXT_MIME_MAP: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  opus: 'audio/opus',
  webm: 'audio/webm',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
};

const IMAGE_EXT_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
};

const VIDEO_EXT_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
};

const SYNTH_EXTENSIONS = new Set([
  'mid',
  'midi',
  'kar',
  'pcg',
  'combi',
  'prg',
  'sty',
  'prs',
  'bcs',
  'sst',
  'syx',
  'set',
  'kmp',
  'ksc',
  'ksf',
  'pcm',
  'pat',
  'sng',
  'zip',
  'prf',
  'kst',
  'cmb',
  'uvn',
  'ppf',
  'cpi',
  'pad',
  'jxb',
]);

export function formatSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx === -1 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase();
}

function normalizeCleanMimeType(mime: string, fallback: string): string {
  const base = (mime || '').split(';')[0].trim().toLowerCase();
  return base || fallback;
}

export function inferAttachmentKindAndMime(
  file: File,
  forcedKind?: 'image' | 'video' | 'auto'
): { kind: AttachmentKind; mimeType: string; ext: string } {
  const ext = getFileExtension(file.name);
  const rawType = normalizeCleanMimeType(file.type || '', '');

  if (forcedKind === 'image' || rawType.startsWith('image/') || ext in IMAGE_EXT_MIME_MAP) {
    return {
      kind: 'image',
      mimeType: rawType.startsWith('image/') ? rawType : IMAGE_EXT_MIME_MAP[ext] || 'image/jpeg',
      ext,
    };
  }

  if (forcedKind === 'video' || rawType.startsWith('video/') || ext in VIDEO_EXT_MIME_MAP) {
    return {
      kind: 'video',
      mimeType: rawType.startsWith('video/') ? rawType : VIDEO_EXT_MIME_MAP[ext] || 'video/mp4',
      ext,
    };
  }

  if (rawType.startsWith('audio/') || ext in AUDIO_EXT_MIME_MAP) {
    return {
      kind: 'audio',
      mimeType: rawType.startsWith('audio/') ? rawType : AUDIO_EXT_MIME_MAP[ext] || 'audio/wav',
      ext,
    };
  }

  if (SYNTH_EXTENSIONS.has(ext)) {
    return {
      kind: 'synth',
      mimeType: rawType || 'application/octet-stream',
      ext,
    };
  }

  return {
    kind: 'other',
    mimeType: rawType || 'application/octet-stream',
    ext,
  };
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

function stripDataUrlPrefix(raw: string): string {
  const trimmed = (raw || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

async function readBlobAsBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        resolve(stripDataUrlPrefix(result));
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read file as base64.'));
      reader.readAsDataURL(blob);
    });
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  return uint8ToBase64(buf);
}

async function compressImageViaImgElement(file: File): Promise<MediaInlineData | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = objUrl;
    });
    const w = img.naturalWidth || img.width || 600;
    const h = img.naturalHeight || img.height || 600;
    const scale = w > VISION_MAX_IMAGE_WIDTH ? VISION_MAX_IMAGE_WIDTH / w : 1;
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', VISION_JPEG_QUALITY);
    return { mimeType: 'image/jpeg', data: stripDataUrlPrefix(dataUrl) };
  } catch {
    return null;
  } finally {
    try {
      URL.revokeObjectURL(objUrl);
    } catch {}
  }
}

async function compressImageIfNeeded(file: File, originalMime: string): Promise<MediaInlineData> {
  const cleanMime = normalizeCleanMimeType(originalMime, 'image/jpeg');
  const canCanvasResize = typeof document !== 'undefined';

  if (!canCanvasResize) {
    return { mimeType: cleanMime, data: await readBlobAsBase64(file) };
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = bitmap.width > VISION_MAX_IMAGE_WIDTH ? VISION_MAX_IMAGE_WIDTH / bitmap.width : 1;
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        bitmap.close?.();
        const dataUrl = canvas.toDataURL('image/jpeg', VISION_JPEG_QUALITY);
        return { mimeType: 'image/jpeg', data: stripDataUrlPrefix(dataUrl) };
      }
      bitmap.close?.();
    } catch {
      // Fall through to HTMLImageElement loader
    }
  }

  const viaImg = await compressImageViaImgElement(file);
  if (viaImg) {
    return viaImg;
  }

  return { mimeType: cleanMime, data: await readBlobAsBase64(file) };
}

async function extractVideoKeyframes(
  objectUrl: string
): Promise<{ frames: MediaInlineData[]; durationSec: number }> {
  if (typeof document === 'undefined') {
    return { frames: [], durationSec: 0 };
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    let settled = false;
    const finish = (frames: MediaInlineData[], durationSec: number) => {
      if (settled) return;
      settled = true;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {}
      resolve({ frames, durationSec });
    };

    const guardTimer = window.setTimeout(() => finish([], 0), 9000);

    const captureFrameAt = (seekTime: number): Promise<MediaInlineData | null> =>
      new Promise((resFrame) => {
        const timer = window.setTimeout(() => resFrame(null), 2500);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          try {
            const vw = video.videoWidth || 600;
            const vh = video.videoHeight || 360;
            const maxDim = VISION_MAX_IMAGE_WIDTH;
            const scale = Math.min(1, maxDim / Math.max(vw, vh));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vw * scale));
            canvas.height = Math.max(1, Math.round(vh * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resFrame(null);
              return;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', VISION_JPEG_QUALITY);
            resFrame({ mimeType: 'image/jpeg', data: stripDataUrlPrefix(dataUrl) });
          } catch {
            resFrame(null);
          }
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        try {
          video.currentTime = Math.max(0.05, seekTime);
        } catch {
          window.clearTimeout(timer);
          resFrame(null);
        }
      });

    video.addEventListener(
      'loadeddata',
      async () => {
        try {
          const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2;
          const t1 = duration > 1.2 ? duration * 0.25 : 0.1;
          const t2 = duration > 2.2 ? duration * 0.68 : -1;
          const frames: MediaInlineData[] = [];
          const f1 = await captureFrameAt(t1);
          if (f1) frames.push(f1);
          if (t2 > 0) {
            const f2 = await captureFrameAt(t2);
            if (f2) frames.push(f2);
          }
          window.clearTimeout(guardTimer);
          finish(frames, duration);
        } catch {
          window.clearTimeout(guardTimer);
          finish([], 0);
        }
      },
      { once: true }
    );

    video.addEventListener(
      'error',
      () => {
        window.clearTimeout(guardTimer);
        finish([], 0);
      },
      { once: true }
    );
  });
}

async function decodeAndAnalyzeMediaAudio(
  file: File
): Promise<{
  wavInlineData?: MediaInlineData;
  musicalSummaryText?: string;
  durationSec?: number;
}> {
  if (typeof window === 'undefined') return {};
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return {};

  const ctx = new AudioCtx();
  try {
    const rawBuf = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(rawBuf.slice(0));
    const sr = audioBuffer.sampleRate;
    const len = audioBuffer.length;
    const chCount = audioBuffer.numberOfChannels;
    const mono = new Float32Array(len);
    for (let c = 0; c < chCount; c++) {
      const chData = audioBuffer.getChannelData(c);
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] / chCount;
      }
    }

    const telemetry = analyzeAudioSamplesForMaqam(mono, sr, 'audio_track');
    const wav = encodeMonoFloat32ToWavBase64(mono, sr, 12, 12000);

    return {
      wavInlineData: wav.byteLength > 500 ? { mimeType: wav.mimeType, data: wav.data } : undefined,
      musicalSummaryText: telemetry.summaryTextForGemini,
      durationSec: audioBuffer.duration,
    };
  } catch {
    return {};
  } finally {
    try {
      await ctx.close();
    } catch {}
  }
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    out += c >= 32 && c <= 126 ? String.fromCharCode(c) : '.';
  }
  return out;
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUInt16BE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return bytes[offset] | (bytes[offset + 1] << 8);
}

const BINARY_HEADER_NOISE_REGEX =
  /^(?:KORG|KORF|PCG1|PRG1|PBK1|MBK1|CMB1|CBK1|DKT1|DBK1|WSQ1|WBK1|GLB1|SLS1|MSP1|SMP1|SMD1|RLP1|ISM1|KSC1|SNG1|SQT1|TRK1|KMP1|KSF1|PRF1|PCM1|STY1|PAD1|KST1|OC31|OC32|MThd|MTrk|CASM|OTSc|SFF1|SFF2|INIT|EMPTY|NONE|DEFAULT|HEADER|DATA|VERSION|MONO|STEREO|LEFT|RIGHT|KRONOS|NAUTILUS|PA3X|PA4X|PA5X|PA600|PA700|PA900|PA1000)$/i;

function extractReadableStrings(bytes: Uint8Array, minLen = 4, maxCount = 48): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;
  const limit = Math.min(bytes.length, 1024 * 1024);

  const tryPush = (rawStr: string) => {
    const cleaned = rawStr.replace(/\uFFFD+/g, ' ').trim().replace(/\s+/g, ' ');
    if (cleaned.length < minLen || cleaned.length > 24) return;
    if (!/^[\p{L}\p{N}]/u.test(cleaned)) return;
    const letters = cleaned.match(/\p{L}/gu);
    if (!letters || letters.length < 2) return;
    if (letters.length / cleaned.length < 0.35) return;
    if (/[^\p{L}\p{N}\s_\-.+&()/#'!]/u.test(cleaned)) return;
    if (BINARY_HEADER_NOISE_REGEX.test(cleaned)) return;
    if (/^(.)\1{2,}$/u.test(cleaned)) return;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      results.push(cleaned);
    }
  };

  let byteStart = -1;
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    const isAscii = (b >= 32 && b <= 126) || b === 9;
    const isUtf8 = b >= 0x80 && b <= 0xf4;
    if (isAscii || isUtf8) {
      if (byteStart === -1) byteStart = i;
    } else if (byteStart !== -1) {
      const slice = bytes.subarray(byteStart, i);
      if (slice.length >= minLen && slice.length <= 48) {
        const str = decoder ? decoder.decode(slice) : readAscii(bytes, byteStart, i - byteStart);
        tryPush(str);
        if (results.length >= maxCount) break;
      }
      byteStart = -1;
    }
  }
  if (byteStart !== -1 && results.length < maxCount) {
    const slice = bytes.subarray(byteStart, limit);
    if (slice.length >= minLen && slice.length <= 48) {
      const str = decoder ? decoder.decode(slice) : readAscii(bytes, byteStart, limit - byteStart);
      tryPush(str);
    }
  }
  return results;
}

export function inspectMidiBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const sig = readAscii(bytes, 0, 4);
  const isYamahaStyle = ext === 'sty' || ext === 'prs' || ext === 'sst' || ext === 'bcs';

  if (sig !== 'MThd') {
    const strings = extractReadableStrings(bytes, 4, 24);
    const hasCasm = bytes.length > 16 && strings.some((s) => /CASM|SFF|OTSc|Main\s*[A-D]/i.test(s));
    return {
      fileName,
      extension: ext,
      sizeBytes,
      sizeLabel: formatSizeLabel(sizeBytes),
      category: isYamahaStyle ? 'yamaha_style' : 'midi',
      brandGuess: isYamahaStyle || hasCasm ? 'Yamaha' : 'General MIDI',
      headerSignature: sig,
      details: { validMThd: false, readableTags: strings.slice(0, 12) },
      extractedNames: strings.slice(0, 16),
      summaryLinesAr: [
        `ملف ${fileName} (${formatSizeLabel(sizeBytes)}) لا يبدأ بترويسة MThd القياسية (الترويسة: "${sig}").`,
        strings.length > 0 ? `وسوم نصية مقروءة: ${strings.slice(0, 6).join('، ')}` : 'قد يكون الملف مضغوطاً أو تالفاً أو بتنسيق خاص.',
      ],
      summaryLinesEn: [
        `File ${fileName} (${formatSizeLabel(sizeBytes)}) does not start with standard MThd header (found "${sig}").`,
        strings.length > 0 ? `Readable tags: ${strings.slice(0, 6).join(', ')}` : 'File may be compressed, encrypted, or corrupted.',
      ],
    };
  }

  const headerLen = readUInt32BE(bytes, 4);
  const format = readUInt16BE(bytes, 8);
  const trackCount = readUInt16BE(bytes, 10);
  const division = readUInt16BE(bytes, 12);

  let pos = 8 + headerLen;
  const activeChannels = new Set<number>();
  const trackNames: string[] = [];
  const programChanges: Array<{ ch: number; pc: number }> = [];
  let noteOnCount = 0;
  let ccCount = 0;
  let sysexCount = 0;
  let pitchBendCount = 0;
  let detectedBpm: number | null = null;
  let timeSignature: string | null = null;
  const yamahaChunks: string[] = [];
  const sectionMarkers: string[] = [];

  let parsedTracks = 0;
  while (pos + 8 <= bytes.length && parsedTracks < 64) {
    const chunkId = readAscii(bytes, pos, 4);
    const chunkLen = readUInt32BE(bytes, pos + 4);
    const dataStart = pos + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkLen);

    if (chunkId === 'MTrk') {
      parsedTracks++;
      let i = dataStart;
      let runningStatus = 0;

      while (i < dataEnd) {
        // Read VLQ delta-time
        let guard = 0;
        while (i < dataEnd && (bytes[i] & 0x80) !== 0 && guard < 4) {
          i++;
          guard++;
        }
        i++;
        if (i >= dataEnd) break;

        let status = bytes[i];
        if (status < 0x80) {
          status = runningStatus;
        } else {
          i++;
          if (status < 0xf0) runningStatus = status;
        }
        if (i > dataEnd) break;

        if (status === 0xff) {
          if (i + 1 >= dataEnd) break;
          const metaType = bytes[i++];
          let metaLen = 0;
          let shiftGuard = 0;
          while (i < dataEnd && shiftGuard < 4) {
            const b = bytes[i++];
            metaLen = (metaLen << 7) | (b & 0x7f);
            shiftGuard++;
            if ((b & 0x80) === 0) break;
          }
          const metaEnd = Math.min(dataEnd, i + metaLen);
          if (metaType === 0x03 || metaType === 0x06) {
            const label = readAscii(bytes, i, Math.min(48, metaEnd - i)).replace(/\.+$/g, '').trim();
            if (label) {
              if (metaType === 0x06 && sectionMarkers.length < 16) sectionMarkers.push(label);
              else if (trackNames.length < 16) trackNames.push(label);
            }
          } else if (metaType === 0x51 && metaEnd - i >= 3 && detectedBpm === null) {
            const usPerBeat = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
            if (usPerBeat > 0) {
              detectedBpm = Math.round(60_000_000 / usPerBeat);
            }
          } else if (metaType === 0x58 && metaEnd - i >= 2 && timeSignature === null) {
            const num = bytes[i];
            const den = Math.pow(2, bytes[i + 1]);
            timeSignature = `${num}/${den}`;
          }
          i = metaEnd;
        } else if (status === 0xf0 || status === 0xf7) {
          sysexCount++;
          let sysexLen = 0;
          let g = 0;
          while (i < dataEnd && g < 4) {
            const b = bytes[i++];
            sysexLen = (sysexLen << 7) | (b & 0x7f);
            g++;
            if ((b & 0x80) === 0) break;
          }
          i = Math.min(dataEnd, i + sysexLen);
        } else {
          const msgType = status & 0xf0;
          const ch = (status & 0x0f) + 1;
          activeChannels.add(ch);
          if (msgType === 0xc0) {
            if (i < dataEnd && programChanges.length < 24) {
              programChanges.push({ ch, pc: bytes[i] });
            }
            i += 1;
          } else if (msgType === 0xd0) {
            i += 1;
          } else {
            if (msgType === 0x90 && i + 1 < dataEnd && bytes[i + 1] > 0) noteOnCount++;
            if (msgType === 0xb0) ccCount++;
            if (msgType === 0xe0) pitchBendCount++;
            i += 2;
          }
        }
      }
    } else {
      if (chunkId.trim()) yamahaChunks.push(chunkId);
      if (chunkId === 'CASM' || chunkId === 'OTSc' || chunkId === 'MHhd') {
        const extraNames = extractReadableStrings(bytes.subarray(dataStart, dataEnd), 3, 12);
        for (const n of extraNames) {
          if (sectionMarkers.length < 16 && !sectionMarkers.includes(n)) sectionMarkers.push(n);
        }
      }
    }

    if (chunkLen <= 0 || dataEnd <= pos) break;
    pos = dataEnd;
  }

  const sortedChannels = Array.from(activeChannels).sort((a, b) => a - b);
  const detectedYamaha =
    isYamahaStyle ||
    yamahaChunks.some((c) => c === 'CASM' || c === 'OTSc' || c === 'MHhd') ||
    sectionMarkers.some((m) => /^(SFF1|SFF2|Main\s*[A-D])/i.test(m));

  const chListLabel = sortedChannels.length > 0 ? sortedChannels.map((c) => `Ch ${c}`).join(', ') : 'None';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: detectedYamaha ? 'yamaha_style' : 'midi',
    brandGuess: detectedYamaha ? 'Yamaha' : 'General MIDI',
    headerSignature: sig,
    details: {
      smfFormat: format,
      declaredTracks: trackCount,
      parsedTracks,
      ppqn: division,
      tempoBpm: detectedBpm,
      timeSignature,
      activeChannels: sortedChannels,
      noteOnCount,
      ccCount,
      pitchBendCount,
      sysexCount,
      programChanges: programChanges.slice(0, 12),
      yamahaChunks,
      sectionMarkers,
      trackNames,
    },
    extractedNames: [...sectionMarkers, ...trackNames].slice(0, 20),
    summaryLinesAr: [
      `النوع: ${detectedYamaha ? 'إيقاع ياماها (Yamaha Style)' : `ملف MIDI قياسي (SMF Format ${format})`}`,
      `المسارات: ${trackCount} مسار | السرعة: ${detectedBpm ? `${detectedBpm} BPM` : 'غير محددة'} | الميزان: ${timeSignature || 'غير محدد'} | PPQN: ${division}`,
      `القنوات النشطة: ${chListLabel}`,
      `الأحداث المقروءة: ${noteOnCount} نوتة، ${ccCount} تحكم CC، ${pitchBendCount} Pitch Bend، ${sysexCount} SysEx${yamahaChunks.length ? ` | مقاطع ياماها: ${yamahaChunks.join(', ')}` : ''}`,
    ],
    summaryLinesEn: [
      `Type: ${detectedYamaha ? 'Yamaha Arranger Style' : `Standard MIDI File (Format ${format})`}`,
      `Tracks: ${trackCount} | Tempo: ${detectedBpm ? `${detectedBpm} BPM` : 'N/A'} | Time Sig: ${timeSignature || 'N/A'} | PPQN: ${division}`,
      `Active Channels: ${chListLabel}`,
      `Events: ${noteOnCount} Notes, ${ccCount} CC, ${pitchBendCount} Pitch Bend, ${sysexCount} SysEx`,
    ],
  };
}

export function inspectSysexBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  let msgCount = 0;
  const manufacturers = new Set<string>();
  let firstHeaderHex = '';

  const mfgName = (id: number): string => {
    if (id === 0x42) return 'Korg (0x42)';
    if (id === 0x43) return 'Yamaha (0x43)';
    if (id === 0x41) return 'Roland (0x41)';
    if (id === 0x7e) return 'Universal Non-RealTime (0x7E)';
    if (id === 0x7f) return 'Universal RealTime (0x7F)';
    return `0x${id.toString(16).toUpperCase().padStart(2, '0')}`;
  };

  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0xf0) {
      msgCount++;
      if (i + 1 < bytes.length) manufacturers.add(mfgName(bytes[i + 1]));
      if (!firstHeaderHex) {
        const preview = Array.from(bytes.subarray(i, Math.min(i + 10, bytes.length)))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        firstHeaderHex = preview;
      }
    }
  }

  const mfgList = Array.from(manufacturers);
  let brandGuess: SynthAnalysisReport['brandGuess'] = 'Unknown';
  if (mfgList.some((m) => m.includes('Korg'))) brandGuess = 'Korg';
  else if (mfgList.some((m) => m.includes('Yamaha'))) brandGuess = 'Yamaha';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'sysex',
    brandGuess,
    headerSignature: firstHeaderHex || 'SYX',
    details: {
      sysexMessages: msgCount,
      manufacturers: mfgList,
      firstMessagePreviewHex: firstHeaderHex,
    },
    summaryLinesAr: [
      `النوع: ملف بيانات نظام MIDI SysEx (${msgCount} رسالة SysEx)`,
      `الشركة المصنعة المكتشفة: ${mfgList.length ? mfgList.join('، ') : 'غير محددة'}`,
      firstHeaderHex ? `بداية الترويسة السداسية: ${firstHeaderHex}` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `Type: MIDI SysEx Dump (${msgCount} SysEx frame(s))`,
      `Detected Manufacturer(s): ${mfgList.length ? mfgList.join(', ') : 'Unknown'}`,
      firstHeaderHex ? `First Header Hex: ${firstHeaderHex}` : '',
    ].filter(Boolean),
  };
}

export function inspectKorgBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const sig = readAscii(bytes, 0, 8).replace(/\.+$/, '');
  const korgChunks: string[] = [];
  const markerCandidates = [
    'KORG', 'KORF', 'PCG1', 'PRG1', 'PBK1', 'MBK1', 'CMB1', 'CBK1', 'DKT1', 'DBK1',
    'GLB1', 'SLS1', 'WSQ1', 'KMP1', 'MSP1', 'SMP1', 'SMD1', 'RLP1', 'ISM1', 'KSC1',
    'SNG1', 'SQT1', 'TRK1', 'PRF1', 'KST1',
  ];

  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;
  const explicitHeaderNames: string[] = [];

  const scanLen = Math.min(bytes.length, 1024 * 1024);
  for (let i = 0; i + 4 <= scanLen; i++) {
    const b3 = bytes[i + 3];
    if (b3 !== 0x31 && b3 !== 0x47 && b3 !== 0x46) continue;
    const tag = readAscii(bytes, i, 4);
    if (markerCandidates.includes(tag)) {
      if (!korgChunks.includes(tag)) korgChunks.push(tag);
      if ((tag === 'MSP1' || tag === 'SMP1') && i + 8 < bytes.length) {
        let end = i + 8;
        const maxEnd = Math.min(bytes.length, i + 32);
        while (end < maxEnd && bytes[end] !== 0x00 && bytes[end] >= 0x20) end++;
        if (end > i + 8) {
          const slice = bytes.subarray(i + 8, end);
          const nm = (decoder ? decoder.decode(slice) : readAscii(bytes, i + 8, end - (i + 8)))
            .replace(/\uFFFD+/g, '')
            .trim()
            .replace(/\s+/g, ' ');
          if (nm.length >= 3 && nm.length <= 24 && !explicitHeaderNames.includes(nm)) {
            explicitHeaderNames.push(nm);
          }
        }
      }
    }
  }

  const extractedRaw = extractReadableStrings(bytes, 4, 48);
  const extractedNames = Array.from(new Set([...explicitHeaderNames, ...extractedRaw])).slice(0, 48);
  const isSample = ext === 'kmp' || ext === 'ksc' || ext === 'ksf' || ext === 'pcm';
  const isSongOrCombi = ext === 'sng' || ext === 'prf' || ext === 'kst' || ext === 'cmb' || korgChunks.includes('CMB1');
  const isKronos =
    korgChunks.some((c) => ['MSP1', 'SMP1', 'KSC1', 'SNG1', 'PBK1', 'CBK1', 'WSQ1'].includes(c)) ||
    ext === 'ksc' ||
    ext === 'ksf' ||
    ext === 'sng';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: isSample ? 'korg_kmp' : 'korg_pcg',
    brandGuess: 'Korg',
    headerSignature: sig,
    details: {
      modelFamily: isKronos ? 'Korg Kronos / Nautilus / OASYS' : 'Korg Pa / Workstation',
      detectedChunks: korgChunks,
      isCombiCapable: isSongOrCombi,
      extractedProgramNamesCount: extractedNames.length,
    },
    extractedNames,
    summaryLinesAr: [
      `النوع: ملف ${isSample ? 'عينات وسامبلر كورج (Korg Multisample / Sample)' : isSongOrCombi ? 'أصوات وكومبي كورج (Korg Program / Combi / Song)' : 'برامج وأصوات كورج (Korg PCG / Program)'}${isKronos ? ' [بنية Korg Kronos]' : ''}`,
      `الترويسة: "${sig}" | البلوكات المكتشفة: ${korgChunks.length ? korgChunks.join(', ') : 'قياسية/ثنائية'}`,
      extractedNames.length > 0
        ? `الأسماء والعينات المستخرجة (${extractedNames.length}): ${extractedNames.slice(0, 12).join('، ')}`
        : 'لم يُعثر على أسماء نصية واضحة في الترويسة.',
    ],
    summaryLinesEn: [
      `Type: Korg ${isSample ? 'Multisample / Sample' : isSongOrCombi ? 'Program / Combi / Song' : 'PCG / Program'} File${isKronos ? ' [Kronos]' : ''}`,
      `Header: "${sig}" | Detected Chunks: ${korgChunks.length ? korgChunks.join(', ') : 'Proprietary/Binary'}`,
      extractedNames.length > 0
        ? `Extracted names (${extractedNames.length}): ${extractedNames.slice(0, 12).join(', ')}`
        : 'No clear patch/sample names found in binary header slice.',
    ],
  };
}

export function inspectZipArchiveBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const entries: string[] = [];
  const extHistogram: Record<string, number> = {};

  // Search for ZIP Central Directory headers (PK\x01\x02 = 0x50 0x4b 0x01 0x02)
  for (let i = 0; i + 46 <= bytes.length && entries.length < 180; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x01 &&
      bytes[i + 3] === 0x02
    ) {
      const nameLen = readUInt16LE(bytes, i + 28);
      if (nameLen > 0 && nameLen < 260 && i + 46 + nameLen <= bytes.length) {
        const entryName = readAscii(bytes, i + 46, nameLen);
        if (entryName && !entryName.endsWith('/')) {
          entries.push(entryName);
          const entryExt = getFileExtension(entryName) || 'other';
          extHistogram[entryExt] = (extHistogram[entryExt] || 0) + 1;
        }
        i += 45 + nameLen;
      }
    }
  }

  // Fallback to Local File Headers (PK\x03\x04) if central directory wasn't in slice
  if (entries.length === 0) {
    for (let i = 0; i + 30 <= bytes.length && entries.length < 120; i++) {
      if (
        bytes[i] === 0x50 &&
        bytes[i + 1] === 0x4b &&
        bytes[i + 2] === 0x03 &&
        bytes[i + 3] === 0x04
      ) {
        const nameLen = readUInt16LE(bytes, i + 26);
        if (nameLen > 0 && nameLen < 260 && i + 30 + nameLen <= bytes.length) {
          const entryName = readAscii(bytes, i + 30, nameLen);
          if (entryName && !entryName.endsWith('/')) {
            entries.push(entryName);
            const entryExt = getFileExtension(entryName) || 'other';
            extHistogram[entryExt] = (extHistogram[entryExt] || 0) + 1;
          }
          i += 29 + nameLen;
        }
      }
    }
  }

  const hasKorgFiles = entries.some((e) => /\.(pcg|sty|kmp|pcm|sng|pad)$/i.test(e)) || ext === 'set';
  const hasYamahaFiles = entries.some((e) => /\.(prs|sst|bcs|uvn|ppf|cpi)$/i.test(e));
  const brandGuess: SynthAnalysisReport['brandGuess'] =
    hasKorgFiles && hasYamahaFiles
      ? 'Multi-Brand'
      : hasKorgFiles
        ? 'Korg'
        : hasYamahaFiles
          ? 'Yamaha'
          : 'Unknown';

  const summaryExt = Object.entries(extHistogram)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, v]) => `.${k.toUpperCase()} (${v})`)
    .join('، ');

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'korg_set_zip',
    brandGuess,
    headerSignature: 'PKZIP',
    details: {
      totalEntriesInspected: entries.length,
      extensionBreakdown: extHistogram,
    },
    extractedNames: entries.slice(0, 24),
    summaryLinesAr: [
      `النوع: حزمة/أرشيف سيت أورج (${ext.toUpperCase()}) — ${formatSizeLabel(sizeBytes)}`,
      entries.length > 0
        ? `تم رصد ${entries.length} ملف داخلي: ${summaryExt}`
        : 'أرشيف مضغوط (ZIP) — جاهز للمراجعة والتوجيه.',
      entries.length > 0 ? `أبرز الملفات: ${entries.slice(0, 8).join('، ')}` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `Type: Arranger SET/ZIP Bundle (.${ext.toUpperCase()}) — ${formatSizeLabel(sizeBytes)}`,
      entries.length > 0
        ? `Inspected ${entries.length} inner file(s): ${Object.entries(extHistogram)
            .slice(0, 8)
            .map(([k, v]) => `.${k.toUpperCase()}(${v})`)
            .join(', ')}`
        : 'ZIP archive ready for inspection.',
    ],
  };
}

export function inspectWavHeader(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport | null {
  if (bytes.length < 44) return null;
  const riff = readAscii(bytes, 0, 4);
  const wave = readAscii(bytes, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  const audioFormat = readUInt16LE(bytes, 20);
  const channels = readUInt16LE(bytes, 22);
  const sampleRate = readUInt32LE(bytes, 24);
  const byteRate = readUInt32LE(bytes, 28);
  const bitsPerSample = readUInt16LE(bytes, 34);
  const durationSec = byteRate > 0 ? Number(((sizeBytes - 44) / byteRate).toFixed(2)) : null;

  return {
    fileName,
    extension: 'wav',
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'audio_wav',
    brandGuess: 'Audio',
    headerSignature: 'RIFF/WAVE',
    details: {
      pcmFormat: audioFormat === 1 ? 'PCM' : `Format ${audioFormat}`,
      channels,
      sampleRateHz: sampleRate,
      bitsPerSample,
      durationSec,
    },
    summaryLinesAr: [
      `ملف صوت WAV (${channels === 1 ? 'Mono' : 'Stereo'}) — ${sampleRate} Hz / ${bitsPerSample}-bit`,
      durationSec !== null ? `المدة التقديرية: ${durationSec} ثانية` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `WAV Audio (${channels === 1 ? 'Mono' : 'Stereo'}) — ${sampleRate} Hz / ${bitsPerSample}-bit`,
      durationSec !== null ? `Duration: ~${durationSec}s` : '',
    ].filter(Boolean),
  };
}

function formatTechnicalSummaryForGemini(report: SynthAnalysisReport): string {
  return [
    `[Local Binary & Header Inspection Report]`,
    `File: ${report.fileName} (${report.sizeLabel}, ext: .${report.extension})`,
    `Detected Category: ${report.category} | Brand Guess: ${report.brandGuess} | Header Signature: ${report.headerSignature}`,
    `Structured Metadata: ${JSON.stringify(report.details)}`,
    report.extractedNames && report.extractedNames.length > 0
      ? `Sample Internal Names/Entries: ${report.extractedNames.slice(0, 20).join(' | ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function analyzeSelectedFileForCopilot(
  file: File,
  forcedKind?: 'image' | 'video' | 'auto'
): Promise<AnalyzedAttachment> {
  const { kind, mimeType, ext } = inferAttachmentKindAndMime(file, forcedKind);
  const sizeLabel = formatSizeLabel(file.size);
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. IMAGE / VIDEO / AUDIO -> High-clarity lightweight multimodal parts + Audio & YIN Maqam analysis
  if (kind === 'image' || kind === 'video' || kind === 'audio') {
    if (kind === 'video' && file.size > MAX_HEAVY_VIDEO_BYTES) {
      throw new Error(
        `تم منع الفيديو لأن حجمه (${sizeLabel}) ثقيل (الحد الأقصى 10 MB) حتى لا يتوقف الاتصال أو يستهلك الرصيد. يرجى إرسال صورة مضغوطة أو مقطع صوتي خفيف.`
      );
    }
    if (file.size > MAX_VIDEO_OR_AUDIO_FILE_BYTES && kind !== 'image') {
      throw new Error(
        `حجم الملف (${sizeLabel}) كبير جداً — الحد الأقصى للمعاينة المباشرة هو 45 MB.`
      );
    }

    const previewUrl = URL.createObjectURL(file);

    if (kind === 'image') {
      const inlineData = await compressImageIfNeeded(file, mimeType);
      return {
        id,
        kind,
        fileName: file.name,
        extension: ext,
        mimeType: inlineData.mimeType,
        sizeBytes: file.size,
        sizeLabel,
        previewUrl,
        inlineData,
        badgeText: `📷 صورة · ${sizeLabel}`,
      };
    }

    if (kind === 'video') {
      const [{ frames, durationSec }, audioAnalysis] = await Promise.all([
        extractVideoKeyframes(previewUrl),
        decodeAndAnalyzeMediaAudio(file),
      ]);

      const parts: MediaInlineData[] = [...frames];
      if (audioAnalysis.wavInlineData) {
        parts.push(audioAnalysis.wavInlineData);
      }

      const primaryInline = parts[0];
      const extraInline = parts.slice(1);
      const summaryLines = [
        `[Video Inspection Metadata]`,
        `File: ${file.name} (${sizeLabel}) | Duration: ~${(audioAnalysis.durationSec || durationSec || 0).toFixed(1)}s`,
        `Extracted Keyframes: ${frames.length} | Extracted Audio Track Sent: ${audioAnalysis.wavInlineData ? 'Yes (12kHz Mono WAV)' : 'Unavailable in browser decoder'}`,
        audioAnalysis.musicalSummaryText ||
          '[Musical Pitch Telemetry]: Audio track could not be decoded locally; rely on attached audio or visual keyframes.',
      ];

      return {
        id,
        kind,
        fileName: file.name,
        extension: ext,
        mimeType: primaryInline?.mimeType || mimeType,
        sizeBytes: file.size,
        sizeLabel,
        previewUrl,
        inlineData: primaryInline,
        additionalInlineData: extraInline.length > 0 ? extraInline : undefined,
        technicalSummaryText: summaryLines.join('\n'),
        badgeText: `🎬 فيديو (${frames.length} لقطات${audioAnalysis.wavInlineData ? ' + صوت حقيقي' : ''}) · ${sizeLabel}`,
      };
    }

    // Audio attachment: analyze YIN Maqam telemetry and compress large files cleanly
    let wavReport: SynthAnalysisReport | undefined;
    if (ext === 'wav') {
      const headSlice = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      wavReport = inspectWavHeader(headSlice, file.name, file.size) || undefined;
    }

    const audioAnalysis = await decodeAndAnalyzeMediaAudio(file);
    let inlineData: MediaInlineData;
    if (audioAnalysis.wavInlineData && file.size > 1.2 * 1024 * 1024) {
      inlineData = audioAnalysis.wavInlineData;
    } else {
      inlineData = { mimeType, data: await readBlobAsBase64(file) };
    }

    const techParts = [
      wavReport ? formatTechnicalSummaryForGemini(wavReport) : '',
      audioAnalysis.musicalSummaryText || '',
    ].filter(Boolean);

    return {
      id,
      kind,
      fileName: file.name,
      extension: ext,
      mimeType: inlineData.mimeType,
      sizeBytes: file.size,
      sizeLabel,
      previewUrl,
      inlineData,
      fileAnalysisReport: wavReport,
      technicalSummaryText: techParts.length > 0 ? techParts.join('\n\n') : undefined,
      badgeText: `🎵 صوت · ${sizeLabel}`,
    };
  }

  // 2. SYNTH / MIDI / SET / BINARY FILE -> Route .SET / .ZIP / .PCG / .KSC / .KMP / .KSF directly into Set Manager in memory
  const probeHead = new Uint8Array(await file.slice(0, Math.min(file.size, 8)).arrayBuffer());
  const probeSig2 = readAscii(probeHead, 0, 2);
  const isZipSetContainer =
    ext === 'zip' ||
    file.name.toLowerCase().endsWith('.set.zip') ||
    probeSig2 === 'PK';
  const isStandaloneKorgSetContainer =
    !isZipSetContainer &&
    (ext === 'set' ||
      ext === 'sty' ||
      ext === 'pcg' ||
      ext === 'prg' ||
      ext === 'prf' ||
      ext === 'kst' ||
      ext === 'cmb' ||
      ext === 'ksc' ||
      ext === 'kmp' ||
      ext === 'ksf' ||
      ext === 'pcm');

  if (isZipSetContainer || isStandaloneKorgSetContainer) {
    try {
      let loadedSet;
      if (isZipSetContainer) {
        loadedSet = await readSetFromZip(file);
      } else {
        const canonicalFolder =
          ext === 'sty'
            ? 'STYLE'
            : ext === 'pcg' || ext === 'prg'
            ? 'SOUND'
            : ext === 'prf' || ext === 'kst' || ext === 'cmb'
              ? 'PERFORM'
              : ext === 'kmp' || ext === 'ksc' || ext === 'ksf'
                ? 'MULTISMP'
                : ext === 'pcm'
                  ? 'PCM'
                  : 'SOUND';
        const stem = file.name.replace(/\.[^.]+$/, '') || 'LOCAL_SET';
        loadedSet = await readSetFromRawEntries(
          [{ relativePath: `${canonicalFolder}/${file.name}`, file }],
          `${stem}.SET`,
          'picker'
        );
      }
      setActiveLoadedKorgSet(loadedSet);
      const catalog = indexLoadedKorgSetCatalog(loadedSet);
      const sampleSoundNames = catalog.sounds.slice(0, 35).map((s) => s.name);
      const sampleCombiNames = catalog.combis.slice(0, 25).map((c) => c.name);
      const sampleWavesNames = catalog.sampleNamesPreview.slice(0, 30);

      const archLabelAr = catalog.isKronosStructure ? 'Korg Kronos / Set Manager' : 'Set Manager';
      const setReport: SynthAnalysisReport = {
        fileName: file.name,
        extension: ext || 'zip',
        sizeBytes: file.size,
        sizeLabel,
        category: 'korg_set_zip',
        brandGuess: 'Korg',
        headerSignature: catalog.isKronosStructure ? 'KORG_KRONOS_SET' : 'KORG_SET_ZIP',
        details: {
          setName: catalog.setName,
          isKronosStructure: catalog.isKronosStructure,
          totalFiles: catalog.totalFiles,
          individualSoundsCount: catalog.sounds.length,
          combisPerformancesCount: catalog.combis.length,
          stylesCount: catalog.stylesCount,
          kscCount: catalog.kscCount,
          kmpCount: catalog.kmpOnlyCount,
          ksfCount: catalog.ksfCount,
          wavCount: catalog.wavCount,
          sngCount: catalog.sngCount,
          pcmCount: catalog.pcmCount,
          soundBanks: catalog.soundBankFiles,
          performBanks: catalog.performFiles,
          availableSoundsPreview: sampleSoundNames,
          availableCombisPreview: sampleCombiNames,
          availableSamplesPreview: sampleWavesNames,
        },
        extractedNames: [
          ...sampleSoundNames.map((n) => `Sound/Program: ${n}`),
          ...sampleCombiNames.map((n) => `Combi/Collection: ${n}`),
          ...sampleWavesNames.map((n) => `Sample: ${n}`),
        ].slice(0, 40),
        summaryLinesAr: [
          `تم تحليل السيت "${catalog.setName}" عبر محرك ${archLabelAr} (${catalog.totalFiles} ملف · ${sizeLabel})`,
          `الأصوات/البرامج (Programs): ${catalog.sounds.length} صوت · الكومبي/المجموعات (Combi/KSC): ${catalog.combis.length} · Multisamples (.KMP): ${catalog.kmpOnlyCount} · عينات (.KSF/.WAV/.PCM): ${catalog.ksfCount + catalog.wavCount + catalog.pcmCount} · إيقاعات: ${catalog.stylesCount}`,
          sampleSoundNames.length > 0 ? `أبرز الأصوات: ${sampleSoundNames.slice(0, 10).join('، ')}` : '',
          sampleCombiNames.length > 0 ? `أبرز الكومبي/المجموعات: ${sampleCombiNames.slice(0, 8).join('، ')}` : '',
          sampleWavesNames.length > 0 ? `أبرز العينات المستخرجة: ${sampleWavesNames.slice(0, 10).join('، ')}` : '',
        ].filter(Boolean),
        summaryLinesEn: [
          `Indexed SET "${catalog.setName}" (${catalog.totalFiles} files · ${sizeLabel}${catalog.isKronosStructure ? ' · Korg Kronos' : ''})`,
          `Programs/Sounds: ${catalog.sounds.length} · Combis/Collections: ${catalog.combis.length} · .KMP: ${catalog.kmpOnlyCount} · Samples (.KSF/.WAV/.PCM): ${catalog.ksfCount + catalog.wavCount + catalog.pcmCount} · Styles: ${catalog.stylesCount}`,
        ],
      };

      const techSummaryLines = [
        `[Set Manager Real .SET Index: ${catalog.setName}${catalog.isKronosStructure ? ' (Korg Kronos Format)' : ''}]`,
        `Total Files: ${catalog.totalFiles} (${sizeLabel}) | Sounds/Programs: ${catalog.sounds.length} | Combis/Collections: ${catalog.combis.length} | .KSC: ${catalog.kscCount} | .KMP: ${catalog.kmpOnlyCount} | .KSF: ${catalog.ksfCount} | .SNG: ${catalog.sngCount} | .WAV: ${catalog.wavCount} | .PCM: ${catalog.pcmCount} | Styles: ${catalog.stylesCount}`,
        sampleSoundNames.length > 0
          ? `Indexed Programs / Sounds (${catalog.sounds.length}): ${sampleSoundNames.join(', ')}`
          : '',
        sampleCombiNames.length > 0
          ? `Indexed Combis / Performances / Collections (${catalog.combis.length}): ${sampleCombiNames.join(', ')}`
          : '',
        sampleWavesNames.length > 0
          ? `Extracted Binary Sample Names (.KMP/.KSF/.WAV): ${sampleWavesNames.join(', ')}`
          : '',
      ].filter(Boolean);

      return {
        id,
        kind: 'synth',
        fileName: file.name,
        extension: ext || 'zip',
        mimeType,
        sizeBytes: file.size,
        sizeLabel,
        fileAnalysisReport: setReport,
        technicalSummaryText: techSummaryLines.join('\n'),
        indexedCatalog: catalog,
        badgeText: `🎹 ${catalog.setName} · ${catalog.sounds.length} صوت · ${catalog.combis.length} كومبي`,
      };
    } catch {
      // Fallback to light binary ZIP inspection if the archive is not a Korg .SET structure
    }
  }

  let bytes: Uint8Array;
  if (file.size <= MAX_SYNTH_DIRECT_READ_BYTES) {
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    // Read front 1 MB + tail 512 KB (covers ZIP Central Directory + header markers)
    const head = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer());
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 512 * 1024)).arrayBuffer());
    bytes = new Uint8Array(head.length + tail.length);
    bytes.set(head, 0);
    bytes.set(tail, head.length);
  }

  let report: SynthAnalysisReport;
  const sig2 = readAscii(bytes, 0, 2);
  const sig4 = readAscii(bytes, 0, 4);

  if (ext === 'zip' || ext === 'set' || sig2 === 'PK') {
    report = inspectZipArchiveBinary(bytes, file.name, file.size);
  } else if (ext === 'syx' || (bytes.length > 0 && bytes[0] === 0xf0)) {
    report = inspectSysexBinary(bytes, file.name, file.size);
  } else if (ext === 'mid' || ext === 'midi' || ext === 'kar' || ext === 'sty' || ext === 'prs' || ext === 'sst' || sig4 === 'MThd') {
    report = inspectMidiBinary(bytes, file.name, file.size);
  } else if (
    ext === 'pcg' ||
    ext === 'combi' ||
    ext === 'prg' ||
    ext === 'prf' ||
    ext === 'kst' ||
    ext === 'cmb' ||
    ext === 'kmp' ||
    ext === 'ksc' ||
    ext === 'ksf' ||
    ext === 'sng' ||
    ext === 'pcm' ||
    sig4 === 'KORG' ||
    sig4 === 'KORF'
  ) {
    report = inspectKorgBinary(bytes, file.name, file.size);
  } else if (ext === 'txt' || ext === 'json' || ext === 'xml' || ext === 'csv') {
    const snippet = readAscii(bytes, 0, Math.min(bytes.length, 3000));
    report = {
      fileName: file.name,
      extension: ext,
      sizeBytes: file.size,
      sizeLabel,
      category: 'text',
      brandGuess: 'Unknown',
      headerSignature: 'TEXT',
      details: { snippetPreview: snippet.slice(0, 1800) },
      summaryLinesAr: [`ملف نصي/إعدادات .${ext.toUpperCase()} (${sizeLabel}) تمت قراءته بنجاح.`],
      summaryLinesEn: [`Text/config file .${ext.toUpperCase()} (${sizeLabel}) loaded for analysis.`],
    };
  } else {
    const strings = extractReadableStrings(bytes, 4, 20);
    report = {
      fileName: file.name,
      extension: ext || 'bin',
      sizeBytes: file.size,
      sizeLabel,
      category: 'binary',
      brandGuess: strings.some((s) => /korg|pa[345]x|kronos/i.test(s))
        ? 'Korg'
        : strings.some((s) => /yamaha|genos|a5000|sff/i.test(s))
          ? 'Yamaha'
          : 'Unknown',
      headerSignature: sig4,
      details: {
        headerAscii: sig4,
        firstBytesHex: Array.from(bytes.subarray(0, 16))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' '),
        readableStrings: strings.slice(0, 12),
      },
      extractedNames: strings,
      summaryLinesAr: [
        `ملف ثنائي (.${(ext || 'bin').toUpperCase()}) بحجم ${sizeLabel} — الترويسة: "${sig4}"`,
        strings.length > 0 ? `نصوص داخلية مقروءة: ${strings.slice(0, 6).join('، ')}` : '',
      ].filter(Boolean),
      summaryLinesEn: [
        `Binary file (.${(ext || 'bin').toUpperCase()}, ${sizeLabel}) — Header: "${sig4}"`,
        strings.length > 0 ? `Readable markers: ${strings.slice(0, 6).join(', ')}` : '',
      ].filter(Boolean),
    };
  }

  return {
    id,
    kind: 'synth',
    fileName: file.name,
    extension: ext,
    mimeType,
    sizeBytes: file.size,
    sizeLabel,
    fileAnalysisReport: report,
    technicalSummaryText: formatTechnicalSummaryForGemini(report),
    badgeText: `📂 ${file.name} · ${report.brandGuess !== 'Unknown' ? `${report.brandGuess} · ` : ''}${sizeLabel}`,
  };
}
