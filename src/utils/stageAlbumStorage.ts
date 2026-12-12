import heic2any from 'heic2any';

export interface StageAlbumImage {
  id: string;
  dataUrl: string;
  createdAt: number;
}

export interface PreparedCropImage {
  dataUrl: string;
  width: number;
  height: number;
}

const DB_NAME = 'korg_stage_album_db';
const DB_VERSION = 1;
const STORE_NAME = 'album';
const RECORD_KEY = 'stage_photos_v1';
const FALLBACK_LS_KEY = 'korg_stage_album_fallback_v1';

function openAlbumDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function loadStageAlbumImages(): Promise<StageAlbumImage[]> {
  try {
    const db = await openAlbumDb();
    const result = await new Promise<StageAlbumImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(RECORD_KEY);
      getReq.onsuccess = () => {
        const val = getReq.result;
        if (Array.isArray(val)) {
          resolve(
            val.filter(
              (item): item is StageAlbumImage =>
                Boolean(item && typeof item.id === 'string' && typeof item.dataUrl === 'string')
            )
          );
        } else {
          resolve([]);
        }
      };
      getReq.onerror = () => reject(getReq.error);
    });
    db.close();
    if (result.length > 0) return result;
  } catch {
    // Fall back to localStorage below
  }

  try {
    const raw = localStorage.getItem(FALLBACK_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is StageAlbumImage =>
          Boolean(item && typeof item.id === 'string' && typeof item.dataUrl === 'string')
      );
    }
  } catch {}
  return [];
}

export async function saveStageAlbumImages(images: StageAlbumImage[]): Promise<void> {
  try {
    const db = await openAlbumDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(images, RECORD_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
    db.close();
    return;
  } catch {
    // Fall back to localStorage if IndexedDB is blocked
  }

  try {
    localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(images));
  } catch {}
}

type DecodedDrawable =
  | { kind: 'bitmap'; source: ImageBitmap; width: number; height: number }
  | { kind: 'image'; source: HTMLImageElement; width: number; height: number };

function loadBlobViaHtmlImage(blob: Blob): Promise<DecodedDrawable> {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;
      if (width > 0 && height > 0) {
        resolve({ kind: 'image', source: img, width, height });
      } else {
        reject(new Error('Decoded image has zero dimensions'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('HTMLImageElement failed to decode blob'));
    };
    img.src = objUrl;
  });
}

async function decodeBlobToDrawable(blob: Blob): Promise<DecodedDrawable> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { kind: 'bitmap', source: bitmap, width: bitmap.width, height: bitmap.height };
      }
      bitmap.close();
    } catch {
      // Fall through to HTMLImageElement
    }
  }
  return loadBlobViaHtmlImage(blob);
}

function isLikelyHeicBlob(file: File): boolean {
  return (
    /image\/(heic|heif|heic-sequence|heif-sequence)/i.test(file.type) ||
    /\.(heic|heif)$/i.test(file.name)
  );
}

/**
 * Decodes any photo (JPEG, PNG, WEBP, HEIC/HEIF, or high-resolution phone photo)
 * and renders it via HTML5 Canvas into a compressed JPEG (quality 0.85, max 1280px)
 * before previewing in the Cropper modal and saving to the album.
 */
export async function prepareAlbumImageForCrop(
  file: File,
  maxDim: number = 1280,
  quality: number = 0.85
): Promise<PreparedCropImage> {
  let decoded: DecodedDrawable;

  try {
    decoded = await decodeBlobToDrawable(file);
  } catch (nativeErr) {
    // Convert HEIC/HEIF (or unrecognized HEIC-encoded container) to JPEG first
    if (isLikelyHeicBlob(file) || !file.type || file.type === 'application/octet-stream') {
      const converted = await heic2any({
        blob: file,
        toType: 'image/jpeg',
        quality: 0.9,
      });
      const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
      if (!(jpegBlob instanceof Blob)) {
        throw nativeErr;
      }
      decoded = await decodeBlobToDrawable(jpegBlob);
    } else {
      throw nativeErr;
    }
  }

  try {
    let width = decoded.width;
    let height = decoded.height;

    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D canvas context unavailable');
    }

    ctx.fillStyle = '#050507';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw new Error('Failed to encode JPEG image');
    }

    return { dataUrl, width, height };
  } finally {
    if (decoded.kind === 'bitmap') {
      decoded.source.close();
    }
  }
}

export async function compressAlbumImageFile(file: File): Promise<string> {
  const prepared = await prepareAlbumImageForCrop(file, 1280, 0.85);
  return prepared.dataUrl;
}

