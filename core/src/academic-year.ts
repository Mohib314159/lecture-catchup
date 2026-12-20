/**
 * Academic years (UK: August to July). Used to import only the current year's Moodle courses and
 * Echo360 sections, so last year's modules do not inflate the backlog. Pure.
 *
 * A course's year comes from, in order:
 *  1. a year tag in its full name, short name or id number: "2026/27", "2026-27", "2026/2027", "(26/27)";
 *  2. its Moodle start date (a course that starts in July belongs to the year that begins in August);
 *  3. otherwise unknown, which counts as current (never hide a course on no evidence).
 */

/** First calendar year of the academic year a date falls in: Aug 2026 .. Jul 2027 -> 2026. */
export function academicYearOf(date: Date | number | string): number {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 7 ? y : y - 1;
}

/** "2026/27" */
export function academicYearLabel(startYear: number): string {
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** Start years named by year tags in a text ("2025/26" -> 2025). Only consecutive pairs count. */
export function yearTagsIn(text: string | undefined | null): number[] {
  if (typeof text !== 'string' || !text) return [];
  const out = new Set<number>();
  const long = /(?:^|[^0-9])(20\d{2})\s*[/\-–_]\s*(?:20)?(\d{2})(?![0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = long.exec(text))) {
    const a = Number(m[1]);
    if (Number(m[2]) === (a + 1) % 100) out.add(a);
  }
  // Two-digit form only inside brackets or as a whole word: "(25/26)", "[25-26]", "AY 25/26".
  const short = /(?:^|[\s([{_])(\d{2})\s*[/\-–]\s*(\d{2})(?=$|[\s)\]}_,.])/g;
  while ((m = short.exec(text))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a >= 15 && a <= 60 && b === (a + 1) % 100) out.add(2000 + a);
  }
  return [...out];
}

export interface CourseYearInput {
  fullname?: string;
  shortname?: string;
  idnumber?: string;
  /** Moodle start date, unix seconds (0 or missing: not set). */
  startdate?: number;
  /** Moodle end date, unix seconds (0 or missing: not set). */
  enddate?: number;
}

export interface CourseYear {
  /** Start year of the course's academic year, if known. */
  year?: number;
  source: 'tag' | 'startdate' | 'enddate' | 'unknown';
}

const DAY_S = 86_400;

/** Which academic year a Moodle course belongs to, from its tags or dates. */
export function courseAcademicYear(c: CourseYearInput): CourseYear {
  const tags = [...yearTagsIn(c.fullname), ...yearTagsIn(c.shortname), ...yearTagsIn(c.idnumber)];
  const unique = [...new Set(tags)];
  // One year named: that year. Several different ones ("2025/26 and 2026/27" combined page): the latest.
  if (unique.length) return { year: Math.max(...unique), source: 'tag' };
  if (typeof c.startdate === 'number' && Number.isFinite(c.startdate) && c.startdate > 0) {
    // Courses are often opened a few weeks early: a July start belongs to the year that starts in August.
    return { year: academicYearOf((c.startdate + 31 * DAY_S) * 1000), source: 'startdate' };
  }
  if (typeof c.enddate === 'number' && Number.isFinite(c.enddate) && c.enddate > 0) {
    // Ended by 31 July of year Y: belonged to the year starting Y-1 at the latest.
    return { year: academicYearOf((c.enddate - 14 * DAY_S) * 1000), source: 'enddate' };
  }
  return { source: 'unknown' };
}

export type YearScope = 'current' | 'past' | 'future' | 'unknown';

/** Whether a course is this academic year's (relative to `now`). Unknown counts as current for callers. */
export function courseYearScope(c: CourseYearInput, now: Date | number | string): { scope: YearScope; year?: number; source: CourseYear['source'] } {
  const cy = courseAcademicYear(c);
  if (cy.year === undefined) return { scope: 'unknown', source: cy.source };
  const cur = academicYearOf(now);
  // The start date decides. Last year's courses still listed as "in progress" are exactly the ones
  // whose end date is blank or years away (Moodle's default is start + 1 year), so an end date only
  // counts for a course opened early in the summer just before this year (from 1 May) that runs on into it.
  if (cy.source === 'startdate' && cy.year === cur - 1 && typeof c.startdate === 'number' && c.startdate * 1000 >= Date.UTC(cur, 4, 1)
    && typeof c.enddate === 'number' && c.enddate > 0 && academicYearOf(c.enddate * 1000) >= cur) {
    return { scope: 'current', year: cur, source: 'enddate' };
  }
  return { scope: cy.year === cur ? 'current' : cy.year < cur ? 'past' : 'future', year: cy.year, source: cy.source };
}

/**
 * An Echo360 section's academic year: a year in its name ("MA270 (2026/27)", as Warwick's Echo360
 * names them), else the year of its latest recording. Undefined when neither is known.
 */
export function echoSectionYear(section: { name?: string; lessons?: Array<{ startISO?: string }> } | null | undefined): number | undefined {
  const tags = yearTagsIn(section?.name);
  if (tags.length) return Math.max(...tags);
  const years: number[] = [];
  for (const l of Array.isArray(section?.lessons) ? section!.lessons : []) {
    const t = typeof l?.startISO === 'string' ? Date.parse(l.startISO) : NaN;
    if (Number.isFinite(t)) years.push(academicYearOf(t));
  }
  return years.length ? Math.max(...years) : undefined;
}

/** True only on evidence that a section belongs to an earlier academic year than `now`. */
export function isPastEchoSection(section: Parameters<typeof echoSectionYear>[0], now: Date | number | string): boolean {
  const y = echoSectionYear(section);
  return y !== undefined && y < academicYearOf(now);
}
