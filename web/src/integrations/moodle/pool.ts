/** Concurrency, pacing and retry helpers for polite background fetching. */

export class AbortedError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortedError';
  }
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new AbortedError();
}

/** setTimeout as a promise that rejects with AbortedError when the signal fires. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortedError());
    if (ms <= 0) return resolve();
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new AbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Map over items with at most `limit` running at once, in order of the input. A failing item rejects
 * the whole map only if `fn` throws; callers catch per item when one failure should not stop the rest.
 */
export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      throwIfAborted(signal);
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export interface RetryOptions {
  retries: number;
  /** First delay; later delays grow x3 (e.g. 600 ms, 1.8 s, 5.4 s) with +-20% jitter. */
  baseMs: number;
  shouldRetry: (err: unknown, attempt: number) => boolean;
  signal?: AbortSignal;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, o: RetryOptions): Promise<T> {
  const nap = o.sleepFn ?? sleep;
  const rnd = o.random ?? Math.random;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(o.signal);
    try {
      return await fn(attempt);
    } catch (e) {
      if (attempt >= o.retries || !o.shouldRetry(e, attempt)) throw e;
      const delay = o.baseMs * 3 ** attempt * (0.8 + rnd() * 0.4);
      await nap(Math.round(delay), o.signal);
    }
  }
}

/**
 * Run `fn` with an AbortSignal that fires when `signal` aborts OR when `touch()` has not been called for
 * `idleMs` (a hung download). `fn` must call `touch()` whenever it makes progress. Rejects with
 * `onTimeout()` when the idle timer fired; other errors pass through.
 */
export async function withIdleTimeout<T>(
  idleMs: number,
  signal: AbortSignal | undefined,
  fn: (signal: AbortSignal, touch: () => void) => Promise<T>,
  onTimeout: () => Error,
): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, idleMs);
  };
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  if (ctrl.signal.aborted) throw new AbortedError();
  arm();
  try {
    // Race so a fetch that ignores the signal cannot stall the caller.
    return await Promise.race([
      fn(ctrl.signal, arm),
      new Promise<never>((_, reject) => ctrl.signal.addEventListener('abort', () => reject(timedOut ? onTimeout() : new AbortedError()), { once: true })),
    ]);
  } catch (e) {
    if (timedOut) throw onTimeout();
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
