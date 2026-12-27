/**
 * Ticking work on and off, the one way for every page. A part of something bumps the student's own progress (never
 * measured coverage), a whole one marks it done. What was ticked is on the ledger with the time it had, so every page
 * shows the same finished work, and taking it back restores what there was.
 */
import { lectureProgress, type AppState, type ISODate, type PlanTask, type TaskKind } from '@core';
import { actions, getState, mutate } from '../../state/store';
import { ledger, type LedgerEntry } from './ledger';
import type { Row } from './model';

const ALMOST = 0.98;

/** A block of the plan. Pass `isPartial: false` to finish the whole item. */
export type Block = Pick<PlanTask, 'kind' | 'refId' | 'moduleId' | 'title' | 'minutes' | 'fraction' | 'isPartial' | 'late' | 'url'>;

export function toggleRow(row: Row, today: ISODate) {
  if (!row.done) tickBlock(row, today);
  else if (row.entry) takeBack(row.entry, today);
  else if (row.kind === 'lecture') actions.setLectureDone(row.refId, false);
  else actions.setSheetDone(row.refId, false);
}

/** Tick a block off. `finished` when that was the last of the item; `undo` puts everything back. */
export function tickBlock(b: Block, today: ISODate): { finished: boolean; undo: () => void } {
  const s = getState();
  const lecture = b.kind === 'lecture' ? s.lectures.find((l) => l.id === b.refId) : undefined;
  const sheet = b.kind === 'sheet' ? s.sheets.find((x) => x.id === b.refId) : undefined;
  const item = lecture ?? sheet;
  if (!item || item.done) return { finished: false, undo: () => undefined };
  // A block's fraction is of what was left when the day was planned.
  const had = lecture ? lectureProgress(lecture) : Math.min(1, Math.max(0, sheet!.progress));
  const after = b.isPartial ? had + b.fraction * (1 - had) : 1;
  const finished = after >= ALMOST;
  const entry: LedgerEntry = {
    kind: b.kind,
    refId: b.refId,
    moduleId: b.moduleId,
    title: b.title,
    minutes: b.minutes,
    fraction: b.fraction,
    isPartial: b.isPartial,
    completedItem: finished,
    prev: lecture ? (lecture.manualFraction ?? 0) : sheet!.progress,
    set: after,
    share: after - had,
    late: b.late,
    url: b.url,
    at: Math.max(Date.now(), ...ledger.entries(today).map((e) => e.at + 1)),
  };
  ledger.add(today, entry);
  if (finished) finish(b.kind, b.refId, true);
  else mutate((st) => withPart(withProgress(st, b.kind, b.refId, after), today, b.kind, b.minutes));
  return { finished, undo: () => takeBack(entry, today) };
}

function takeBack(e: LedgerEntry, today: ISODate) {
  // Already taken back, here or on another page.
  if (!ledger.entries(today).some((x) => x.at === e.at)) return;
  ledger.remove(today, e.at);
  if (e.completedItem) {
    finish(e.kind, e.refId, false);
    return;
  }
  mutate((s) => {
    const item = e.kind === 'lecture' ? s.lectures.find((l) => l.id === e.refId) : s.sheets.find((x) => x.id === e.refId);
    if (!item) return s;
    const now = 'progress' in item ? item.progress : (item.manualFraction ?? 0);
    // Nothing else changed it since: exactly as it was. Otherwise only this block's share goes.
    const back = Math.abs(now - (e.set ?? Math.min(1, e.prev + e.fraction))) < 1e-6 ? e.prev : Math.max(0, now - (e.share ?? e.fraction));
    return withPart(withProgress(s, e.kind, e.refId, back), today, e.kind, -e.minutes);
  });
}

function finish(kind: TaskKind, id: string, done: boolean) {
  if (kind === 'lecture') actions.setLectureDone(id, done);
  else actions.setSheetDone(id, done);
}

function withProgress(s: AppState, kind: TaskKind, id: string, to: number): AppState {
  return kind === 'lecture'
    ? { ...s, lectures: s.lectures.map((l) => (l.id === id ? { ...l, manualFraction: to } : l)) }
    : { ...s, sheets: s.sheets.map((x) => (x.id === id ? { ...x, progress: to } : x)) };
}

/** Minutes ticked off in parts today, so that the planner does not fill that time again. */
function withPart(s: AppState, date: ISODate, kind: TaskKind, minutes: number): AppState {
  const was = s.doneParts?.date === date ? s.doneParts : { date, lecture: 0, sheet: 0 };
  const now = { ...was, [kind]: Math.max(0, was[kind] + minutes) };
  const { doneParts: _old, ...rest } = s;
  return now.lecture || now.sheet ? { ...rest, doneParts: now } : rest;
}
