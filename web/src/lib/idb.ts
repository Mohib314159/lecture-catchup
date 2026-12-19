/**
 * IndexedDB storage for library files (extension origin). OWNER: library agent.
 *
 * Database LIBRARY_DB.name, version LIBRARY_DB.version, two object stores created on upgrade:
 *   'files'  key = SHA-256 hex of the bytes, value StoredFile { hash, blob, mimeType, size, storedAt, name? }
 *   'text'   extracted PDF text per file hash (search agent), in-line key 'hash' (same schema as state/search.ts).
 *
 * Everything goes through the small FileStore / KeyValueStore interfaces so logic can be tested with
 * memoryFileStore() (fake-indexeddb is not installed). Code never assumes a store's key style: it
 * checks `keyPath` at runtime, so a store created by another module with in-line keys still works.
 */
import { LIBRARY_DB } from '@core';

export interface StoredFile {
  hash: string;
  blob: Blob;
  mimeType: string;
  size: number;
  storedAt: string;
  name?: string;
}

export interface FileStore {
  get(hash: string): Promise<StoredFile | undefined>;
  has(hash: string): Promise<boolean>;
  put(file: StoredFile): Promise<void>;
  delete(hash: string): Promise<void>;
  keys(): Promise<string[]>;
  /** Count and total bytes of stored files (from each record's `size`). */
  usage(): Promise<{ count: number; bytes: number }>;
}

export interface KeyValueStore<T = unknown> {
  get(key: string): Promise<T | undefined>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/* ------------------------------------------------------------------ */
/* IndexedDB                                                           */
/* ------------------------------------------------------------------ */

let dbPromise: Promise<IDBDatabase> | null = null;

/** Open (and create/upgrade) the library database. Shared connection; reopens after a version change. */
export function openLibraryDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is not available in this browser.'));
      return;
    }
    const req = indexedDB.open(LIBRARY_DB.name, LIBRARY_DB.version);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LIBRARY_DB.files)) db.createObjectStore(LIBRARY_DB.files, { keyPath: 'hash' });
      if (!db.objectStoreNames.contains(LIBRARY_DB.text)) db.createObjectStore(LIBRARY_DB.text, { keyPath: 'hash' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Could not open offline storage.'));
    };
    req.onblocked = () => {
      /* another tab holds an older version open; onsuccess follows once it closes */
    };
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Offline storage request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Offline storage write was aborted (the disk may be full).'));
    tx.onerror = () => reject(tx.error ?? new Error('Offline storage write failed.'));
  });
}

async function store(name: string, mode: IDBTransactionMode): Promise<{ os: IDBObjectStore; tx: IDBTransaction }> {
  const db = await openLibraryDb();
  const tx = db.transaction(name, mode);
  return { os: tx.objectStore(name), tx };
}

function putValue(os: IDBObjectStore, key: string, value: unknown) {
  return os.keyPath ? os.put(value) : os.put(value, key);
}

export function idbFileStore(): FileStore {
  return {
    async get(hash) {
      const { os } = await store(LIBRARY_DB.files, 'readonly');
      return (await done(os.get(hash))) as StoredFile | undefined;
    },
    async has(hash) {
      const { os } = await store(LIBRARY_DB.files, 'readonly');
      return (await done(os.count(hash))) > 0;
    },
    async put(file) {
      const { os, tx } = await store(LIBRARY_DB.files, 'readwrite');
      putValue(os, file.hash, file);
      await txDone(tx);
    },
    async delete(hash) {
      const { os, tx } = await store(LIBRARY_DB.files, 'readwrite');
      os.delete(hash);
      await txDone(tx);
    },
    async keys() {
      const { os } = await store(LIBRARY_DB.files, 'readonly');
      return ((await done(os.getAllKeys())) as IDBValidKey[]).map(String);
    },
    async usage() {
      const { os } = await store(LIBRARY_DB.files, 'readonly');
      return new Promise((resolve, reject) => {
        let count = 0;
        let bytes = 0;
        const req = os.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return resolve({ count, bytes });
          const v = c.value as Partial<StoredFile>;
          count++;
          bytes += typeof v.size === 'number' ? v.size : v.blob?.size ?? 0;
          c.continue();
        };
        req.onerror = () => reject(req.error);
      });
    },
  };
}

/** Key/value access to the 'text' store (or any other store in the library DB). */
export function idbKeyValueStore<T = unknown>(name: string = LIBRARY_DB.text): KeyValueStore<T> {
  return {
    async get(key) {
      const { os } = await store(name, 'readonly');
      return (await done(os.get(key))) as T | undefined;
    },
    async put(key, value) {
      const { os, tx } = await store(name, 'readwrite');
      putValue(os, key, value);
      await txDone(tx);
    },
    async delete(key) {
      const { os, tx } = await store(name, 'readwrite');
      os.delete(key);
      await txDone(tx);
    },
    async keys() {
      const { os } = await store(name, 'readonly');
      return ((await done(os.getAllKeys())) as IDBValidKey[]).map(String);
    },
  };
}

/* ------------------------------------------------------------------ */
/* In-memory (tests, and a fallback when IndexedDB is unavailable)     */
/* ------------------------------------------------------------------ */

export function memoryFileStore(): FileStore & { data: Map<string, StoredFile> } {
  const data = new Map<string, StoredFile>();
  return {
    data,
    async get(hash) {
      return data.get(hash);
    },
    async has(hash) {
      return data.has(hash);
    },
    async put(file) {
      data.set(file.hash, file);
    },
    async delete(hash) {
      data.delete(hash);
    },
    async keys() {
      return [...data.keys()];
    },
    async usage() {
      let bytes = 0;
      for (const f of data.values()) bytes += f.size;
      return { count: data.size, bytes };
    },
  };
}

export function memoryKeyValueStore<T = unknown>(): KeyValueStore<T> & { data: Map<string, T> } {
  const data = new Map<string, T>();
  return {
    data,
    async get(key) {
      return data.get(key);
    },
    async put(key, value) {
      data.set(key, value);
    },
    async delete(key) {
      data.delete(key);
    },
    async keys() {
      return [...data.keys()];
    },
  };
}

/* ------------------------------------------------------------------ */
/* Bytes helpers                                                       */
/* ------------------------------------------------------------------ */

/** Blob -> bytes (works where Blob.arrayBuffer is missing, e.g. jsdom). */
export async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error ?? new Error('Could not read the file.'));
    r.readAsArrayBuffer(blob);
  });
}

/** SHA-256 of the bytes as lowercase hex (Web Crypto). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Ask the browser not to evict offline files under storage pressure (best effort, no prompt in extensions). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
