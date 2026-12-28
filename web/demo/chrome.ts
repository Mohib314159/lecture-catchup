/**
 * Stand-in for the few extension APIs the player content scripts and the website bridge use.
 * Storage is this origin's localStorage, so both demo pages share it. Nothing here talks to the network.
 */
type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Listener = (changes: Changes, area: string) => void;
type Keys = string | string[] | null | undefined;

const listeners = new Set<Listener>();
const parse = (raw: string | null): unknown => {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

function area(prefix: string, name: string) {
  const emit = (changes: Changes) => listeners.forEach((l) => l(changes, name));
  return {
    get(keys?: Keys, callback?: (got: Record<string, any>) => void): Promise<Record<string, any>> {
      const all = keys == null ? Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!) : ([] as string[]).concat(keys);
      const got: Record<string, any> = {};
      for (const k of all) {
        const v = parse(localStorage.getItem(prefix + k));
        if (v !== undefined) got[k] = v;
      }
      callback?.(got);
      return Promise.resolve(got);
    },
    /** Writes at once, so a write made while the page is closing is not lost. */
    set(items: Record<string, unknown>): Promise<void> {
      const changes: Changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: parse(localStorage.getItem(prefix + k)), newValue: v };
        localStorage.setItem(prefix + k, JSON.stringify(v));
      }
      queueMicrotask(() => emit(changes));
      return Promise.resolve();
    },
  };
}

export const storage = {
  local: area('', 'local'),
  sync: area('lcdemo:sync:', 'sync'),
  onChanged: {
    addListener: (l: Listener) => void listeners.add(l),
    removeListener: (l: Listener) => void listeners.delete(l),
  },
};

// Writes from the other demo page or tab.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key.startsWith('lcdemo:')) return;
    listeners.forEach((l) => l({ [e.key!]: { oldValue: parse(e.oldValue), newValue: parse(e.newValue) } }, 'local'));
  });
}

const ID = 'catch-up-demo';
type Receiver = (msg: unknown, sender: { id: string }, reply: () => void) => unknown;
const receivers: Receiver[] = [];
/** A message from the service worker to the player scripts. */
export const tellPlayer = (msg: unknown) => receivers.forEach((l) => l(msg, { id: ID }, () => undefined));

/** Installs window.chrome for the player scripts. `answer` plays the service worker. */
export function installChrome(answer: (msg: any) => unknown): void {
  const runtime = {
    id: ID,
    lastError: undefined,
    sendMessage(msg: unknown, callback?: (reply: unknown) => void): Promise<unknown> {
      const reply = Promise.resolve().then(() => answer(msg));
      if (callback) void reply.then(callback);
      return reply;
    },
    // The speed control adds a script tag for its page-world half; here that half is already bundled.
    getURL: () => 'data:text/javascript,',
    onMessage: { addListener: (l: Receiver) => void receivers.push(l), removeListener: () => undefined },
  };
  Object.defineProperty(window, 'chrome', { configurable: true, value: { runtime, storage } });
}
