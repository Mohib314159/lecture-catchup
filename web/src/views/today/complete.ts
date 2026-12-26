/** Ticking rows on and off. Partial blocks bump manual progress (never measured coverage); whole blocks mark the item done (lecture coverage is never reset). */
import type { ISODate } from '@core';
import { actions, getState } from '../../state/store';
import { ledger, type LedgerEntry } from './ledger';
import type { Row } from './model';

const ALMOST = 0.98;

/**
 * Take back a partial lecture block ticked by hand: restore the manual fraction it replaced, but only
 * if nothing else changed it since. Measured coverage (watchedFraction) is never written from the app.
 * Completion itself always goes through setLectureDone, which never touches coverage.
 */
export function undoLecturePartial(id: string, setTo: number, back: number) {
  const l = getState().lectures.find((x) => x.id === id);
  if (l && Math.abs((l.manualFraction ?? 0) - setTo) < 1e-6) actions.updateLecture(id, { manualFraction: back });
}

export function toggleRow(row: Row, today: ISODate) {
  if (row.done) undo(row, today);
  else complete(row, today);
}

function complete(row: Row, today: ISODate) {
  const st = getState();
  const prev =
    row.kind === 'lecture'
      ? st.lectures.find((l) => l.id === row.refId)?.manualFraction ?? 0
      : st.sheets.find((x) => x.id === row.refId)?.progress ?? 0;
  const after = row.isPartial ? Math.min(1, prev + row.fraction) : 1;
  const completedItem = !row.isPartial || after >= ALMOST;

  ledger.add(today, {
    kind: row.kind,
    refId: row.refId,
    moduleId: row.moduleId,
    title: row.title,
    minutes: row.minutes,
    fraction: row.fraction,
    isPartial: row.isPartial,
    completedItem,
    prev,
    late: row.late,
    url: row.url,
    at: Date.now(),
  });

  if (row.kind === 'lecture') {
    if (completedItem) actions.setLectureDone(row.refId, true);
    else actions.updateLecture(row.refId, { manualFraction: after });
  } else {
    if (completedItem) actions.setSheetDone(row.refId, true);
    else actions.updateSheet(row.refId, { progress: after });
  }
}

function undo(row: Row, today: ISODate) {
  const e = row.entry;
  if (e) ledger.remove(today, e.at);
  else ledger.removeRef(today, row.kind, row.refId);

  if (row.kind === 'lecture') {
    // Completion and coverage are separate: unticking never touches measured coverage. Only a partial
    // block ticked here (which bumped manualFraction) has its share taken back off.
    const lec = getState().lectures.find((l) => l.id === row.refId);
    const wasCompletion = !e || !e.isPartial || e.completedItem;
    if (lec?.done && wasCompletion) actions.setLectureDone(row.refId, false);
    if (e?.isPartial && !e.completedItem) {
      const now = lec?.manualFraction ?? 0;
      const back = takeBack(e, now);
      if (lec && back !== now) actions.updateLecture(row.refId, { manualFraction: back });
    }
    return;
  }
  // Sheets: progress is the app's own record.
  const cur = getState().sheets.find((x) => x.id === row.refId);
  if (!cur) return;
  if (cur.done) actions.setSheetDone(row.refId, false);
  if (e) actions.updateSheet(row.refId, { progress: e.completedItem ? e.prev : takeBack(e, cur.progress) });
}

/** What a part-done item had before this block was ticked. If other parts were ticked since, only this one's share goes. */
function takeBack(e: LedgerEntry, now: number): number {
  return Math.abs(now - Math.min(1, e.prev + e.fraction)) < 1e-6 ? e.prev : Math.max(0, now - e.fraction);
}
