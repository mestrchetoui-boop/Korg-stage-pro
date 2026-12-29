import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { indexZipCentralDirectory } from './lazyZipReader';
import {
  KorgParserModelFamily,
  KorgSetBankType,
  KorgSetItemCategory,
  calculateKorgModelMidiAddress,
  classifyKorgPathForAllModels,
  cleanExtractedKorgName,
  detectKorgSetModelFamily,
  extractStrictSlotsFromKorgBinary,
  parseBankLocationFromPath,
  resolveSetEffectiveModelFamily,
} from './korgModelSetParser';
export {
  calculateKorgModelMidiAddress,
  getKorgModelParserSpec,
  getKorgParserFamily,
  parseBankLocationFromPath,
  resolveSetEffectiveModelFamily,
} from './korgModelSetParser';
export type {
  KorgBankLocation,
  KorgModelMidiAddress,
  KorgModelParserSpec,
  KorgParserModelFamily,
  KorgSetBankType,
  KorgSetItemCategory,
} from './korgModelSetParser';

export type KorgTargetModelId =
  | 'pa3x'
  | 'pa3x_le'
  | 'pa4x'
  | 'pa5x'
  | 'pa600'
  | 'pa700'
  | 'pa800'
  | 'pa500'
  | 'pa900'
  | 'pa1000';

export type KorgFolderName =
  | 'STYLE'
  | 'SOUND'
  | 'PERFORM'
  | 'PAD'
  | 'MULTISMP'
  | 'PCM'
  | 'GLOBAL';

export const KORG_CANONICAL_FOLDERS: readonly KorgFolderName[] = [
  'STYLE',
  'SOUND',
  'PERFORM',
  'PAD',
  'MULTISMP',
  'PCM',
  'GLOBAL',
] as const;

export interface KorgTargetModelSpec {
  id: KorgTargetModelId;
  name: string;
  ramMb: number;
  ramCompressedMb?: number;
  maxSamples?: number;
  ramSummaryAr?: string;
  ramSummaryEn?: string;
  supportsCompressedPcm: boolean;
  headerTag: string;
  modelByteCode: number;
}

export const KORG_TARGET_MODELS: Record<KorgTargetModelId, KorgTargetModelSpec> = {
  pa3x: {
    id: 'pa3x',
    name: 'Korg Pa3X',
    ramMb: 256,
    supportsCompressedPcm: false,
    headerTag: 'Pa3X',
    modelByteCode: 0x30,
  },
  pa3x_le: {
    id: 'pa3x_le',
    name: 'Korg Pa3X Le',
    ramMb: 192,
    supportsCompressedPcm: false,
    headerTag: 'Pa3XLe',
    modelByteCode: 0x31,
  },
  pa4x: {
    id: 'pa4x',
    name: 'Korg Pa4X',
    ramMb: 1500,
    ramCompressedMb: 3000,
    maxSamples: 1540,
    ramSummaryAr: '1500 MB (1.5 GB) / حتى 3000 MB مضغوط · حد أقصى 1540 سامبل',
    ramSummaryEn: '1500 MB (1.5 GB) / up to 3000 MB compressed · Max 1540 samples',
    supportsCompressedPcm: true,
    headerTag: 'Pa4X',
    modelByteCode: 0x40,
  },
  pa5x: {
    id: 'pa5x',
    name: 'Korg Pa5X',
    ramMb: 4000,
    ramCompressedMb: 8000,
    maxSamples: 4000,
    ramSummaryAr: '4 GB RAM / حتى 8 GB مضغوط · دعم كامل لملفات KST و STY و PCG',
    ramSummaryEn: '4 GB RAM / up to 8 GB compressed · Full KST, STY & PCG support',
    supportsCompressedPcm: true,
    headerTag: 'Pa5X',
    modelByteCode: 0x50,
  },
  pa600: {
    id: 'pa600',
    name: 'Korg Pa600',
    ramMb: 96,
    supportsCompressedPcm: false,
    headerTag: 'Pa600',
    modelByteCode: 0x26,
  },
  pa700: {
    id: 'pa700',
    name: 'Korg Pa700',
    ramMb: 256,
    supportsCompressedPcm: true,
    headerTag: 'Pa700',
    modelByteCode: 0x47,
  },
  pa800: {
    id: 'pa800',
    name: 'Korg Pa800',
    ramMb: 64,
    supportsCompressedPcm: false,
    headerTag: 'Pa800',
    modelByteCode: 0x22,
  },
  pa500: {
    id: 'pa500',
    name: 'Korg Pa500',
    ramMb: 32,
    supportsCompressedPcm: false,
    headerTag: 'Pa500',
    modelByteCode: 0x21,
  },
  pa900: {
    id: 'pa900',
    name: 'Korg Pa900',
    ramMb: 192,
    supportsCompressedPcm: false,
    headerTag: 'Pa900',
    modelByteCode: 0x29,
  },
  pa1000: {
    id: 'pa1000',
    name: 'Korg Pa1000',
    ramMb: 600,
    supportsCompressedPcm: true,
    headerTag: 'Pa1000',
    modelByteCode: 0x4A,
  },
};

export interface KorgHeaderInspection {
  magic: string;
  headerHex32: string;
  detectedModelHint: string | null;
  isPa4xCompressedOrEncrypted: boolean;
  compressionNoteAr: string | null;
  compressionNoteEn: string | null;
}

export interface SetLoadProgress {
  current: number;
  total: number;
  percent: number;
  phase: 'index' | 'pcg' | 'extract' | 'done';
  label: string;
}

export interface KorgSetFileEntry {
  id: string;
  folder: KorgFolderName | 'OTHER';
  relativePath: string; // e.g. "STYLE/USER01.STY"
  originalPath?: string; // Full archive path preserving subfolders e.g. "KRONOS.SET/ZURNA/Z01.KSF"
  fileName: string;
  ext: string;
  sizeBytes: number;
  bytes: Uint8Array;
  contentHash: string;
  header: KorgHeaderInspection;
  sourceSetName?: string;
  originalFolderTag?: string;
  isLazy?: boolean;
  lazyLoadBytes?: () => Promise<Uint8Array>;
  isCorrupted?: boolean;
  corruptedReason?: string;
}

export interface LoadedKorgSet {
  setName: string;
  sourceType: 'zip' | 'folder' | 'picker';
  loadedAt: number;
  ignoredHiddenCount: number;
  files: KorgSetFileEntry[];
  totalBytes: number;
  isKronosSet?: boolean;
  detectedModelFamily?: KorgParserModelFamily;
  detectedModelId?: KorgTargetModelId;
  detectedModelEvidence?: string;
  corruptedFiles?: string[];
}

export interface TargetKorgSet {
  setName: string;
  files: KorgSetFileEntry[];
}

export interface CopySummary {
  copiedPrimaryCount: number;
  copiedKmpCount: number;
  copiedPcmCount: number;
  reusedDuplicateDepsCount: number;
  renamedCollisions: Array<{ from: string; to: string }>;
}

export interface HeaderPatchReportItem {
  relativePath: string;
  fileName: string;
  wasPatched: boolean;
  beforeHex: string;
  afterHex: string;
  note: string;
}

export interface TargetSetStats {
  totalFiles: number;
  totalBytes: number;
  pcmAndMultismpBytes: number;
  samplesCount: number;
  maxSamples: number | null;
  exceedsSamples: boolean;
  hasCompressedSamples: boolean;
  ramUsedMb: number;
  ramCapacityMb: number;
  ramUncompressedLimitMb: number;
  ramCompressedLimitMb: number | null;
  ramPercent: number;
  exceedsRam: boolean;
  folderCounts: Record<KorgFolderName | 'OTHER', number>;
  folderBytes: Record<KorgFolderName | 'OTHER', number>;
  pa4xCompressedWarnings: Array<{
    relativePath: string;
    fileName: string;
    reasonAr: string;
    reasonEn: string;
  }>;
}

export interface IndividualSoundEntry {
  id: string;
  slotIndex: number;
  programNumber: number; // 1..128
  pc: number; // 0..127
  msb: number;
  lsb: number;
  bankLabel: string;
  locationLabel: string;
  name: string;
  slotKind?: 'sound' | 'combi' | 'style';
  bankType?: KorgSetBankType;
  bankIndex?: number; // 1-based (e.g. USER01 -> 1)
  slotNumber1to32?: number; // 1..32
  pageNumber?: number; // 1..4
  posInPage?: number; // 1..8
  itemCategory?: KorgSetItemCategory;
  sourceChunkTag?: string;
  midiFormulaLabel?: string;
  byteOffset: number;
  byteLength: number;
  nameByteOffset: number;
  nameByteLength: number;
  linkedKmpPaths: string[];
  linkedPcmPaths: string[];
  linkedSamplesBytes: number;
}

export interface IndividualSoundInspectionResult {
  entry: KorgSetFileEntry;
  bankLabel: string;
  bankType?: KorgSetBankType;
  bankIndex?: number;
  itemCategory?: KorgSetItemCategory;
  modelId?: KorgTargetModelId;
  modelFamily?: KorgParserModelFamily;
  msb: number;
  lsb: number;
  sounds: IndividualSoundEntry[];
}

const IGNORED_NOISE_TOKENS = new Set([
  'KORG', 'KORF', 'PCG1', 'KMP1', 'KSF1', 'STY1', 'PAD1', 'PRF1', 'PCM1',
  'MSP1', 'SMP1', 'SMD1', 'RLP1', 'ISM1', 'SNG1', 'SQT1', 'TRK1', 'KSC1',
  'PRG1', 'PBK1', 'MBK1', 'CMB1', 'CBK1', 'DKT1', 'DBK1', 'WSQ1', 'WBK1',
  'GLB1', 'SLS1', 'STYLE', 'SOUND', 'PERFORM', 'MULTISMP', 'SAMPLES', 'GLOBAL', 'SONGBOOK',
  'USER', 'USER01', 'USER02', 'USER03', 'USER04', 'USERDK', 'EMPTY', 'NONE',
  'DEFAULT', 'INIT', 'HEADER', 'DATA', 'ROOT', 'MONO', 'STEREO', 'LEFT', 'RIGHT',
  'DRUM', 'BANK', 'NAME', 'VERSION', 'MAIN', 'FILL', 'INTRO', 'ENDING', 'VAR1',
  'VAR2', 'VAR3', 'VAR4', 'CHORD', 'BASS', 'ACMP', 'UPPER', 'LOWER', 'KRONOS', 'NAUTILUS',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isHiddenOsMetadataPath(rawPath: string): boolean {
  const parts = rawPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '__MACOSX' || part.startsWith('._')) return true;
  }
  const base = parts[parts.length - 1] || rawPath;
  return base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini';
}

export function normalizeSetName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\.zip$/i, '');
  if (!cleaned) return 'NEW_KORG.SET';
  return /\.set$/i.test(cleaned) ? cleaned.replace(/\.set$/i, '.SET') : `${cleaned}.SET`;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toUpperCase() : '';
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function fnv1aHash(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = bytes.length > 65536 ? Math.max(1, Math.floor(bytes.length / 8192)) : 1;
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${bytes.length.toString(16)}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

function fnv1aHashString(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

const LAZY_ALWAYS_EXTS = new Set(['KSF', 'PCM', 'WAV', 'AIF', 'AIFF', 'MP3', 'FLAC', 'OGG', 'M4A']);
const LAZY_KRONOS_EXTS = new Set(['KMP', 'SNG', 'KSC']);
const EAGER_PROGRAM_EXTS = new Set(['PCG', 'PRG', 'PRF', 'KBD', 'KST', 'CMB', 'STY', 'SND']);

function detectKronosFromPaths(rawPaths: string[], setName: string): boolean {
  if (/kronos|nautilus|oasys/i.test(setName)) return true;
  for (const p of rawPaths) {
    const ext = getFileExtension(p);
    if (ext === 'KSF' || ext === 'KSC' || ext === 'SNG') return true;
    if (/kronos|nautilus|oasys/i.test(p)) return true;
  }
  return false;
}

function shouldLazyLoadEntry(
  ext: string,
  sizeBytes: number,
  isKronosArchive: boolean
): boolean {
  // Always keep heavy sample/audio payloads (.KSF/.PCM/.WAV) lazy in RAM
  if (LAZY_ALWAYS_EXTS.has(ext)) return true;
  // In Kronos sets, also keep .KMP/.SNG/.KSC lazy so initial open reads ONLY index + .PCG
  if (isKronosArchive && LAZY_KRONOS_EXTS.has(ext)) return true;
  // For non-program files larger than 2 MB, also load lazily to protect mobile WebView RAM
  if (!EAGER_PROGRAM_EXTS.has(ext) && sizeBytes > 2 * 1024 * 1024) return true;
  return false;
}

function buildLazyEntry(
  rawRelPath: string,
  sizeBytes: number,
  sourceSetName: string,
  isKronosArchive: boolean,
  lazyLoadBytes: () => Promise<Uint8Array>
): KorgSetFileEntry {
  const cleanSegments = rawRelPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => Boolean(s) && s !== '.' && s !== '..');
  const fileName = cleanSegments[cleanSegments.length - 1] || 'FILE.BIN';
  const { folder, normalizedRelPath, originalFolderTag } = classifyFolderFromSegments(cleanSegments, fileName);
  const ext = getFileExtension(fileName);
  const safeSize = Math.max(0, Math.round(Number(sizeBytes) || 0));
  const pathHash = fnv1aHashString(cleanSegments.join('/'));

  return {
    id: `${normalizedRelPath}::lazy_${safeSize.toString(16)}_${pathHash}`,
    folder,
    relativePath: normalizedRelPath,
    originalPath: cleanSegments.join('/'),
    fileName,
    ext,
    sizeBytes: safeSize,
    bytes: new Uint8Array(0),
    contentHash: `lazy_${safeSize.toString(16)}_${pathHash}`,
    header: {
      magic: isKronosArchive ? 'KRON' : ext || 'LAZY',
      headerHex32: '',
      detectedModelHint: isKronosArchive ? 'Korg Kronos' : null,
      isPa4xCompressedOrEncrypted: false,
      compressionNoteAr: null,
      compressionNoteEn: null,
    },
    sourceSetName,
    originalFolderTag,
    isLazy: true,
    lazyLoadBytes,
  };
}

export function isEntryLazyUnloaded(entry: KorgSetFileEntry): boolean {
  return Boolean(entry.isLazy && entry.bytes.byteLength === 0 && entry.lazyLoadBytes);
}

/**
 * Loads raw binary bytes for a single KorgSetFileEntry strictly on demand.
 * IMPORTANT: Does NOT store the bytes back onto `entry.bytes` for lazy entries,
 * allowing iPhone/Android garbage collectors to reclaim RAM immediately after
 * finishing each sound.
 */
export async function loadEntryBytesOnDemand(entry: KorgSetFileEntry): Promise<Uint8Array> {
  if (entry.bytes && entry.bytes.byteLength > 0) {
    return entry.bytes;
  }
  if (!entry.lazyLoadBytes) {
    return entry.bytes || new Uint8Array(0);
  }
  try {
    const loaded = await entry.lazyLoadBytes();
    return loaded;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Corrupted or unreadable file';
    throw new Error(`تعذر قراءة الملف "${entry.fileName}": ${detail}`);
  }
}

function yieldToUiThread(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function readAsciiRange(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    out += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
  }
  return out;
}

export function inspectKorgFileHeader(
  bytes: Uint8Array,
  fileName: string,
  folder: KorgFolderName | 'OTHER'
): KorgHeaderInspection {
  const first32 = bytes.slice(0, Math.min(32, bytes.length));
  const first128 = bytes.slice(0, Math.min(128, bytes.length));
  const headerHex32 = toHex(first32);
  const magic = bytes.length >= 4 ? readAsciiRange(bytes, 0, 4) : readAsciiRange(bytes, 0, bytes.length);
  const asciiHeader = readAsciiRange(first128, 0, first128.length);
  const upperAscii = asciiHeader.toUpperCase();

  let detectedModelHint: string | null = null;
  if (upperAscii.includes('KRONOS') || upperAscii.includes('MSP1') || upperAscii.includes('SMP1') || upperAscii.includes('KSC1')) {
    detectedModelHint = 'Korg Kronos';
  } else if (upperAscii.includes('NAUTILUS')) {
    detectedModelHint = 'Korg Nautilus';
  } else if (upperAscii.includes('PA5X')) detectedModelHint = 'Pa5X';
  else if (upperAscii.includes('PA4X')) detectedModelHint = 'Pa4X';
  else if (upperAscii.includes('PA1000')) detectedModelHint = 'Pa1000';
  else if (upperAscii.includes('PA700')) detectedModelHint = 'Pa700';
  else if (upperAscii.includes('PA900')) detectedModelHint = 'Pa900';
  else if (upperAscii.includes('PA3X')) detectedModelHint = 'Pa3X';
  else if (upperAscii.includes('PA600')) detectedModelHint = 'Pa600';
  else if (magic === 'KORG' && bytes.length > 6 && bytes[4] === 0x68) detectedModelHint = 'Korg Kronos';
  else if (magic === 'KORF' || magic === 'KORG') detectedModelHint = 'Korg';

  // Detect real Pa4X / Pa700 / Pa1000 compressed or encrypted PCM / KMP / PCG signatures
  const ext = getFileExtension(fileName);
  let isPa4xCompressedOrEncrypted = false;
  let compressionNoteAr: string | null = null;
  let compressionNoteEn: string | null = null;

  const hasZlibSignature =
    bytes.length >= 16 &&
    ((bytes[0] === 0x78 && (bytes[1] === 0x9c || bytes[1] === 0xda || bytes[1] === 0x01)) ||
      (bytes[8] === 0x78 && (bytes[9] === 0x9c || bytes[9] === 0xda)) ||
      (bytes[16] === 0x78 && (bytes[17] === 0x9c || bytes[17] === 0xda)));

  const hasCompressionTag =
    upperAscii.includes('KCP1') ||
    upperAscii.includes('COMP') ||
    upperAscii.includes('ZLIB') ||
    upperAscii.includes('ENCR') ||
    upperAscii.includes('KCRYPT');

  // Korg Pa4X compressed PCM header heuristic:
  // Uncompressed KORG PCM starts with KORF + PCM1/OC31/KMP1 or standard raw PCM chunks.
  // Pa4X compressed/encrypted PCM files frequently embed PA4X/KCP1/COMP/ENCR markers or zlib streams,
  // or carry KORF header with flag byte at 0x0B/0x0E indicating compressed/encrypted resource.
  const hasKorfPa4xCompressedFlag =
    (folder === 'PCM' || ext === 'PCM' || ext === 'KMP') &&
    (magic === 'KORF' || magic === 'KORG') &&
    bytes.length >= 24 &&
    (upperAscii.includes('PA4X') ||
      upperAscii.includes('KCP') ||
      hasCompressionTag ||
      hasZlibSignature ||
      // In KORF PCM chunks, byte offset 12..15 tag other than PCM1/KMP1/KSF1 with encrypted/compressed flag
      ((bytes[12] === 0x4b && bytes[13] === 0x43) || (bytes[16] === 0x50 && bytes[17] === 0x34)));

  if (hasCompressionTag || hasZlibSignature || hasKorfPa4xCompressedFlag) {
    isPa4xCompressedOrEncrypted = true;
    compressionNoteAr =
      'يحتوي ترويسة ضغط/تشفير Pa4X أو ZLIB — قد لا يعمل على Pa3X/Pa600 بدون فك ضغط عبر PA Manager.';
    compressionNoteEn =
      'Contains Pa4X compressed/encrypted or ZLIB header — may fail to load on Pa3X/Pa600 without PA Manager decompression.';
  } else if (
    upperAscii.includes('PA4X') &&
    (folder === 'PCM' || folder === 'MULTISMP' || folder === 'SOUND' || ext === 'PCM' || ext === 'KMP' || ext === 'PCG')
  ) {
    isPa4xCompressedOrEncrypted = true;
    compressionNoteAr =
      'توقيع Pa4X في الترويسة — قد يتضمن عينات مضغوطة غير مدعومة مباشرة على Pa3X / Pa600 بدون PA Manager.';
    compressionNoteEn =
      'Pa4X signature in header — may contain compressed samples incompatible with Pa3X / Pa600 without PA Manager.';
  }

  return {
    magic,
    headerHex32,
    detectedModelHint,
    isPa4xCompressedOrEncrypted,
    compressionNoteAr,
    compressionNoteEn,
  };
}

function classifyFolderFromSegments(
  segments: string[],
  fileName: string
): { folder: KorgFolderName | 'OTHER'; normalizedRelPath: string; originalFolderTag: string } {
  return classifyKorgPathForAllModels(segments, fileName);
}

function extractSetNameFromPaths(paths: string[], fallbackName: string): string {
  for (const raw of paths) {
    const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
    for (const part of parts) {
      if (/\.set$/i.test(part)) {
        return normalizeSetName(part);
      }
    }
  }
  if (paths.length > 0) {
    const firstSeg = paths[0].replace(/\\/g, '/').split('/').filter(Boolean)[0];
    if (
      firstSeg &&
      firstSeg.toUpperCase() !== 'KEYBOARDSET' &&
      firstSeg.toUpperCase() !== 'KBDSET' &&
      firstSeg.toUpperCase() !== 'KEYBSET' &&
      firstSeg.toUpperCase() !== 'PERFORMANCE' &&
      !KORG_CANONICAL_FOLDERS.includes(firstSeg.toUpperCase() as KorgFolderName) &&
      !firstSeg.includes('.')
    ) {
      return normalizeSetName(firstSeg);
    }
  }
  return normalizeSetName(fallbackName);
}

function buildEntryFromRaw(
  rawRelPath: string,
  bytes: Uint8Array,
  sourceSetName: string
): KorgSetFileEntry {
  const cleanSegments = rawRelPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => Boolean(s) && s !== '.' && s !== '..');
  const fileName = cleanSegments[cleanSegments.length - 1] || 'FILE.BIN';
  const { folder, normalizedRelPath, originalFolderTag } = classifyFolderFromSegments(cleanSegments, fileName);
  const ext = getFileExtension(fileName);
  const header = inspectKorgFileHeader(bytes, fileName, folder);

  return {
    id: `${normalizedRelPath}::${fnv1aHash(bytes)}`,
    folder,
    relativePath: normalizedRelPath,
    originalPath: cleanSegments.join('/'),
    fileName,
    ext,
    sizeBytes: bytes.byteLength,
    bytes,
    contentHash: fnv1aHash(bytes),
    header,
    sourceSetName,
    originalFolderTag,
  };
}

function sortSetEntries(entries: KorgSetFileEntry[]): KorgSetFileEntry[] {
  const order = new Map<string, number>();
  KORG_CANONICAL_FOLDERS.forEach((f, idx) => order.set(f, idx));
  order.set('OTHER', 99);
  return [...entries].sort((a, b) => {
    const oa = order.get(a.folder) ?? 99;
    const ob = order.get(b.folder) ?? 99;
    if (oa !== ob) return oa - ob;
    return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function getJsZipUncompressedSize(obj: JSZip.JSZipObject): number {
  const internal = obj as unknown as {
    _data?: { uncompressedSize?: number; compressedContent?: { length?: number } };
  };
  const sz = internal?._data?.uncompressedSize;
  if (typeof sz === 'number' && Number.isFinite(sz) && sz >= 0) return sz;
  return 0;
}

export async function readSetFromZip(
  file: File,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<LoadedKorgSet> {
  onProgress?.({
    current: 0,
    total: 1,
    percent: 5,
    phase: 'index',
    label: `جاري قراءة فهرس الأرشيف: ${file.name}`,
  });

  // Fast, near-zero RAM path: slice ONLY the ZIP Central Directory directly from the File blob
  const centralEntries = await indexZipCentralDirectory(file);
  if (centralEntries && centralEntries.length > 0) {
    const rawPaths: string[] = [];
    const validEntries: typeof centralEntries = [];
    let ignoredHiddenCount = 0;

    for (const meta of centralEntries) {
      if (meta.isDir) continue;
      if (isHiddenOsMetadataPath(meta.relativePath)) {
        ignoredHiddenCount++;
        continue;
      }
      rawPaths.push(meta.relativePath);
      validEntries.push(meta);
    }

    if (validEntries.length === 0) {
      throw new Error('ZIP archive contains no readable Korg SET files.');
    }

    const setName = extractSetNameFromPaths(rawPaths, file.name);
    const isKronosSet = detectKronosFromPaths(rawPaths, setName);
    const files: KorgSetFileEntry[] = [];
    const corruptedFiles: string[] = [];
    let totalBytes = 0;

    // Count how many files need eager reads (primarily .PCG program files)
    const total = validEntries.length;
    for (let i = 0; i < total; i++) {
      const meta = validEntries[i];
      const fileName = meta.relativePath.replace(/\\/g, '/').split('/').pop() || meta.relativePath;
      const ext = getFileExtension(fileName);
      const makeLazy = shouldLazyLoadEntry(ext, meta.uncompressedSize, isKronosSet);

      if (makeLazy) {
        const entry = buildLazyEntry(
          meta.relativePath,
          meta.uncompressedSize,
          setName,
          isKronosSet,
          meta.readBytes
        );
        files.push(entry);
        totalBytes += entry.sizeBytes;
      } else {
        try {
          const bytes = await meta.readBytes();
          const entry = buildEntryFromRaw(meta.relativePath, bytes, setName);
          files.push(entry);
          totalBytes += entry.sizeBytes;
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Corrupted entry';
          corruptedFiles.push(`${fileName}: ${reason}`);
          const fallback = buildLazyEntry(
            meta.relativePath,
            meta.uncompressedSize,
            setName,
            isKronosSet,
            meta.readBytes
          );
          fallback.isCorrupted = true;
          fallback.corruptedReason = reason;
          files.push(fallback);
          totalBytes += fallback.sizeBytes;
        }
      }

      if (i % 16 === 0 || i === total - 1) {
        const pct = Math.min(99, Math.round(10 + ((i + 1) / total) * 88));
        onProgress?.({
          current: i + 1,
          total,
          percent: pct,
          phase: makeLazy ? 'index' : 'pcg',
          label: makeLazy ? `فهرسة: ${fileName}` : `قراءة: ${fileName}`,
        });
        await yieldToUiThread();
      }
    }

    onProgress?.({
      current: total,
      total,
      percent: 100,
      phase: 'done',
      label: setName,
    });

    const modelDetection = detectKorgSetModelFamily(
      rawPaths,
      setName,
      files.map((f) => f.header?.detectedModelHint)
    );

    return {
      setName,
      sourceType: 'zip',
      loadedAt: Date.now(),
      ignoredHiddenCount,
      files: sortSetEntries(files),
      totalBytes,
      isKronosSet,
      detectedModelFamily: modelDetection.family,
      detectedModelId: modelDetection.detectedModelId,
      detectedModelEvidence: modelDetection.evidence,
      corruptedFiles: corruptedFiles.length > 0 ? corruptedFiles : undefined,
    };
  }

  // Fallback: JSZip (for ZIP64 or older browsers without DecompressionStream)
  // Still keeps all .KSF/.PCM/.WAV (and .KMP in Kronos sets) lazy to avoid duplicating uncompressed RAM
  const zip = await JSZip.loadAsync(file);
  const rawPaths: string[] = [];
  const entries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];
  let ignoredHiddenCount = 0;

  zip.forEach((relativePath, obj) => {
    if (obj.dir) return;
    if (isHiddenOsMetadataPath(relativePath)) {
      ignoredHiddenCount++;
      return;
    }
    rawPaths.push(relativePath);
    entries.push({ path: relativePath, obj });
  });

  if (entries.length === 0) {
    throw new Error('ZIP archive contains no readable Korg SET files.');
  }

  const setName = extractSetNameFromPaths(rawPaths, file.name);
  const isKronosSet = detectKronosFromPaths(rawPaths, setName);
  const files: KorgSetFileEntry[] = [];
  const corruptedFiles: string[] = [];
  let totalBytes = 0;
  const total = entries.length;

  for (let i = 0; i < total; i++) {
    const item = entries[i];
    const fileName = item.path.replace(/\\/g, '/').split('/').pop() || item.path;
    const ext = getFileExtension(fileName);
    const estSize = getJsZipUncompressedSize(item.obj);
    const makeLazy = shouldLazyLoadEntry(ext, estSize, isKronosSet);

    if (makeLazy) {
      const entry = buildLazyEntry(
        item.path,
        estSize,
        setName,
        isKronosSet,
        () => item.obj.async('uint8array')
      );
      files.push(entry);
      totalBytes += entry.sizeBytes;
    } else {
      try {
        const bytes = await item.obj.async('uint8array');
        const entry = buildEntryFromRaw(item.path, bytes, setName);
        files.push(entry);
        totalBytes += entry.sizeBytes;
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Corrupted entry';
        corruptedFiles.push(`${fileName}: ${reason}`);
        const fallback = buildLazyEntry(
          item.path,
          estSize,
          setName,
          isKronosSet,
          () => item.obj.async('uint8array')
        );
        fallback.isCorrupted = true;
        fallback.corruptedReason = reason;
        files.push(fallback);
        totalBytes += fallback.sizeBytes;
      }
    }

    if (i % 16 === 0 || i === total - 1) {
      const pct = Math.min(99, Math.round(10 + ((i + 1) / total) * 88));
      onProgress?.({
        current: i + 1,
        total,
        percent: pct,
        phase: makeLazy ? 'index' : 'pcg',
        label: makeLazy ? `فهرسة: ${fileName}` : `قراءة: ${fileName}`,
      });
      await yieldToUiThread();
    }
  }

  onProgress?.({
    current: total,
    total,
    percent: 100,
    phase: 'done',
    label: setName,
  });

  const modelDetection = detectKorgSetModelFamily(
    rawPaths,
    setName,
    files.map((f) => f.header?.detectedModelHint)
  );

  return {
    setName,
    sourceType: 'zip',
    loadedAt: Date.now(),
    ignoredHiddenCount,
    files: sortSetEntries(files),
    totalBytes,
    isKronosSet,
    detectedModelFamily: modelDetection.family,
    detectedModelId: modelDetection.detectedModelId,
    detectedModelEvidence: modelDetection.evidence,
    corruptedFiles: corruptedFiles.length > 0 ? corruptedFiles : undefined,
  };
}

export async function readSetFromRawEntries(
  rawEntries: Array<{ relativePath: string; file: File }>,
  fallbackName: string,
  sourceType: 'folder' | 'picker',
  onProgress?: (progress: SetLoadProgress) => void
): Promise<LoadedKorgSet> {
  const valid: Array<{ relativePath: string; file: File }> = [];
  let ignoredHiddenCount = 0;

  for (const item of rawEntries) {
    const rel = item.relativePath || item.file.name;
    if (isHiddenOsMetadataPath(rel)) {
      ignoredHiddenCount++;
      continue;
    }
    valid.push({ relativePath: rel, file: item.file });
  }

  if (valid.length === 0) {
    throw new Error('Selected folder contains no readable Korg SET files.');
  }

  const rawPaths = valid.map((v) => v.relativePath);
  const setName = extractSetNameFromPaths(rawPaths, fallbackName);
  const isKronosSet = detectKronosFromPaths(rawPaths, setName);

  const files: KorgSetFileEntry[] = [];
  const corruptedFiles: string[] = [];
  let totalBytes = 0;
  const total = valid.length;

  for (let i = 0; i < total; i++) {
    const item = valid[i];
    const fileName = item.relativePath.replace(/\\/g, '/').split('/').pop() || item.file.name;
    const ext = getFileExtension(fileName);
    const makeLazy = shouldLazyLoadEntry(ext, item.file.size, isKronosSet);

    if (makeLazy) {
      const fileRef = item.file;
      const entry = buildLazyEntry(
        item.relativePath,
        fileRef.size,
        setName,
        isKronosSet,
        async () => new Uint8Array(await fileRef.arrayBuffer())
      );
      files.push(entry);
      totalBytes += entry.sizeBytes;
    } else {
      try {
        const buf = await item.file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const entry = buildEntryFromRaw(item.relativePath, bytes, setName);
        files.push(entry);
        totalBytes += entry.sizeBytes;
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Corrupted file';
        corruptedFiles.push(`${fileName}: ${reason}`);
        const fileRef = item.file;
        const fallback = buildLazyEntry(
          item.relativePath,
          fileRef.size,
          setName,
          isKronosSet,
          async () => new Uint8Array(await fileRef.arrayBuffer())
        );
        fallback.isCorrupted = true;
        fallback.corruptedReason = reason;
        files.push(fallback);
        totalBytes += fallback.sizeBytes;
      }
    }

    if (i % 16 === 0 || i === total - 1) {
      const pct = Math.min(99, Math.round(((i + 1) / total) * 100));
      onProgress?.({
        current: i + 1,
        total,
        percent: pct,
        phase: makeLazy ? 'index' : 'pcg',
        label: makeLazy ? `فهرسة: ${fileName}` : `قراءة: ${fileName}`,
      });
      await yieldToUiThread();
    }
  }

  onProgress?.({
    current: total,
    total,
    percent: 100,
    phase: 'done',
    label: setName,
  });

  const modelDetection = detectKorgSetModelFamily(
    rawPaths,
    setName,
    files.map((f) => f.header?.detectedModelHint)
  );

  return {
    setName,
    sourceType,
    loadedAt: Date.now(),
    ignoredHiddenCount,
    files: sortSetEntries(files),
    totalBytes,
    isKronosSet,
    detectedModelFamily: modelDetection.family,
    detectedModelId: modelDetection.detectedModelId,
    detectedModelEvidence: modelDetection.evidence,
    corruptedFiles: corruptedFiles.length > 0 ? corruptedFiles : undefined,
  };
}

export async function readSetFromFileList(
  fileList: FileList,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<LoadedKorgSet> {
  const arr = Array.from(fileList);
  if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) {
    return readSetFromZip(arr[0], onProgress);
  }
  const entries = arr.map((file) => ({
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    file,
  }));
  const firstStem = arr[0]?.name
    ? stripExt(arr[0].name).replace(/\.set$/i, '')
    : 'KORG_BANK';
  const fallbackSetName = arr.length === 1 ? `${firstStem}.SET` : 'KORG_BANKS.SET';
  return readSetFromRawEntries(entries, fallbackSetName, 'folder', onProgress);
}

export async function readSetFromDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<LoadedKorgSet> {
  const collected: Array<{ relativePath: string; file: File }> = [];

  const walk = async (dirHandle: FileSystemDirectoryHandle, prefix: string) => {
    const iterator = (
      dirHandle as unknown as { values: () => AsyncIterable<FileSystemHandle> }
    ).values();
    for await (const handle of iterator) {
      if (handle.kind === 'file') {
        const file = await (handle as FileSystemFileHandle).getFile();
        collected.push({ relativePath: `${prefix}${handle.name}`, file });
      } else if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, `${prefix}${handle.name}/`);
      }
    }
  };

  onProgress?.({
    current: 0,
    total: 1,
    percent: 5,
    phase: 'index',
    label: `فهرسة المجلد: ${rootHandle.name}`,
  });
  await walk(rootHandle, `${rootHandle.name}/`);
  return readSetFromRawEntries(collected, rootHandle.name, 'picker', onProgress);
}

export function createEmptyTargetSet(setName: string = 'MY_CUSTOM.SET'): TargetKorgSet {
  return {
    setName: normalizeSetName(setName),
    files: [],
  };
}

/**
 * Extracts uppercase ASCII & UTF-8 & UTF-16LE tokens plus explicit .KMP/.PCM/.KSF/.WAV/.KSC filename strings
 * directly from real binary Korg Pa & Kronos files.
 */
function extractBinaryReferenceTokens(bytes: Uint8Array): {
  tokensUpper: Set<string>;
  explicitRefsUpper: Set<string>;
} {
  const tokensUpper = new Set<string>();
  const explicitRefsUpper = new Set<string>();
  const maxBytes = Math.min(bytes.length, 3 * 1024 * 1024);

  const pushToken = (raw: string) => {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 3 || cleaned.length > 96) return;
    const upper = cleaned.toLocaleUpperCase('en');
    if (/^(.)\1{2,}$/.test(upper)) return;

    const extMatches = upper.match(/[A-Z0-9_\u00C0-\u024F .\\/()-]+\.(KMP|PCM|KSF|WAV|AIF|AIFF|KSC)\b/g);
    if (extMatches) {
      for (const m of extMatches) {
        const fileOnly = m.replace(/\\/g, '/').split('/').pop()?.trim() || m.trim();
        explicitRefsUpper.add(fileOnly);
        explicitRefsUpper.add(stripExt(fileOnly));
      }
    }

    if (upper.length >= 4 && !IGNORED_NOISE_TOKENS.has(upper) && /[A-Z\u00C0-\u024F]/.test(upper)) {
      tokensUpper.add(upper);
      const parts = upper.split(/[^A-Z0-9_\-\u00C0-\u024F]+/).filter((p) => p.length >= 4 && !IGNORED_NOISE_TOKENS.has(p));
      for (const p of parts) {
        tokensUpper.add(p);
      }
    }
  };

  // 1. ASCII / UTF-8 printable pass
  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;
  let byteStart = -1;
  for (let i = 0; i < maxBytes; i++) {
    const b = bytes[i];
    const isAsciiPrintable = b >= 32 && b <= 126;
    const isUtf8Byte = b >= 0x80 && b <= 0xf4;
    if (isAsciiPrintable || isUtf8Byte) {
      if (byteStart === -1) byteStart = i;
    } else if (byteStart !== -1) {
      const slice = bytes.subarray(byteStart, i);
      if (slice.length >= 3 && slice.length <= 140) {
        const str = decoder ? decoder.decode(slice) : readAsciiRange(slice, 0, slice.length);
        if (!str.includes('\uFFFD')) {
          pushToken(str);
        } else {
          // Fallback ASCII-only subruns inside mixed binary
          pushToken(readAsciiRange(slice, 0, slice.length));
        }
      }
      byteStart = -1;
    }
  }
  if (byteStart !== -1) {
    const slice = bytes.subarray(byteStart, maxBytes);
    if (slice.length >= 3 && slice.length <= 140) {
      const str = decoder ? decoder.decode(slice) : readAsciiRange(slice, 0, slice.length);
      pushToken(str.replace(/\uFFFD+/g, ' '));
    }
  }

  // 2. UTF-16LE pass (common in newer Korg Pa string tables)
  let utf16Run = '';
  for (let i = 0; i + 1 < maxBytes; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && lo >= 32 && lo <= 126) {
      utf16Run += String.fromCharCode(lo);
    } else if (utf16Run.length > 0) {
      pushToken(utf16Run);
      utf16Run = '';
    }
  }
  if (utf16Run.length > 0) pushToken(utf16Run);

  return { tokensUpper, explicitRefsUpper };
}

function getParentFolderUpper(entry: KorgSetFileEntry): string {
  const path = (entry.originalPath || entry.relativePath).replace(/\\/g, '/');
  const idx = path.lastIndexOf('/');
  if (idx <= 0) return '';
  return path.slice(0, idx).toLocaleUpperCase('en');
}

function getCommonAlphaStemUpper(fileName: string): string {
  return stripExt(fileName)
    .toLocaleUpperCase('en')
    .replace(/(?:[_\-\s]*(?:\d+|[A-G]#?\d?|L|R|ST|MN|S\d+))+$/i, '')
    .trim();
}

/**
 * Finds real MULTISMP/*.KMP/*.KSF and PCM/*.PCM/*.WAV files inside sourceSet referenced by any
 * copied .PCG, .STY, .PAD, .PRF, .KSC, .KMP, or .SNG file (including transitive .KSC -> .KMP -> .KSF/.PCM links).
 */
export function resolveDependenciesFromSourceSet(
  sourceSet: LoadedKorgSet,
  primaryEntries: KorgSetFileEntry[]
): { kmpFiles: KorgSetFileEntry[]; pcmFiles: KorgSetFileEntry[] } {
  const sourceKmpFiles = sourceSet.files.filter(
    (f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF'
  );
  const sourcePcmFiles = sourceSet.files.filter(
    (f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV' || f.ext === 'AIF' || f.ext === 'AIFF'
  );

  if (sourceKmpFiles.length === 0 && sourcePcmFiles.length === 0) {
    return { kmpFiles: [], pcmFiles: [] };
  }

  const kmpTokenCache = new Map<string, ReturnType<typeof extractBinaryReferenceTokens>>();
  const getKmpTokens = (kmp: KorgSetFileEntry) => {
    let cached = kmpTokenCache.get(kmp.relativePath);
    if (!cached) {
      // Never touch empty lazy buffers during synchronous scan
      cached =
        kmp.bytes && kmp.bytes.byteLength > 0
          ? extractBinaryReferenceTokens(kmp.bytes)
          : { tokensUpper: new Set<string>(), explicitRefsUpper: new Set<string>() };
      kmpTokenCache.set(kmp.relativePath, cached);
    }
    return cached;
  };

  const matchedKmpMap = new Map<string, KorgSetFileEntry>();
  const matchedPcmMap = new Map<string, KorgSetFileEntry>();

  const combinedPrimaryTokens = new Set<string>();
  const combinedPrimaryExplicit = new Set<string>();
  const primaryParentFolders = new Set<string>();
  const primaryStems = new Set<string>();

  for (const primary of primaryEntries) {
    const primaryBaseUpper = stripExt(primary.fileName).toLocaleUpperCase('en');
    if (primaryBaseUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(primaryBaseUpper)) {
      combinedPrimaryTokens.add(primaryBaseUpper);
    }
    const stem = getCommonAlphaStemUpper(primary.fileName);
    if (stem.length >= 4 && !IGNORED_NOISE_TOKENS.has(stem)) {
      primaryStems.add(stem);
    }
    const parent = getParentFolderUpper(primary);
    if (parent && !KORG_CANONICAL_FOLDERS.includes(parent as KorgFolderName) && !/\.SET$/i.test(parent)) {
      primaryParentFolders.add(parent);
    }

    const { tokensUpper, explicitRefsUpper } = extractBinaryReferenceTokens(primary.bytes);
    tokensUpper.forEach((t) => combinedPrimaryTokens.add(t));
    explicitRefsUpper.forEach((e) => combinedPrimaryExplicit.add(e));
  }

  // Step 1: Match MULTISMP/*.KMP & *.KSF from primary bytes / tokens / shared folder / shared stem
  for (const kmp of sourceKmpFiles) {
    const kmpNameUpper = kmp.fileName.toLocaleUpperCase('en');
    const kmpBaseUpper = stripExt(kmp.fileName).toLocaleUpperCase('en');
    const kmpParent = getParentFolderUpper(kmp);
    const kmpStem = getCommonAlphaStemUpper(kmp.fileName);

    const directNameMatch =
      combinedPrimaryExplicit.has(kmpNameUpper) ||
      combinedPrimaryExplicit.has(kmpBaseUpper) ||
      (kmpParent.length > 0 && primaryParentFolders.has(kmpParent)) ||
      (kmpStem.length >= 4 && primaryStems.has(kmpStem)) ||
      (kmpBaseUpper.length >= 4 &&
        !IGNORED_NOISE_TOKENS.has(kmpBaseUpper) &&
        combinedPrimaryTokens.has(kmpBaseUpper));

    let sharedMultisampleTableMatch = false;
    if (!directNameMatch) {
      const kmpInternals = getKmpTokens(kmp);
      for (const tok of kmpInternals.tokensUpper) {
        if (tok.length >= 5 && combinedPrimaryTokens.has(tok)) {
          sharedMultisampleTableMatch = true;
          break;
        }
      }
    }

    if (directNameMatch || sharedMultisampleTableMatch) {
      matchedKmpMap.set(kmp.relativePath, kmp);
    }
  }

  // Step 2: Gather tokens from matched KMP/KSF files to resolve transitive KSF / WAV / PCM
  const kmpSearchTokens = new Set<string>(combinedPrimaryTokens);
  const kmpSearchExplicit = new Set<string>(combinedPrimaryExplicit);
  const kmpStems = new Set<string>(primaryStems);
  const kmpParents = new Set<string>(primaryParentFolders);

  for (const kmp of matchedKmpMap.values()) {
    const kmpTokens = getKmpTokens(kmp);
    kmpTokens.tokensUpper.forEach((t) => kmpSearchTokens.add(t));
    kmpTokens.explicitRefsUpper.forEach((e) => kmpSearchExplicit.add(e));
    const kmpBaseUpper = stripExt(kmp.fileName).toLocaleUpperCase('en');
    if (kmpBaseUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(kmpBaseUpper)) {
      kmpSearchTokens.add(kmpBaseUpper);
    }
    const stem = getCommonAlphaStemUpper(kmp.fileName);
    if (stem.length >= 4 && !IGNORED_NOISE_TOKENS.has(stem)) kmpStems.add(stem);
    const parent = getParentFolderUpper(kmp);
    if (parent && !KORG_CANONICAL_FOLDERS.includes(parent as KorgFolderName) && !/\.SET$/i.test(parent)) {
      kmpParents.add(parent);
    }
  }

  // Step 2b: Transitive KMP -> KSF matching inside sourceKmpFiles (e.g. .KMP references .KSF slices)
  for (const ksf of sourceKmpFiles) {
    if (matchedKmpMap.has(ksf.relativePath)) continue;
    const ksfNameUpper = ksf.fileName.toLocaleUpperCase('en');
    const ksfBaseUpper = stripExt(ksf.fileName).toLocaleUpperCase('en');
    const ksfParent = getParentFolderUpper(ksf);
    const ksfStem = getCommonAlphaStemUpper(ksf.fileName);
    if (
      kmpSearchExplicit.has(ksfNameUpper) ||
      kmpSearchExplicit.has(ksfBaseUpper) ||
      (ksfParent.length > 0 && kmpParents.has(ksfParent)) ||
      (ksfStem.length >= 4 && kmpStems.has(ksfStem)) ||
      (ksfBaseUpper.length >= 4 && !IGNORED_NOISE_TOKENS.has(ksfBaseUpper) && kmpSearchTokens.has(ksfBaseUpper))
    ) {
      matchedKmpMap.set(ksf.relativePath, ksf);
    }
  }

  // Step 3: Match PCM/*.PCM & *.WAV / *.AIFF
  for (const pcm of sourcePcmFiles) {
    const pcmNameUpper = pcm.fileName.toLocaleUpperCase('en');
    const pcmBaseUpper = stripExt(pcm.fileName).toLocaleUpperCase('en');
    const pcmParent = getParentFolderUpper(pcm);
    const pcmStem = getCommonAlphaStemUpper(pcm.fileName);

    const matchesExplicit =
      kmpSearchExplicit.has(pcmNameUpper) || kmpSearchExplicit.has(pcmBaseUpper);
    const matchesToken =
      (pcmParent.length > 0 && kmpParents.has(pcmParent)) ||
      (pcmStem.length >= 4 && kmpStems.has(pcmStem)) ||
      (pcmBaseUpper.length >= 4 &&
        !IGNORED_NOISE_TOKENS.has(pcmBaseUpper) &&
        kmpSearchTokens.has(pcmBaseUpper));

    if (matchesExplicit || matchesToken) {
      matchedPcmMap.set(pcm.relativePath, pcm);
    }
  }

  return {
    kmpFiles: Array.from(matchedKmpMap.values()),
    pcmFiles: Array.from(matchedPcmMap.values()),
  };
}

/**
 * Low-RAM On-Demand Dependency Resolver & Hydrator.
 * Reads ONLY the .KMP and .KSF/.PCM/.WAV files referenced by the selected sound(s) / primary entries
 * without loading unrelated samples into RAM. Preserves ALL original filenames, sample numbers,
 * indexes, and verbatim binary bytes (never truncates layers/zones).
 */
export async function resolveAndLoadDependenciesAsync(
  sourceSet: LoadedKorgSet,
  primaryEntries: KorgSetFileEntry[],
  hydratedBytesByPath: Map<string, Uint8Array> = new Map(),
  onProgress?: (progress: SetLoadProgress) => void
): Promise<{
  kmpFiles: KorgSetFileEntry[];
  pcmFiles: KorgSetFileEntry[];
  hydratedBytesByPath: Map<string, Uint8Array>;
  corruptedFiles: string[];
}> {
  const corruptedFiles: string[] = [];

  const getBytesSafe = async (entry: KorgSetFileEntry): Promise<Uint8Array> => {
    const existing = hydratedBytesByPath.get(entry.relativePath);
    if (existing) return existing;
    if (entry.bytes && entry.bytes.byteLength > 0) {
      hydratedBytesByPath.set(entry.relativePath, entry.bytes);
      return entry.bytes;
    }
    const loaded = await loadEntryBytesOnDemand(entry);
    hydratedBytesByPath.set(entry.relativePath, loaded);
    return loaded;
  };

  // 1. Hydrate primary entries (e.g., selected .PCG / .KMP / .PRF)
  for (let i = 0; i < primaryEntries.length; i++) {
    try {
      await getBytesSafe(primaryEntries[i]);
    } catch (err) {
      corruptedFiles.push(`${primaryEntries[i].fileName}: ${err instanceof Error ? err.message : 'Error'}`);
    }
  }

  // 2. Build token set from hydrated primary entries
  const sourceKmpOnly = sourceSet.files.filter((f) => f.ext === 'KMP');
  const sourceKsfAndKmp = sourceSet.files.filter(
    (f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF'
  );
  const sourcePcmFiles = sourceSet.files.filter(
    (f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV' || f.ext === 'AIF' || f.ext === 'AIFF'
  );

  const combinedTokens = new Set<string>();
  const combinedExplicit = new Set<string>();
  const primaryParents = new Set<string>();
  const primaryStems = new Set<string>();

  for (const primary of primaryEntries) {
    const baseUpper = stripExt(primary.fileName).toLocaleUpperCase('en');
    if (baseUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(baseUpper)) {
      combinedTokens.add(baseUpper);
    }
    const stem = getCommonAlphaStemUpper(primary.fileName);
    if (stem.length >= 4 && !IGNORED_NOISE_TOKENS.has(stem)) {
      primaryStems.add(stem);
    }
    const parent = getParentFolderUpper(primary);
    if (parent && !KORG_CANONICAL_FOLDERS.includes(parent as KorgFolderName) && !/\.SET$/i.test(parent)) {
      primaryParents.add(parent);
    }
    const bytes = hydratedBytesByPath.get(primary.relativePath);
    if (bytes && bytes.byteLength > 0) {
      const { tokensUpper, explicitRefsUpper } = extractBinaryReferenceTokens(bytes);
      tokensUpper.forEach((t) => combinedTokens.add(t));
      explicitRefsUpper.forEach((e) => combinedExplicit.add(e));
    }
  }

  // 3. Match candidate .KMP files first (lightweight), and lazily read ONLY matched .KMP files
  //    to discover ALL linked .KSF / .PCM / .WAV files by their exact original filenames/numbers.
  const matchedKmpMap = new Map<string, KorgSetFileEntry>();
  const matchedPcmMap = new Map<string, KorgSetFileEntry>();

  for (const kmp of sourceKsfAndKmp) {
    const kmpNameUpper = kmp.fileName.toLocaleUpperCase('en');
    const kmpBaseUpper = stripExt(kmp.fileName).toLocaleUpperCase('en');
    const kmpParent = getParentFolderUpper(kmp);
    const kmpStem = getCommonAlphaStemUpper(kmp.fileName);

    const directMatch =
      combinedExplicit.has(kmpNameUpper) ||
      combinedExplicit.has(kmpBaseUpper) ||
      (kmpParent.length > 0 && primaryParents.has(kmpParent)) ||
      (kmpStem.length >= 4 && primaryStems.has(kmpStem)) ||
      (kmpBaseUpper.length >= 4 &&
        !IGNORED_NOISE_TOKENS.has(kmpBaseUpper) &&
        combinedTokens.has(kmpBaseUpper));

    if (directMatch) {
      matchedKmpMap.set(kmp.relativePath, kmp);
    }
  }

  // If no direct name match found yet, scan small .KMP headers only (never .KSF!) lazily
  if (matchedKmpMap.size === 0 && sourceKmpOnly.length > 0) {
    const kmpScanList = sourceKmpOnly.slice(0, 64);
    for (let i = 0; i < kmpScanList.length; i++) {
      const kmp = kmpScanList[i];
      onProgress?.({
        current: i + 1,
        total: kmpScanList.length,
        percent: Math.round(((i + 1) / kmpScanList.length) * 35),
        phase: 'extract',
        label: `فحص ربط Multisample: ${kmp.fileName}`,
      });
      try {
        const kb = await getBytesSafe(kmp);
        const kt = extractBinaryReferenceTokens(kb);
        let shared = false;
        for (const tok of kt.tokensUpper) {
          if (tok.length >= 5 && combinedTokens.has(tok)) {
            shared = true;
            break;
          }
        }
        if (shared) {
          matchedKmpMap.set(kmp.relativePath, kmp);
        }
      } catch (err) {
        corruptedFiles.push(`${kmp.fileName}: ${err instanceof Error ? err.message : 'Error'}`);
      }
      if (i % 8 === 0) await yieldToUiThread();
    }
  }

  // 4. Hydrate matched .KMP files and follow ALL transitive references to .KSF / .PCM / .WAV
  const searchTokens = new Set<string>(combinedTokens);
  const searchExplicit = new Set<string>(combinedExplicit);
  const searchStems = new Set<string>(primaryStems);
  const searchParents = new Set<string>(primaryParents);

  const initialKmpEntries = Array.from(matchedKmpMap.values());
  for (let i = 0; i < initialKmpEntries.length; i++) {
    const kmp = initialKmpEntries[i];
    if (kmp.ext === 'KMP' || kmp.ext === 'KSC') {
      try {
        const kb = await getBytesSafe(kmp);
        const kt = extractBinaryReferenceTokens(kb);
        kt.tokensUpper.forEach((t) => searchTokens.add(t));
        kt.explicitRefsUpper.forEach((e) => searchExplicit.add(e));
      } catch (err) {
        corruptedFiles.push(`${kmp.fileName}: ${err instanceof Error ? err.message : 'Error'}`);
      }
    }
    const kbName = stripExt(kmp.fileName).toLocaleUpperCase('en');
    if (kbName.length >= 3 && !IGNORED_NOISE_TOKENS.has(kbName)) searchTokens.add(kbName);
    const stem = getCommonAlphaStemUpper(kmp.fileName);
    if (stem.length >= 4 && !IGNORED_NOISE_TOKENS.has(stem)) searchStems.add(stem);
    const parent = getParentFolderUpper(kmp);
    if (parent && !KORG_CANONICAL_FOLDERS.includes(parent as KorgFolderName) && !/\.SET$/i.test(parent)) {
      searchParents.add(parent);
    }
  }

  // Transitive .KSF lookup (all linked zones, zero truncation)
  for (const ksf of sourceKsfAndKmp) {
    if (matchedKmpMap.has(ksf.relativePath)) continue;
    const ksfNameUpper = ksf.fileName.toLocaleUpperCase('en');
    const ksfBaseUpper = stripExt(ksf.fileName).toLocaleUpperCase('en');
    const ksfParent = getParentFolderUpper(ksf);
    const ksfStem = getCommonAlphaStemUpper(ksf.fileName);
    if (
      searchExplicit.has(ksfNameUpper) ||
      searchExplicit.has(ksfBaseUpper) ||
      (ksfParent.length > 0 && searchParents.has(ksfParent)) ||
      (ksfStem.length >= 4 && searchStems.has(ksfStem)) ||
      (ksfBaseUpper.length >= 4 && !IGNORED_NOISE_TOKENS.has(ksfBaseUpper) && searchTokens.has(ksfBaseUpper))
    ) {
      matchedKmpMap.set(ksf.relativePath, ksf);
    }
  }

  // Match .PCM / .WAV / .AIFF
  for (const pcm of sourcePcmFiles) {
    const pcmNameUpper = pcm.fileName.toLocaleUpperCase('en');
    const pcmBaseUpper = stripExt(pcm.fileName).toLocaleUpperCase('en');
    const pcmParent = getParentFolderUpper(pcm);
    const pcmStem = getCommonAlphaStemUpper(pcm.fileName);
    if (
      searchExplicit.has(pcmNameUpper) ||
      searchExplicit.has(pcmBaseUpper) ||
      (pcmParent.length > 0 && searchParents.has(pcmParent)) ||
      (pcmStem.length >= 4 && searchStems.has(pcmStem)) ||
      (pcmBaseUpper.length >= 4 && !IGNORED_NOISE_TOKENS.has(pcmBaseUpper) && searchTokens.has(pcmBaseUpper))
    ) {
      matchedPcmMap.set(pcm.relativePath, pcm);
    }
  }

  // 5. Stream-load ALL matched .KMP / .KSF / .PCM files on demand with progress bar
  const allToHydrate = [
    ...Array.from(matchedKmpMap.values()),
    ...Array.from(matchedPcmMap.values()),
  ];
  const uniqueToHydrate = Array.from(new Map(allToHydrate.map((e) => [e.relativePath, e])).values());

  for (let i = 0; i < uniqueToHydrate.length; i++) {
    const dep = uniqueToHydrate[i];
    if (!hydratedBytesByPath.has(dep.relativePath)) {
      try {
        await getBytesSafe(dep);
      } catch (err) {
        corruptedFiles.push(`${dep.fileName}: ${err instanceof Error ? err.message : 'Error'}`);
      }
    }
    const pct = Math.min(99, Math.round(35 + ((i + 1) / Math.max(1, uniqueToHydrate.length)) * 63));
    onProgress?.({
      current: i + 1,
      total: uniqueToHydrate.length,
      percent: pct,
      phase: 'extract',
      label: `جلب عينة: ${dep.fileName}`,
    });
    if (i % 4 === 0) await yieldToUiThread();
  }

  return {
    kmpFiles: Array.from(matchedKmpMap.values()),
    pcmFiles: Array.from(matchedPcmMap.values()),
    hydratedBytesByPath,
    corruptedFiles,
  };
}

/**
 * Resolves unique non-overwriting filename inside a Korg folder (e.g. USER01.STY -> USER02.STY).
 */
function resolveNonCollidingPath(
  folder: KorgFolderName | 'OTHER',
  originalFileName: string,
  occupiedUpperPaths: Set<string>
): { relativePath: string; fileName: string; renamedFrom: string | null } {
  const buildPath = (fname: string) =>
    folder === 'OTHER' ? fname : `${folder}/${fname}`;

  const candidate0 = buildPath(originalFileName);
  if (!occupiedUpperPaths.has(candidate0.toUpperCase())) {
    return { relativePath: candidate0, fileName: originalFileName, renamedFrom: null };
  }

  const dotIdx = originalFileName.lastIndexOf('.');
  const base = dotIdx > 0 ? originalFileName.slice(0, dotIdx) : originalFileName;
  const ext = dotIdx > 0 ? originalFileName.slice(dotIdx) : '';

  const trailingDigitsMatch = base.match(/^(.*?)(\d+)$/);
  let counter = 2;

  while (counter < 999) {
    let nextName: string;
    if (trailingDigitsMatch) {
      const prefix = trailingDigitsMatch[1];
      const numWidth = trailingDigitsMatch[2].length;
      const startNum = parseInt(trailingDigitsMatch[2], 10);
      const nextNum = startNum + (counter - 1);
      const padded = String(nextNum).padStart(numWidth, '0');
      nextName = `${prefix}${padded}${ext}`;
    } else {
      nextName = `${base}_${String(counter).padStart(2, '0')}${ext}`;
    }

    const nextRel = buildPath(nextName);
    if (!occupiedUpperPaths.has(nextRel.toUpperCase())) {
      return {
        relativePath: nextRel,
        fileName: nextName,
        renamedFrom: candidate0,
      };
    }
    counter++;
  }

  const fallbackName = `${base}_${Date.now()}${ext}`;
  return {
    relativePath: buildPath(fallbackName),
    fileName: fallbackName,
    renamedFrom: candidate0,
  };
}

export function copyItemsIntoTargetSet(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  selectedPaths: string[],
  includeDependencies: boolean = true,
  hydratedBytesByPath?: Map<string, Uint8Array>
): { nextTarget: TargetKorgSet; summary: CopySummary } {
  const selectedSet = new Set(selectedPaths);
  const primaryEntries = sourceSet.files.filter((f) => selectedSet.has(f.relativePath));

  const nextFiles = target.files.map((f) => ({
    ...f,
    bytes: new Uint8Array(f.bytes),
  }));

  const occupiedUpperPaths = new Set(nextFiles.map((f) => f.relativePath.toUpperCase()));
  const existingHashesByFolder = new Map<string, Set<string>>();
  for (const f of nextFiles) {
    if (!existingHashesByFolder.has(f.folder)) {
      existingHashesByFolder.set(f.folder, new Set());
    }
    existingHashesByFolder.get(f.folder)!.add(f.contentHash);
  }

  const renamedCollisions: Array<{ from: string; to: string }> = [];
  let copiedPrimaryCount = 0;
  let copiedKmpCount = 0;
  let copiedPcmCount = 0;
  let reusedDuplicateDepsCount = 0;

  const insertEntry = (entry: KorgSetFileEntry, isDependency: boolean): boolean => {
    const rawBytes = hydratedBytesByPath?.get(entry.relativePath) ?? entry.bytes;
    const effectiveHash =
      rawBytes.byteLength > 0 && entry.isLazy ? fnv1aHash(rawBytes) : entry.contentHash;

    if (isDependency) {
      const folderHashes = existingHashesByFolder.get(entry.folder);
      if (folderHashes && folderHashes.has(effectiveHash)) {
        reusedDuplicateDepsCount++;
        return false;
      }
    }

    const resolved = resolveNonCollidingPath(entry.folder, entry.fileName, occupiedUpperPaths);
    occupiedUpperPaths.add(resolved.relativePath.toUpperCase());
    if (resolved.renamedFrom) {
      renamedCollisions.push({ from: resolved.renamedFrom, to: resolved.relativePath });
    }

    if (!existingHashesByFolder.has(entry.folder)) {
      existingHashesByFolder.set(entry.folder, new Set());
    }
    existingHashesByFolder.get(entry.folder)!.add(effectiveHash);

    const clonedBytes = new Uint8Array(rawBytes);
    const effectiveHeader =
      entry.isLazy && clonedBytes.byteLength > 0
        ? inspectKorgFileHeader(clonedBytes, resolved.fileName, entry.folder)
        : entry.header;

    nextFiles.push({
      ...entry,
      id: `${resolved.relativePath}::${effectiveHash}::${nextFiles.length}`,
      relativePath: resolved.relativePath,
      fileName: resolved.fileName,
      sizeBytes: clonedBytes.byteLength,
      bytes: clonedBytes,
      contentHash: effectiveHash,
      header: effectiveHeader,
      isLazy: false,
      lazyLoadBytes: undefined,
    });
    return true;
  };

  for (const primary of primaryEntries) {
    if (insertEntry(primary, false)) {
      copiedPrimaryCount++;
    }
  }

  if (includeDependencies) {
    const depCandidates = primaryEntries.filter(
      (f) => f.folder === 'SOUND' || f.folder === 'STYLE' || f.folder === 'PAD' || f.folder === 'PERFORM'
    );
    const { kmpFiles, pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, depCandidates);
    const alreadySelectedUpper = new Set(primaryEntries.map((p) => p.relativePath.toUpperCase()));

    for (const kmp of kmpFiles) {
      if (alreadySelectedUpper.has(kmp.relativePath.toUpperCase())) continue;
      if (insertEntry(kmp, true)) copiedKmpCount++;
    }
    for (const pcm of pcmFiles) {
      if (alreadySelectedUpper.has(pcm.relativePath.toUpperCase())) continue;
      if (insertEntry(pcm, true)) copiedPcmCount++;
    }
  }

  return {
    nextTarget: {
      setName: target.setName,
      files: sortSetEntries(nextFiles),
    },
    summary: {
      copiedPrimaryCount,
      copiedKmpCount,
      copiedPcmCount,
      reusedDuplicateDepsCount,
      renamedCollisions,
    },
  };
}

/**
 * Async low-RAM copy that lazily hydrates ONLY the selected files and ALL their linked
 * .KMP / .KSF / .PCM dependencies verbatim (never modifying indexes or numbers).
 */
export async function copyItemsIntoTargetSetAsync(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  selectedPaths: string[],
  includeDependencies: boolean = true,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<{ nextTarget: TargetKorgSet; summary: CopySummary; corruptedFiles: string[] }> {
  const selectedSet = new Set(selectedPaths);
  const primaryEntries = sourceSet.files.filter((f) => selectedSet.has(f.relativePath));
  const hydratedBytesByPath = new Map<string, Uint8Array>();
  const corruptedFiles: string[] = [];

  for (let i = 0; i < primaryEntries.length; i++) {
    const p = primaryEntries[i];
    onProgress?.({
      current: i + 1,
      total: primaryEntries.length,
      percent: Math.round(((i + 1) / Math.max(1, primaryEntries.length)) * 30),
      phase: 'extract',
      label: `جلب ملف: ${p.fileName}`,
    });
    try {
      const b = await loadEntryBytesOnDemand(p);
      hydratedBytesByPath.set(p.relativePath, b);
    } catch (err) {
      corruptedFiles.push(`${p.fileName}: ${err instanceof Error ? err.message : 'Error'}`);
    }
  }

  let extraDepPaths: string[] = [];
  if (includeDependencies && primaryEntries.length > 0) {
    const depCandidates = primaryEntries.filter(
      (f) =>
        f.folder === 'SOUND' ||
        f.folder === 'STYLE' ||
        f.folder === 'PAD' ||
        f.folder === 'PERFORM' ||
        f.ext === 'KMP' ||
        f.ext === 'KSC' ||
        f.ext === 'SNG'
    );
    if (depCandidates.length > 0) {
      const deps = await resolveAndLoadDependenciesAsync(
        sourceSet,
        depCandidates,
        hydratedBytesByPath,
        onProgress
      );
      corruptedFiles.push(...deps.corruptedFiles);
      extraDepPaths = [
        ...deps.kmpFiles.map((k) => k.relativePath),
        ...deps.pcmFiles.map((p) => p.relativePath),
      ];
    }
  }

  const allPaths = Array.from(new Set([...selectedPaths, ...extraDepPaths]));
  const res = copyItemsIntoTargetSet(target, sourceSet, allPaths, false, hydratedBytesByPath);

  onProgress?.({
    current: allPaths.length,
    total: allPaths.length,
    percent: 100,
    phase: 'done',
    label: target.setName,
  });

  // Update summary dep counts accurately when hydrated asynchronously
  const primaryCount = primaryEntries.length;
  const depEntries = sourceSet.files.filter(
    (f) => !selectedSet.has(f.relativePath) && extraDepPaths.includes(f.relativePath)
  );
  const kmpCount = depEntries.filter((f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF').length;
  const pcmCount = depEntries.filter((f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV').length;

  return {
    nextTarget: res.nextTarget,
    summary: {
      ...res.summary,
      copiedPrimaryCount: Math.min(res.summary.copiedPrimaryCount, primaryCount),
      copiedKmpCount: kmpCount,
      copiedPcmCount: pcmCount,
    },
    corruptedFiles,
  };
}

export function deleteFileFromTargetSet(
  target: TargetKorgSet,
  relativePath: string
): TargetKorgSet {
  return {
    setName: target.setName,
    files: target.files.filter((f) => f.relativePath !== relativePath),
  };
}

export function computeTargetSetStats(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): TargetSetStats {
  const spec = KORG_TARGET_MODELS[targetModel];
  const folderCounts: Record<KorgFolderName | 'OTHER', number> = {
    STYLE: 0,
    SOUND: 0,
    PERFORM: 0,
    PAD: 0,
    MULTISMP: 0,
    PCM: 0,
    GLOBAL: 0,
    OTHER: 0,
  };
  const folderBytes: Record<KorgFolderName | 'OTHER', number> = {
    STYLE: 0,
    SOUND: 0,
    PERFORM: 0,
    PAD: 0,
    MULTISMP: 0,
    PCM: 0,
    GLOBAL: 0,
    OTHER: 0,
  };

  let totalBytes = 0;
  let pcmAndMultismpBytes = 0;
  let samplesCount = 0;
  let hasCompressedSamples = false;
  const pa4xCompressedWarnings: TargetSetStats['pa4xCompressedWarnings'] = [];

  for (const file of target.files) {
    totalBytes += file.sizeBytes;
    folderCounts[file.folder] = (folderCounts[file.folder] || 0) + 1;
    folderBytes[file.folder] = (folderBytes[file.folder] || 0) + file.sizeBytes;

    if (file.folder === 'PCM' || file.folder === 'MULTISMP') {
      pcmAndMultismpBytes += file.sizeBytes;
      samplesCount++;
    }

    if (file.header.isPa4xCompressedOrEncrypted) {
      hasCompressedSamples = true;
    }

    if (!spec.supportsCompressedPcm && file.header.isPa4xCompressedOrEncrypted) {
      pa4xCompressedWarnings.push({
        relativePath: file.relativePath,
        fileName: file.fileName,
        reasonAr:
          file.header.compressionNoteAr ||
          'عينات مضغوطة/مشفرة من Pa4X لا يدعمها هذا الموديل بدون فك الضغط.',
        reasonEn:
          file.header.compressionNoteEn ||
          'Compressed/encrypted Pa4X samples unsupported on this model without decompression.',
      });
    }
  }

  const ramUsedMb = pcmAndMultismpBytes / (1024 * 1024);
  const ramUncompressedLimitMb = spec.ramMb;
  const ramCompressedLimitMb = spec.ramCompressedMb ?? null;
  const ramCapacityMb =
    hasCompressedSamples && ramCompressedLimitMb ? ramCompressedLimitMb : ramUncompressedLimitMb;
  const ramPercent = ramCapacityMb > 0 ? (ramUsedMb / ramCapacityMb) * 100 : 0;
  const maxSamples = spec.maxSamples ?? null;
  const exceedsSamples = maxSamples !== null && samplesCount > maxSamples;

  return {
    totalFiles: target.files.length,
    totalBytes,
    pcmAndMultismpBytes,
    samplesCount,
    maxSamples,
    exceedsSamples,
    hasCompressedSamples,
    ramUsedMb,
    ramCapacityMb,
    ramUncompressedLimitMb,
    ramCompressedLimitMb,
    ramPercent,
    exceedsRam: ramUsedMb > ramCapacityMb,
    folderCounts,
    folderBytes,
    pa4xCompressedWarnings,
  };
}

/**
 * Inspects and updates the first 32 bytes (Header) of .STY, .PCG, and .PRF files
 * for target Korg Pa model compatibility without shifting any binary chunk offsets.
 */
export function patchKorgHeaderFirst32Bytes(
  entry: KorgSetFileEntry,
  targetModel: KorgTargetModelId
): { patchedBytes: Uint8Array; report: HeaderPatchReportItem } {
  const patchedBytes = new Uint8Array(entry.bytes);
  const headerLen = Math.min(32, patchedBytes.length);
  const beforeHex = toHex(patchedBytes.slice(0, headerLen));

  const isPatchableType =
    entry.ext === 'STY' || entry.ext === 'PCG' || entry.ext === 'PRF' || entry.ext === 'KST';

  if (isEntryLazyUnloaded(entry) || !isPatchableType || patchedBytes.length < 16) {
    return {
      patchedBytes,
      report: {
        relativePath: entry.relativePath,
        fileName: entry.fileName,
        wasPatched: false,
        beforeHex,
        afterHex: beforeHex,
        note: isEntryLazyUnloaded(entry)
          ? 'Lazy on-demand file (loaded only when selected)'
          : 'Binary PCM/KMP/Global preserved verbatim',
      },
    };
  }

  const spec = KORG_TARGET_MODELS[targetModel];
  let wasPatched = false;
  let note = 'Header inspected (KORG format preserved)';

  // 1. Check for ASCII model string inside first 32 bytes and patch in-place cleanly
  const headerAscii = readAsciiRange(patchedBytes, 0, headerLen);
  const modelTagRegex = /(PA1000|PA700|PA900|PA600|PA5X|PA4X|PA3X)/i;
  const tagMatch = headerAscii.match(modelTagRegex);
  const looksLikeKronosFile =
    headerAscii.toUpperCase().includes('KRONOS') ||
    headerAscii.toUpperCase().includes('NAUTILUS') ||
    headerAscii.toUpperCase().includes('PCG1') ||
    headerAscii.toUpperCase().includes('KSC1') ||
    headerAscii.toUpperCase().includes('SNG1') ||
    (headerAscii.startsWith('KORG') && patchedBytes[4] === 0x68);

  if (looksLikeKronosFile) {
    return {
      patchedBytes,
      report: {
        relativePath: entry.relativePath,
        fileName: entry.fileName,
        wasPatched: false,
        beforeHex,
        afterHex: beforeHex,
        note: 'Korg Kronos binary header preserved verbatim',
      },
    };
  }

  if (tagMatch && typeof tagMatch.index === 'number') {
    const start = tagMatch.index;
    const slotLen = tagMatch[0].length;
    const targetTag = spec.headerTag.slice(0, slotLen);
    for (let i = 0; i < slotLen; i++) {
      patchedBytes[start + i] = i < targetTag.length ? targetTag.charCodeAt(i) : 0x20;
    }
    wasPatched = true;
    note = `Updated ASCII model tag (${tagMatch[0]} -> ${spec.headerTag}) in 32-byte header`;
  } else if (
    (headerAscii.startsWith('KORF') || headerAscii.startsWith('KORG')) &&
    patchedBytes.length >= 32
  ) {
    // 2. Korg Pa IFF container: update safe model compatibility marker in bytes 0x18..0x1F
    // only when reserved/zero or carrying an explicit PaOS compatibility byte, preserving chunk sizes (0x04..0x0F).
    const slot = 0x1c;
    const currentVal = patchedBytes[slot];
    const knownModelBytes = new Set([0x00, 0x26, 0x29, 0x30, 0x40, 0x47, 0x4a, 0x50]);
    if (knownModelBytes.has(currentVal) && currentVal !== spec.modelByteCode) {
      patchedBytes[slot] = spec.modelByteCode;
      wasPatched = true;
      note = `Updated KORG 32-byte compatibility signature byte @0x1C -> ${spec.headerTag}`;
    }
  }

  const afterHex = toHex(patchedBytes.slice(0, headerLen));
  return {
    patchedBytes,
    report: {
      relativePath: entry.relativePath,
      fileName: entry.fileName,
      wasPatched,
      beforeHex,
      afterHex,
      note,
    },
  };
}

export function previewHeaderPatches(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): HeaderPatchReportItem[] {
  return target.files
    .filter((f) => f.ext === 'STY' || f.ext === 'PCG' || f.ext === 'PRF' || f.ext === 'KST')
    .map((f) => patchKorgHeaderFirst32Bytes(f, targetModel).report);
}

export async function buildTargetSetZipBlob(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): Promise<{ blob: Blob; filename: string; patchedCount: number; totalFiles: number }> {
  const zip = new JSZip();
  const rootSetName = normalizeSetName(target.setName);
  const rootFolder = zip.folder(rootSetName);
  if (!rootFolder) {
    throw new Error('Could not initialize ZIP root folder.');
  }

  let patchedCount = 0;
  for (const file of target.files) {
    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;
    rootFolder.file(file.relativePath, patchedBytes, { binary: true });
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${rootSetName}.zip`,
    patchedCount,
    totalFiles: target.files.length,
  };
}

export function triggerWebBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 1500);
}

export async function writeTargetSetToDirectoryHandle(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  parentDirHandle: FileSystemDirectoryHandle,
  onProgress?: (current: number, total: number, filePath: string) => void
): Promise<{ writtenFiles: number; patchedCount: number; rootName: string }> {
  const rootSetName = normalizeSetName(target.setName);
  const setDirHandle = await parentDirHandle.getDirectoryHandle(rootSetName, { create: true });

  let writtenFiles = 0;
  let patchedCount = 0;
  const total = target.files.length;

  for (let i = 0; i < total; i++) {
    const file = target.files[i];
    onProgress?.(i + 1, total, file.relativePath);

    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;

    const segments = file.relativePath.split('/').filter(Boolean);
    let currDir = setDirHandle;
    for (let s = 0; s < segments.length - 1; s++) {
      currDir = await currDir.getDirectoryHandle(segments[s], { create: true });
    }
    const fileName = segments[segments.length - 1];
    const fileHandle = await currDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(new Uint8Array(patchedBytes));
    await writable.close();
    writtenFiles++;
  }

  return { writtenFiles, patchedCount, rootName: rootSetName };
}

// =========================================================================
// INDIVIDUAL SOUND / PERFORMANCE BINARY INSPECTOR & SELECTIVE COPY
// =========================================================================

const SOUND_NAME_NOISE_TOKENS = new Set([
  'KORF', 'KORG', 'PCG1', 'PRF1', 'KMP1', 'KSF1', 'PCM1', 'STY1', 'PAD1', 'KST1',
  'MSP1', 'SMP1', 'SMD1', 'RLP1', 'ISM1', 'KSC1', 'SNG1', 'SQT1', 'TRK1',
  'PRG1', 'PBK1', 'MBK1', 'CMB1', 'CBK1', 'DKT1', 'DBK1', 'WSQ1', 'WBK1', 'GLB1', 'SLS1',
  'OC31', 'OC32', 'KCP1', 'PA3X', 'PA4X', 'PA5X', 'PA600', 'PA700', 'PA900',
  'PA1000', 'KRONOS', 'NAUTILUS', 'OASYS', 'USER', 'USER01', 'USER02', 'USER03', 'USER04', 'USER05', 'USER06',
  'USER07', 'USER08', 'USERDK', 'EMPTY', 'NONE', 'INIT', 'DEFAULT', 'SOUND', 'STYLE',
  'PERFORM', 'MULTISMP', 'SAMPLES', 'GLOBAL', 'SONGBOOK', 'DATA', 'HEADER', 'VERSION',
  'ZLIB', 'COMP', 'ENCR', 'KCRYPT', 'MONO', 'STEREO', 'LEFT', 'RIGHT', 'ROOT', 'NAME',
  'INT-A', 'INT-B', 'INT-C', 'INT-D', 'INT-E', 'INT-F', 'INT-G',
  'USER-A', 'USER-B', 'USER-C', 'USER-D', 'USER-E', 'USER-F', 'USER-G',
  'INIT PROGRAM', 'INIT COMBI', 'INIT DRUM KIT', 'NO ASSIGN', 'NEW_SAMPLE',
]);

function inferBankCoordinatesFromEntry(
  entry: KorgSetFileEntry,
  sourceSet?: LoadedKorgSet | null,
  targetModelOverride?: KorgTargetModelId | null
): {
  bankLabel: string;
  bankType: KorgSetBankType;
  bankIndex: number;
  itemCategory: KorgSetItemCategory;
  modelId: KorgTargetModelId;
  modelFamily: KorgParserModelFamily;
  msb: number;
  lsb: number;
} {
  const effective = resolveSetEffectiveModelFamily(
    sourceSet,
    targetModelOverride ?? sourceSet?.detectedModelId ?? null
  );

  // Preserve Korg Kronos sample container coordinates verbatim
  if (entry.ext === 'KMP' || entry.ext === 'KSF') {
    return {
      bankLabel: entry.ext === 'KMP' ? 'KRONOS MULTISMP' : 'KRONOS SAMPLE',
      bankType: 'user',
      bankIndex: 1,
      itemCategory: 'sound',
      modelId: effective.modelId,
      modelFamily: effective.family,
      msb: 121,
      lsb: 64,
    };
  }
  if (entry.ext === 'KSC' || entry.ext === 'SNG') {
    return {
      bankLabel: entry.ext === 'KSC' ? 'KSC COLLECTION' : 'KRONOS SONG',
      bankType: 'user',
      bankIndex: 1,
      itemCategory: 'performance',
      modelId: effective.modelId,
      modelFamily: effective.family,
      msb: 121,
      lsb: 64,
    };
  }

  const loc = parseBankLocationFromPath(entry, effective.modelId, 1);
  const addr = calculateKorgModelMidiAddress(
    effective.modelId,
    loc.itemCategory,
    loc.bankType,
    loc.bankIndex,
    1
  );

  return {
    bankLabel: loc.bankLabel,
    bankType: loc.bankType,
    bankIndex: loc.bankIndex,
    itemCategory: loc.itemCategory,
    modelId: effective.modelId,
    modelFamily: effective.family,
    msb: addr.msb,
    lsb: addr.lsb,
  };
}

function isValidExtractedSoundName(raw: string, allow3Chars: boolean = false): boolean {
  const cleaned = cleanExtractedKorgName(raw);
  const minLen = allow3Chars ? 3 : 4;
  if (cleaned.length < minLen || cleaned.length > 24) return false;
  if (!/^[\p{L}\p{N}]/u.test(cleaned)) return false;
  if (/[\uFFFD\u0000-\u001F]/u.test(cleaned)) return false;
  // Require at least 2 real letters (ASCII or UTF-8 Unicode) so binary garbage/numbers are excluded
  const letters = cleaned.match(/\p{L}/gu);
  if (!letters || letters.length < 2) return false;
  // Reject strings with excessive random symbols
  const nonWord = cleaned.replace(/[\p{L}\p{N}\s_\-.+&()/#'!]/gu, '');
  if (nonWord.length > 0) return false;
  const upper = cleaned.toLocaleUpperCase('en');
  if (SOUND_NAME_NOISE_TOKENS.has(upper)) return false;
  if (/\.(KMP|PCM|KSF|WAV|PCG|PRF|STY|PAD|KST|KSC|SNG|AIF|AIFF)$/i.test(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  if (/^(?:KORG|KORF|PCG\d|PRF\d|KMP\d|PCM\d|MSP\d|SMP\d|PRG\d|CMB\d|PBK\d|CBK\d|DKT\d|KSC\d|SNG\d|PA\d+)/i.test(upper) && upper.length <= 8) {
    return false;
  }
  // Reject unbalanced random casing/symbol binary runs like "a9$X1p" when mostly mixed symbols+digits
  if (letters.length / cleaned.length < 0.35) return false;
  return true;
}

interface KronosChunkSpans {
  combiSpans: Array<{ start: number; end: number }>;
  programSpans: Array<{ start: number; end: number }>;
  headerNameOffsets: Array<{ offset: number; maxLen: number; kind: 'sound' | 'combi' }>;
}

function detectKorgChunkSpans(bytes: Uint8Array): KronosChunkSpans {
  const combiSpans: Array<{ start: number; end: number }> = [];
  const programSpans: Array<{ start: number; end: number }> = [];
  const headerNameOffsets: Array<{ offset: number; maxLen: number; kind: 'sound' | 'combi' }> = [];

  const scanLimit = Math.min(bytes.length, 4 * 1024 * 1024);
  for (let i = 0; i + 8 <= scanLimit; i++) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const b3 = bytes[i + 3];
    if (b3 !== 0x31 && b3 !== 0x32) continue; // Only check *1/*2 chunk tags fast

    const tag = String.fromCharCode(b0, b1, b2, b3);
    if (tag === 'CMB1' || tag === 'CBK1' || tag === 'PRF1' || tag === 'KST1') {
      const sizeBE = ((bytes[i + 4] << 24) | (bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7]) >>> 0;
      const end = sizeBE > 16 && sizeBE < bytes.length ? Math.min(bytes.length, i + 12 + sizeBE) : Math.min(bytes.length, i + 256 * 1024);
      combiSpans.push({ start: i, end });
    } else if (tag === 'PRG1' || tag === 'PBK1' || tag === 'MBK1' || tag === 'DKT1' || tag === 'DBK1' || tag === 'WSQ1') {
      const sizeBE = ((bytes[i + 4] << 24) | (bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7]) >>> 0;
      const end = sizeBE > 16 && sizeBE < bytes.length ? Math.min(bytes.length, i + 12 + sizeBE) : Math.min(bytes.length, i + 256 * 1024);
      programSpans.push({ start: i, end });
    } else if (tag === 'MSP1' || tag === 'SMP1') {
      // Korg Kronos/Triton .KMP (MSP1) and .KSF (SMP1) store the 16..24 byte name immediately at +8
      if (i + 8 < bytes.length) {
        headerNameOffsets.push({ offset: i + 8, maxLen: 24, kind: 'sound' });
      }
    }
  }

  return { combiSpans, programSpans, headerNameOffsets };
}

function isOffsetInsideSpans(offset: number, spans: Array<{ start: number; end: number }>): boolean {
  for (const s of spans) {
    if (offset >= s.start && offset < s.end) return true;
  }
  return false;
}

export function inspectIndividualSoundsInBinaryFile(
  entry: KorgSetFileEntry,
  sourceSet?: LoadedKorgSet | null,
  targetModelOverride?: KorgTargetModelId | null
): IndividualSoundInspectionResult {
  const bytes = entry.bytes;
  const coords = inferBankCoordinatesFromEntry(entry, sourceSet, targetModelOverride);
  const { bankLabel, bankType, bankIndex, itemCategory, modelId, modelFamily, msb, lsb } = coords;
  const isKronosSampleEntry =
    entry.ext === 'KMP' || entry.ext === 'KSF' || entry.ext === 'KSC' || entry.ext === 'SNG';

  interface RawSlotCandidate {
    name: string;
    nameByteOffset: number;
    nameByteLength: number;
    slotKind: 'sound' | 'combi' | 'style';
    slotNumber1to32?: number;
    pageNumber?: number;
    posInPage?: number;
    sourceChunkTag?: string;
  }

  let filteredSlots: RawSlotCandidate[] = [];

  if (!isKronosSampleEntry && (
    entry.folder === 'STYLE' ||
    entry.folder === 'PERFORM' ||
    entry.folder === 'SOUND' ||
    entry.ext === 'STY' ||
    entry.ext === 'PRF' ||
    entry.ext === 'KBD' ||
    entry.ext === 'KST' ||
    entry.ext === 'PCG' ||
    entry.ext === 'PRG' ||
    entry.ext === 'SND'
  )) {
    // Strict model-specific Korg chunk header & slot extraction (Pa3X / Pa4X+1000+700 / Pa5X)
    const strictSlots = extractStrictSlotsFromKorgBinary(entry, modelFamily);
    filteredSlots = strictSlots.map((s) => ({
      name: s.name,
      nameByteOffset: s.nameByteOffset,
      nameByteLength: s.nameByteLength,
      slotKind: s.slotKind,
      slotNumber1to32: s.slotIndex,
      pageNumber: s.pageNumber,
      posInPage: s.posInPage,
      sourceChunkTag: s.sourceChunkTag,
    }));
  }

  // Fallback / Kronos path (preserves full Kronos MSP1/SMP1/CMB1/PRG1 inspection untouched)
  if (filteredSlots.length === 0) {
    const rawCandidates: RawSlotCandidate[] = [];
    const startOffset = Math.min(bytes.length, 24);
    const chunkSpans = detectKorgChunkSpans(bytes);
    const defaultSlotKind: 'sound' | 'combi' | 'style' =
      entry.folder === 'STYLE' || entry.ext === 'STY'
        ? 'style'
        : entry.folder === 'PERFORM' ||
          entry.ext === 'PRF' ||
          entry.ext === 'KBD' ||
          entry.ext === 'KST' ||
          entry.ext === 'CMB' ||
          entry.ext === 'KSC' ||
          entry.ext === 'SNG'
        ? 'combi'
        : 'sound';

    const inferSlotKindAt = (offset: number): 'sound' | 'combi' | 'style' => {
      if (defaultSlotKind === 'style') return 'style';
      if (defaultSlotKind === 'combi') return 'combi';
      if (isOffsetInsideSpans(offset, chunkSpans.combiSpans) && !isOffsetInsideSpans(offset, chunkSpans.programSpans)) {
        return 'combi';
      }
      if (isOffsetInsideSpans(offset, chunkSpans.combiSpans)) {
        let bestCombi = -1;
        let bestProg = -1;
        for (const s of chunkSpans.combiSpans) {
          if (offset >= s.start && offset < s.end && s.start > bestCombi) bestCombi = s.start;
        }
        for (const s of chunkSpans.programSpans) {
          if (offset >= s.start && offset < s.end && s.start > bestProg) bestProg = s.start;
        }
        if (bestCombi > bestProg) return 'combi';
      }
      return 'sound';
    };

    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;

    // Pass 0: Explicit Korg MSP1 / SMP1 header name fields
    for (const hdr of chunkSpans.headerNameOffsets) {
      let end = hdr.offset;
      const maxEnd = Math.min(bytes.length, hdr.offset + hdr.maxLen);
      while (end < maxEnd && bytes[end] !== 0x00 && bytes[end] >= 0x20) {
        end++;
      }
      if (end > hdr.offset) {
        const slice = bytes.subarray(hdr.offset, end);
        const rawText = decoder ? decoder.decode(slice) : readAsciiRange(slice, 0, slice.length);
        const trimmed = cleanExtractedKorgName(rawText);
        if (isValidExtractedSoundName(trimmed, true)) {
          rawCandidates.push({
            name: trimmed,
            nameByteOffset: hdr.offset,
            nameByteLength: end - hdr.offset,
            slotKind: hdr.kind,
          });
        }
      }
    }

    // Pass 1: Null-terminated or space-padded ASCII / UTF-8 labels
    const scanLimit = Math.min(bytes.length, 4 * 1024 * 1024);
    let i = startOffset;
    while (i < scanLimit) {
      const b = bytes[i];
      const isAsciiStart = b >= 0x20 && b <= 0x7e;
      const isUtf8Lead = b >= 0xc2 && b <= 0xf4;
      if (isAsciiStart || isUtf8Lead) {
        const prevByte = i > 0 ? bytes[i - 1] : 0;
        const insideKnownChunk =
          isOffsetInsideSpans(i, chunkSpans.programSpans) || isOffsetInsideSpans(i, chunkSpans.combiSpans);
        const isCleanBoundary = prevByte === 0x00 || prevByte < 0x20 || prevByte > 0x7e || insideKnownChunk;
        if (isCleanBoundary) {
          let j = i;
          while (
            j < scanLimit &&
            j - i < 36 &&
            ((bytes[j] >= 0x20 && bytes[j] <= 0x7e) || (bytes[j] >= 0x80 && bytes[j] <= 0xf4))
          ) {
            j++;
          }
          const slice = bytes.subarray(i, j);
          const rawStr = decoder ? decoder.decode(slice) : readAsciiRange(bytes, i, j - i);
          const nextByte = j < scanLimit ? bytes[j] : 0x00;
          const terminatedCleanly =
            nextByte === 0x00 || nextByte < 0x20 || rawStr.endsWith('  ') || slice.length >= 16;
          const trimmed = cleanExtractedKorgName(rawStr);
          if (terminatedCleanly && !rawStr.includes('\uFFFD') && isValidExtractedSoundName(trimmed, false)) {
            rawCandidates.push({
              name: trimmed,
              nameByteOffset: i,
              nameByteLength: j - i,
              slotKind: inferSlotKindAt(i),
            });
            i = j + 1;
            continue;
          }
          i = j + 1;
          continue;
        }
      }
      i++;
    }

    // Pass 2: UTF-16LE slot names (Pa4X/Pa5X) if Pass 1 yields very few slots
    if (rawCandidates.length < 2) {
      let u = startOffset;
      while (u + 5 < scanLimit) {
        if (bytes[u] >= 0x20 && bytes[u] <= 0x7e && bytes[u + 1] === 0x00) {
          const prevLo = u >= 2 ? bytes[u - 2] : 0;
          const prevHi = u >= 2 ? bytes[u - 1] : 0;
          if (prevLo === 0x00 && prevHi === 0x00) {
            let k = u;
            let text = '';
            while (
              k + 1 < scanLimit &&
              text.length < 24 &&
              bytes[k] >= 0x20 &&
              bytes[k] <= 0x7e &&
              bytes[k + 1] === 0x00
            ) {
              text += String.fromCharCode(bytes[k]);
              k += 2;
            }
            const nullTerm = k + 1 < scanLimit && bytes[k] === 0x00 && bytes[k + 1] === 0x00;
            const trimmed = cleanExtractedKorgName(text);
            if (nullTerm && isValidExtractedSoundName(trimmed, true)) {
              rawCandidates.push({
                name: trimmed,
                nameByteOffset: u,
                nameByteLength: k - u,
                slotKind: inferSlotKindAt(u),
              });
              u = k + 2;
              continue;
            }
            u = k + 2;
            continue;
          }
        }
        u++;
      }
    }

    rawCandidates.sort((a, b) => a.nameByteOffset - b.nameByteOffset);
    for (const cand of rawCandidates) {
      const prev = filteredSlots[filteredSlots.length - 1];
      if (prev && Math.abs(cand.nameByteOffset - prev.nameByteOffset) < 16) {
        continue;
      }
      filteredSlots.push(cand);
      if (filteredSlots.length >= 256) break;
    }
  }

  // Index sourceSet MULTISMP & PCM & WAV for per-sound dependency resolution
  const sourceKmpFiles = sourceSet
    ? sourceSet.files.filter((f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF')
    : [];
  const sourcePcmFiles = sourceSet
    ? sourceSet.files.filter((f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV' || f.ext === 'AIF' || f.ext === 'AIFF')
    : [];

  const kmpTokenCache = new Map<string, ReturnType<typeof extractBinaryReferenceTokens>>();
  const getKmpTokens = (kmp: KorgSetFileEntry) => {
    let cached = kmpTokenCache.get(kmp.relativePath);
    if (!cached) {
      // Never touch empty lazy buffers during indexing — match via filename/stem/folder only
      cached =
        kmp.bytes && kmp.bytes.byteLength > 0
          ? extractBinaryReferenceTokens(kmp.bytes)
          : { tokensUpper: new Set<string>(), explicitRefsUpper: new Set<string>() };
      kmpTokenCache.set(kmp.relativePath, cached);
    }
    return cached;
  };

  const entrySizeByPath = new Map<string, number>();
  if (sourceSet) {
    for (const f of sourceSet.files) {
      entrySizeByPath.set(f.relativePath, f.sizeBytes);
    }
  }

  const sounds: IndividualSoundEntry[] = filteredSlots.map((slot, idx) => {
    const nextSlot = filteredSlots[idx + 1];
    const byteOffset = slot.nameByteOffset;
    const byteEnd = nextSlot
      ? Math.min(nextSlot.nameByteOffset, byteOffset + 32768)
      : Math.min(bytes.length, byteOffset + 8192);
    const byteLength = Math.max(slot.nameByteLength, byteEnd - byteOffset);

    const slotNumber1to32 = slot.slotNumber1to32 ?? ((idx % 32) + 1);
    const pageNum = slot.pageNumber ?? Math.floor((slotNumber1to32 - 1) / 8) + 1;
    const posInPage = slot.posInPage ?? ((slotNumber1to32 - 1) % 8) + 1;
    const slotCategory: KorgSetItemCategory =
      slot.slotKind === 'style' ? 'style' : itemCategory;
    const midiAddr = isKronosSampleEntry
      ? {
          msb,
          lsb,
          pc: idx % 128,
          formulaLabel: `${bankLabel} · MSB ${msb} / LSB ${lsb} / PC ${idx % 128}`,
        }
      : calculateKorgModelMidiAddress(modelId, slotCategory, bankType, bankIndex, slotNumber1to32);
    const pc = midiAddr.pc;
    const programNumber = isKronosSampleEntry ? pc + 1 : slotNumber1to32;
    const effectiveBankLabel = slot.slotKind === 'combi' && entry.ext === 'PCG' ? `KRONOS COMBI` : bankLabel;
    const locationLabel = isKronosSampleEntry
      ? `${effectiveBankLabel} · P${pageNum}-#${posInPage} (PC ${pc} · MSB ${midiAddr.msb} / LSB ${midiAddr.lsb})`
      : `${effectiveBankLabel} · Slot ${String(slotNumber1to32).padStart(2, '0')}/32 (P${pageNum}-#${posInPage}) · ${midiAddr.formulaLabel}`;

    const linkedKmpPaths: string[] = [];
    const linkedPcmPaths: string[] = [];
    let linkedSamplesBytes = 0;

    if (sourceKmpFiles.length > 0 || sourcePcmFiles.length > 0) {
      const sliceBytes = bytes.subarray(byteOffset, byteEnd);
      const { tokensUpper, explicitRefsUpper } = extractBinaryReferenceTokens(sliceBytes);
      const soundUpper = slot.name.toLocaleUpperCase('en');
      if (soundUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(soundUpper)) {
        tokensUpper.add(soundUpper);
        soundUpper
          .split(/[^A-Z0-9_\-\u00C0-\u024F]+/)
          .filter((p) => p.length >= 4 && !IGNORED_NOISE_TOKENS.has(p))
          .forEach((p) => tokensUpper.add(p));
      }
      const entryParent = getParentFolderUpper(entry);

      const matchedKmpList: KorgSetFileEntry[] = [];
      for (const kmp of sourceKmpFiles) {
        const kmpNameUpper = kmp.fileName.toLocaleUpperCase('en');
        const kmpBaseUpper = stripExt(kmp.fileName).toLocaleUpperCase('en');
        const kmpParent = getParentFolderUpper(kmp);
        const kmpStem = getCommonAlphaStemUpper(kmp.fileName);

        const directMatch =
          kmp.relativePath === entry.relativePath ||
          explicitRefsUpper.has(kmpNameUpper) ||
          explicitRefsUpper.has(kmpBaseUpper) ||
          (entryParent.length > 0 && kmpParent === entryParent && !KORG_CANONICAL_FOLDERS.includes(entryParent as KorgFolderName)) ||
          (kmpStem.length >= 4 && tokensUpper.has(kmpStem)) ||
          (kmpBaseUpper.length >= 4 &&
            !IGNORED_NOISE_TOKENS.has(kmpBaseUpper) &&
            tokensUpper.has(kmpBaseUpper));

        let sharedInternal = false;
        if (!directMatch) {
          const kmpTokens = getKmpTokens(kmp);
          for (const tok of kmpTokens.tokensUpper) {
            if (tok.length >= 5 && tokensUpper.has(tok)) {
              sharedInternal = true;
              break;
            }
          }
        }

        if (directMatch || sharedInternal) {
          matchedKmpList.push(kmp);
          linkedKmpPaths.push(kmp.relativePath);
        }
      }

      const pcmSearchTokens = new Set<string>(tokensUpper);
      const pcmSearchExplicit = new Set<string>(explicitRefsUpper);
      const matchedParents = new Set<string>();
      const matchedStems = new Set<string>();
      if (entryParent && !KORG_CANONICAL_FOLDERS.includes(entryParent as KorgFolderName)) {
        matchedParents.add(entryParent);
      }

      for (const kmp of matchedKmpList) {
        const kt = getKmpTokens(kmp);
        kt.tokensUpper.forEach((t) => pcmSearchTokens.add(t));
        kt.explicitRefsUpper.forEach((e) => pcmSearchExplicit.add(e));
        const kb = stripExt(kmp.fileName).toLocaleUpperCase('en');
        if (kb.length >= 3 && !IGNORED_NOISE_TOKENS.has(kb)) {
          pcmSearchTokens.add(kb);
        }
        const st = getCommonAlphaStemUpper(kmp.fileName);
        if (st.length >= 4 && !IGNORED_NOISE_TOKENS.has(st)) matchedStems.add(st);
        const par = getParentFolderUpper(kmp);
        if (par && !KORG_CANONICAL_FOLDERS.includes(par as KorgFolderName)) matchedParents.add(par);
      }

      // Also pull transitive .KSF files referenced by matched .KMPs
      for (const ksf of sourceKmpFiles) {
        if (linkedKmpPaths.includes(ksf.relativePath)) continue;
        const ksfNameUpper = ksf.fileName.toLocaleUpperCase('en');
        const ksfBaseUpper = stripExt(ksf.fileName).toLocaleUpperCase('en');
        const ksfParent = getParentFolderUpper(ksf);
        const ksfStem = getCommonAlphaStemUpper(ksf.fileName);
        if (
          pcmSearchExplicit.has(ksfNameUpper) ||
          pcmSearchExplicit.has(ksfBaseUpper) ||
          (ksfParent.length > 0 && matchedParents.has(ksfParent)) ||
          (ksfStem.length >= 4 && matchedStems.has(ksfStem)) ||
          (ksfBaseUpper.length >= 4 && !IGNORED_NOISE_TOKENS.has(ksfBaseUpper) && pcmSearchTokens.has(ksfBaseUpper))
        ) {
          linkedKmpPaths.push(ksf.relativePath);
        }
      }

      for (const pcm of sourcePcmFiles) {
        const pcmNameUpper = pcm.fileName.toLocaleUpperCase('en');
        const pcmBaseUpper = stripExt(pcm.fileName).toLocaleUpperCase('en');
        const pcmParent = getParentFolderUpper(pcm);
        const pcmStem = getCommonAlphaStemUpper(pcm.fileName);
        const matches =
          pcmSearchExplicit.has(pcmNameUpper) ||
          pcmSearchExplicit.has(pcmBaseUpper) ||
          (pcmParent.length > 0 && matchedParents.has(pcmParent)) ||
          (pcmStem.length >= 4 && matchedStems.has(pcmStem)) ||
          (pcmBaseUpper.length >= 4 &&
            !IGNORED_NOISE_TOKENS.has(pcmBaseUpper) &&
            pcmSearchTokens.has(pcmBaseUpper));
        if (matches) {
          linkedPcmPaths.push(pcm.relativePath);
        }
      }

      const uniqueSamplePaths = new Set([...linkedKmpPaths, ...linkedPcmPaths]);
      uniqueSamplePaths.forEach((p) => {
        linkedSamplesBytes += entrySizeByPath.get(p) ?? 0;
      });
    }

    return {
      id: `${entry.relativePath}::slot_${idx}_${slot.nameByteOffset}`,
      slotIndex: idx,
      programNumber,
      pc,
      msb: midiAddr.msb,
      lsb: midiAddr.lsb,
      bankLabel: effectiveBankLabel,
      locationLabel,
      name: slot.name,
      slotKind: slot.slotKind,
      bankType,
      bankIndex,
      slotNumber1to32,
      pageNumber: pageNum,
      posInPage,
      itemCategory: slotCategory,
      sourceChunkTag: slot.sourceChunkTag,
      midiFormulaLabel: midiAddr.formulaLabel,
      byteOffset,
      byteLength,
      nameByteOffset: slot.nameByteOffset,
      nameByteLength: slot.nameByteLength,
      linkedKmpPaths,
      linkedPcmPaths,
      linkedSamplesBytes,
    };
  });

  return {
    entry,
    bankLabel,
    bankType,
    bankIndex,
    itemCategory,
    modelId,
    modelFamily,
    msb,
    lsb,
    sounds,
  };
}

/**
 * Async wrapper around inspectIndividualSoundsInBinaryFile that lazily loads `entry`
 * if needed (e.g. a lazy Kronos .KMP or .KSC) without loading unrelated .KSF files.
 */
export async function inspectIndividualSoundsAsync(
  entry: KorgSetFileEntry,
  sourceSet?: LoadedKorgSet | null,
  onProgress?: (progress: SetLoadProgress) => void,
  targetModelOverride?: KorgTargetModelId | null
): Promise<IndividualSoundInspectionResult> {
  if (!isEntryLazyUnloaded(entry)) {
    return inspectIndividualSoundsInBinaryFile(entry, sourceSet, targetModelOverride);
  }
  onProgress?.({
    current: 0,
    total: 1,
    percent: 40,
    phase: 'pcg',
    label: `قراءة بيانات: ${entry.fileName}`,
  });
  const bytes = await loadEntryBytesOnDemand(entry);
  const tempEntry: KorgSetFileEntry = {
    ...entry,
    bytes,
    sizeBytes: bytes.byteLength,
    isLazy: false,
  };
  onProgress?.({
    current: 1,
    total: 1,
    percent: 100,
    phase: 'done',
    label: entry.fileName,
  });
  return inspectIndividualSoundsInBinaryFile(tempEntry, sourceSet, targetModelOverride);
}

export function copyIndividualSoundsIntoTargetSet(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  inspection: IndividualSoundInspectionResult,
  selectedSoundIds: string[],
  includeDependencies: boolean = true,
  hydratedBytesByPath?: Map<string, Uint8Array>
): { nextTarget: TargetKorgSet; summary: CopySummary } {
  const selectedIdSet = new Set(selectedSoundIds);
  const selectedSounds = inspection.sounds.filter((s) => selectedIdSet.has(s.id));

  const nextFiles = target.files.map((f) => ({
    ...f,
    bytes: new Uint8Array(f.bytes),
  }));

  const occupiedUpperPaths = new Set(nextFiles.map((f) => f.relativePath.toUpperCase()));
  const existingHashesByFolder = new Map<string, Set<string>>();
  for (const f of nextFiles) {
    if (!existingHashesByFolder.has(f.folder)) {
      existingHashesByFolder.set(f.folder, new Set());
    }
    existingHashesByFolder.get(f.folder)!.add(f.contentHash);
  }

  const renamedCollisions: Array<{ from: string; to: string }> = [];
  let copiedPrimaryCount = 0;
  let copiedKmpCount = 0;
  let copiedPcmCount = 0;
  let reusedDuplicateDepsCount = 0;

  // Clone binary bank container and zero-out unselected sound slot names in-place
  // ONLY for multi-slot Korg bank files (.PCG/.PRF/.KST) so container offsets stay intact.
  // Single-instrument files (.KMP/.KSF/.KSC/.SNG) are always copied verbatim.
  const clonedBankBytes = new Uint8Array(inspection.entry.bytes);
  const canSlotZero =
    inspection.entry.ext === 'PCG' ||
    inspection.entry.ext === 'PRF' ||
    inspection.entry.ext === 'KST' ||
    inspection.entry.ext === 'CMB';
  if (canSlotZero && selectedSounds.length > 0 && selectedSounds.length < inspection.sounds.length) {
    for (const s of inspection.sounds) {
      if (!selectedIdSet.has(s.id)) {
        const end = Math.min(clonedBankBytes.length, s.nameByteOffset + s.nameByteLength);
        for (let pos = s.nameByteOffset; pos < end; pos++) {
          clonedBankBytes[pos] = 0x00;
        }
      }
    }
  }

  const resolvedBank = resolveNonCollidingPath(
    inspection.entry.folder,
    inspection.entry.fileName,
    occupiedUpperPaths
  );
  occupiedUpperPaths.add(resolvedBank.relativePath.toUpperCase());
  if (resolvedBank.renamedFrom) {
    renamedCollisions.push({ from: resolvedBank.renamedFrom, to: resolvedBank.relativePath });
  }

  const bankHash = fnv1aHash(clonedBankBytes);
  const bankHeader = inspectKorgFileHeader(
    clonedBankBytes,
    resolvedBank.fileName,
    inspection.entry.folder
  );

  nextFiles.push({
    ...inspection.entry,
    id: `${resolvedBank.relativePath}::${bankHash}::${nextFiles.length}`,
    relativePath: resolvedBank.relativePath,
    fileName: resolvedBank.fileName,
    sizeBytes: clonedBankBytes.byteLength,
    bytes: clonedBankBytes,
    contentHash: bankHash,
    header: bankHeader,
    sourceSetName:
      selectedSounds.length > 0 && selectedSounds.length < inspection.sounds.length
        ? `${inspection.entry.sourceSetName || sourceSet.setName} (${selectedSounds.length} sounds)`
        : inspection.entry.sourceSetName,
  });
  copiedPrimaryCount = 1;

  if (includeDependencies && selectedSounds.length > 0) {
    const depPaths = new Set<string>();
    for (const s of selectedSounds) {
      s.linkedKmpPaths.forEach((p) => depPaths.add(p));
      s.linkedPcmPaths.forEach((p) => depPaths.add(p));
    }

    const sourceByPath = new Map<string, KorgSetFileEntry>();
    for (const f of sourceSet.files) {
      sourceByPath.set(f.relativePath, f);
    }

    const insertDepEntry = (entry: KorgSetFileEntry): boolean => {
      const rawBytes = hydratedBytesByPath?.get(entry.relativePath) ?? entry.bytes;
      const effectiveHash =
        rawBytes.byteLength > 0 && entry.isLazy ? fnv1aHash(rawBytes) : entry.contentHash;

      const folderHashes = existingHashesByFolder.get(entry.folder);
      if (folderHashes && folderHashes.has(effectiveHash)) {
        reusedDuplicateDepsCount++;
        return false;
      }

      const resolved = resolveNonCollidingPath(entry.folder, entry.fileName, occupiedUpperPaths);
      occupiedUpperPaths.add(resolved.relativePath.toUpperCase());
      if (resolved.renamedFrom) {
        renamedCollisions.push({ from: resolved.renamedFrom, to: resolved.relativePath });
      }

      if (!existingHashesByFolder.has(entry.folder)) {
        existingHashesByFolder.set(entry.folder, new Set());
      }
      existingHashesByFolder.get(entry.folder)!.add(effectiveHash);

      const clonedBytes = new Uint8Array(rawBytes);
      const effectiveHeader =
        entry.isLazy && clonedBytes.byteLength > 0
          ? inspectKorgFileHeader(clonedBytes, resolved.fileName, entry.folder)
          : entry.header;

      nextFiles.push({
        ...entry,
        id: `${resolved.relativePath}::${effectiveHash}::${nextFiles.length}`,
        relativePath: resolved.relativePath,
        fileName: resolved.fileName,
        sizeBytes: clonedBytes.byteLength,
        bytes: clonedBytes,
        contentHash: effectiveHash,
        header: effectiveHeader,
        isLazy: false,
        lazyLoadBytes: undefined,
      });
      return true;
    };

    for (const path of depPaths) {
      const depEntry = sourceByPath.get(path);
      if (!depEntry) continue;
      if (insertDepEntry(depEntry)) {
        if (depEntry.folder === 'PCM' || depEntry.ext === 'PCM') copiedPcmCount++;
        else copiedKmpCount++;
      }
    }
  }

  return {
    nextTarget: {
      setName: target.setName,
      files: sortSetEntries(nextFiles),
    },
    summary: {
      copiedPrimaryCount,
      copiedKmpCount,
      copiedPcmCount,
      reusedDuplicateDepsCount,
      renamedCollisions,
    },
  };
}

/**
 * Low-RAM on-demand copy of selected individual sound(s) from a .PCG / .PRF / .KMP file.
 * Hydrates ONLY the .KMP and .KSF/.PCM files belonging to the selected sound(s) verbatim
 * (keeping ALL oscillators, multisamples, filters, loop points, effects, and original sample
 * numbers/indexes untouched).
 */
export async function copyIndividualSoundsIntoTargetSetAsync(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  inspection: IndividualSoundInspectionResult,
  selectedSoundIds: string[],
  includeDependencies: boolean = true,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<{ nextTarget: TargetKorgSet; summary: CopySummary; corruptedFiles: string[] }> {
  const selectedIdSet = new Set(selectedSoundIds);
  const selectedSounds = inspection.sounds.filter((s) => selectedIdSet.has(s.id));
  const hydratedBytesByPath = new Map<string, Uint8Array>();
  const corruptedFiles: string[] = [];

  let effectiveInspection = inspection;
  if (isEntryLazyUnloaded(inspection.entry)) {
    const entryBytes = await loadEntryBytesOnDemand(inspection.entry);
    hydratedBytesByPath.set(inspection.entry.relativePath, entryBytes);
    effectiveInspection = {
      ...inspection,
      entry: {
        ...inspection.entry,
        bytes: entryBytes,
        sizeBytes: entryBytes.byteLength,
        isLazy: false,
      },
    };
  } else if (inspection.entry.bytes.byteLength > 0) {
    hydratedBytesByPath.set(inspection.entry.relativePath, inspection.entry.bytes);
  }

  let effectiveSounds = selectedSounds;

  if (includeDependencies && selectedSounds.length > 0) {
    const depPathSet = new Set<string>();
    for (const s of selectedSounds) {
      s.linkedKmpPaths.forEach((p) => depPathSet.add(p));
      s.linkedPcmPaths.forEach((p) => depPathSet.add(p));
    }

    const sourceByPath = new Map(sourceSet.files.map((f) => [f.relativePath, f]));

    // Hydrate explicitly linked KMPs/KSFs/PCMs first
    const directEntries = Array.from(depPathSet)
      .map((p) => sourceByPath.get(p))
      .filter((f): f is KorgSetFileEntry => Boolean(f));

    // Also run smart slice-based dependency resolution on the selected sound slot(s) inside .PCG
    // so transitive KMP -> KSF links are NEVER missed even when .KMP was lazy during initial load!
    const bankBytes = effectiveInspection.entry.bytes;
    const synthSliceEntries: KorgSetFileEntry[] = selectedSounds.map((s) => {
      const start = Math.max(0, s.byteOffset);
      const end = Math.min(bankBytes.length, Math.max(start + 64, s.byteOffset + s.byteLength));
      const sliceBytes = bankBytes.subarray(start, end);
      return {
        ...effectiveInspection.entry,
        fileName: s.name || effectiveInspection.entry.fileName,
        bytes: sliceBytes,
        sizeBytes: sliceBytes.byteLength,
        isLazy: false,
      };
    });

    const transitive = await resolveAndLoadDependenciesAsync(
      sourceSet,
      [...synthSliceEntries, ...directEntries],
      hydratedBytesByPath,
      onProgress
    );
    corruptedFiles.push(...transitive.corruptedFiles);

    // Attach ALL discovered KMP/KSF/PCM paths onto the first selected sound entry (copy, don't mutate original)
    const allKmpSet = new Set<string>(transitive.kmpFiles.map((k) => k.relativePath));
    const allPcmSet = new Set<string>(transitive.pcmFiles.map((p) => p.relativePath));
    effectiveSounds = selectedSounds.map((s, idx) =>
      idx === 0
        ? {
            ...s,
            linkedKmpPaths: Array.from(new Set([...s.linkedKmpPaths, ...allKmpSet])),
            linkedPcmPaths: Array.from(new Set([...s.linkedPcmPaths, ...allPcmSet])),
          }
        : s
    );
    effectiveInspection = {
      ...effectiveInspection,
      sounds: effectiveInspection.sounds.map((s) => {
        const updated = effectiveSounds.find((u) => u.id === s.id);
        return updated || s;
      }),
    };
  }

  const res = copyIndividualSoundsIntoTargetSet(
    target,
    sourceSet,
    effectiveInspection,
    selectedSoundIds,
    includeDependencies,
    hydratedBytesByPath
  );

  onProgress?.({
    current: 1,
    total: 1,
    percent: 100,
    phase: 'done',
    label: target.setName,
  });

  return {
    ...res,
    corruptedFiles,
  };
}

// =========================================================================
// CAPACITOR ANDROID NATIVE EXPORT (.SET.ZIP & Documents/KORG_SETS/<SET>)
// =========================================================================

export function isCapacitorNativePlatform(): boolean {
  try {
    return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return uint8ArrayToBase64(new Uint8Array(buf));
}

export async function exportTargetSetZipNative(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  dialogTitle: string = 'Save / Share KORG .SET.ZIP'
): Promise<{ filename: string; patchedCount: number; totalFiles: number; uri: string }> {
  const { blob, filename, patchedCount, totalFiles } = await buildTargetSetZipBlob(target, targetModel);
  const base64Data = await blobToBase64(blob);

  await Filesystem.writeFile({
    path: filename,
    data: base64Data,
    directory: Directory.Cache,
    recursive: true,
  });

  const { uri } = await Filesystem.getUri({
    path: filename,
    directory: Directory.Cache,
  });

  await Share.share({
    title: filename,
    text: `${filename} (${totalFiles} files)`,
    url: uri,
    files: [uri],
    dialogTitle,
  });

  return { filename, patchedCount, totalFiles, uri };
}

export async function writeTargetSetFolderNative(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  onProgress?: (current: number, total: number, filePath: string) => void,
  dialogTitle: string = 'Share KORG .SET Folder'
): Promise<{
  writtenFiles: number;
  patchedCount: number;
  rootName: string;
  fullPathLabel: string;
  folderUri: string;
}> {
  const rootSetName = normalizeSetName(target.setName);
  const baseRelDir = `KORG_SETS/${rootSetName}`;

  try {
    await Filesystem.requestPermissions();
  } catch {}

  let activeDirectory = Directory.Documents;
  let fullPathLabel = `Documents/${baseRelDir}`;

  // Ensure root KORG_SETS/<SET_NAME> folder exists; fallback gracefully if Android scoped storage rejects Documents
  try {
    await Filesystem.mkdir({
      path: baseRelDir,
      directory: activeDirectory,
      recursive: true,
    });
  } catch {
    activeDirectory = Directory.External;
    fullPathLabel = `Android/data/com.waelchetoui.clavier.oriental/files/${baseRelDir}`;
    await Filesystem.mkdir({
      path: baseRelDir,
      directory: activeDirectory,
      recursive: true,
    });
  }

  let writtenFiles = 0;
  let patchedCount = 0;
  const total = target.files.length;

  for (let i = 0; i < total; i++) {
    const file = target.files[i];
    onProgress?.(i + 1, total, file.relativePath);

    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;

    const fileBase64 = uint8ArrayToBase64(patchedBytes);
    await Filesystem.writeFile({
      path: `${baseRelDir}/${file.relativePath}`,
      data: fileBase64,
      directory: activeDirectory,
      recursive: true,
    });
    writtenFiles++;
  }

  let folderUri = fullPathLabel;
  try {
    const uriRes = await Filesystem.getUri({
      path: baseRelDir,
      directory: activeDirectory,
    });
    if (uriRes?.uri) folderUri = uriRes.uri;
  } catch {}

  // Build companion .SET.ZIP in Directory.Cache so native Android Share intent can transfer immediately to USB OTG / ZArchiver
  const { blob, filename } = await buildTargetSetZipBlob(target, targetModel);
  const zipBase64 = await blobToBase64(blob);
  await Filesystem.writeFile({
    path: filename,
    data: zipBase64,
    directory: Directory.Cache,
    recursive: true,
  });
  const { uri: shareUri } = await Filesystem.getUri({
    path: filename,
    directory: Directory.Cache,
  });

  await Share.share({
    title: rootSetName,
    text: `${rootSetName} -> ${fullPathLabel}`,
    url: shareUri,
    files: [shareUri],
    dialogTitle,
  });

  return {
    writtenFiles,
    patchedCount,
    rootName: rootSetName,
    fullPathLabel,
    folderUri,
  };
}

// =========================================================================
// SHARED ACTIVE SET SESSION & COPILOT PROGRAM/COMBI INDEXER + ZIP BUILDER
// =========================================================================

export interface IndexedCopilotSetItem {
  id: string;
  itemType: 'sound' | 'combi';
  name: string;
  bankLabel: string;
  locationLabel: string;
  sourcePath: string;
  sourceFileName: string;
  msb: number;
  lsb: number;
  pc: number;
  programNumber: number;
  linkedKmpPaths: string[];
  linkedPcmPaths: string[];
  linkedSamplesBytes: number;
  inspection: IndividualSoundInspectionResult;
  soundEntry: IndividualSoundEntry;
}

export interface SeparatedSetStyleEntry {
  id: string;
  bucket: 'style';
  targetChannel: 16;
  name: string;
  sourcePath: string;
  sourceFileName: string;
  msb: 0;
  lsb: number;
  pc: number;
}

export interface SeparatedSetSoundEntry {
  id: string;
  bucket: 'sound';
  name: string;
  sourcePath: string;
  sourceFileName: string;
  msb: number;
  lsb: number;
  pc: number;
  programNumber: number;
  isKeyboardSetOrPerf: boolean;
}

export interface IndexedSetCatalog {
  setName: string;
  totalFiles: number;
  totalBytes: number;
  isKronosStructure: boolean;
  sounds: IndexedCopilotSetItem[];
  combis: IndexedCopilotSetItem[];
  stylesCount: number;
  styleFileNames: string[];
  soundBankFiles: string[];
  performFiles: string[];
  kmpCount: number;
  pcmCount: number;
  kscCount: number;
  kmpOnlyCount: number;
  ksfCount: number;
  wavCount: number;
  sngCount: number;
  sampleNamesPreview: string[];
  /** Strict in-memory separation of Sounds (PCG/KST/PRF) vs Styles (STY) for Pa4X / Pa5X */
  separatedMemory: {
    sounds: SeparatedSetSoundEntry[];
    styles: SeparatedSetStyleEntry[];
  };
}

export interface CopilotSetExportResult {
  blob: Blob;
  filename: string;
  setName: string;
  itemName: string;
  itemType: 'sound' | 'combi';
  bankLabel: string;
  locationLabel: string;
  totalFiles: number;
  patchedCount: number;
  soundFilesCount: number;
  performFilesCount: number;
  kmpFilesCount: number;
  pcmFilesCount: number;
  sizeBytes: number;
}

let activeLoadedKorgSetSession: LoadedKorgSet | null = null;
let activeTargetKorgModelSession: KorgTargetModelId = 'pa600';
const activeSetSubscribers = new Set<(loaded: LoadedKorgSet | null) => void>();
const indexedSetCatalogCache = new WeakMap<LoadedKorgSet, IndexedSetCatalog>();

export function getActiveLoadedKorgSet(): LoadedKorgSet | null {
  return activeLoadedKorgSetSession;
}

export function setActiveLoadedKorgSet(loaded: LoadedKorgSet | null): void {
  activeLoadedKorgSetSession = loaded;
  if (loaded) {
    // Warm up the catalog immediately in WeakMap cache
    indexLoadedKorgSetCatalog(loaded);
  }
  activeSetSubscribers.forEach((listener) => {
    try {
      listener(loaded);
    } catch {}
  });
}

export function subscribeActiveKorgSet(
  listener: (loaded: LoadedKorgSet | null) => void
): () => void {
  activeSetSubscribers.add(listener);
  return () => {
    activeSetSubscribers.delete(listener);
  };
}

export function getActiveTargetKorgModel(): KorgTargetModelId {
  return activeTargetKorgModelSession;
}

export function setActiveTargetKorgModel(model: KorgTargetModelId): void {
  activeTargetKorgModelSession = model;
}

function resolveDependenciesForSingleEntry(
  loadedSet: LoadedKorgSet,
  targetEntry: KorgSetFileEntry
): { linkedKmpPaths: string[]; linkedPcmPaths: string[]; linkedSamplesBytes: number } {
  const { kmpFiles, pcmFiles } = resolveDependenciesFromSourceSet(loadedSet, [targetEntry]);
  const linkedKmpPaths = kmpFiles
    .filter((k) => k.relativePath !== targetEntry.relativePath)
    .map((k) => k.relativePath);
  const linkedPcmPaths = pcmFiles
    .filter((p) => p.relativePath !== targetEntry.relativePath)
    .map((p) => p.relativePath);

  if (
    (targetEntry.ext === 'KMP' || targetEntry.ext === 'KSF') &&
    !linkedKmpPaths.includes(targetEntry.relativePath)
  ) {
    // Self sample file doesn't duplicate itself unless referenced, keep only external links in linkedKmpPaths
  }

  let linkedSamplesBytes = targetEntry.sizeBytes;
  const sizeByPath = new Map(loadedSet.files.map((f) => [f.relativePath, f.sizeBytes]));
  const seen = new Set<string>([targetEntry.relativePath]);
  for (const p of [...linkedKmpPaths, ...linkedPcmPaths]) {
    if (seen.has(p)) continue;
    seen.add(p);
    linkedSamplesBytes += sizeByPath.get(p) ?? 0;
  }

  return { linkedKmpPaths, linkedPcmPaths, linkedSamplesBytes };
}

export function indexLoadedKorgSetCatalog(loadedSet: LoadedKorgSet): IndexedSetCatalog {
  const cached = indexedSetCatalogCache.get(loadedSet);
  if (cached) return cached;

  const sounds: IndexedCopilotSetItem[] = [];
  const combis: IndexedCopilotSetItem[] = [];
  const seenSoundKeys = new Set<string>();
  const seenCombiKeys = new Set<string>();

  const soundBankEntries = loadedSet.files.filter(
    (f) => f.folder === 'SOUND' || f.ext === 'PCG' || f.ext === 'PRG' || f.ext === 'SND'
  );
  const performEntries = loadedSet.files.filter(
    (f) => f.folder === 'PERFORM' || f.ext === 'PRF' || f.ext === 'KBD' || f.ext === 'KST' || f.ext === 'CMB'
  );
  const styleEntries = loadedSet.files.filter(
    (f) => f.folder === 'STYLE' || f.ext === 'STY'
  );
  const kmpOnlyEntries = loadedSet.files.filter((f) => f.ext === 'KMP');
  const ksfEntries = loadedSet.files.filter((f) => f.ext === 'KSF');
  const kscEntries = loadedSet.files.filter((f) => f.ext === 'KSC');
  const sngEntries = loadedSet.files.filter((f) => f.ext === 'SNG');
  const wavEntries = loadedSet.files.filter(
    (f) => f.ext === 'WAV' || f.ext === 'AIF' || f.ext === 'AIFF'
  );
  const kmpEntries = loadedSet.files.filter(
    (f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF'
  );
  const pcmEntries = loadedSet.files.filter(
    (f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV'
  );

  const isKronosStructure =
    /kronos|nautilus|oasys/i.test(loadedSet.setName) ||
    kscEntries.length > 0 ||
    ksfEntries.length > 0 ||
    sngEntries.length > 0 ||
    loadedSet.files.some(
      (f) =>
        f.header.detectedModelHint === 'Korg Kronos' ||
        f.header.detectedModelHint === 'Korg Nautilus'
    );

  // 1. Parse .PCG / SOUND banks (separating Programs vs Combis cleanly for Korg Kronos)
  for (const pcgEntry of soundBankEntries) {
    const inspection = inspectIndividualSoundsInBinaryFile(pcgEntry, loadedSet);
    if (inspection.sounds.length > 0) {
      for (const snd of inspection.sounds) {
        const isCombiSlot = snd.slotKind === 'combi';
        if (isCombiSlot) {
          const dedupeKey = `${pcgEntry.relativePath}::CMB::${snd.name.toLocaleUpperCase('en')}::${snd.programNumber}`;
          if (seenCombiKeys.has(dedupeKey)) continue;
          seenCombiKeys.add(dedupeKey);
          combis.push({
            id: `cmb::${snd.id}`,
            itemType: 'combi',
            name: snd.name,
            bankLabel: snd.bankLabel,
            locationLabel: snd.locationLabel,
            sourcePath: pcgEntry.relativePath,
            sourceFileName: pcgEntry.fileName,
            msb: snd.msb,
            lsb: snd.lsb,
            pc: snd.pc,
            programNumber: snd.programNumber,
            linkedKmpPaths: snd.linkedKmpPaths,
            linkedPcmPaths: snd.linkedPcmPaths,
            linkedSamplesBytes: snd.linkedSamplesBytes,
            inspection,
            soundEntry: snd,
          });
        } else {
          const dedupeKey = `${pcgEntry.relativePath}::${snd.name.toLocaleUpperCase('en')}::${snd.programNumber}`;
          if (seenSoundKeys.has(dedupeKey)) continue;
          seenSoundKeys.add(dedupeKey);
          sounds.push({
            id: `snd::${snd.id}`,
            itemType: 'sound',
            name: snd.name,
            bankLabel: snd.bankLabel,
            locationLabel: snd.locationLabel,
            sourcePath: pcgEntry.relativePath,
            sourceFileName: pcgEntry.fileName,
            msb: snd.msb,
            lsb: snd.lsb,
            pc: snd.pc,
            programNumber: snd.programNumber,
            linkedKmpPaths: snd.linkedKmpPaths,
            linkedPcmPaths: snd.linkedPcmPaths,
            linkedSamplesBytes: snd.linkedSamplesBytes,
            inspection,
            soundEntry: snd,
          });
        }
      }
    } else {
      const bankFallbackName = stripExt(pcgEntry.fileName) || pcgEntry.fileName;
      const deps = resolveDependenciesForSingleEntry(loadedSet, pcgEntry);
      const fallbackSound: IndividualSoundEntry = {
        id: `${pcgEntry.relativePath}::bank_0`,
        slotIndex: 0,
        programNumber: 1,
        pc: 0,
        msb: inspection.msb,
        lsb: inspection.lsb,
        bankLabel: inspection.bankLabel,
        locationLabel: `${inspection.bankLabel} · Full Bank`,
        name: bankFallbackName,
        slotKind: 'sound',
        byteOffset: 0,
        byteLength: pcgEntry.bytes.byteLength,
        nameByteOffset: 0,
        nameByteLength: 0,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
      };
      const bankInspection: IndividualSoundInspectionResult = {
        ...inspection,
        sounds: [fallbackSound],
      };
      sounds.push({
        id: `snd::${fallbackSound.id}`,
        itemType: 'sound',
        name: bankFallbackName,
        bankLabel: inspection.bankLabel,
        locationLabel: fallbackSound.locationLabel,
        sourcePath: pcgEntry.relativePath,
        sourceFileName: pcgEntry.fileName,
        msb: inspection.msb,
        lsb: inspection.lsb,
        pc: 0,
        programNumber: 1,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
        inspection: bankInspection,
        soundEntry: fallbackSound,
      });
    }
  }

  // 2. Parse PERFORM (.PRF / .KST / .CMB)
  for (const prfEntry of performEntries) {
    const inspection = inspectIndividualSoundsInBinaryFile(prfEntry, loadedSet);
    if (inspection.sounds.length > 0) {
      for (const snd of inspection.sounds) {
        const dedupeKey = `${prfEntry.relativePath}::${snd.name.toLocaleUpperCase('en')}::${snd.programNumber}`;
        if (seenCombiKeys.has(dedupeKey)) continue;
        seenCombiKeys.add(dedupeKey);
        const combiLabel =
          prfEntry.ext === 'KST' || prfEntry.ext === 'KBD' || snd.itemCategory === 'kbdset'
            ? 'KBD SET'
            : 'PERFORMANCE';
        combis.push({
          id: `cmb::${snd.id}`,
          itemType: 'combi',
          name: snd.name,
          bankLabel: `${combiLabel} · ${snd.bankLabel}`,
          locationLabel: snd.locationLabel,
          sourcePath: prfEntry.relativePath,
          sourceFileName: prfEntry.fileName,
          msb: snd.msb,
          lsb: snd.lsb,
          pc: snd.pc,
          programNumber: snd.programNumber,
          linkedKmpPaths: snd.linkedKmpPaths,
          linkedPcmPaths: snd.linkedPcmPaths,
          linkedSamplesBytes: snd.linkedSamplesBytes,
          inspection,
          soundEntry: snd,
        });
      }
    } else {
      const perfFallbackName = stripExt(prfEntry.fileName) || prfEntry.fileName;
      const deps = resolveDependenciesForSingleEntry(loadedSet, prfEntry);
      const fallbackCombi: IndividualSoundEntry = {
        id: `${prfEntry.relativePath}::perf_0`,
        slotIndex: 0,
        programNumber: 1,
        pc: 0,
        msb: inspection.msb,
        lsb: inspection.lsb,
        bankLabel: inspection.bankLabel,
        locationLabel: `${inspection.bankLabel} · Performance Bank`,
        name: perfFallbackName,
        slotKind: 'combi',
        byteOffset: 0,
        byteLength: prfEntry.bytes.byteLength,
        nameByteOffset: 0,
        nameByteLength: 0,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
      };
      const bankInspection: IndividualSoundInspectionResult = {
        ...inspection,
        sounds: [fallbackCombi],
      };
      combis.push({
        id: `cmb::${fallbackCombi.id}`,
        itemType: 'combi',
        name: perfFallbackName,
        bankLabel: inspection.bankLabel,
        locationLabel: fallbackCombi.locationLabel,
        sourcePath: prfEntry.relativePath,
        sourceFileName: prfEntry.fileName,
        msb: inspection.msb,
        lsb: inspection.lsb,
        pc: 0,
        programNumber: 1,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
        inspection: bankInspection,
        soundEntry: fallbackCombi,
      });
    }
  }

  // 3. Index Korg Kronos .KMP Multisample Instruments into `sounds`
  //    Each .KMP file represents a playable sampled instrument paired with its .KSF / .WAV / .PCM files.
  const existingSoundNamesUpper = new Set(sounds.map((s) => s.name.toLocaleUpperCase('en')));
  const sampleNamesPreview: string[] = [];
  const seenSamplePreview = new Set<string>();
  const addSamplePreview = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    const up = clean.toLocaleUpperCase('en');
    if (seenSamplePreview.has(up)) return;
    seenSamplePreview.add(up);
    sampleNamesPreview.push(clean);
  };

  for (const kmpEntry of kmpOnlyEntries) {
    // Low-RAM lazy path: if .KMP payload hasn't been read yet, index by filename/metadata ONLY
    const kmpIsLazy = isEntryLazyUnloaded(kmpEntry);
    const kmpInspect = kmpIsLazy
      ? {
          entry: kmpEntry,
          bankLabel: 'KRONOS MULTISMP (.KMP)',
          msb: 121,
          lsb: 64,
          sounds: [],
        }
      : inspectIndividualSoundsInBinaryFile(kmpEntry, loadedSet);
    const primaryName =
      kmpInspect.sounds[0]?.name || stripExt(kmpEntry.fileName) || kmpEntry.fileName;
    addSamplePreview(primaryName);
    kmpInspect.sounds.slice(1, 8).forEach((s) => addSamplePreview(s.name));

    const deps = kmpIsLazy
      ? { linkedKmpPaths: [], linkedPcmPaths: [], linkedSamplesBytes: kmpEntry.sizeBytes }
      : resolveDependenciesForSingleEntry(loadedSet, kmpEntry);
    const nameKey = primaryName.toLocaleUpperCase('en');
    // Always add KMP instruments when no PCG sounds exist OR when KMP brings distinct instrument voices
    if (soundBankEntries.length === 0 || !existingSoundNamesUpper.has(nameKey)) {
      const idx = sounds.length;
      const pc = idx % 128;
      const kmpSound: IndividualSoundEntry = {
        id: `${kmpEntry.relativePath}::kmp_0`,
        slotIndex: idx,
        programNumber: pc + 1,
        pc,
        msb: 121,
        lsb: 64,
        bankLabel: 'KRONOS MULTISMP (.KMP)',
        locationLabel: kmpIsLazy
          ? `${kmpEntry.fileName} (${formatFileSize(kmpEntry.sizeBytes)} · عند الطلب)`
          : `${kmpEntry.fileName} (${deps.linkedKmpPaths.length} KSF/KMP · ${deps.linkedPcmPaths.length} PCM/WAV)`,
        name: primaryName,
        slotKind: 'sound',
        byteOffset: 0,
        byteLength: kmpEntry.sizeBytes,
        nameByteOffset: 0,
        nameByteLength: 0,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
      };
      sounds.push({
        id: `kmp::${kmpEntry.relativePath}`,
        itemType: 'sound',
        name: primaryName,
        bankLabel: 'KRONOS MULTISMP (.KMP)',
        locationLabel: kmpSound.locationLabel,
        sourcePath: kmpEntry.relativePath,
        sourceFileName: kmpEntry.fileName,
        msb: 121,
        lsb: 64,
        pc,
        programNumber: pc + 1,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
        inspection: {
          entry: kmpEntry,
          bankLabel: 'KRONOS MULTISMP (.KMP)',
          msb: 121,
          lsb: 64,
          sounds: [kmpSound],
        },
        soundEntry: kmpSound,
      });
      existingSoundNamesUpper.add(nameKey);
    }
  }

  // 4. Index Korg Kronos .KSC Sample Collections & .SNG Song/Combi Banks
  for (const kscEntry of kscEntries) {
    const kscIsLazy = isEntryLazyUnloaded(kscEntry);
    const kscInspect = kscIsLazy
      ? {
          entry: kscEntry,
          bankLabel: 'KRONOS .KSC COLLECTION',
          msb: 121,
          lsb: 64,
          sounds: [],
        }
      : inspectIndividualSoundsInBinaryFile(kscEntry, loadedSet);
    const deps = kscIsLazy
      ? { linkedKmpPaths: [], linkedPcmPaths: [], linkedSamplesBytes: kscEntry.sizeBytes }
      : resolveDependenciesForSingleEntry(loadedSet, kscEntry);
    const colName = stripExt(kscEntry.fileName) || kscEntry.fileName;
    const idx = combis.length;
    const pc = idx % 128;
    const kscItem: IndividualSoundEntry = {
      id: `${kscEntry.relativePath}::ksc_0`,
      slotIndex: idx,
      programNumber: pc + 1,
      pc,
      msb: 121,
      lsb: 64,
      bankLabel: 'KRONOS .KSC COLLECTION',
      locationLabel: kscIsLazy
        ? `${kscEntry.fileName} (${formatFileSize(kscEntry.sizeBytes)} · عند الطلب)`
        : `${kscEntry.fileName} (${deps.linkedKmpPaths.length} KMP/KSF · ${deps.linkedPcmPaths.length} WAV/PCM)`,
      name: colName,
      slotKind: 'combi',
      byteOffset: 0,
      byteLength: kscEntry.bytes.byteLength,
      nameByteOffset: 0,
      nameByteLength: 0,
      linkedKmpPaths: deps.linkedKmpPaths,
      linkedPcmPaths: deps.linkedPcmPaths,
      linkedSamplesBytes: deps.linkedSamplesBytes,
    };
    const dedupeKey = `${kscEntry.relativePath}::${colName.toLocaleUpperCase('en')}`;
    if (!seenCombiKeys.has(dedupeKey)) {
      seenCombiKeys.add(dedupeKey);
      combis.push({
        id: `ksc::${kscEntry.relativePath}`,
        itemType: 'combi',
        name: colName,
        bankLabel: 'KRONOS .KSC COLLECTION',
        locationLabel: kscItem.locationLabel,
        sourcePath: kscEntry.relativePath,
        sourceFileName: kscEntry.fileName,
        msb: 121,
        lsb: 64,
        pc,
        programNumber: pc + 1,
        linkedKmpPaths: deps.linkedKmpPaths,
        linkedPcmPaths: deps.linkedPcmPaths,
        linkedSamplesBytes: deps.linkedSamplesBytes,
        inspection: {
          ...kscInspect,
          bankLabel: 'KRONOS .KSC COLLECTION',
          sounds: [kscItem],
        },
        soundEntry: kscItem,
      });
    }
    kscInspect.sounds.slice(0, 12).forEach((s) => addSamplePreview(s.name));
  }

  for (const sngEntry of sngEntries) {
    const sngIsLazy = isEntryLazyUnloaded(sngEntry);
    const sngInspect = sngIsLazy
      ? { entry: sngEntry, bankLabel: 'KRONOS .SNG', msb: 121, lsb: 64, sounds: [] }
      : inspectIndividualSoundsInBinaryFile(sngEntry, loadedSet);
    const deps = sngIsLazy
      ? { linkedKmpPaths: [], linkedPcmPaths: [], linkedSamplesBytes: sngEntry.sizeBytes }
      : resolveDependenciesForSingleEntry(loadedSet, sngEntry);
    if (sngInspect.sounds.length > 0 && combis.length === 0) {
      for (const snd of sngInspect.sounds.slice(0, 24)) {
        const dedupeKey = `${sngEntry.relativePath}::${snd.name.toLocaleUpperCase('en')}`;
        if (seenCombiKeys.has(dedupeKey)) continue;
        seenCombiKeys.add(dedupeKey);
        combis.push({
          id: `sng::${snd.id}`,
          itemType: 'combi',
          name: snd.name,
          bankLabel: 'KRONOS .SNG',
          locationLabel: snd.locationLabel,
          sourcePath: sngEntry.relativePath,
          sourceFileName: sngEntry.fileName,
          msb: snd.msb,
          lsb: snd.lsb,
          pc: snd.pc,
          programNumber: snd.programNumber,
          linkedKmpPaths: snd.linkedKmpPaths.length > 0 ? snd.linkedKmpPaths : deps.linkedKmpPaths,
          linkedPcmPaths: snd.linkedPcmPaths.length > 0 ? snd.linkedPcmPaths : deps.linkedPcmPaths,
          linkedSamplesBytes: snd.linkedSamplesBytes || deps.linkedSamplesBytes,
          inspection: sngInspect,
          soundEntry: snd,
        });
      }
    } else {
      const sngName = stripExt(sngEntry.fileName) || sngEntry.fileName;
      const dedupeKey = `${sngEntry.relativePath}::${sngName.toLocaleUpperCase('en')}`;
      if (!seenCombiKeys.has(dedupeKey)) {
        seenCombiKeys.add(dedupeKey);
        const sngSound: IndividualSoundEntry = {
          id: `${sngEntry.relativePath}::sng_0`,
          slotIndex: combis.length,
          programNumber: (combis.length % 128) + 1,
          pc: combis.length % 128,
          msb: 121,
          lsb: 64,
          bankLabel: 'KRONOS .SNG',
          locationLabel: sngIsLazy
            ? `${sngEntry.fileName} (${formatFileSize(sngEntry.sizeBytes)} · عند الطلب)`
            : `${sngEntry.fileName} (${sngInspect.sounds.length} tracks/items)`,
          name: sngName,
          slotKind: 'combi',
          byteOffset: 0,
          byteLength: sngEntry.sizeBytes,
          nameByteOffset: 0,
          nameByteLength: 0,
          linkedKmpPaths: deps.linkedKmpPaths,
          linkedPcmPaths: deps.linkedPcmPaths,
          linkedSamplesBytes: deps.linkedSamplesBytes,
        };
        combis.push({
          id: `sng::${sngEntry.relativePath}`,
          itemType: 'combi',
          name: sngName,
          bankLabel: 'KRONOS .SNG',
          locationLabel: sngSound.locationLabel,
          sourcePath: sngEntry.relativePath,
          sourceFileName: sngEntry.fileName,
          msb: 121,
          lsb: 64,
          pc: sngSound.pc,
          programNumber: sngSound.programNumber,
          linkedKmpPaths: deps.linkedKmpPaths,
          linkedPcmPaths: deps.linkedPcmPaths,
          linkedSamplesBytes: deps.linkedSamplesBytes,
          inspection: {
            ...sngInspect,
            bankLabel: 'KRONOS .SNG',
            sounds: [sngSound],
          },
          soundEntry: sngSound,
        });
      }
    }
  }

  // 5. Inspect .KSF & .WAV sample files by filename/metadata ONLY when lazy (zero RAM load!)
  for (const ksfEntry of ksfEntries.slice(0, 120)) {
    const ksfIsLazy = isEntryLazyUnloaded(ksfEntry);
    const ksfInspect = ksfIsLazy
      ? { entry: ksfEntry, bankLabel: 'KRONOS SAMPLE (.KSF)', msb: 121, lsb: 64, sounds: [] }
      : inspectIndividualSoundsInBinaryFile(ksfEntry, loadedSet);
    const label = ksfInspect.sounds[0]?.name || stripExt(ksfEntry.fileName);
    addSamplePreview(label);
    if (sounds.length === 0 || (soundBankEntries.length === 0 && kmpOnlyEntries.length === 0)) {
      const nameKey = label.toLocaleUpperCase('en');
      if (!existingSoundNamesUpper.has(nameKey)) {
        const deps = ksfIsLazy
          ? { linkedKmpPaths: [], linkedPcmPaths: [], linkedSamplesBytes: ksfEntry.sizeBytes }
          : resolveDependenciesForSingleEntry(loadedSet, ksfEntry);
        const idx = sounds.length;
        const pc = idx % 128;
        const smpSound: IndividualSoundEntry = {
          id: `${ksfEntry.relativePath}::ksf_0`,
          slotIndex: idx,
          programNumber: pc + 1,
          pc,
          msb: 121,
          lsb: 64,
          bankLabel: 'KRONOS SAMPLE (.KSF)',
          locationLabel: `${ksfEntry.fileName} (${formatFileSize(ksfEntry.sizeBytes)})`,
          name: label,
          slotKind: 'sound',
          byteOffset: 0,
          byteLength: ksfEntry.sizeBytes,
          nameByteOffset: 0,
          nameByteLength: 0,
          linkedKmpPaths: deps.linkedKmpPaths,
          linkedPcmPaths: deps.linkedPcmPaths,
          linkedSamplesBytes: deps.linkedSamplesBytes,
        };
        sounds.push({
          id: `ksf::${ksfEntry.relativePath}`,
          itemType: 'sound',
          name: label,
          bankLabel: 'KRONOS SAMPLE (.KSF)',
          locationLabel: smpSound.locationLabel,
          sourcePath: ksfEntry.relativePath,
          sourceFileName: ksfEntry.fileName,
          msb: 121,
          lsb: 64,
          pc,
          programNumber: pc + 1,
          linkedKmpPaths: deps.linkedKmpPaths,
          linkedPcmPaths: deps.linkedPcmPaths,
          linkedSamplesBytes: deps.linkedSamplesBytes,
          inspection: {
            entry: ksfEntry,
            bankLabel: 'KRONOS SAMPLE (.KSF)',
            msb: 121,
            lsb: 64,
            sounds: [smpSound],
          },
          soundEntry: smpSound,
        });
        existingSoundNamesUpper.add(nameKey);
      }
    }
  }

  for (const wavEntry of wavEntries.slice(0, 80)) {
    const label = stripExt(wavEntry.fileName);
    addSamplePreview(label);
    if (sounds.length === 0 || (soundBankEntries.length === 0 && kmpOnlyEntries.length === 0 && ksfEntries.length === 0)) {
      const nameKey = label.toLocaleUpperCase('en');
      if (!existingSoundNamesUpper.has(nameKey)) {
        const idx = sounds.length;
        const pc = idx % 128;
        const wavSound: IndividualSoundEntry = {
          id: `${wavEntry.relativePath}::wav_0`,
          slotIndex: idx,
          programNumber: pc + 1,
          pc,
          msb: 121,
          lsb: 64,
          bankLabel: 'AUDIO SAMPLE (.WAV)',
          locationLabel: `${wavEntry.fileName} (${formatFileSize(wavEntry.sizeBytes)})`,
          name: label,
          slotKind: 'sound',
          byteOffset: 0,
          byteLength: wavEntry.sizeBytes,
          nameByteOffset: 0,
          nameByteLength: 0,
          linkedKmpPaths: [],
          linkedPcmPaths: [],
          linkedSamplesBytes: wavEntry.sizeBytes,
        };
        sounds.push({
          id: `wav::${wavEntry.relativePath}`,
          itemType: 'sound',
          name: label,
          bankLabel: 'AUDIO SAMPLE (.WAV)',
          locationLabel: wavSound.locationLabel,
          sourcePath: wavEntry.relativePath,
          sourceFileName: wavEntry.fileName,
          msb: 121,
          lsb: 64,
          pc,
          programNumber: pc + 1,
          linkedKmpPaths: [],
          linkedPcmPaths: [],
          linkedSamplesBytes: wavEntry.sizeBytes,
          inspection: {
            entry: wavEntry,
            bankLabel: 'AUDIO SAMPLE (.WAV)',
            msb: 121,
            lsb: 64,
            sounds: [wavSound],
          },
          soundEntry: wavSound,
        });
        existingSoundNamesUpper.add(nameKey);
      }
    }
  }

  // Strict Pa4X / Pa5X Automatic In-Memory Separation:
  // - separatedSounds strictly holds Sound & Keyboard Set / Performance entries (never MSB=0 Style entries)
  // - separatedStyles strictly holds Style entries routed exclusively to Ch 16 Control (MSB=0)
  const separatedSounds: SeparatedSetSoundEntry[] = [
    ...sounds.map((s) => ({
      id: s.id,
      bucket: 'sound' as const,
      name: s.name,
      sourcePath: s.sourcePath,
      sourceFileName: s.sourceFileName,
      msb: s.msb === 0 ? 121 : s.msb,
      lsb: s.lsb,
      pc: s.pc,
      programNumber: s.programNumber,
      isKeyboardSetOrPerf: false,
    })),
    ...combis.map((c) => ({
      id: c.id,
      bucket: 'sound' as const,
      name: c.name,
      sourcePath: c.sourcePath,
      sourceFileName: c.sourceFileName,
      msb: 1,
      lsb: c.lsb,
      pc: c.pc,
      programNumber: c.programNumber,
      isKeyboardSetOrPerf: true,
    })),
  ];

  const effectiveCatalogModel = resolveSetEffectiveModelFamily(
    loadedSet,
    loadedSet.detectedModelId ?? null
  );
  const separatedStyles: SeparatedSetStyleEntry[] = styleEntries.map((st, idx) => {
    const loc = parseBankLocationFromPath(st, effectiveCatalogModel.modelId, (idx % 32) + 1);
    const addr = calculateKorgModelMidiAddress(
      effectiveCatalogModel.modelId,
      'style',
      loc.bankType,
      loc.bankIndex,
      loc.slotIndex
    );
    return {
      id: `sep_sty_${idx}_${st.id}`,
      bucket: 'style' as const,
      targetChannel: 16 as const,
      name: cleanExtractedKorgName(stripExt(st.fileName)).slice(0, 18) || st.fileName,
      sourcePath: st.relativePath,
      sourceFileName: st.fileName,
      msb: 0 as const,
      lsb: addr.lsb,
      pc: addr.pc,
    };
  });

  const catalog: IndexedSetCatalog = {
    setName: loadedSet.setName,
    totalFiles: loadedSet.files.length,
    totalBytes: loadedSet.totalBytes,
    isKronosStructure,
    sounds,
    combis,
    stylesCount: styleEntries.length,
    styleFileNames: styleEntries.map((s) => s.fileName),
    soundBankFiles: soundBankEntries.map((s) => s.fileName),
    performFiles: [
      ...performEntries.map((s) => s.fileName),
      ...kscEntries.map((s) => s.fileName),
      ...sngEntries.map((s) => s.fileName),
    ],
    kmpCount: kmpEntries.length,
    pcmCount: pcmEntries.length,
    kscCount: kscEntries.length,
    kmpOnlyCount: kmpOnlyEntries.length,
    ksfCount: ksfEntries.length,
    wavCount: wavEntries.length,
    sngCount: sngEntries.length,
    sampleNamesPreview: sampleNamesPreview.slice(0, 40),
    separatedMemory: {
      sounds: separatedSounds,
      styles: separatedStyles,
    },
  };

  indexedSetCatalogCache.set(loadedSet, catalog);
  return catalog;
}

function sanitizeExportSetFolderName(rawItemName: string, itemType: 'sound' | 'combi'): string {
  const cleaned = rawItemName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const prefix = cleaned || (itemType === 'combi' ? 'COMBI_EXPORT' : 'SOUND_EXPORT');
  return `${prefix.slice(0, 22)}.SET`;
}

/**
 * Uses the exact same Set Manager dependency & binary container engine
 * (`copyIndividualSoundsIntoTargetSet`, `copyItemsIntoTargetSet`, `buildTargetSetZipBlob`)
 * to export any individual Program/Sound, Combi/Performance, or Kronos Multisample/Collection as a valid `<NAME>.SET.zip`.
 */
export async function exportCopilotSetItemAsZip(
  item: IndexedCopilotSetItem,
  loadedSetInput?: LoadedKorgSet | null,
  targetModelInput?: KorgTargetModelId,
  onProgress?: (progress: SetLoadProgress) => void
): Promise<CopilotSetExportResult> {
  const loadedSet = loadedSetInput || getActiveLoadedKorgSet();
  if (!loadedSet) {
    throw new Error('لا يوجد ملف .SET مفتوح حالياً في مدير السيت أو المحادثة.');
  }

  const targetModel = targetModelInput || getActiveTargetKorgModel();
  const exportSetName = sanitizeExportSetFolderName(item.name, item.itemType);
  let target = createEmptyTargetSet(exportSetName);

  // 1. Copy the selected Program/Combi/KMP/KSC/SNG slot with on-demand dependency hydration
  //    (fetches ALL layers, oscillators, .KMP, and .KSF files verbatim without truncation).
  const copyRes = await copyIndividualSoundsIntoTargetSetAsync(
    target,
    loadedSet,
    item.inspection,
    [item.soundEntry.id],
    true,
    onProgress
  );
  target = copyRes.nextTarget;

  // 2. Ensure all explicitly resolved linkedKmpPaths / linkedPcmPaths on the item itself are included
  const directMissingPaths = [
    ...item.linkedKmpPaths,
    ...item.linkedPcmPaths,
  ].filter((p) => !target.files.some((f) => f.relativePath === p));
  if (directMissingPaths.length > 0) {
    const directRes = await copyItemsIntoTargetSetAsync(
      target,
      loadedSet,
      directMissingPaths,
      false,
      onProgress
    );
    target = directRes.nextTarget;
  }

  // 3. If exporting a Combi/Performance/.KSC/.SNG, also resolve & include linked SOUND/*.PCG banks + ALL KMP/KSF/WAV/PCM
  if (item.itemType === 'combi') {
    const soundBanks = loadedSet.files.filter((f) => f.folder === 'SOUND' || f.ext === 'PCG' || f.ext === 'KMP');
    const sourceEntryBytes = isEntryLazyUnloaded(item.inspection.entry)
      ? await loadEntryBytesOnDemand(item.inspection.entry)
      : item.inspection.entry.bytes;
    const sliceStart = Math.max(0, item.soundEntry.byteOffset);
    const sliceEnd = Math.min(
      sourceEntryBytes.length,
      Math.max(sliceStart + 64, item.soundEntry.byteOffset + item.soundEntry.byteLength)
    );
    const combiTokens = extractBinaryReferenceTokens(
      sourceEntryBytes.subarray(sliceStart, sliceEnd)
    );
    const nameTokens = new Set(
      item.name
        .toLocaleUpperCase('en')
        .split(/[^A-Z0-9_\-\u00C0-\u024F]+/)
        .filter((t) => t.length >= 3 && !IGNORED_NOISE_TOKENS.has(t))
    );

    const linkedPcgPaths: string[] = [];
    for (const pcg of soundBanks) {
      if (target.files.some((f) => f.relativePath === pcg.relativePath)) continue;
      const pcgBase = stripExt(pcg.fileName).toLocaleUpperCase('en');
      if (
        combiTokens.explicitRefsUpper.has(pcg.fileName.toLocaleUpperCase('en')) ||
        combiTokens.explicitRefsUpper.has(pcgBase) ||
        combiTokens.tokensUpper.has(pcgBase)
      ) {
        linkedPcgPaths.push(pcg.relativePath);
        continue;
      }
      if (pcg.ext === 'PCG' && !isEntryLazyUnloaded(pcg)) {
        const pcgInspect = inspectIndividualSoundsInBinaryFile(pcg, loadedSet);
        const hasReferencedSlot = pcgInspect.sounds.some((s) => {
          const sUpper = s.name.toLocaleUpperCase('en');
          if (combiTokens.tokensUpper.has(sUpper)) return true;
          for (const nt of nameTokens) {
            if (sUpper.includes(nt)) return true;
          }
          return false;
        });
        if (hasReferencedSlot) {
          linkedPcgPaths.push(pcg.relativePath);
        }
      }
    }

    if (linkedPcgPaths.length === 0 && soundBanks.length > 0) {
      const nonDk = soundBanks.filter((f) => !/DK|DRUM/i.test(f.fileName) && !target.files.some((tf) => tf.relativePath === f.relativePath));
      const fallbackBanks = nonDk.length > 0 ? nonDk.slice(0, 2) : soundBanks.slice(0, 2);
      fallbackBanks.forEach((b) => linkedPcgPaths.push(b.relativePath));
    }

    if (linkedPcgPaths.length > 0) {
      const depCopy = await copyItemsIntoTargetSetAsync(
        target,
        loadedSet,
        linkedPcgPaths,
        true,
        onProgress
      );
      target = depCopy.nextTarget;
    }
  } else {
    const hasSamplesAlready = target.files.some(
      (f) => f.folder === 'MULTISMP' || f.folder === 'PCM' || f.ext === 'KMP' || f.ext === 'KSF' || f.ext === 'PCM' || f.ext === 'WAV'
    );
    if (!hasSamplesAlready) {
      const bankDeps = await resolveAndLoadDependenciesAsync(
        loadedSet,
        [item.inspection.entry],
        new Map(),
        onProgress
      );
      const extraPaths = [
        ...bankDeps.kmpFiles.map((k) => k.relativePath),
        ...bankDeps.pcmFiles.map((p) => p.relativePath),
      ];
      if (extraPaths.length > 0) {
        const extraRes = copyItemsIntoTargetSet(
          target,
          loadedSet,
          extraPaths,
          false,
          bankDeps.hydratedBytesByPath
        );
        target = extraRes.nextTarget;
      }
    }
  }

  // 4. Ensure at least shared generic RAM PCM is kept if MULTISMP KMP files were included without PCM/WAV/KSF
  const hasKmp = target.files.some((f) => f.folder === 'MULTISMP' || f.ext === 'KMP');
  const hasAudioSample = target.files.some((f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'KSF' || f.ext === 'WAV');
  if (hasKmp && !hasAudioSample) {
    const genericPcm = loadedSet.files.filter(
      (f) =>
        (f.folder === 'PCM' || f.ext === 'PCM') &&
        /^(RAM|USERPCM|PCM\d*|SAMPLE\d*)$/i.test(stripExt(f.fileName))
    );
    if (genericPcm.length > 0) {
      const pcmRes = await copyItemsIntoTargetSetAsync(
        target,
        loadedSet,
        genericPcm.slice(0, 2).map((p) => p.relativePath),
        false,
        onProgress
      );
      target = pcmRes.nextTarget;
    }
  }

  const zipRes = await buildTargetSetZipBlob(target, targetModel);

  const soundFilesCount = target.files.filter((f) => f.folder === 'SOUND' || f.ext === 'PCG').length;
  const performFilesCount = target.files.filter(
    (f) => f.folder === 'PERFORM' || f.ext === 'PRF' || f.ext === 'KST' || f.ext === 'CMB' || f.ext === 'KSC' || f.ext === 'SNG'
  ).length;
  const kmpFilesCount = target.files.filter(
    (f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF'
  ).length;
  const pcmFilesCount = target.files.filter(
    (f) => f.folder === 'PCM' || f.ext === 'PCM' || f.ext === 'WAV' || f.ext === 'AIF' || f.ext === 'AIFF'
  ).length;

  return {
    blob: zipRes.blob,
    filename: zipRes.filename,
    setName: target.setName,
    itemName: item.name,
    itemType: item.itemType,
    bankLabel: item.bankLabel,
    locationLabel: item.locationLabel,
    totalFiles: zipRes.totalFiles,
    patchedCount: zipRes.patchedCount,
    soundFilesCount,
    performFilesCount,
    kmpFilesCount,
    pcmFilesCount,
    sizeBytes: zipRes.blob.size,
  };
}

export async function saveOrShareBlobCrossPlatform(
  blob: Blob,
  filename: string,
  dialogTitle: string = 'Save / Share KORG .SET.ZIP'
): Promise<{ nativeShared: boolean; uri?: string }> {
  if (isCapacitorNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    await Filesystem.writeFile({
      path: filename,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    const { uri } = await Filesystem.getUri({
      path: filename,
      directory: Directory.Cache,
    });
    await Share.share({
      title: filename,
      text: `${filename} (${formatFileSize(blob.size)})`,
      url: uri,
      files: [uri],
      dialogTitle,
    });
    return { nativeShared: true, uri };
  }

  triggerWebBlobDownload(blob, filename);
  return { nativeShared: false };
}

