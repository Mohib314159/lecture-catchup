// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLoadedSection } from '../src/echo/section-parser';

const page = (html: string, title = 'Analysis II | Echo360') => {
  const d = new DOMParser().parseFromString(`<!DOCTYPE html><html><head><title>${title}</title></head><body>${html}</body></html>`, 'text/html');
  return d;
};

describe('isLoadedSection', () => {
  it('accepts a rendered course with no lessons', () => {
    expect(isLoadedSection(page('<div id="root"><h1>Analysis II</h1><p>No lessons yet</p></div>'))).toBe(true);
  });
  it('rejects a page that has not rendered, errors and sign-in pages', () => {
    expect(isLoadedSection(page('<div id="root"></div>'))).toBe(false);
    expect(isLoadedSection(page('<h1>Page not found</h1>'))).toBe(false);
    expect(isLoadedSection(page('<div>Something went wrong. Try again.</div>', 'Echo360'))).toBe(false);
    expect(isLoadedSection(page('<h1>Sign in</h1><input type="password">', 'Sign in | Echo360'))).toBe(false);
    expect(isLoadedSection(page('<div>Please wait</div>', 'Echo360'))).toBe(false);
  });
});

describe('section content script with zero lessons', () => {
  let store: Record<string, unknown>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    store = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: async (k: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, store[x]])),
          set: async (o: Record<string, unknown>) => void Object.assign(store, o),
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

  const load = async (html: string) => {
    document.body.innerHTML = html;
    await import('../src/echo/section-content');
    await vi.advanceTimersByTimeAsync(10_000);
  };

  it('writes an empty record with a fresh timestamp for a loaded course', async () => {
    await load('<div id="root"><h1>Analysis II</h1></div>');
    const secs = store['lc:echoSections'] as Record<string, { lessons: unknown[]; scrapedAt: string; name: string }>;
    expect(secs['abc-123'].lessons).toEqual([]);
    expect(secs['abc-123'].name).toBe('Analysis II');
    expect(Date.parse(secs['abc-123'].scrapedAt)).not.toBeNaN();
    expect((store['lc:diagnostics'] as { section: { url: string } }).section.url).toContain('/section/abc-123/');
  });

  it('writes nothing for an error page or an unrendered page', async () => {
    await load('<h1>Page not found</h1>');
    expect(store['lc:echoSections']).toBeUndefined();
    expect(store['lc:diagnostics']).toBeUndefined();
  });
});
