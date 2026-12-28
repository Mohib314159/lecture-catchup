// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { classifyOpen, demoBase, lectureHref } from './links';
import { adoptCaptures, inspect, MARK_KEY, RESET_KEY, startState, startWatch, VERSION } from './seed';
import { classesOn, recordingOf } from '../../core/src/ics';
import { comebackOf } from '../src/views/damage/comeback';
import { startTranscripts } from './transcripts';
import { lessonIdFromUrl } from '../../extension/src/echo/watch-tracker';

const base = 'https://example.github.io/lecture-catchup/';
const day = '2026-03-02';
const mark = () => localStorage.setItem(MARK_KEY, JSON.stringify({ v: VERSION, day, base }));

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
    const half = Object.values(startWatch(state, base, `${day}T09:00:00Z`)).filter((r) => !r.completed);
    expect(half.map((r) => r.positionSec)).toEqual([1260]);
  });
  it('has a watched-to-the-end record for every finished lecture, for the recap', () => {
    const state = startState(base, day);
    const watch = startWatch(state, base, `${day}T09:00:00Z`);
    const finished = state.lectures.filter((l) => l.done && l.doneAt && l.echoLessonId);
    expect(finished.length).toBeGreaterThan(0);
    for (const l of finished) {
      const r = watch[l.echoLessonId!];
      expect(r.completed).toBe(true);
      expect(r.positionSec).toBe(l.durationMin * 60);
      const saved = Object.values(r.savedByDate ?? {}).reduce((a, n) => a + n, 0);
      expect(saved + r.activeSec).toBeCloseTo(l.durationMin * 60);
    }
    expect(Object.values(watch).filter((r) => r.completed)).toHaveLength(finished.length);
  });
  it('has something to show on the pages that need more than lectures', () => {
    const now = new Date(`${day}T13:30:00`);
    const state = startState(base, day, now);
    // Exam priorities: every question was read, with its marks, and has a lecture.
    const papers = Object.values(state.exams!).flatMap((e) => e.papers);
    expect(papers).toHaveLength(5);
    for (const p of papers) {
      expect(p.questions.reduce((a, q) => a + (q.marks ?? 0), 0)).toBe(100);
      expect(p.questions.every((q) => Object.keys(q.lectures).length > 0)).toBe(true);
    }
    // The comeback card: a real day to compare with, and fewer lectures left since.
    const c = comebackOf(state, day)!;
    expect(c.now).toBeLessThan(c.from.left);
    // Recordings are never later than now, in order, and today's class finds its own.
    for (const m of state.modules) {
      const at = state.lectures.filter((l) => l.moduleId === m.id).map((l) => l.recordedAt!);
      expect(at).toEqual([...at].sort());
      expect(new Date(at.at(-1)!) < now).toBe(true);
    }
    const classes = classesOn(state.calendars, day);
    expect(classes.map((x) => x.type)).toContain('lecture');
    expect(recordingOf(state, classes[0])?.id).toBe('demo-m1-l30');
  });
  it('has transcripts for lectures that exist, in time order and inside the recording', () => {
    const ids = new Set(startState(base, day).lectures.map((l) => l.echoLessonId));
    for (const t of startTranscripts(day)) {
      expect(ids.has(t.lessonId)).toBe(true);
      t.cues.forEach((c, i) => expect(c.start).toBeGreaterThanOrEqual(t.cues[i - 1]?.end ?? 0));
      expect(t.cues.at(-1)!.end).toBeLessThan(3000);
    }
  });
  it('brings player bookmarks into the dashboard', () => {
    localStorage.setItem('lc:state', JSON.stringify(startState(base, day)));
    localStorage.setItem('lc:captures', JSON.stringify([{ id: 'c1', kind: 'bookmark', lessonId: 'demo-lesson-demo-m1-l15', sec: 90, at: `${day}T09:00:00Z` }]));
    adoptCaptures();
    expect(JSON.parse(localStorage.getItem('lc:state')!).bookmarks.map((b: { id: string }) => b.id)).toContain('cap:c1');
  });
});
