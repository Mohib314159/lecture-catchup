import type { EchoLessonSnapshot, EchoSectionSnapshot } from '@core';

const ID_TIMES = /_(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)_(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, mo: number, d: number, h: number, mi: number) =>
  `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00.000`;

/** Parse an ISO-ish local string to epoch ms treating it as UTC (only differences matter). */
function ms(s?: string): number | undefined {
  if (!s) return undefined;
  const t = Date.parse(s.endsWith('Z') ? s : s + 'Z');
  return Number.isNaN(t) ? undefined : t;
}

export function sectionIdFromUrl(url: string): string | undefined {
  try {
    return new URL(url).pathname.match(/\/section\/([^/]+)/)?.[1];
  } catch {
    return url.match(/\/section\/([^/?#]+)/)?.[1];
  }
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'echo360.org.uk';
  }
}

/** Fallback: pull a date and time range out of free text like "Tuesday, 6 October 2026 10:00 - 11:00". */
export function parseDateTimeText(text: string): { startISO?: string; endISO?: string } {
  const t = text.replace(/\s+/g, ' ');
  let y: number | undefined, mo: number | undefined, d: number | undefined;
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = t.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/))) {
    mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    [d, y] = [+m[1], +m[3]];
  } else if ((m = t.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) {
    mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    [d, y] = [+m[2], +m[3]];
  }
  if (!y || !mo || !d) return {};
  const tm = [...t.matchAll(/(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/g)];
  if (!tm.length) return { startISO: iso(y, mo, d, 0, 0) };
  const conv = (x: RegExpMatchArray) => {
    let h = +x[1];
    const ap = x[3]?.toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return iso(y!, mo!, d!, h, +x[2]);
  };
  return { startISO: conv(tm[0]), endISO: tm[1] ? conv(tm[1]) : undefined };
}

const TITLE_SELECTORS = [
  '.header', '.title', '[class*="title" i]', '[class*="name" i]', 'h2', 'h3', 'h4',
];

function rowTitle(row: Element): string | undefined {
  for (const sel of TITLE_SELECTORS) {
    let els: Element[] = [];
    try { els = Array.from(row.querySelectorAll(sel)); } catch { continue; }
    for (const el of els) {
      if (el.querySelector('.date, [class*="date" i]') && el.children.length > 2) continue;
      const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (t && t.length < 200) return t;
    }
  }
  return undefined;
}

function courseName(doc: Document): string {
  const h1 = (doc.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (h1) return h1;
  const title = (doc.title ?? '').replace(/\s+/g, ' ').trim();
  const stripped = title.replace(/\s*[|\-–—]\s*Echo360.*$/i, '').replace(/^Echo360\s*[|\-–—]\s*/i, '').trim();
  return stripped || title || 'Echo360 course';
}

const NOT_A_COURSE = /\b(sign[ -]?in|log[ -]?in|single sign|not found|404|403|forbidden|access denied|something went wrong|unavailable|error|session (?:has )?expired)\b/i;

/**
 * True when the document looks like a section page that really loaded (so "zero lessons" is a fact,
 * not a page that has not rendered yet, an error page or a sign-in page). Needs rendered text, a
 * course name (h1 or title) and no sign-in / error wording in the headline or a short page.
 */
export function isLoadedSection(doc: Document): boolean {
  try {
    if (!doc.body || doc.querySelector('input[type="password"]')) return false;
    const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return false;
    const h1 = (doc.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const title = (doc.title ?? '').replace(/\s+/g, ' ').trim();
    const name = h1 || title.replace(/\s*[|\-–—]\s*Echo360.*$/i, '').replace(/^Echo360\s*[|\-–—]\s*/i, '').trim();
    if (!name || /^echo360$/i.test(name)) return false;
    if (NOT_A_COURSE.test(h1) || NOT_A_COURSE.test(title)) return false;
    if (text.length < 400 && NOT_A_COURSE.test(text)) return false;
    return true;
  } catch {
    return false;
  }
}

export function findRows(root: ParentNode): Element[] {
  let rows: Element[] = [];
  try {
    rows = Array.from(root.querySelectorAll('[data-test-lessonid]'));
  } catch { /* ignore */ }
  if (!rows.length) return [];
  // Keep outermost-per-id: a row may contain descendants carrying the attribute.
  return rows.filter((r) => {
    const p = r.parentElement?.closest('[data-test-lessonid]');
    return !p || p.getAttribute('data-test-lessonid') !== r.getAttribute('data-test-lessonid');
  });
}

export function isFutureRow(row: Element): boolean {
  const cls = row.classList;
  if (cls.contains('future') || cls.contains('live')) return true;
  return false;
}

export function parseSection(doc: Document, url: string, now: Date = new Date()): EchoSectionSnapshot | null {
  try {
    const sectionId = sectionIdFromUrl(url);
    if (!sectionId) return null;
    const host = hostFromUrl(url);
    const seen = new Set<string>();
    const raw: Array<Omit<EchoLessonSnapshot, 'title'> & { rawTitle?: string }> = [];

    for (const row of findRows(doc)) {
      try {
        const lessonId = (row.getAttribute('data-test-lessonid') ?? '').trim();
        if (!lessonId || seen.has(lessonId)) continue;
        seen.add(lessonId);
        let startISO: string | undefined, endISO: string | undefined;
        const m = lessonId.match(ID_TIMES);
        if (m) [startISO, endISO] = [m[1], m[2]];
        else {
          const dateEl = row.querySelector('.date, [class*="date" i]');
          let parsed = parseDateTimeText(dateEl?.textContent ?? '');
          if (!parsed.endISO) parsed = parseDateTimeText(`${dateEl?.textContent ?? ''} ${row.textContent ?? ''}`);
          startISO = parsed.startISO;
          endISO = parsed.endISO;
        }
        const a = ms(startISO), b = ms(endISO);
        const scheduledMin = a !== undefined && b !== undefined && b > a ? Math.round((b - a) / 60000) : undefined;
        const l: any = {
          lessonId, sectionId, startISO, endISO, scheduledMin,
          future: isFutureRow(row),
          url: `https://${host}/lesson/${lessonId}/classroom`,
          rawTitle: rowTitle(row),
        };
        if (startISO === undefined) delete l.startISO;
        if (endISO === undefined) delete l.endISO;
        if (scheduledMin === undefined) delete l.scheduledMin;
        raw.push(l);
      } catch { /* skip odd row */ }
    }

    raw.sort((x, y) => (ms(x.startISO) ?? Infinity) - (ms(y.startISO) ?? Infinity));

    const lessons: EchoLessonSnapshot[] = raw.map(({ rawTitle, ...rest }, i) => {
      let title = rawTitle;
      if (!title) {
        const t = ms(rest.startISO);
        if (t !== undefined) {
          const d = new Date(t);
          title = `Lecture ${i + 1} — ${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()][0].toUpperCase()}${MONTHS[d.getUTCMonth()].slice(1)}`;
        } else title = `Lecture ${i + 1}`;
      }
      return { ...rest, title };
    });

    return { sectionId, host, name: courseName(doc), url, lessons, scrapedAt: now.toISOString() };
  } catch {
    return null;
  }
}
