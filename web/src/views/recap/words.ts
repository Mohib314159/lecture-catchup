/** The recap in words. */
import { diffDays, weekday, type ISODate } from '@core';
import { formatMin } from '../../lib/format';
import { dayMonth, hours, plural } from '../../share/words';
import type { RecapFacts } from '../../share/types';
import type { Bar, Period, Recap, Unit } from './facts';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const UNIT_NAME: Record<Period['unit'], string> = { week: 'week', month: 'month', term: 'term' };

/** '21 to 27 December', '30 November to 6 December', 'December', 'Since 5 October'. With the year once it is half a year ago. */
export function datesOf(p: Period, today: ISODate): string {
  const year = diffDays(p.to, today) > 180 ? ` ${p.to.slice(0, 4)}` : '';
  if (p.unit === 'month') return MONTHS[Number(p.from.slice(5, 7)) - 1] + year;
  if (p.unit === 'term' && p.to >= today) return `Since ${dayMonth(p.from)}`;
  const [a, b] = [dayMonth(p.from), dayMonth(p.to)];
  const sameMonth = p.from.slice(0, 7) === p.to.slice(0, 7);
  return `${sameMonth ? a.split(' ')[0] : a} to ${b}${year}`;
}

export const amount = (min: number): string => (min >= 600 ? `${Math.round(min / 60)}h` : formatMin(Math.max(1, Math.round(min))));

/** 'Mon 21' for a day, '19 to 25' for a week of a month, '19 Oct' for a week of a term. */
export function barName(b: Bar, unit: Unit): string {
  const day = Number(b.date.slice(8));
  if (unit === 'week') return `${DAYS[weekday(b.date)].slice(0, 3)} ${day}`;
  if (unit === 'month') return b.to === b.date ? String(day) : `${day} to ${Number(b.to.slice(8))}`;
  return `${day} ${MONTHS[Number(b.date.slice(5, 7)) - 1].slice(0, 3)}`;
}

/** What was finished, else what was studied. */
export function doneOf(r: Recap): string[] {
  const done = [r.lectures && plural(r.lectures, 'lecture'), r.sheets && plural(r.sheets, 'sheet')].filter((x): x is string => !!x);
  return done.length ? done : [r.studyMin >= 1 ? `${amount(r.studyMin)} studied` : r.questions.tried ? `${plural(r.questions.tried, 'question')} tried` : 'Nothing yet'];
}

export const headline = (r: Recap): string => doneOf(r).join(', ');

export function detail(r: Recap): string {
  if (r.studyMin < 1) return '';
  const days = `n ${plural(r.days, 'day')}.`;
  return r.lectures + r.sheets > 0 ? `${hours(r.studyMin)} of studying o${days}` : `O${days}`;
}

export interface Note {
  id: 'saved' | 'confusing' | 'longest' | 'questions' | 'behind';
  name: string;
  what: string;
  more?: string;
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** Beside the modules. One line for each thing that happened, none for what did not. */
export function notesOf(r: Recap, today: ISODate): Note[] {
  const out: Note[] = [];
  const going = r.period.to >= today;
  if (r.confusing) out.push({ id: 'confusing', name: 'Most confusing', what: r.confusing.title, more: `Marked ${times(r.confusing.marks)}${r.marks.cleared ? `. ${r.marks.cleared} of ${r.marks.made} marks cleared up` : ''}` });
  if (r.longest) out.push({ id: 'longest', name: 'Longest question', what: `${/^\d/.test(r.longest.label) ? `Question ${r.longest.label}` : r.longest.label}, ${formatMin(r.longest.min)}`, more: r.longest.sheet });
  const { tried, alone, helped } = r.questions;
  if (tried) out.push({ id: 'questions', name: 'Questions', what: `${tried} tried`, more: [alone ? `${alone} solved alone` : '', helped ? `${helped} with help` : ''].filter(Boolean).join(', ') || undefined });
  if (r.backlog && r.backlog.after < r.backlog.before) out.push({ id: 'behind', name: 'Lectures behind', what: `${r.backlog.after || 'None'} ${going ? 'now' : 'at the end'}`, more: `${r.backlog.before} when the ${UNIT_NAME[r.period.unit]} began` });
  return out;
}

/** What goes on the picture: the figures, and nothing that says which university, module or lecture. */
export function factsOf(r: Recap, today: ISODate): Omit<RecapFacts, 'details'> {
  const items: RecapFacts['items'] = [];
  const finished = r.lectures + r.sheets > 0;
  if (r.savedMin) items.push({ n: amount(r.savedMin), label: 'saved by playing faster' });
  if (r.studyMin >= 1 && finished) items.push({ n: amount(r.studyMin), label: `studied, on ${plural(r.days, 'day')}` });
  if (r.questions.alone) items.push({ n: String(r.questions.alone), label: r.questions.alone === 1 ? 'question solved alone' : 'questions solved alone' });
  if (r.marks.cleared) items.push({ n: String(r.marks.cleared), label: r.marks.cleared === 1 ? 'confusing thing cleared up' : 'confusing things cleared up' });
  const order = r.modules.map((m) => m.id);
  return {
    title: `My ${UNIT_NAME[r.period.unit]}`,
    done: doneOf(r),
    dates: datesOf(r.period, today),
    items: items.slice(0, 3),
    stacks: r.bars.map((b) => b.blocks.map((x) => ({ sheet: x.kind === 'sheet', m: order.indexOf(x.moduleId) }))),
    behind: r.backlog && r.backlog.after < r.backlog.before ? { before: r.backlog.before, after: r.backlog.after } : null,
    estimate: !!r.savedMin,
  };
}

export const altOf = (f: Omit<RecapFacts, 'details'>): string =>
  `${f.title}, ${f.dates}. ${[f.done.join(', '), ...f.items.map((i) => `${i.n} ${i.label}`)].join('. ')}.${f.behind ? ` ${plural(f.behind.before, 'lecture')} behind, now ${f.behind.after}.` : ''}`;
