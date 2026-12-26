// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://echo360.org.uk/lesson/A/classroom"}
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('a lecture swapped in place (no reload)', () => {
  afterEach(() => vi.useRealTimers());

  it('does not count the old video for the new lecture', async () => {
    vi.useFakeTimers();
    const store: Record<string, unknown> = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'x', sendMessage: async () => undefined, onMessage: { addListener() {}, removeListener() {} } },
      storage: {
        local: {
          get: async (k: string | string[]) => Object.fromEntries([k].flat().map((x) => [x, store[x]])),
          set: async (o: Record<string, unknown>) => void Object.assign(store, o),
        },
        onChanged: { addListener() {}, removeListener() {} },
      },
    };
    const v = document.createElement('video');
    const st = { currentSrc: 'blob:a', currentTime: 100, duration: 3000, paused: false, ended: false, playbackRate: 1, readyState: 4 };
    for (const k of Object.keys(st) as (keyof typeof st)[]) {
      Object.defineProperty(v, k, { get: () => st[k], set: (x) => ((st as Record<string, unknown>)[k] = x), configurable: true });
    }
    document.body.appendChild(v);
    const play = async (sec: number) => {
      for (let i = 0; i < sec; i++) {
        st.currentTime += 1;
        await vi.advanceTimersByTimeAsync(1000);
      }
    };
    await import('../src/echo/lesson-content');
    await play(12);
    history.pushState({}, '', '/lesson/B/classroom');
    await play(4); // the old stream is still playing
    st.currentSrc = 'blob:b';
    st.currentTime = 0;
    await play(12);
    const watch = store['lc:watch'] as Record<string, { intervals: [number, number][] }>;
    // Nothing from where A was playing (112 to 117); B itself starts past its intro.
    expect(watch.B.intervals.filter(([start]) => start < 200 && start > 50)).toEqual([]);
  });
});
