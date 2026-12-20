import { describe, expect, it } from 'vitest';
import {
  confirmHistory, completionLabel, describeIndexes, dismissHistory, historyLine, historyRowLabel, inferHistory, isHistoryPending,
  mergeExtensionData, undoHistory, migrateState, buildPlan,
  type AppState, type EchoLessonSnapshot, type ExtensionData, type Lecture, type Module,
} from '../src';

const NOW = '2026-12-18T00:00:00.000Z';
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T10:00:00.000`;
const item = (n: number, viewed?: boolean, extra: object = {}) => ({ recordedAt: day(n), viewed, ...extra });

describe('inferHistory', () => {
  it('an unbroken run from the start is likely-done, the first not-viewed ends it', () => {
    const r = inferHistory([item(1, true), item(2, true), item(3, true), item(4, false), item(5, false)], NOW);
    expect(r.map((x) => x.status)).toEqual(['likely-done', 'likely-done', 'likely-done', 'not-viewed', 'not-viewed']);
    expect(r.every((x) => x.percent === undefined)).toBe(true);
  });
  it('orders by date, not input order', () => {
    const r = inferHistory([item(3, false), item(1, true), item(2, true)], NOW);
    expect(r.map((x) => x.status)).toEqual(['not-viewed', 'likely-done', 'likely-done']);
  });
  it('viewed after a gap is uncertain', () => {
    const r = inferHistory([item(1, true), item(2, false), item(3, true), item(4, true)], NOW);
    expect(r.map((x) => x.status)).toEqual(['likely-done', 'not-viewed', 'uncertain', 'uncertain']);
  });
  it('a gap at the very start makes every later viewed one uncertain', () => {
    expect(inferHistory([item(1, false), item(2, true)], NOW).map((x) => x.status)).toEqual(['not-viewed', 'uncertain']);
  });
  it('a past recording with no marker is unknown and breaks the run', () => {
    expect(inferHistory([item(1, true), item(2), item(3, true)], NOW).map((x) => x.status)).toEqual(['likely-done', 'unknown', 'uncertain']);
  });
  it('a real percentage is used as is, never rounded up or shown as 100', () => {
    const r = inferHistory([item(1, true, { viewedPercent: 62.5 }), item(2, true, { viewedPercent: 95 }), item(3, true, { viewedPercent: 100 }), item(4, true, { viewedPercent: 0 })], NOW);
    expect(r.map((x) => x.percent)).toEqual([62.5, 95, 100, 0]);
    expect(r.map((x) => x.status)).toEqual(['uncertain', 'likely-done', 'likely-done', 'not-viewed']);
  });
  it('a viewed flag alone never produces a percentage', () => {
    expect(inferHistory([item(1, true)], NOW)[0].percent).toBeUndefined();
  });
  it('ignores future recordings and ones with no date', () => {
    const r = inferHistory([item(1, true), { recordedAt: '2099-01-01T10:00:00', viewed: false }, { viewed: true }, { recordedAt: day(2), future: true, viewed: true }, item(3, true)], NOW);
    expect(r.map((x) => x.status)).toEqual(['likely-done', 'unknown', 'unknown', 'unknown', 'likely-done']);
  });
});

describe('describeIndexes', () => {
  it('compresses runs', () => {
    expect(describeIndexes([1, 2, 3, 4, 5, 6, 7, 8])).toBe('1\u20138');
    expect(describeIndexes([5, 1, 2, 3, 7])).toBe('1\u20133, 5, 7');
    expect(describeIndexes([4])).toBe('4');
  });
});

/* ------------------------------ merge ------------------------------ */

const mod: Module = { id: 'm1', name: 'Linear Algebra', code: 'MA106', color: '#8B9CF7', priority: 2, playbackSpeed: 1, overhead: 0, echoSectionId: 'S1' };
const base = (lectures: Lecture[] = []): AppState => ({
  version: 3, modules: [mod], lectures, sheets: [],
  availability: { weekly: [600, 600, 600, 600, 600, 600, 600], overrides: {} },
  settings: { startDate: '2026-12-18', targetWeeks: 8, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
} as AppState);
const lesson = (n: number, viewed?: boolean, extra: Partial<EchoLessonSnapshot> = {}): EchoLessonSnapshot => ({
  lessonId: `L${n}`, sectionId: 'S1', title: `Real title ${n}`, startISO: day(n), endISO: day(n).replace('T10', 'T11'), scheduledMin: 60, future: false,
  url: `https://echo360.org.uk/lesson/L${n}/classroom`, ...(viewed === undefined ? {} : { viewed }), ...extra,
});
const ext = (lessons: EchoLessonSnapshot[], scrapedAt = NOW): ExtensionData => ({
  echoSections: { S1: { sectionId: 'S1', host: 'echo360.org.uk', name: 'Linear Algebra', url: 'u', lessons, scrapedAt } },
  watch: {},
});
const lec = (s: AppState, n: number) => s.lectures.find((l) => l.echoLessonId === `L${n}`)!;

describe('merge: history is separate from progress', () => {
  const lessons = [lesson(1, true), lesson(2, true), lesson(3, false), lesson(4, true)];

  it('records suggestions and changes nothing else', () => {
    const before = mergeExtensionData(base(), ext(lessons.map((l) => ({ ...l, viewed: undefined }))));
    const after = mergeExtensionData(base(), ext(lessons));
    expect(lec(after, 1).history).toEqual({ status: 'likely-done', source: 'echo-viewed', seenAt: NOW });
    expect(lec(after, 2).history?.status).toBe('likely-done');
    expect(lec(after, 3).history).toBeUndefined();
    expect(lec(after, 4).history?.status).toBe('uncertain');
    for (const n of [1, 2, 3, 4]) {
      const { history: _h, ...a } = lec(after, n);
      const { history: _g, ...b } = lec(before, n);
      expect(a).toEqual(b);
      expect(lec(after, n).done).toBe(false);
      expect(lec(after, n).watchedFraction).toBe(0);
      expect(lec(after, n).watchActiveMin).toBeUndefined();
      expect(lec(after, n).completion).toBeUndefined();
    }
    expect(after.sessions).toEqual([]);
  });

  it('does not change plan numbers until confirmed', () => {
    const a = buildPlan(mergeExtensionData(base(), ext(lessons.map((l) => ({ ...l, viewed: undefined })))), '2026-12-18');
    const b = buildPlan(mergeExtensionData(base(), ext(lessons)), '2026-12-18');
    expect(b.totals).toEqual(a.totals);
  });

  it('leaves tracked progress, manual fractions and completion alone but still records history', () => {
    const s0 = mergeExtensionData(base(), ext([lesson(1), lesson(2), lesson(3)]));
    s0.lectures = s0.lectures.map((l) =>
      l.echoLessonId === 'L1' ? { ...l, watchedFraction: 0.4, watchActiveMin: 20, actualMin: 20 }
      : l.echoLessonId === 'L2' ? { ...l, manualFraction: 0.5 }
      : { ...l, done: true, doneAt: '2026-12-01T10:00:00Z', completion: { source: 'overlay' as const, at: '2026-12-01T10:00:00Z' }, completionChangedAt: '2026-12-01T10:00:00Z' });
    const s1 = mergeExtensionData(s0, ext([lesson(1, true), lesson(2, true), lesson(3, true)]));
    expect(lec(s1, 1)).toMatchObject({ watchedFraction: 0.4, watchActiveMin: 20, actualMin: 20, done: false });
    expect(lec(s1, 2)).toMatchObject({ manualFraction: 0.5, watchedFraction: 0, done: false });
    expect(lec(s1, 3)).toMatchObject({ done: true, completion: { source: 'overlay' }, completionChangedAt: '2026-12-01T10:00:00Z' });
    expect(lec(s1, 1).history?.status).toBe('likely-done');
    // display only: none of them is offered for confirmation
    expect([1, 2, 3].map((n) => isHistoryPending(lec(s1, n)))).toEqual([false, false, false]);
    expect(historyLine(s1.lectures, 'm1')).toBeUndefined();
  });

  it('a stale unconfirmed suggestion goes away when the list no longer says viewed', () => {
    const s1 = mergeExtensionData(base(), ext([lesson(1, true)]));
    expect(lec(s1, 1).history).toBeDefined();
    const s2 = mergeExtensionData(s1, ext([lesson(1, false)], '2026-12-19T00:00:00.000Z'));
    expect(lec(s2, 1).history).toBeUndefined();
  });

  it('migrateState keeps history', () => {
    const s1 = mergeExtensionData(base(), ext([lesson(1, true)]));
    expect(lec(migrateState(JSON.parse(JSON.stringify(s1))), 1).history).toEqual(lec(s1, 1).history);
  });
});

describe('confirm, adjust and undo', () => {
  const lessons = [lesson(1, true), lesson(2, true), lesson(3, true), lesson(4, false), lesson(5, true)];
  const AT = '2026-12-19T09:00:00.000Z';
  const fresh = () => mergeExtensionData(base(), ext(lessons));

  it('line and row labels', () => {
    const s = fresh();
    expect(historyLine(s.lectures, 'm1')).toBe('Echo360 shows lectures 1\u20133, 5 viewed');
    expect(historyRowLabel(lec(s, 1))).toBe('Viewed on Echo360');
    expect(historyRowLabel(lec(s, 5))).toBe('Viewed on Echo360 \u00b7 uncertain');
  });

  it('confirm marks only likely-done as done (import), stamps the change, keeps coverage', () => {
    const s = fresh();
    const r = confirmHistory(s.lectures, 'm1', AT);
    const get = (n: number) => r.lectures.find((l) => l.echoLessonId === `L${n}`)!;
    expect(r.before).toHaveLength(3);
    for (const n of [1, 2, 3]) {
      expect(get(n)).toMatchObject({ done: true, doneAt: AT, completionChangedAt: AT, watchedFraction: 0, completion: { source: 'import', at: AT, origin: 'echo-history' }, history: { confirmed: 'done', confirmedAt: AT } });
      expect(get(n).actualMin).toBeUndefined();
      expect(get(n).watchActiveMin).toBeUndefined();
    }
    expect(get(5).done).toBe(false);
    expect(get(5).history?.confirmed).toBeUndefined();
    expect(completionLabel(get(1).completion, 0)?.text).toBe('Marked from Echo360 history');
    expect(completionLabel({ source: 'import' })?.text).toBe('Imported');
  });

  it('an uncertain lecture is confirmed only when named', () => {
    const s = fresh();
    const id = lec(s, 5).id;
    const r = confirmHistory(s.lectures, 'm1', AT, [id]);
    expect(r.lectures.filter((l) => l.done).map((l) => l.id)).toEqual([id]);
  });

  it('survives the next sync (confirmation is kept, no re-suggestion)', () => {
    const s = fresh();
    const done = { ...s, lectures: confirmHistory(s.lectures, 'm1', AT).lectures };
    const again = mergeExtensionData(done, ext(lessons, '2026-12-20T00:00:00.000Z'));
    expect(lec(again, 1)).toMatchObject({ done: true, completion: { source: 'import', origin: 'echo-history' }, history: { confirmed: 'done' } });
  });

  it('confirm skips lectures the user already ticked or unticked', () => {
    const s = fresh();
    const lectures = s.lectures.map((l) =>
      l.echoLessonId === 'L1' ? { ...l, done: true, doneAt: '2026-12-10T00:00:00Z', completion: { source: 'app' as const, at: '2026-12-10T00:00:00Z' }, completionChangedAt: '2026-12-10T00:00:00Z' }
      : l.echoLessonId === 'L2' ? { ...l, completionChangedAt: '2026-12-11T00:00:00Z' } // ticked then unticked
      : l);
    const r = confirmHistory(lectures, 'm1', AT);
    expect(r.before.map((b) => b.id)).toEqual([lec(s, 3).id]);
    const l1 = r.lectures.find((l) => l.echoLessonId === 'L1')!;
    expect(l1.completion?.source).toBe('app');
    expect(r.lectures.find((l) => l.echoLessonId === 'L2')).toMatchObject({ done: false, completionChangedAt: '2026-12-11T00:00:00Z' });
  });

  it('undo restores done, completion, completionChangedAt and history exactly', () => {
    const s = fresh();
    const r = confirmHistory(s.lectures, 'm1', AT);
    expect(undoHistory(r.lectures, r.before)).toEqual(s.lectures);
    const d = dismissHistory(s.lectures, 'm1', AT);
    expect(undoHistory(d.lectures, d.before)).toEqual(s.lectures);
  });

  it('Not watched stops the suggestion coming back and changes nothing else', () => {
    const s = fresh();
    const d = dismissHistory(s.lectures, 'm1', AT, [lec(s, 1).id]);
    const dl = d.lectures.find((l) => l.echoLessonId === 'L1')!;
    expect(dl).toMatchObject({ done: false, history: { confirmed: 'not-done', confirmedAt: AT } });
    const { history: _h, ...rest } = dl;
    const { history: _g, ...orig } = lec(s, 1);
    expect(rest).toEqual(orig);
    const again = mergeExtensionData({ ...s, lectures: d.lectures }, ext(lessons, '2026-12-20T00:00:00.000Z'));
    expect(lec(again, 1).history?.confirmed).toBe('not-done');
    expect(isHistoryPending(lec(again, 1))).toBe(false);
    expect(historyLine(again.lectures, 'm1')).toBe('Echo360 shows lectures 2\u20133, 5 viewed');
  });

  it('confirming changes plan numbers; before that they are unchanged', () => {
    const s = fresh();
    const p0 = buildPlan(s, '2026-12-18').totals.remainingMin;
    const p1 = buildPlan({ ...s, lectures: confirmHistory(s.lectures, 'm1', AT).lectures }, '2026-12-18').totals.remainingMin;
    expect(p1).toBeLessThan(p0);
  });
});
