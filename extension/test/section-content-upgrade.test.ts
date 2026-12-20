// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSection } from '../src/echo/section-parser';

// Echo360 layout from Warwick: lesson id on the header, icon in a sibling block.
const row = (d: string, hl: boolean) => `<div class="class-row"><header class="header" data-test-lessonid="G_h_${d}T11:00:00.000_${d}T11:59:00.000" tabindex="0" role="button"><span>MA243 - ${d}</span></header><div class="details"><div class="media-icons centered video"><div class="menu centered"><button class="menu-opener" type="button"><div class="courseMediaIndicator capture ${hl ? 'highlight ' : ''}raspberry-icon" role="img" aria-label="Video included"></div></button></div></div></div></div>`;
const BODY = `<div id="root"><h1>MA243 (2026/27)</h1><div>${row('2026-10-23', false)}${row('2026-10-26', false)}${row('2026-11-06', true)}</div></div>`;
const URL_ = 'https://echo360.org.uk/section/abc-123/home';

describe('section content script: upgrading stored 0.2.3 data', () => {
  let store: Record<string, unknown>;
  const sent: unknown[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    store = {};
    sent.length = 0;
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { sendMessage: async (m: unknown) => void sent.push(m) },
      storage: {
        local: {
          get: async (k: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, store[x]])),
          set: async (o: Record<string, unknown>) => void Object.assign(store, JSON.parse(JSON.stringify(o))),
        },
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
    };
    history.replaceState({}, '', '/section/abc-123/home');
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });
  const run = async () => {
    document.body.innerHTML = BODY;
    await import('../src/echo/section-content');
    await vi.advanceTimersByTimeAsync(10_000);
  };
  const saved = () => (store['lc:echoSections'] as Record<string, ReturnType<typeof parseSection>>)['abc-123']!;

  it('rewrites a 0.2.3 snapshot whose lessons are identical but which has no marker counts', async () => {
    const doc = new DOMParser().parseFromString(`<html><body>${BODY}</body></html>`, 'text/html');
    const old = parseSection(doc, URL_)!;
    delete (old as { markers?: unknown }).markers;
    old.scrapedAt = '2026-12-01T00:00:00.000Z';
    store['lc:echoSections'] = { 'abc-123': old };
    await run();
    expect(saved().markers).toMatchObject({ viewed: 2, unviewed: 1, noMedia: 0, unknown: 0, icons: 3 });
    expect(saved().scrapedAt).not.toBe('2026-12-01T00:00:00.000Z');
    expect(sent).toContainEqual(expect.objectContaining({ sectionId: 'abc-123' }));
  });

  it('upgrades a 0.2.3 snapshot that read every lesson as unknown', async () => {
    const doc = new DOMParser().parseFromString(`<html><body>${BODY}</body></html>`, 'text/html');
    const old = parseSection(doc, URL_)!;
    delete (old as { markers?: unknown }).markers;
    for (const l of old.lessons) delete (l as { viewed?: unknown }).viewed;
    store['lc:echoSections'] = { 'abc-123': old, other: { sectionId: 'other', lessons: [] } };
    await run();
    expect(saved().lessons.map((l) => l.viewed)).toEqual([true, true, false]);
    expect((store['lc:echoSections'] as Record<string, unknown>).other).toBeTruthy(); // other sections kept
  });

  it("upgrades the real 0.2.4 state: every lesson stored as viewed=false, no counts", async () => {
    const doc = new DOMParser().parseFromString(`<html><body>${BODY}</body></html>`, 'text/html');
    const old = parseSection(doc, URL_)!;
    delete (old as { markers?: unknown }).markers;
    for (const l of old.lessons) { l.viewed = false; delete (l as { viewedBy?: unknown }).viewedBy; }
    store['lc:echoSections'] = { 'abc-123': old };
    await run();
    expect(saved().lessons.map((l) => [l.viewed, l.viewedBy])).toEqual([[true, 'icon-class'], [true, 'icon-class'], [false, 'icon-class']]);
    expect(saved().markers).toMatchObject({ viewed: 2, unviewed: 1, byIconClass: 3 });
  });

  it('persists a fresh snapshot with viewed fields and counts', async () => {
    await run();
    expect(saved().lessons.map((l) => l.viewed)).toEqual([true, true, false]);
    expect(saved().markers?.viewed).toBe(2);
  });
});
