// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const LESSON = 'G_h_2026-10-23T11:00:00.000_2026-10-23T11:59:00.000';
const BODY = `<div id="root"><h1>MA243 (2026/27)</h1><div><div class="class-row"><header class="header" data-test-lessonid="${LESSON}"><span>MA243</span></header></div></div></div>`;

describe('class list pill', () => {
  const writes: string[] = [];
  let store: Record<string, unknown>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    writes.length = 0;
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { sendMessage: async () => undefined },
      storage: {
        local: {
          get: async (k: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, store[x]])),
          set: async (o: Record<string, unknown>) => void (writes.push(...Object.keys(o)), Object.assign(store, o)),
        },
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
    };
    history.replaceState({}, '', '/section/abc-123/home');
  });
  afterEach(async () => {
    // Leave the section so this import's observer stops before the next one starts.
    history.pushState({}, '', '/courses');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  const pill = async (lecture: object | undefined, rec: object = {}) => {
    store = {
      'lc:watch': { [LESSON]: { lessonId: LESSON, coveredSec: 3600, durationSec: 3600, completed: false, ...rec } },
      'lc:state': { lectures: lecture ? [{ id: 'l1', moduleId: 'm1', echoLessonId: LESSON, ...lecture }] : [] },
    };
    document.body.innerHTML = BODY;
    await import('../src/echo/section-content');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writes).not.toContain('lc:state');
    return document.querySelector('.lc-pill')?.textContent;
  };

  it('says why a fully watched lecture is not ticked', async () => {
    expect(await pill({ done: false })).toBe('Watched 100% · not ticked yet');
  });
  it('says you unticked it, from the app', async () => {
    expect(await pill({ done: false, completionChangedAt: '2026-10-23T12:00:00Z' })).toBe('Watched 100% · unticked by you');
  });
  it('says you unticked it, from the player', async () => {
    const events = [{ id: 'e1', type: 'uncomplete', source: 'overlay', at: '2026-10-23T12:00:00Z' }];
    expect(await pill({ done: false }, { events, completed: true })).toBe('Watched 100% · unticked by you');
  });
  it('shows part coverage as watched', async () => {
    expect(await pill({ done: false }, { coveredSec: 1440 })).toBe('40% watched');
  });
  it('shows Done for a lecture ticked in the app', async () => {
    expect(await pill({ done: true })).toBe('Done ✓');
  });
  it('says when a lecture Catch-up knows has not been started', async () => {
    expect(await pill({ done: false, watchedFraction: 0 }, { coveredSec: 0 })).toBe('Not started');
  });
  it('says nothing about a lecture it does not know', async () => {
    expect(await pill(undefined, { coveredSec: 0 })).toBeUndefined();
  });
});
