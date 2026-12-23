// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { classifyOpen, demoBase, lectureHref } from './links';
import { adoptCaptures, inspect, MARK_KEY, RESET_KEY, startState, startWatch } from './seed';
import { lessonIdFromUrl } from '../../extension/src/echo/watch-tracker';

const base = 'https://example.github.io/lecture-catchup/';
const day = '2026-03-02';
const mark = () => localStorage.setItem(MARK_KEY, JSON.stringify({ v: 1, day, base }));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('demo addresses', () => {
  it('gives each lecture a path the player code can read, and finds the root again', () => {
    const url = lectureHref('demo-m1-l15', base);
    expect(lessonIdFromUrl(url)).toBe('demo-lesson-demo-m1-l15');
    expect(demoBase(url)).toBe(base);
    expect(demoBase(`${base}index.html#/sheet/x`)).toBe(base);
  });
  it('keeps lectures in the tab and marks university sites as needing the extension', () => {
    expect(classifyOpen(lectureHref('demo-m1-l1', base), base)).toBe('lecture');
    expect(classifyOpen('https://moodle.warwick.ac.uk/my/#lc-sync', base)).toBe('needs-extension');
    expect(classifyOpen('https://echo360.org.uk/section/1', base)).toBe('needs-extension');
    expect(classifyOpen('https://chatgpt.com/', base)).toBe('pass');
  });
});

describe('demo storage', () => {
  it('seeds an empty origin', async () => {
    expect(await inspect(base, day)).toBe('seed');
  });
  it('leaves data it did not create alone', async () => {
    localStorage.setItem('lc:state', '{"modules":[{"id":"real"}]}');
    expect(await inspect(base, day)).toBe('foreign');
    mark();
    expect(await inspect(base, day)).toBe('foreign');
  });
  it('keeps a visit across reloads and starts again on reset or a new day', async () => {
    mark();
    localStorage.setItem('lc:state', JSON.stringify(startState(base, day)));
    expect(await inspect(base, day)).toBe('keep');
    expect(await inspect(base, '2026-03-03')).toBe('seed');
    sessionStorage.setItem(RESET_KEY, '1');
    expect(await inspect(base, day)).toBe('seed');
  });
  it('gives the half-watched lecture a player record to resume from', () => {
    const state = startState(base, day);
    expect(Object.values(startWatch(state, base, `${day}T09:00:00Z`)).map((r) => r.positionSec)).toEqual([1260]);
  });
  it('brings player bookmarks into the dashboard', () => {
    localStorage.setItem('lc:state', JSON.stringify(startState(base, day)));
    localStorage.setItem('lc:captures', JSON.stringify([{ id: 'c1', kind: 'bookmark', lessonId: 'demo-lesson-demo-m1-l15', sec: 90, at: `${day}T09:00:00Z` }]));
    adoptCaptures();
    expect(JSON.parse(localStorage.getItem('lc:state')!).bookmarks.map((b: { id: string }) => b.id)).toContain('cap:c1');
  });
});
