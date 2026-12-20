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

const NOT_VIEWED = /^(?:not[\s_-]*viewed|unviewed|un-viewed|not[\s_-]*watched|unwatched)$/i;
const VIEWED = /^(?:viewed|watched)$/i;
const NOT_VIEWED_CLASS = /(?:^|[\s_-])(?:not[_-]?viewed|unviewed|unwatched)(?:$|[\s_-])/i;
const VIEWED_CLASS = /(?:^|[\s_-])(?:viewed|watched)(?:$|[\s_-])/i;
const PCT_ATTRS = [
  'data-test-progress', 'data-test-percent', 'data-test-percentage', 'data-test-viewed-percent', 'data-test-watched-percent',
  'data-progress', 'data-percent', 'data-percentage', 'data-viewed-percent', 'data-watched-percent', 'data-percent-viewed',
];

function validPercent(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const t = raw.trim().replace(/%$/, '');
  if (!/^\d{1,3}(?:\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
}

/**
 * Read the row's own Viewed / Not viewed marker and, if the list exposes one, a viewing percentage.
 * Reads the already-rendered class list only; never opens a recording (which would flip the marker).
 * Echo360's class list marks it on the media icon (see iconState); this also accepts other shapes:
 * a label element or aria-label/title/data attribute reading "Viewed" / "Not viewed", a
 * viewed/unviewed class, or a progressbar / data attribute holding a 0..100 value.
 * A value that is missing or outside 0..100 is dropped. No marker found = both fields absent.
 */
/** How a class-list media icon looks: Echo360 draws it raspberry until you have opened the class or its media. */
export type IconTone = 'unviewed' | 'viewed';
/** Reads an icon's rendered colour (getComputedStyle in the page; a stub in tests). */
export type ToneReader = (icon: Element) => IconTone | undefined;

/**
 * The element holding one lesson's whole row. The lesson id can sit on the row's header while the
 * media icon sits in a sibling ("details"), so climb while the ancestor still holds only this lesson.
 */
export function rowScope(row: Element): Element {
  const id = row.getAttribute('data-test-lessonid');
  let el = row;
  for (let i = 0; i < 6 && el.parentElement && el.parentElement !== el.ownerDocument?.body; i++) {
    const p = el.parentElement;
    const ids = new Set(Array.from(p.querySelectorAll('[data-test-lessonid]')).map((x) => x.getAttribute('data-test-lessonid')));
    if (ids.size !== 1 || !ids.has(id)) break;
    el = p;
  }
  return el;
}

/** The class list's media icons ("Video included" etc.); the capture/video ones when the row has them. */
function mediaIcons(row: Element): Element[] {
  let icons: Element[] = [];
  try { icons = Array.from(rowScope(row).querySelectorAll('.courseMediaIndicator')); } catch { return []; }
  const primary = icons.filter((i) => /(?:^|\s)(?:capture|video)(?:\s|$)/i.test(i.getAttribute('class') ?? ''));
  return primary.length ? primary : icons;
}

/**
 * One media icon's state. Echo360 adds `highlight` (drawn raspberry) until you have opened the class
 * or its media; the same icon without it is drawn black. The icon element is empty (CSS draws it), so
 * the class is the main signal; the painted colour is a backup should the class ever be renamed.
 */
export function iconState(icon: Element, tone?: ToneReader): IconTone | undefined {
  const cls = ` ${(icon.getAttribute('class') ?? '').toLowerCase()} `;
  if (/\shighlight\s/.test(cls)) return 'unviewed';
  let painted: IconTone | undefined;
  try { painted = tone?.(icon); } catch { painted = undefined; }
  if (painted === 'unviewed') return 'unviewed';
  if (/\sraspberry-icon\s/.test(cls)) return 'viewed';
  return painted;
}

/** What decided a lesson's viewed state (kept in the snapshot for diagnosis). */
export type ViewedBy = 'icon-class' | 'icon-colour' | 'label';

/**
 * The row's Viewed / Not viewed state, from (in order):
 *  1. the recording icon's class (Echo360: `highlight` = not yet opened) whenever the row's icons use
 *     that convention (`raspberry-icon` / `highlight`); this overrides any label or percentage;
 *  2. the icon's painted colour, only when the class convention is not there;
 *  3. only then labels: "Viewed"/"Not viewed" text or attributes, viewed/unviewed classes, percentages.
 * Reads the rendered class list only; never opens a recording (which would flip the marker).
 */
export function readViewed(row: Element, tone?: ToneReader): { viewed?: boolean; viewedPercent?: number; viewedBy?: ViewedBy; viewedEvidence?: string } {
  const icons = mediaIcons(row);
  const convention = icons.filter((i) => /(?:^|\s)(?:raspberry-icon|highlight)(?:\s|$)/i.test(i.getAttribute('class') ?? ''));
  if (convention.length) {
    const unviewed = convention.some((i) => /(?:^|\s)highlight(?:\s|$)/i.test(i.getAttribute('class') ?? ''));
    return { viewed: !unviewed, viewedBy: 'icon-class' };
  }
  if (icons.length && tone) {
    const tones = icons.map((i) => { try { return tone(i); } catch { return undefined; } });
    if (tones.includes('unviewed')) return { viewed: false, viewedBy: 'icon-colour' };
    if (tones.every((t) => t === 'viewed')) return { viewed: true, viewedBy: 'icon-colour' };
  }
  return readLabels(row);
}

function readLabels(row: Element): { viewed?: boolean; viewedPercent?: number; viewedBy?: ViewedBy; viewedEvidence?: string } {
  let viewed: boolean | undefined;
  let percent: number | undefined;
  let evidence: string | undefined;
  const note = (e: string) => { evidence ??= e.slice(0, 120); };
  const mark = (text: string | null | undefined, where: string): boolean => {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 40) return false;
    if (NOT_VIEWED.test(t)) { viewed = false; note(`${where}="${t}"`); return true; }
    if (VIEWED.test(t)) { viewed ??= true; note(`${where}="${t}"`); return true; }
    const m = t.match(/^(\d{1,3}(?:\.\d+)?)\s*%\s*(?:viewed|watched)$/i);
    if (m) { percent ??= validPercent(m[1]); note(`${where}="${t}"`); return percent !== undefined; }
    return false;
  };
  try {
    const els = [row, ...Array.from(row.querySelectorAll('*'))];
    for (const el of els) {
      if (el.closest('.lc-pill')) continue;
      if (el.children.length === 0) mark(el.textContent, `text<${el.tagName.toLowerCase()}>`);
      for (const a of ['aria-label', 'title', 'data-test-viewed', 'data-viewed', 'data-test-viewed-status', 'data-status']) mark(el.getAttribute(a), a);
      for (const a of ['data-test-viewed', 'data-viewed']) {
        const v = el.getAttribute(a)?.trim().toLowerCase();
        if (v === 'true') { viewed ??= true; note(`${a}=true`); }
        else if (v === 'false') { viewed = false; note(`${a}=false`); }
      }
      const cls = typeof el.getAttribute('class') === 'string' ? el.getAttribute('class')! : '';
      if (cls) {
        if (NOT_VIEWED_CLASS.test(cls)) { viewed = false; note(`class="${cls}"`); }
        else if (VIEWED_CLASS.test(cls)) { viewed ??= true; note(`class="${cls}"`); }
      }
      for (const a of PCT_ATTRS) { const v = validPercent(el.getAttribute(a)); if (v !== undefined && percent === undefined) { percent = v; note(`${a}=${v}`); } }
      if (el.getAttribute('role') === 'progressbar') {
        const now = Number(el.getAttribute('aria-valuenow'));
        const max = el.hasAttribute('aria-valuemax') ? Number(el.getAttribute('aria-valuemax')) : 100;
        if (el.hasAttribute('aria-valuenow') && Number.isFinite(now) && max === 100 && percent === undefined) { percent = validPercent(String(now)); note(`progressbar aria-valuenow=${now}`); }
      }
    }
  } catch { /* unreadable row: no marker */ }
  const out: { viewed?: boolean; viewedPercent?: number; viewedBy?: ViewedBy; viewedEvidence?: string } = {};
  if (percent !== undefined) {
    out.viewedPercent = percent;
    out.viewed = viewed ?? percent > 0;
  } else if (viewed !== undefined) out.viewed = viewed;
  if (out.viewed !== undefined) { out.viewedBy = 'label'; if (evidence) out.viewedEvidence = evidence; }
  return out;
}

export function isFutureRow(row: Element): boolean {
  const cls = row.classList;
  if (cls.contains('future') || cls.contains('live')) return true;
  return false;
}

export function parseSection(doc: Document, url: string, now: Date = new Date(), tone?: ToneReader): EchoSectionSnapshot | null {
  try {
    const sectionId = sectionIdFromUrl(url);
    if (!sectionId) return null;
    const host = hostFromUrl(url);
    const seen = new Set<string>();
    const raw: Array<Omit<EchoLessonSnapshot, 'title'> & { rawTitle?: string }> = [];
    // When the list draws media icons, a past row without one is a class with no recording.
    let iconsDrawn = false;
    try { iconsDrawn = !!doc.querySelector('.courseMediaIndicator'); } catch { /* ignore */ }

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
          ...readViewed(row, tone),
        };
        if (iconsDrawn && !l.future && !mediaIcons(row).length) l.noMedia = true;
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

    const past = lessons.filter((l) => !l.future);
    const markers = {
      viewed: past.filter((l) => l.viewed === true).length,
      unviewed: past.filter((l) => l.viewed === false).length,
      noMedia: past.filter((l) => l.noMedia).length,
      unknown: past.filter((l) => l.viewed === undefined && !l.noMedia).length,
      icons: (() => { try { return doc.querySelectorAll('.courseMediaIndicator').length; } catch { return 0; } })(),
      byIconClass: past.filter((l) => l.viewedBy === 'icon-class').length,
      byColour: past.filter((l) => l.viewedBy === 'icon-colour').length,
      byLabel: past.filter((l) => l.viewedBy === 'label').length,
      ...(past.find((l) => l.viewedEvidence) ? { labelEvidence: past.find((l) => l.viewedEvidence)!.viewedEvidence } : {}),
    };
    return { sectionId, host, name: courseName(doc), url, lessons, scrapedAt: now.toISOString(), markers };
  } catch {
    return null;
  }
}
