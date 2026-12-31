/**
 * What the top of Today says and does, in words, for every look: the one thing to do now, one big action
 * and a few quiet ones. Each look only decides how it is drawn. Every number comes from the plan or the timers.
 */
import { formatClock, formatDate, formatMin, pct } from '../../../lib/format';
import { isProblemSheet } from '../../../lib/sheetWord';
import type { SessionSnapshot } from '../../../state/session';
import { session } from '../../../state/session';
import { timer, type TimerSnapshot } from '../../../state/timer';
import { dayDoneWords, type DayDone, type Row } from '../model';
import { openRow, startTimerFor } from '../NextUpCard';

export interface HeroAction {
  label: string;
  title?: string;
  /** Missing: the action is shown but cannot be used (the title says why). */
  run?: () => void;
  icon?: 'play' | 'check' | 'open';
}

export type HeroState = 'next' | 'timing' | 'session' | 'day-done' | 'caught-up';

export interface Hero {
  state: HeroState;
  /** The module's colour, when the hero is about one module. */
  color?: string;
  /** "Algebra, lecture 18 of 30" */
  place: string;
  late?: boolean;
  title: string;
  detail: string;
  /** The big number, in parts: [20, 'min left'] or [1, 'h'] [4, 'min']. */
  number?: { n: string; unit: string }[];
  /** A running clock takes the number's place. */
  clock?: { text: string; note: string; over: boolean };
  /** 0..1 along the bottom: how much is watched, or the timer against the plan. */
  progress?: { value: number; label: string };
  primary?: HeroAction;
  links: HeroAction[];
}

/** Below this a saved position is "just opened"; same limit as the resume card. */
const POSITION_MIN_SEC = 30;

const speed = (x: number) => `${Number(x.toFixed(2))}×`;

/** Always at least mm:ss: '00:42', '12:34', '1:02:34'. */
function mmss(sec: number) {
  const s = formatClock(sec);
  return s.length === 4 ? `0${s}` : s;
}

/** 20 -> [20 min], 64 -> [1 h][4 min], 120 -> [2 h]. `tail` goes on the last unit ("min left"). */
export function numberParts(min: number, tail = ''): { n: string; unit: string }[] {
  const total = Math.max(0, Math.round(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const end = (unit: string) => (tail ? `${unit} ${tail}` : unit);
  if (h === 0) return [{ n: String(m), unit: end('min') }];
  if (m === 0) return [{ n: String(h), unit: end('h') }];
  return [
    { n: String(h), unit: 'h' },
    { n: String(m), unit: end('min') },
  ];
}

/** Where opening this lecture will pick up, if it was left part way through. */
export function resumesAt(row: Row): number | null {
  const l = row.lecture;
  if (row.kind !== 'lecture' || !l || !row.url || !l.positionSec || l.positionSec < POSITION_MIN_SEC) return null;
  if (l.durationMin > 0 && l.positionSec > l.durationMin * 60 - 60) return null;
  return l.positionSec;
}

export function placeOf(row: Row, lectureCount: number): string {
  if (row.kind === 'lecture' && row.lecture) {
    return lectureCount > 0 && row.lecture.index <= lectureCount
      ? `${row.moduleName}, lecture ${row.lecture.index} of ${lectureCount}`
      : `${row.moduleName}, lecture ${row.lecture.index}`;
  }
  const part = row.part && row.part.n > 1 ? `, part ${row.part.k} of ${row.part.n}` : '';
  return `${row.moduleName}${isProblemSheet(row.title, row.module) ? ', problem sheet' : ''}${part}`;
}

export function detailOf(row: Row): string {
  if (row.kind === 'lecture' && row.lecture) {
    const at = `at ${speed(row.module?.playbackSpeed ?? 1)} speed, notes included.`;
    if (row.coverageNote) return `${row.coverageNote}.`;
    const w = row.watchedFraction;
    const pos = resumesAt(row);
    const part = w > 0.01 && w < 0.99 ? `${pct(w)} ${row.markedByHand ? 'marked done' : 'watched'}` : '';
    if (pos) return `Stopped at ${formatClock(pos)}${part ? `, ${part}` : ''}. Time left is ${at}`;
    if (part) return `${part}. Time left is ${at}`;
    return `${formatMin(row.lecture.durationMin)} recording. Time is ${at}`;
  }
  if (row.sheet) {
    const out: string[] = [];
    if (row.minutes < row.sheet.estMin - 1) out.push(`${formatMin(row.minutes)} of about ${formatMin(row.sheet.estMin)} in all`);
    else out.push(`About ${formatMin(row.sheet.estMin)}`);
    if (row.sheet.progress > 0.01 && !row.sheet.done) out.push(`${pct(row.sheet.progress)} done`);
    if (row.sheet.dueDate) out.push(`due ${formatDate(row.sheet.dueDate, 'short')}`);
    return `${out.join(', ')}.`;
  }
  return '';
}

const isRunning = (t: TimerSnapshot, row: Row) => t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;

/** The hero for a task: next up, or being timed. */
export function taskHero(
  row: Row,
  o: { t: TimerSnapshot; lectureCount: number; canStartSession: boolean; onToggle: (r: Row) => void; onStop: () => void },
): Hero {
  const lecture = row.kind === 'lecture';
  const canOpen = !lecture || !!row.url;
  const openLabel = lecture ? 'Open lecture' : 'Open sheet';
  const open: HeroAction = canOpen
    ? { label: openLabel, title: `${openLabel} without starting a session (Enter)`, run: () => openRow(row) }
    : { label: openLabel, title: 'There is no recording link for this one. Watch it where you normally do, then press Mark done' };
  const base = { color: row.color, place: placeOf(row, o.lectureCount), late: row.late, title: row.title };

  if (isRunning(o.t, row)) {
    const planned = Math.max(60, row.minutes * 60);
    const over = o.t.elapsedSec > planned;
    return {
      ...base,
      state: 'timing',
      place: `In progress. ${base.place}`,
      detail: detailOf(row),
      clock: {
        text: mmss(o.t.elapsedSec),
        note: over ? `${formatMin((o.t.elapsedSec - planned) / 60)} over the ${formatMin(row.minutes)} planned` : `of ${formatMin(row.minutes)} planned`,
        over,
      },
      progress: { value: Math.min(1, o.t.elapsedSec / planned), label: 'Time against plan' },
      primary: { label: 'Mark done', icon: 'check', title: 'Mark done and log the time (X)', run: () => o.onToggle(row) },
      links: [
        ...(canOpen ? [open] : []),
        { label: 'Stop', title: 'Stop and log the time (T)', run: o.onStop },
        { label: 'Discard', title: 'Stop without logging', run: () => timer.discard() },
      ],
    };
  }

  const pos = resumesAt(row);
  const done: HeroAction = { label: 'Mark done', title: 'Mark done (X)', run: () => o.onToggle(row) };
  const time: HeroAction = { label: 'Time it', title: 'Start a timer only (T)', run: () => startTimerFor(row) };
  const primary: HeroAction = o.canStartSession
    ? { label: pos ? `Resume at ${formatClock(pos)}` : 'Start studying', icon: 'play', title: "Opens this, runs the timer and moves through today's list", run: () => session.start() }
    : canOpen
      ? { label: pos ? `Resume at ${formatClock(pos)}` : openLabel, icon: 'open', title: `${openLabel} (Enter)`, run: () => openRow(row) }
      : { label: 'Start timer', icon: 'play', title: 'Start timer (T)', run: () => startTimerFor(row) };
  const part = lecture && row.watchedFraction > 0.01 && row.watchedFraction < 0.99;
  return {
    ...base,
    state: 'next',
    detail: detailOf(row),
    number: numberParts(row.minutes, part || (row.sheet?.progress ?? 0) > 0.01 ? 'left' : ''),
    progress: part ? { value: row.watchedFraction, label: row.markedByHand ? 'Marked done' : 'Watched' } : undefined,
    primary,
    // The big button already opens it (no session) or times it (nothing to open): don't say it twice.
    links: [done, ...(!o.canStartSession && canOpen ? [] : [open]), ...(!o.canStartSession && !canOpen ? [] : [time])],
  };
}

/** The hero while a study session is live: where it is, and the way back. */
export function sessionHero(snap: SessionSnapshot, moduleName: string, color: string): Hero {
  const paused = snap.phase === 'paused' || snap.phase === 'break';
  const label = snap.phase === 'break' ? 'On a break' : snap.phase === 'paused' ? 'Paused' : snap.phase === 'transition' ? 'Choose what is next' : 'Studying now';
  const running = snap.phase === 'running';
  // Pausing keeps the numbers where they were; only a break or a finished task clears them.
  const timed = running || snap.phase === 'paused';
  const over = snap.estMin > 0 && snap.elapsedSec > snap.estMin * 60;
  return {
    state: 'session',
    color: color || undefined,
    place: moduleName ? `${label}. ${moduleName}` : label,
    title: snap.current?.title ?? 'Session',
    detail: '',
    ...(timed ? { clock: { text: mmss(snap.elapsedSec), note: snap.estMin > 0 ? `of ${formatMin(snap.estMin)} planned` : '', over } } : {}),
    ...(timed && snap.estMin > 0 ? { progress: { value: Math.min(1, snap.elapsedSec / (snap.estMin * 60)), label: 'Time against plan' } } : {}),
    primary: { label: paused ? 'Resume' : 'Back to it', icon: paused ? 'play' : 'open', run: () => (paused ? session.resume() : session.reopenCurrent()) },
    links: running ? [{ label: 'Pause', run: () => session.pause() }] : [],
  };
}

/** Today's list is finished (or today is a day off) but work remains. */
export function dayDoneHero(o: DayDone): Hero {
  const first = o.tomorrow?.tasks[0];
  return {
    state: 'day-done',
    place: 'Today',
    title: o.count > 0 ? "Today's list is done" : 'Nothing planned today',
    detail: dayDoneWords(o),
    primary: first
      ? { label: 'Start it early', icon: 'play', title: `Start the timer on ${first.title}`, run: () => startTimerFor(first) }
      : o.count === 0 && o.empty === 'no-hours'
        ? { label: 'Set your hours', run: () => (window.location.hash = '#/settings') }
        : undefined,
    links: [],
  };
}

/** Nothing left at all. */
export function caughtUpHero(studied: string): Hero {
  return {
    state: 'caught-up',
    place: 'Today',
    title: 'All caught up',
    detail: `Every lecture and sheet is done. ${studied} studied in total.`,
    primary: { label: 'See insights', run: () => (window.location.hash = '#/insights') },
    links: [],
  };
}
