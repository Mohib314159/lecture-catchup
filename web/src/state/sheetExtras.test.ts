// @vitest-environment jsdom
/** Merging two questions, saying how a solved one went, and notes for a single question. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeQuestions, newQuestion } from '@core/questions';
import type { SheetQuestion } from '@core';

const library = vi.hoisted(() => [
  { id: 'n1', moduleId: 'm', title: 'Week 1 notes', kind: 'notes', cached: { hash: 'a' } },
  { id: 'n2', moduleId: 'm', title: 'Week 2 notes', kind: 'notes', cached: { hash: 'b' } },
]);
vi.mock('./library', async (original) => ({
  ...(await original<typeof import('./library')>()),
  getLibrary: () => library,
  getResource: (id?: string) => library.find((r) => r.id === id),
}));

import { relevantNotes, setNotesLink } from './notesLinks';
import { lapTimer, questionActions } from './questions';
import { actions, getState } from './store';
import { timer } from './timer';

let sheetId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;
const qs = () => sheet().questions!;
const by = (label: string) => qs().find((q) => q.label === label)!;
const wait = (sec: number) => vi.advanceTimersByTime(sec * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T10:00:00'));
  localStorage.clear();
  actions.resetToSample();
  lapTimer._reset();
  timer.discard();
  sheetId = getState().sheets.find((x) => !x.done)!.id;
  actions.updateSheet(sheetId, { questions: undefined, progress: 0, done: false, notesLink: undefined, progressOverride: false });
  questionActions.quickSetup(sheetId, 3);
});

describe('merging two questions', () => {
  const q = (label: string, over: Partial<SheetQuestion>): SheetQuestion => ({ ...newQuestion(label, () => label), ...over });

  it('keeps the time, notes, marks and hints of both, and gives a whole question its number back', () => {
    const [one] = mergeQuestions(
      [
        q('2(a)', { parentLabel: '2', status: 'solved', activeSec: 60, note: 'used Bolzano', difficulty: 2, hints: [{ level: 1, at: '2026-12-02' }] }),
        q('2(b)', { parentLabel: '2', status: 'not-started', activeSec: 30, note: 'check openness', difficulty: 4, hints: [{ level: 2, at: '2026-12-01' }] }),
      ],
      '2(b)',
      '2(a)',
    );
    expect(one).toMatchObject({ id: '2(a)', label: '2', status: 'attempting', activeSec: 90, difficulty: 4, note: 'used Bolzano\n\ncheck openness' });
    expect(one.parentLabel).toBeUndefined();
    expect(one.hints?.map((h) => h.level)).toEqual([2, 1]);
  });

  it('does not say work was started when neither half was', () => {
    const [one] = mergeQuestions([q('1', { status: 'skipped' }), q('2', { status: 'not-started' })], '1', '2');
    expect(one.status).toBe('not-started');
  });

  it('can be taken back, keeping the time spent since', () => {
    lapTimer.open(sheetId);
    wait(40);
    const done = questionActions.merge(sheetId, by('1').id, by('2').id)!;
    expect(qs().map((x) => x.label)).toEqual(['1', '3']);
    expect(lapTimer.run(sheetId)?.since).toBeDefined();
    wait(20);
    done.undo();
    expect(qs().map((x) => [x.label, x.activeSec])).toEqual([['1', 60], ['2', 0], ['3', 0]]);
  });

  it('moves the timer off a question that was merged away, and back on Undo', () => {
    lapTimer.open(sheetId);
    const second = by('2').id;
    lapTimer.revisit(sheetId, second);
    const done = questionActions.merge(sheetId, by('1').id, second)!;
    expect(lapTimer.run(sheetId)?.questionId).toBe(by('1').id);
    done.undo();
    expect(lapTimer.run(sheetId)?.questionId).toBe(second);
  });
});

describe('how it went', () => {
  it('is said after Solved, taken back with the same press, and cleared by Undo', () => {
    lapTimer.open(sheetId);
    const id = by('1').id;
    lapTimer.press(sheetId, 'solved');
    questionActions.help(sheetId, id, 'solution', 'solved');
    expect(by('1')).toMatchObject({ status: 'solved-with-help', help: 'solution' });
    questionActions.help(sheetId, id, 'stuck', 'solved');
    expect(by('1').status).toBe('stuck');
    expect(by('1').help).toBeUndefined();
    questionActions.help(sheetId, id, undefined, 'solved');
    expect(by('1').status).toBe('solved');
    questionActions.help(sheetId, id, 'hint', 'solved');
    lapTimer.undo(sheetId);
    expect(by('1').status).toBe('attempting');
    expect(by('1').help).toBeUndefined();
  });
});

describe('notes for one question', () => {
  it("uses the question's own link, and the sheet's without one", async () => {
    setNotesLink({ kind: 'sheet', id: sheetId }, { resourceId: 'n1' });
    const questionId = by('2').id;
    const ref = { kind: 'sheet' as const, id: sheetId, questionId };
    expect((await relevantNotes(ref)).link?.resourceId).toBe('n1');
    setNotesLink(ref, { resourceId: 'n2' });
    expect((await relevantNotes(ref)).link?.resourceId).toBe('n2');
    expect(sheet().notesLink?.resourceId).toBe('n1');
    setNotesLink(ref, null);
    expect((await relevantNotes(ref)).link?.resourceId).toBe('n1');
  });
});
