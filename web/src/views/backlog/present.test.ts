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
});
