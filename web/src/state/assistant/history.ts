/**
 * Local conversation history: one thread per context (question, sheet, general), kept in its own
 * IndexedDB database ('lc-assistant', store 'threads'), never in lc:state and never synced. Bounded:
 * at most MAX_THREADS threads (least recently used dropped), MAX_MESSAGES per thread and MAX_TEXT
 * characters per stored text.
 */
import { useSyncExternalStore } from 'react';
import type { ChatMessage, Thread, ThreadKey } from './types';

export const MAX_THREADS = 120;
export const MAX_MESSAGES = 120;
export const MAX_TEXT = 20_000;

export interface ThreadStore {
  all(): Promise<Thread[]>;
  /** Write a thread merged with what is stored (another window may have added to it). Returns what was stored. */
  put(t: Thread): Promise<Thread>;
  delete(key: ThreadKey): Promise<void>;
  clear(): Promise<void>;
}

/* ------------------------------- IndexedDB ------------------------------- */

const DB_NAME = 'lc-assistant';
const STORE = 'threads';
let dbp: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbp = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbp = null;
      reject(req.error ?? new Error('Could not open the assistant history.'));
    };
  });
  return dbp;
}

async function tx<T>(mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export function idbThreadStore(): ThreadStore {
  return {
    async all() {
      return ((await tx('readonly', (os) => os.getAll())) as Thread[] | undefined) ?? [];
    },
    async put(t) {
      // Read and write in one transaction, so two windows cannot interleave.
      let out = t;
      await tx('readwrite', (os) => {
        const got = os.get(t.key);
        got.onsuccess = () => {
          out = mergeThreads(got.result as Thread | undefined, t);
          os.put(out);
        };
      });
      return out;
    },
    async delete(key) {
      await tx('readwrite', (os) => os.delete(key));
    },
    async clear() {
      await tx('readwrite', (os) => os.clear());
    },
  };
}

export function memoryThreadStore(): ThreadStore & { data: Map<ThreadKey, Thread> } {
  const data = new Map<ThreadKey, Thread>();
  return {
    data,
    async all() {
      return [...data.values()].map((t) => structuredClone(t));
    },
    async put(t) {
      const out = structuredClone(mergeThreads(data.get(t.key), t));
      data.set(t.key, out);
      return structuredClone(out);
    },
    async delete(key) {
      data.delete(key);
    },
    async clear() {
      data.clear();
    },
  };
}

/* ------------------------------- pure bounds ------------------------------- */

const cap = (s: string | undefined) => (s && s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)} [...]` : s);

/** A message as stored: long texts clipped. */
export function boundMessage(m: ChatMessage): ChatMessage {
  const out = { ...m, text: cap(m.text) ?? '' };
  if (m.prompt !== undefined) out.prompt = cap(m.prompt);
  return out;
}

/** Keep the newest MAX_MESSAGES messages. */
export function boundThread(t: Thread): Thread {
  const msgs = t.messages.length > MAX_MESSAGES ? t.messages.slice(-MAX_MESSAGES) : t.messages;
  return { ...t, messages: msgs.map(boundMessage) };
}

/**
 * Two copies of a thread: the union of their messages by id, in time order. `mine` wins a clash, except
 * that a finished message is never replaced by a still-streaming copy. A "new chat" reset is newer than
 * any conversation URL from before it.
 */
export function mergeThreads(stored: Thread | undefined, mine: Thread): Thread {
  if (!stored || !Array.isArray(stored.messages)) return mine;
  const byId = new Map(stored.messages.map((m) => [m.id, m]));
  for (const m of mine.messages) {
    const old = byId.get(m.id);
    byId.set(m.id, old && m.status === 'streaming' && old.status !== 'streaming' ? old : { ...old, ...m });
  }
  const messages = [...byId.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const a = mine.chatResetAt ?? '';
  const b = stored.chatResetAt ?? '';
  return boundThread({
    ...stored,
    ...mine,
    messages,
    lastMode: mine.lastMode ?? stored.lastMode,
    chatUrl: a > b ? mine.chatUrl : b > a ? stored.chatUrl : (mine.chatUrl ?? stored.chatUrl),
    chatResetAt: (a > b ? a : b) || undefined,
  });
}

/** Keys of the threads to drop so at most `max` remain (least recently updated first; `keep` is never dropped). */
export function threadsToPrune(threads: readonly Thread[], max = MAX_THREADS, keep?: ThreadKey): ThreadKey[] {
  if (threads.length <= max) return [];
  const sorted = [...threads].sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0));
  const drop: ThreadKey[] = [];
  for (const t of sorted) {
    if (threads.length - drop.length <= max) break;
    if (t.key !== keep) drop.push(t.key);
  }
  return drop;
}

/* ------------------------------- live cache ------------------------------- */

let store: ThreadStore = idbThreadStore();
let threads = new Map<ThreadKey, Thread>();
let loaded: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

/** Load every thread once (lazily, when the panel first opens). Falls back to memory when IndexedDB fails. */
export function loadHistory(): Promise<void> {
  if (loaded) return loaded;
  loaded = store
    .all()
    .catch(() => {
      store = memoryThreadStore();
      return [] as Thread[];
    })
    .then((list) => {
      for (const t of list) if (t && typeof t.key === 'string' && Array.isArray(t.messages)) threads.set(t.key, t);
      emit();
    });
  return loaded;
}

export function getThread(key: ThreadKey): Thread | undefined {
  return threads.get(key);
}

export function listThreads(): Thread[] {
  return [...threads.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

async function persist(t: Thread): Promise<void> {
  try {
    const saved = await store.put(t);
    // Show what the other window added, keeping anything changed here since the write began.
    const now = threads.get(t.key);
    if (now) {
      const merged = mergeThreads(saved, now);
      if (merged.messages.length !== now.messages.length || merged.chatUrl !== now.chatUrl) {
        threads.set(t.key, merged);
        emit();
      }
    }
    const drop = threadsToPrune([...threads.values()], MAX_THREADS, t.key);
    for (const k of drop) {
      threads.delete(k);
      await store.delete(k);
    }
    if (drop.length) emit();
  } catch {
    /* quota: keep in memory for this session */
  }
}

/** Create or change a thread. `fn` receives the current thread (or a fresh one from `init`). */
export function updateThread(key: ThreadKey, init: () => Omit<Thread, 'messages' | 'updatedAt'>, fn: (t: Thread) => Thread): Thread {
  const cur = threads.get(key) ?? { ...init(), key, messages: [], updatedAt: new Date().toISOString() };
  const next = boundThread({ ...fn(cur), key, updatedAt: new Date().toISOString() });
  threads.set(key, next);
  emit();
  void persist(next);
  return next;
}

/** Change one message in place (streaming deltas, status). Persisted, but not re-sorted. */
export function patchMessage(key: ThreadKey, id: string, patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>), { save = true } = {}): void {
  const t = threads.get(key);
  if (!t) return;
  const messages = t.messages.map((m) => (m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m));
  const next = { ...t, messages };
  threads.set(key, next);
  emit();
  if (save) void persist(boundThread(next));
}

export async function deleteThread(key: ThreadKey): Promise<void> {
  threads.delete(key);
  emit();
  await store.delete(key).catch(() => undefined);
}

export async function clearHistory(): Promise<void> {
  threads = new Map();
  emit();
  await store.clear().catch(() => undefined);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useThread(key: ThreadKey | undefined): Thread | undefined {
  return useSyncExternalStore(subscribe, () => (key ? threads.get(key) : undefined), () => undefined);
}

export function useThreadList(): Thread[] {
  // version changes on every emit; listThreads() builds a new array, so memoise per version.
  return useSyncExternalStore(subscribe, cachedList, cachedList);
}

let listCache: { v: number; list: Thread[] } = { v: -1, list: [] };
function cachedList(): Thread[] {
  if (listCache.v !== version) listCache = { v: version, list: listThreads() };
  return listCache.list;
}

/** Tests: swap the backing store and forget the cache. */
export function _setThreadStore(s: ThreadStore): void {
  store = s;
  threads = new Map();
  loaded = null;
  listCache = { v: -1, list: [] };
  emit();
}
