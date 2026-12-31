import { describe, expect, it } from 'vitest';
import { cleanLectureTitle, lectureSubtitle } from './present';

const m = { name: 'Analysis 3', code: 'MA270', playbackSpeed: 2 };

describe('cleanLectureTitle', () => {
  it('strips a glued trailing date', () => {
    expect(cleanLectureTitle({ title: 'Lecture 12Mon 3 Nov', index: 12 }, m)).toBe('Lecture 12');
    expect(cleanLectureTitle({ title: 'Compactness Mon 3 Nov 2025, 10:00', index: 3 }, m)).toBe('Compactness');
  });
  it('drops a repeated module name and falls back to the index', () => {
    expect(cleanLectureTitle({ title: 'MA270 - Limits', index: 1 }, m)).toBe('Limits');
    expect(cleanLectureTitle({ title: 'Analysis 3', index: 4 }, m)).toBe('Lecture 4');
  });
});

describe('lectureSubtitle', () => {
  it('shows date, time at speed and coverage', () => {
    const l = { title: 'x', index: 1, durationMin: 60, watchedFraction: 0.5, done: false, recordedAt: '2025-11-03T10:00:00' } as never;
    expect(lectureSubtitle(l, m)).toBe('Mon 3 Nov · 30m at 2× · 50% watched');
  });
  it('gives the minutes Today and Plan give, pausing and notes included', () => {
    const l = { title: 'x', index: 1, durationMin: 50, watchedFraction: 0, done: false } as never;
    expect(lectureSubtitle(l, { playbackSpeed: 2, overhead: 0.35 })).toBe('34m at 2× with notes');
    expect(lectureSubtitle(l, { playbackSpeed: 1, overhead: 0.2 })).toBe('1h with notes');
  });
  it('explains a watched lecture that is not ticked, at the threshold in force', () => {
    const l = { title: 'x', index: 1, durationMin: 60, watchedFraction: 0.92, done: false };
    expect(lectureSubtitle(l as never, m)).toBe('30m at 2× · Watched 92% · not ticked yet');
    expect(lectureSubtitle({ ...l, completionChangedAt: '2026-12-19T00:00:00Z' } as never, m)).toBe('30m at 2× · Watched 92% · unticked by you');
    expect(lectureSubtitle(l as never, m, 1)).toBe('30m at 2× · 92% watched');
  });
  it('shows an unconfirmed Echo360 suggestion, then the origin once confirmed, never as coverage', () => {
    const base = { title: 'x', index: 1, durationMin: 60, watchedFraction: 0, done: false, history: { status: 'likely-done', source: 'echo-viewed', seenAt: 'z' } };
    expect(lectureSubtitle(base as never, m)).toBe('30m at 2× · Viewed on Echo360');
    expect(lectureSubtitle({ ...base, history: { ...base.history, status: 'uncertain' } } as never, m)).toBe('30m at 2× · Viewed on Echo360 · uncertain');
    const done = { ...base, done: true, completion: { source: 'import', at: '2026-12-19T00:00:00Z', origin: 'echo-history' }, history: { ...base.history, confirmed: 'done' } };
    expect(lectureSubtitle(done as never, m)).toBe('30m at 2× · Marked from Echo360 history');
  });
});
