/**
 * Lecture titles shared by the merge (core/src/sync.ts), the migration, the dashboard and the
 * Echo360 overlay. Echo360 auto-titles recordings like "MA270 - 2026-11-02" or "MA270 Mon 2 Nov
 * 10:00": nothing in such a title says what the lecture is about, so it is GENERIC and the app shows
 * "Lecture {index}" instead (the recorded date lives in `recordedAt`).
 */
import type { Lecture, Module } from './types';

/** A Warwick module code with an optional credit suffix: MA258, MA2K4, ST202, CS241, MA258-15. */
export const MODULE_CODE_RE = /\b[A-Z]{2}[0-9][0-9A-Z][0-9](?:-\d{1,2})?\b/g;

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'mon', 'tue', 'tues', 'wed', 'weds', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun'];
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
];
/** Words that carry no topic on their own. */
const FILLER = ['lecture', 'lectures', 'lec', 'lect', 'recording', 'recorded', 'class', 'session', 'untitled', 'am', 'pm', 'at', 'on', 'of', 'the', 'and', 'st', 'nd', 'rd', 'th', 'utc', 'gmt', 'bst'];
const EMPTY_WORDS = new Set([...DAYS, ...MONTHS, ...FILLER]);

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Remove dates, times and module codes. */
function stripDatesAndCodes(s: string): string {
  return s
    .replace(MODULE_CODE_RE, ' ')
    .replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/g, ' ') // 2026-11-02, ISO timestamps
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ') // 02/11/2026
    .replace(/\b\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?/gi, ' ') // 10:00, 10.00am
    .replace(/\b\d{1,2}\s*[ap]\.?m\.?\b/gi, ' '); // 10am
}

/**
 * True when a lecture title says nothing beyond the module, the date and the word "lecture": after
 * removing module codes, the given context phrases (module name, code, Echo360 section name),
 * dates (ISO, "2 Nov", "Nov 2", weekday names), times, numbers and separators, nothing remains.
 * "Lecture 5", "MA270 - 2026-11-02", "MA270 Mon 2 Nov 10:00", "" are generic; "Compactness",
 * "Lecture 5: Compactness" and "Echo title 1" are not.
 */
export function isGenericLectureTitle(title: string | undefined | null, context: (string | undefined | null)[] = []): boolean {
  if (typeof title !== 'string') return true;
  let t = ` ${title.replace(/\s+/g, ' ')} `;
  // Longest phrase first so "Analysis 3" goes before a shorter code inside it.
  const phrases = context
    .filter((c): c is string => typeof c === 'string' && c.trim().length > 1)
    .map((c) => c.trim())
    .sort((a, b) => b.length - a.length);
  for (const p of phrases) t = t.replace(new RegExp(`(^|[^A-Za-z0-9])${escapeRe(p)}(?=$|[^A-Za-z0-9])`, 'gi'), '$1 ');
  t = stripDatesAndCodes(t)
    .replace(/([a-z])(\d)/gi, '$1 $2')
    .replace(/(\d)([a-z])/gi, '$1 $2')
    .toLowerCase();
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.every((w) => /^\d+$/.test(w) || EMPTY_WORDS.has(w));
}

/** Trailing date or time glued onto a title ("Compactness - 2026-11-02", "Groups Mon 2 Nov"). */
const TRAILING_DATE = [
  /[\s\-–—·|,(]*\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\)?\s*$/,
  /[\s\-–—·|,(]*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s*\d{1,2}(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?(?:[,\s]+\d{1,2}:\d{2}(?:\s?[ap]m)?)?\)?\s*$/i,
  /[\s\-–—·|,(]*\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?(?:[,\s]+\d{1,2}:\d{2}(?:\s?[ap]m)?)?\)?\s*$/i,
];

/**
 * The title to show for a lecture: "Lecture {index}" when the stored title is generic (see
 * isGenericLectureTitle), otherwise the stored title without a trailing date and without a leading
 * module code or name.
 */
export function displayLectureTitle(l: Pick<Lecture, 'title' | 'index'>, m?: Pick<Module, 'name' | 'code'> | null): string {
  const fallback = `Lecture ${l.index}`;
  const context = [m?.name, m?.code];
  if (isGenericLectureTitle(l.title, context)) return fallback;
  let t = (l.title ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const before = t;
    for (const re of TRAILING_DATE) t = t.replace(re, '').trim();
    if (t === before) break;
  }
  for (const own of context) {
    if (!own || !own.trim()) continue;
    t = t.replace(new RegExp(`^${escapeRe(own.trim())}\\s*[-–—:·|,]*\\s*`, 'i'), '').trim();
  }
  t = t.replace(/^(Lecture|Lec)\s*(\d+)(?=[A-Za-z])/i, '$1 $2 ').replace(/^[\s\-–—:·|,]+|[\s\-–—:·|,]+$/g, '');
  return t && !isGenericLectureTitle(t, context) ? t : fallback;
}

/* ------------------------------------------------------------------ */
/* Module codes and course names (automatic module discovery)          */
/* ------------------------------------------------------------------ */

/** The first Warwick module code in a text, without its credit suffix ("MA258-15 Analysis" -> "MA258"). */
export function moduleCodeOf(text: string | undefined | null): string | undefined {
  if (typeof text !== 'string') return undefined;
  const m = /\b([A-Z]{2}[0-9][0-9A-Z][0-9])(?:-\d{1,2})?\b/.exec(text);
  return m ? m[1] : undefined;
}

/**
 * A module name from a Moodle course full name or an Echo360 section name: the leading code (and
 * credit suffix, "MA258-15 " / "MA258: "), a trailing code in brackets and trailing year tags
 * ("(2026/27)", "[2026-27]", "2026/27") are removed and spaces collapsed. The code belongs in
 * Module.code. Falls back to `fallback` (or the input) when nothing is left.
 */
export function cleanCourseName(name: string | undefined | null, fallback?: string): string {
  let t = (typeof name === 'string' ? name : '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t
      .replace(/^[A-Z]{2}[0-9][0-9A-Z][0-9](?:-\d{1,2})?\s*[:\-–—|·]?\s*/, '')
      .replace(/\s*[([]\s*[A-Z]{2}[0-9][0-9A-Z][0-9](?:-\d{1,2})?\s*[)\]]\s*$/, '')
      .replace(/\s*[([]\s*(?:19|20)\d{2}(?:\s*[/-]\s*\d{2,4})?\s*[)\]]\s*$/, '')
      .replace(/\s*[-–—:|·,]?\s*(?:19|20)\d{2}\s*[/-]\s*\d{2,4}\s*$/, '')
      .replace(/^[\s\-–—:|·,]+|[\s\-–—:|·,]+$/g, '')
      .trim();
    if (t === before) break;
  }
  return t || (fallback ?? (typeof name === 'string' ? name.trim() : '')) || 'Module';
}
