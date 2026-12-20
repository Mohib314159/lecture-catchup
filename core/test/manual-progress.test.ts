import { describe, expect, it } from 'vitest';
import { buildPlan, lectureProgress, lectureRemainingMin, mergeExtensionData, sampleState, type AppState, type Lecture, type Module } from '../src';
import type { EchoLessonSnapshot, EchoWatchRecord, ExtensionData } from '../src/types';

const TODAY = '2026-12-18';
const mod: Module = { id: 'm1', name: 'Mod', color: '#8B9CF7', priority: 2, playbackSpeed: 1, overhead: 0 };
const lec = (over: Partial<Lecture> = {}): Lecture => ({ id: 'l1', moduleId: 'm1', index: 1, title: 'L1', durationMin: 100, watchedFraction: 0, done: false, source: 'manual', ...over });
const state = (lectures: Lecture[]): AppState => ({
  version: 1,
  modules: [mod],
  lectures,
  sheets: [],
  availability: { weekly: [600, 600, 600, 600, 600, 600, 600], overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 8, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
});

describe('lectureProgress', () => {
  it('is the larger of measured coverage and manual progress', () => {
    expect(lectureProgress(lec({ watchedFraction: 0.3, manualFraction: 0.5 }))).toBe(0.5);
    expect(lectureProgress(lec({ watchedFraction: 0.7, manualFraction: 0.2 }))).toBe(0.7);
  });
  it('treats a missing manualFraction as 0', () => {
    expect(lectureProgress(lec({ watchedFraction: 0.4 }))).toBe(0.4);
    expect(lectureProgress({ watchedFraction: undefined as unknown as number })).toBe(0);
  });
  it('clamps to 0..1 and ignores non-finite values', () => {
    expect(lectureProgress(lec({ manualFraction: 1.7 }))).toBe(1);
    expect(lectureProgress(lec({ watchedFraction: -2, manualFraction: -1 }))).toBe(0);
    expect(lectureProgress(lec({ manualFraction: Number.NaN }))).toBe(0);
  });
});

describe('scheduler counts manual progress as done work', () => {
  it('remaining minutes shrink with manualFraction', () => {
    expect(lectureRemainingMin(lec(), mod)).toBeCloseTo(100);
    expect(lectureRemainingMin(lec({ manualFraction: 0.4 }), mod)).toBeCloseTo(60);
  });
  it('the plan holds less work for a lecture with manual progress, and coverage stays 0', () => {
    const none = buildPlan(state([lec()]), TODAY);
    const some = buildPlan(state([lec({ manualFraction: 0.5 })]), TODAY);
    expect(some.totals.remainingMin).toBeCloseTo(none.totals.remainingMin / 2);
  });
});

describe('tracker merge never touches manualFraction', () => {
  const lesson: EchoLessonSnapshot = {
    lessonId: 'L1', sectionId: 'S1', title: 'Echo 1', startISO: '2026-10-01T10:00:00.000', endISO: '2026-10-01T11:00:00.000',
    scheduledMin: 60, future: false, url: 'https://echo360.org.uk/lesson/L1/classroom',
  };
  const rec: EchoWatchRecord = {
    lessonId: 'L1', url: 'u', durationSec: 3000, coveredSec: 1500, maxPositionSec: 1500, activeSec: 900, intervals: [], lastSpeed: 1,
    completed: false, activeByDate: {}, firstSeenAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
  };
  const ext: ExtensionData = {
    echoSections: { S1: { sectionId: 'S1', host: 'echo360.org.uk', name: 'Analysis 3', url: 'https://x', lessons: [lesson], scrapedAt: '2026-12-18T00:00:00Z' } },
    watch: { L1: rec },
  };

  it('raises coverage but leaves manual progress as it was', () => {
    const s0 = sampleState(TODAY);
    s0.modules[0].code = 'MA270';
    const target = s0.lectures.find((l) => l.moduleId === s0.modules[0].id && l.index === 16) ?? s0.lectures.find((l) => !l.done)!;
    target.echoLessonId = 'L1';
    target.manualFraction = 0.35;
    target.watchedFraction = 0;
    const s1 = mergeExtensionData(s0, ext);
    const after = s1.lectures.find((l) => l.id === target.id)!;
    expect(after.watchedFraction).toBeCloseTo(0.5);
    expect(after.manualFraction).toBe(0.35);
  });
  it('does not invent manualFraction on lectures that never had one', () => {
    const s1 = mergeExtensionData(sampleState(TODAY), ext);
    expect(s1.lectures.every((l) => !('manualFraction' in l))).toBe(true);
  });
});
