/** Jobs on the windows run one at a time. One that never finishes must not stop the rest. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOB_LIMIT_MS, openManaged, withRegistry } from '../src/background/workspace';

const never = new Promise<never>(() => undefined);
let session: Record<string, unknown>;
let created: string[];
let hang = false;

beforeEach(() => {
  vi.useFakeTimers();
  session = {};
  created = [];
  hang = false;
  const area = (box: Record<string, unknown>) => ({
    get: async (k: string) => ({ [k]: box[k] }),
    set: async (v: Record<string, unknown>) => void Object.assign(box, structuredClone(v)),
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'me', getURL: (p: string) => `chrome-extension://me/${p}` },
    storage: { session: area(session), local: area({}) },
    windows: {
      getAll: async () => [],
      create: async (o: { url: string }) => {
        if (hang) return never;
        created.push(o.url);
        return { id: created.length, tabs: [{ id: 100 + created.length }] };
      },
    },
    tabs: { create: async () => ({ id: 1 }) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const url = (n: number) => `https://moodle.warwick.ac.uk/mod/page/view.php?id=${n}`;

describe('the queue of window jobs', () => {
  it('goes on after a browser call that never answers', async () => {
    hang = true;
    void openManaged('original', url(1));
    await vi.advanceTimersByTimeAsync(10);
    hang = false;
    const second = openManaged('original', url(2));
    await vi.advanceTimersByTimeAsync(JOB_LIMIT_MS - 100);
    expect(created).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    await expect(second).resolves.toEqual({ ok: true });
    expect(created).toEqual([url(2)]);
  });

  it('does not open a page the app has given up on and opened by itself', async () => {
    hang = true;
    void openManaged('original', url(1));
    await vi.advanceTimersByTimeAsync(10);
    hang = false;
    const second = openManaged('original', url(2), () => true);
    await vi.advanceTimersByTimeAsync(JOB_LIMIT_MS + 100);
    await expect(second).resolves.toEqual({ ok: false, reason: 'too-late' });
    expect(created).toEqual([]);
  });

  it('keeps what later jobs recorded when a lost one wakes up', async () => {
    let wake!: () => void;
    const lost = withRegistry(async (reg) => {
      await new Promise<void>((r) => (wake = r));
      reg.app = { windowId: 1, tabId: 1 };
    });
    await vi.advanceTimersByTimeAsync(JOB_LIMIT_MS + 100);
    await openManaged('original', url(3));
    const before = JSON.stringify(session);
    expect(before).toContain('"original"');
    wake();
    await lost;
    expect(JSON.stringify(session)).toBe(before);
  });
});
