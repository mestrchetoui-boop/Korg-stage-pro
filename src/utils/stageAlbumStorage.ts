export interface StageAlbumImage {
  id: string;
  dataUrl: string;
  createdAt: number;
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

export function compressAlbumImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Empty image data'));
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const maxW = 1024;
          const maxH = 768;
          let width = img.naturalWidth || img.width || 800;
          let height = img.naturalHeight || img.height || 600;

          if (width > maxW || height > maxH) {
            const ratio = Math.min(maxW / width, maxH / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.85);
          resolve(compressed && compressed.startsWith('data:image/') ? compressed : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}
