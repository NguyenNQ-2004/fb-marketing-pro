const DB_NAME = 'fb_post_pro_media_cache';
const STORE_NAME = 'media_blobs';
const MAX_CACHE_BYTES = 400 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

type CachedMediaRecord = {
  id: string;
  size: number;
  mime: string;
  bytes: ArrayBuffer;
  cachedAt: number;
  lastUsedAt: number;
};

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

export async function getCachedMediaBytes(
  id: string,
  expectedSize: number,
  expectedMime: string
): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    const record = await new Promise<CachedMediaRecord | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const val = getReq.result as CachedMediaRecord | undefined;
        if (val && val.bytes instanceof ArrayBuffer && Date.now() - val.cachedAt <= MAX_AGE_MS) {
          val.lastUsedAt = Date.now();
          try { store.put(val); } catch {}
          resolve(val);
        } else {
          if (val) {
            try { store.delete(id); } catch {}
          }
          resolve(undefined);
        }
      };
      getReq.onerror = () => reject(getReq.error);
    });
    if (!record) return null;
    if (record.size !== expectedSize || record.mime !== expectedMime || record.bytes.byteLength !== expectedSize) {
      return null;
    }
    return new Uint8Array(record.bytes);
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function putCachedMediaBytes(
  id: string,
  size: number,
  mime: string,
  bytes: Uint8Array
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (size <= 0 || size > MAX_SINGLE_FILE_BYTES || bytes.byteLength !== size) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    const now = Date.now();
    const bufferCopy = bytes.slice().buffer;
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const items = (allReq.result as CachedMediaRecord[]) ?? [];
        const expiredIds: string[] = [];
        const live: CachedMediaRecord[] = [];
        let total = 0;
        for (const item of items) {
          if (item.id === id) continue;
          if (now - item.cachedAt > MAX_AGE_MS) {
            expiredIds.push(item.id);
          } else {
            live.push(item);
            total += item.size;
          }
        }
        for (const oldId of expiredIds) store.delete(oldId);
        live.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
        while (total + size > MAX_CACHE_BYTES && live.length > 0) {
          const oldest = live.shift()!;
          total -= oldest.size;
          store.delete(oldest.id);
        }
        store.put({
          id,
          size,
          mime,
          bytes: bufferCopy,
          cachedAt: now,
          lastUsedAt: now,
        } satisfies CachedMediaRecord);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Cache is best-effort; publishing still succeeds without it.
  } finally {
    db?.close();
  }
}
