/**
 * Low-RAM Streaming ZIP Reader (On-Demand Entry Extraction)
 *
 * Uses `File.slice()` to read ONLY the ZIP Central Directory metadata without
 * loading or decompressing the archive into RAM. Individual entries (e.g. .PCG,
 * .KMP, .KSF) are sliced directly from the File blob and decompressed on demand
 * via native `DecompressionStream('deflate-raw')`.
 *
 * Preserves 100% of original file paths, filenames, sample numbers, indexes,
 * and binary bytes verbatim.
 */

export interface LazyZipEntryMeta {
  relativePath: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number; // 0 = STORE, 8 = DEFLATE
  localHeaderOffset: number;
  isDir: boolean;
  isEncrypted: boolean;
  readBytes: () => Promise<Uint8Array>;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const MAX_EOCD_SCAN = 65557; // 22 bytes EOCD + 65535 bytes max comment

function decodeEntryName(bytes: Uint8Array, isUtf8: boolean): string {
  try {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder(isUtf8 ? 'utf-8' : 'latin1', { fatal: false }).decode(bytes);
    }
  } catch {}
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function isStreamingDeflateSupported(): boolean {
  return typeof DecompressionStream === 'function' && typeof Response === 'function';
}

async function readZipEntryFromFile(
  file: File,
  meta: Omit<LazyZipEntryMeta, 'readBytes'>
): Promise<Uint8Array> {
  if (meta.isEncrypted) {
    throw new Error(`الملف مشفّر بكلمة مرور ولا يمكن قراءته: ${meta.relativePath}`);
  }

  if (meta.uncompressedSize === 0 && meta.compressedSize === 0) {
    return new Uint8Array(0);
  }

  const lfhEnd = Math.min(file.size, meta.localHeaderOffset + 30);
  if (lfhEnd - meta.localHeaderOffset < 30) {
    throw new Error(`ترويسة الملف تالفة داخل الأرشيف: ${meta.relativePath}`);
  }

  const lfhBuf = await file.slice(meta.localHeaderOffset, lfhEnd).arrayBuffer();
  const lfhView = new DataView(lfhBuf);
  const sig = lfhView.getUint32(0, true);
  if (sig !== LFH_SIG) {
    throw new Error(`بنية ZIP غير صالحة عند الملف: ${meta.relativePath}`);
  }

  const fnameLen = lfhView.getUint16(26, true);
  const extraLen = lfhView.getUint16(28, true);
  const dataStart = meta.localHeaderOffset + 30 + fnameLen + extraLen;
  const dataEnd = dataStart + meta.compressedSize;

  if (dataEnd > file.size || dataStart < 0) {
    throw new Error(`بيانات الملف مقطوعة أو تالفة داخل الأرشيف: ${meta.relativePath}`);
  }

  const compressedSlice = file.slice(dataStart, dataEnd);

  if (meta.compressionMethod === 0) {
    const ab = await compressedSlice.arrayBuffer();
    return new Uint8Array(ab);
  }

  if (meta.compressionMethod === 8) {
    if (!isStreamingDeflateSupported()) {
      throw new Error(`المتصفح لا يدعم فك ضغط DEFLATE المتدفق للملف: ${meta.relativePath}`);
    }
    try {
      const ds = new DecompressionStream('deflate-raw');
      const stream = compressedSlice.stream().pipeThrough(ds);
      const ab = await new Response(stream).arrayBuffer();
      return new Uint8Array(ab);
    } catch {
      throw new Error(`ملف مضغوط تالف داخل الأرشيف: ${meta.relativePath}`);
    }
  }

  throw new Error(
    `طريقة ضغط غير مدعومة (${meta.compressionMethod}) في الملف: ${meta.relativePath}`
  );
}

/**
 * Attempts to index a ZIP archive purely from its Central Directory using File.slice().
 * Returns `null` if the archive uses ZIP64 or an unsupported feature so caller can
 * gracefully fall back to JSZip.
 */
export async function indexZipCentralDirectory(file: File): Promise<LazyZipEntryMeta[] | null> {
  if (!file || file.size < 22) return null;
  if (!isStreamingDeflateSupported()) return null;

  try {
    const tailLen = Math.min(file.size, MAX_EOCD_SCAN);
    const tailStart = file.size - tailLen;
    const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
    const tailView = new DataView(tailBuf);

    let eocdOffset = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailView.getUint32(i, true) === EOCD_SIG) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen <= tailLen) {
          eocdOffset = i;
          break;
        }
      }
    }

    if (eocdOffset < 0) return null;

    const totalEntries = tailView.getUint16(eocdOffset + 10, true);
    const cdSize = tailView.getUint32(eocdOffset + 12, true);
    const cdOffset = tailView.getUint32(eocdOffset + 16, true);

    // ZIP64 marker -> fall back to JSZip
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      return null;
    }
    if (cdOffset + cdSize > file.size || cdSize === 0) {
      return null;
    }

    const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
    const cdBytes = new Uint8Array(cdBuf);
    const cdView = new DataView(cdBuf);

    const entries: LazyZipEntryMeta[] = [];
    let pos = 0;

    for (let idx = 0; idx < totalEntries && pos + 46 <= cdBytes.length; idx++) {
      if (cdView.getUint32(pos, true) !== CD_SIG) {
        return null;
      }

      const flags = cdView.getUint16(pos + 8, true);
      const compressionMethod = cdView.getUint16(pos + 10, true);
      const compressedSize = cdView.getUint32(pos + 20, true);
      const uncompressedSize = cdView.getUint32(pos + 24, true);
      const fnameLen = cdView.getUint16(pos + 28, true);
      const extraLen = cdView.getUint16(pos + 30, true);
      const commentLen = cdView.getUint16(pos + 32, true);
      const localHeaderOffset = cdView.getUint32(pos + 42, true);

      // ZIP64 entry sizes/offsets -> fall back to JSZip
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff
      ) {
        return null;
      }

      // Unsupported compression method (allow only STORE=0, DEFLATE=8)
      if (compressionMethod !== 0 && compressionMethod !== 8) {
        return null;
      }

      const fnameStart = pos + 46;
      const fnameEnd = fnameStart + fnameLen;
      if (fnameEnd > cdBytes.length) return null;

      const isUtf8 = (flags & 0x0800) !== 0;
      const isEncrypted = (flags & 0x0001) !== 0;
      const relativePath = decodeEntryName(cdBytes.subarray(fnameStart, fnameEnd), isUtf8);
      const isDir = relativePath.endsWith('/') || relativePath.endsWith('\\');

      const baseMeta: Omit<LazyZipEntryMeta, 'readBytes'> = {
        relativePath,
        compressedSize,
        uncompressedSize,
        compressionMethod,
        localHeaderOffset,
        isDir,
        isEncrypted,
      };

      entries.push({
        ...baseMeta,
        readBytes: () => readZipEntryFromFile(file, baseMeta),
      });

      pos = fnameEnd + extraLen + commentLen;
    }

    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}
