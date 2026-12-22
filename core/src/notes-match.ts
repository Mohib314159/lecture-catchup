/**
 * "Open relevant notes": which lecture-notes PDF (and page) goes with a lecture or problem sheet.
 * Pure and deterministic: week / lecture numbers for weekly notes, keyword overlap with PDF headings for
 * whole-module notes. Nothing here reads files, and it never looks outside the target's module.
 */
import { normLabel, numberInfo, weekFromSection } from './library';
import type { ISODate, ISODateTime, ModuleId } from './types';

export interface NotesOutlineEntry {
  title: string;
  /** 1-based page. */
  page: number;
}

export interface NotesResource {
  id: string;
  moduleId?: ModuleId;
  title: string;
  fileName?: string;
  /** Week of the Moodle section it sits in. */
  week?: number;
  outline?: NotesOutlineEntry[];
}

export interface NotesTarget {
  kind: 'lecture' | 'sheet';
  moduleId: ModuleId;
  title: string;
  /** Lectures: 1-based order in the module. */
  index?: number;
  /** Teaching week, when known (see teachingWeek / the sheet PDF's Moodle section). */
  week?: number;
  recordedAt?: ISODateTime;
  /** Sheets: text of the detected questions. */
  questionText?: string;
  /** Words that say nothing about the topic (module name and code). */
  ignore?: string;
}

export interface NotesCandidate {
  resourceId: string;
  title: string;
  page?: number;
  /** The PDF heading that matched. */
  heading?: string;
}

export interface NotesMatch {
  best?: { resourceId: string; page?: number };
  confidence: 'high' | 'low' | 'none';
  candidates: NotesCandidate[];
  reason: string;
}

const DAY = 86_400_000;
const mondayOf = (t: number) => {
  const d = new Date(t);
  const day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};

/** Calendar weeks since the module's first recorded lecture, 1-based. Undefined without recording dates. */
export function teachingWeek(recordedAt: ISODateTime | undefined, moduleRecordedAt: (ISODateTime | undefined)[]): number | undefined {
  if (!recordedAt) return undefined;
  const at = Date.parse(recordedAt);
  const times = moduleRecordedAt.map((d) => (d ? Date.parse(d) : NaN)).filter((t) => !Number.isNaN(t));
  if (Number.isNaN(at) || !times.length) return undefined;
  return Math.round((mondayOf(at) - mondayOf(Math.min(...times))) / (7 * DAY)) + 1;
}

const STOP = new Set(
  (
    'the a an and or of to in on for with from by is are be as at we our you this that these those it its if then than ' +
    'lecture lectures lec notes note week chapter section part unit topic sheet sheets problem problems exercise exercises question questions ' +
    'assignment homework introduction intro recap revision overview summary continued cont example examples module course ' +
    'show prove find let give given compute determine state suppose following each any all some which what where when how using use'
  ).split(' '),
);

function keywords(text: string | undefined, ignore: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const w of normLabel(text ?? '').split(' ')) {
    if (w.length < 3 || /^\d+$/.test(w) || STOP.has(w)) continue;
    const stem = w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
    if (!ignore.has(stem) && !STOP.has(stem)) out.add(stem);
  }
  return out;
}

/** An ISO or day/month/year date written in a title or file name. */
function dateIn(text: string): ISODate | undefined {
  const iso = /(20\d\d)-(\d\d)-(\d\d)/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const uk = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d\d)\b/.exec(text);
  return uk ? `${uk[3]}-${uk[2].padStart(2, '0')}-${uk[1].padStart(2, '0')}` : undefined;
}

const localDate = (at: ISODateTime) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const lectureNo = (r: NotesResource) => {
  const m = / (?:lectures?|lec) 0*(\d{1,3}) /.exec(normLabel(`${r.title} ${r.fileName ?? ''}`));
  return m ? Number(m[1]) : undefined;
};
const titledWeek = (r: NotesResource) => weekFromSection(r.title) ?? weekFromSection(r.fileName);

/**
 * Weekly notes: the week in the title, else the Moodle section week. A section week only counts when the
 * module's notes span several weeks, so one whole-module PDF posted under "Week 1" is not "week 1 notes".
 */
function weeksOf(notes: NotesResource[]): (r: NotesResource) => number | undefined {
  const spread = new Set(notes.map((r) => r.week).filter((w) => w !== undefined && w > 0)).size > 1;
  return (r) => titledWeek(r) ?? (spread ? r.week : undefined);
}

export function matchNotes(target: NotesTarget, resources: NotesResource[]): NotesMatch {
  const notes = resources.filter((r) => r.moduleId === target.moduleId);
  if (!notes.length) return { confidence: 'none', candidates: [], reason: 'No lecture notes for this module yet' };
  const plain = (r: NotesResource): NotesCandidate => ({ resourceId: r.id, title: r.title });
  const weekOf = weeksOf(notes);

  // 1. Weekly / per-lecture notes: an exact date, lecture number or week.
  const numbered = (hits: NotesResource[], reason: string): NotesMatch | undefined => {
    if (!hits.length) return undefined;
    return {
      best: { resourceId: hits[0].id },
      confidence: hits.length === 1 ? 'high' : 'low',
      candidates: hits.map(plain),
      reason,
    };
  };
  let exact: NotesMatch | undefined;
  if (target.kind === 'lecture') {
    const date = target.recordedAt ? localDate(target.recordedAt) : undefined;
    exact =
      (date ? numbered(notes.filter((r) => dateIn(`${r.title} ${r.fileName ?? ''}`) === date), 'Same date') : undefined) ??
      (target.index ? numbered(notes.filter((r) => lectureNo(r) === target.index), `Lecture ${target.index}`) : undefined) ??
      (target.week ? numbered(notes.filter((r) => weekOf(r) === target.week), `Week ${target.week}`) : undefined);
  } else {
    const info = numberInfo(target.title);
    const week = target.week ?? info?.n;
    exact = week ? numbered(notes.filter((r) => weekOf(r) === week), `Week ${week}`) : undefined;
  }
  if (exact?.confidence === 'high') return exact;

  // 2. Headings inside the PDFs.
  const ignore = keywords(target.ignore, new Set());
  const query = keywords(target.kind === 'sheet' ? `${target.title} ${target.questionText ?? ''}` : target.title, ignore);
  const scored: Array<NotesCandidate & { score: number; strong: boolean }> = [];
  for (const r of notes) {
    for (const entry of r.outline ?? []) {
      const head = keywords(entry.title, ignore);
      let hits = 0;
      for (const w of head) if (query.has(w)) hits++;
      if (!hits) continue;
      const covers = hits / head.size;
      // A lecture title is short, so both sides should agree; sheet text is long, so only the heading must be covered.
      const score = target.kind === 'lecture' ? (covers + hits / query.size) / 2 : covers * (Math.min(hits, 3) / 3);
      const strong = target.kind === 'lecture' ? (hits >= 2 && score >= 0.6) || score === 1 : hits >= 2 && covers >= 0.75;
      scored.push({ resourceId: r.id, title: r.title, page: entry.page, heading: entry.title, score, strong });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.page! - b.page!);
  const top = scored[0];
  const candidates: NotesCandidate[] = [];
  const seen = new Set<string>();
  for (const c of [...(exact?.candidates ?? []), ...scored]) {
    const key = `${c.resourceId}:${c.page ?? ''}`;
    if (seen.has(key) || candidates.length >= 6) continue;
    seen.add(key);
    candidates.push({ resourceId: c.resourceId, title: c.title, page: c.page, heading: c.heading });
  }
  if (top) {
    const unique = !scored.some((c, i) => i > 0 && c.score === top.score && (c.resourceId !== top.resourceId || c.page !== top.page));
    const high = !exact && top.strong && unique;
    return {
      best: exact?.best ?? { resourceId: top.resourceId, page: top.page },
      confidence: high ? 'high' : 'low',
      candidates,
      reason: exact?.reason ?? `Heading “${top.heading}”`,
    };
  }
  if (exact) return exact;

  // 3. No evidence: offer what there is.
  return {
    best: notes.length === 1 ? { resourceId: notes[0].id } : undefined,
    confidence: notes.length === 1 ? 'low' : 'none',
    candidates: notes.slice(0, 6).map(plain),
    reason: notes.length === 1 ? 'The only notes PDF for this module' : 'No clear match',
  };
}
