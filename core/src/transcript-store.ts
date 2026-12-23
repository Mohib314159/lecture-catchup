/**
 * The local transcript library: its own IndexedDB database on the extension origin, written by the
 * service worker and read/deleted by the app pages. Never synced, backed up or uploaded.
 */
import type { TranscriptRecord } from './transcripts';

export const TRANSCRIPTS_DB = { name: 'catchup-transcripts', version: 1, store: 'transcripts' } as const;

export interface TranscriptStore {
  get(lessonId: string): Promise<TranscriptRecord | undefined>;
  put(record: TranscriptRecord): Promise<void>;
  all(): Promise<TranscriptRecord[]>;
  delete(lessonIds: string[]): Promise<void>;
  clear(): Promise<void>;
}

export function memoryTranscriptStore(): TranscriptStore & { data: Map<string, TranscriptRecord> } {
  const data = new Map<string, TranscriptRecord>();
  return {
    data,
    get: async (id) => data.get(id),
    put: async (r) => void data.set(r.lessonId, r),
    all: async () => [...data.values()],
    delete: async (ids) => ids.forEach((id) => data.delete(id)),
    clear: async () => data.clear(),
  };
}

export function idbTranscriptStore(factory: IDBFactory = indexedDB): TranscriptStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(TRANSCRIPTS_DB.name, TRANSCRIPTS_DB.version);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(TRANSCRIPTS_DB.store)) req.result.createObjectStore(TRANSCRIPTS_DB.store, { keyPath: 'lessonId' });
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          db = null;
        };
        resolve(req.result);
      };
      req.onerror = () => {
        db = null;
        reject(req.error ?? new Error('Could not open transcript storage.'));
      };
    }));
  async function run<T>(mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest | void): Promise<T> {
    const tx = (await open()).transaction(TRANSCRIPTS_DB.store, mode);
    const req = fn(tx.objectStore(TRANSCRIPTS_DB.store));
    return new Promise<T>((resolve, reject) => {
      tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Transcript storage failed (the disk may be full).'));
    });
  }
  return {
    get: (id) => run('readonly', (os) => os.get(id)),
    put: (r) => run('readwrite', (os) => void os.put(r)),
    all: () => run('readonly', (os) => os.getAll()),
    delete: (ids) => run('readwrite', (os) => ids.forEach((id) => os.delete(id))),
    clear: () => run('readwrite', (os) => void os.clear()),
  };
}
