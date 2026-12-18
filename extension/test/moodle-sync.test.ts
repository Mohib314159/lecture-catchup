// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import courseHtml from './fixtures/moodle-course.html?raw';
import eventsJson from './fixtures/moodle-events.json?raw';
import coursesJson from './fixtures/moodle-courses.json?raw';
import { runSync } from '../src/moodle/sync';

const files: Record<string, string> = { 'moodle-course.html': courseHtml, 'moodle-events.json': eventsJson, 'moodle-courses.json': coursesJson };
const f = (n: string) => files[n];
const keys = { moodle: 'lc:moodle', diagnostics: 'lc:diagnostics' };
const origin = 'https://moodle.warwick.ac.uk';

function memStore(init: Record<string, any> = {}) {
  const data: Record<string, any> = { ...init };
  return {
    data,
    get: async (k: string | string[]) => {
      const ks = Array.isArray(k) ? k : [k];
      return Object.fromEntries(ks.filter((x) => x in data).map((x) => [x, data[x]]));
    },
    set: async (o: Record<string, any>) => { Object.assign(data, o); },
  };
}

describe('runSync', () => {
  it('writes the snapshot', async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: any) => {
      calls.push(String(url));
      const u = String(url);
      const body = u.includes('enrolled_courses') || u.includes('timeline_classification') ? f('moodle-courses.json')
        : u.includes('timesort') ? f('moodle-events.json') : f('moodle-course.html');
      return new Response(body, { status: 200 });
    });
    const store = memStore();
    const doc = new DOMParser().parseFromString(f('moodle-course.html'), 'text/html');
    const r = await runSync({ doc, origin, fetchFn: fetchFn as any, storage: store, keys, now: () => 1796900000000, delayMs: 0 });
    expect(r).toEqual({ courses: 1, sheets: 1, deadlines: 2 });
    const snap = store.data['lc:moodle'];
    expect(snap.host).toBe('moodle.warwick.ac.uk');
    expect(snap.courses[0].shortname).toBe('MA270');
    expect(snap.courses[0].echoLinks).toHaveLength(2);
    const assign = snap.courses[0].items.find((i: any) => i.id === '102');
    expect(assign.dueISO).toBe(new Date(1797000000 * 1000).toISOString());
    expect(store.data['lc:moodleLastSync']).toBe(1796900000000);
    expect(calls.some((c) => c.includes('/course/view.php?id=42'))).toBe(true);
  });

  it('records errors in diagnostics without throwing', async () => {
    const store = memStore({ 'lc:diagnostics': { echo: { ok: true } } });
    const doc = new DOMParser().parseFromString(f('moodle-course.html'), 'text/html');
    const fetchFn = vi.fn(async () => new Response('no', { status: 500 }));
    const r = await runSync({ doc, origin, fetchFn: fetchFn as any, storage: store, keys, delayMs: 0 });
    expect(r).toBeNull();
    expect(store.data['lc:diagnostics'].echo).toEqual({ ok: true });
    expect(store.data['lc:diagnostics'].moodle.error).toContain('HTTP 500');
    expect(store.data['lc:moodle']).toBeUndefined();
  });
});
