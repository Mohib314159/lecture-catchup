/** Ticking rows on and off. Partial blocks bump progress; whole blocks mark the item done. */
import type { ISODate } from '@core';
import { actions } from '../../state/store';
import { ledger } from './ledger';
import type { Row } from './model';

const ALMOST = 0.98;

export function toggleRow(row: Row, today: ISODate) {
  if (row.done) undo(row, today);
  else complete(row, today);
}

function complete(row: Row, today: ISODate) {
  const prev = row.kind === 'lecture' ? row.lecture?.watchedFraction ?? 0 : row.sheet?.progress ?? 0;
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
    else actions.updateLecture(row.refId, { watchedFraction: after });
  } else {
    if (completedItem) actions.setSheetDone(row.refId, true);
    else actions.updateSheet(row.refId, { progress: after });
  }
}

function undo(row: Row, today: ISODate) {
  const e = row.entry;
  const cur = row.kind === 'lecture' ? row.lecture?.watchedFraction ?? 1 : row.sheet?.progress ?? 1;
  // Partial block: take its share back off. Whole block: restore what it was before. Unknown: start over.
  const back = e ? (e.isPartial ? Math.max(0, cur - e.fraction) : e.prev) : 0;
  if (e) ledger.remove(today, e.at);
  else ledger.removeRef(today, row.kind, row.refId);

  if (row.kind === 'lecture') {
    actions.updateLecture(row.refId, { done: false, doneAt: undefined, watchedFraction: back });
  } else {
    actions.updateSheet(row.refId, { done: false, doneAt: undefined, progress: back });
  }
}
