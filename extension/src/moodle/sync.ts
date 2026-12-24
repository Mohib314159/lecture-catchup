import type { MoodleCourseSnapshot, MoodleEvent, MoodleSnapshot } from '@core';
import { courseYearScope } from '../../../core/src/academic-year';
import { mapEvents, parseCourseActivities, parseEchoLinks, parseSesskey } from './parse';

export const LAST_SYNC_KEY = 'lc:moodleLastSync';
export const SYNC_INTERVAL_MS = 6 * 3600 * 1000;
const MAX_COURSES = 15;

interface Store {
  get(keys: string | string[]): Promise<Record<string, any>>;
  set(items: Record<string, any>): Promise<void>;
}

export interface SyncDeps {
  /** d.keys.moodle and diagKey (passed in so this module has no runtime @core import). */
  keys: { moodle: string; diagnostics: string; state?: string };
  doc: Document;
  origin: string;
  fetchFn: typeof fetch;
  storage: Store;
  now?: () => number;
  delayMs?: number;
}

export interface SyncResult {
  courses: number;
  sheets: number;
  deadlines: number;
}

async function ajax(d: SyncDeps, sesskey: string, method: string, args: object): Promise<any> {
  const res = await d.fetchFn(`${d.origin}/lib/ajax/service.php?sesskey=${sesskey}&info=${method}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ index: 0, methodname: method, args }]),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const json = await res.json();
  if (Array.isArray(json) && json[0]?.error) {
    throw new Error(`${method}: ${json[0].exception?.message ?? 'error'}`);
  }
  return json;
}

async function writeError(storage: Store, diagKey: string, message: string, now: number) {
  const cur = (await storage.get(diagKey))[diagKey] ?? {};
  await storage.set({
    [diagKey]: { ...cur, moodle: { error: message, at: new Date(now).toISOString() } },
  });
}

function datesOf(c: any): Pick<MoodleCourseSnapshot, 'idnumber' | 'startdate' | 'enddate'> {
  const out: Pick<MoodleCourseSnapshot, 'idnumber' | 'startdate' | 'enddate'> = {};
  if (typeof c?.idnumber === 'string' && c.idnumber) out.idnumber = c.idnumber.slice(0, 100);
  if (Number.isFinite(c?.startdate) && c.startdate > 0) out.startdate = c.startdate;
  if (Number.isFinite(c?.enddate) && c.enddate > 0) out.enddate = c.enddate;
  return out;
}

export async function runSync(d: SyncDeps): Promise<SyncResult | null> {
  const now = d.now ?? Date.now;
  const delay = d.delayMs ?? 300;
  try {
    const sesskey = parseSesskey(d.doc);
    if (!sesskey) throw new Error('Could not find Moodle sesskey (are you logged in?)');

    const cj = await ajax(d, sesskey, 'core_course_get_enrolled_courses_by_timeline_classification', {
      classification: 'inprogress', limit: 0, offset: 0, sort: 'fullname',
    });
    // Only this academic year's courses (and ones you included) are read; others are listed without items.
    let discovery: { includedCourseIds?: unknown; excludedCourseIds?: unknown } | undefined;
    if (d.keys.state) {
      try {
        discovery = (await d.storage.get(d.keys.state))[d.keys.state]?.prefs?.discovery;
      } catch { /* no state yet */ }
    }
    const listIncludes = (l: unknown, id: number) => Array.isArray(l) && l.includes(id);
    const scopeOf = (c: any): 'fetch' | 'other-year' | 'excluded' => {
      if (listIncludes(discovery?.excludedCourseIds, c.id)) return 'excluded';
      if (listIncludes(discovery?.includedCourseIds, c.id)) return 'fetch';
      const sc = courseYearScope({ fullname: c.fullname, shortname: c.shortname, idnumber: c.idnumber, startdate: c.startdate, enddate: c.enddate }, now());
      return sc.scope === 'past' || sc.scope === 'future' ? 'other-year' : 'fetch';
    };
    const listed: any[] = (cj[0]?.data?.courses ?? []).filter((c: any) => Number.isInteger(c?.id));
    const skipped = listed.filter((c) => scopeOf(c) !== 'fetch');
    const rawCourses: any[] = listed.filter((c) => scopeOf(c) === 'fetch').slice(0, MAX_COURSES);

    const from = Math.floor(now() / 1000) - 14 * 86400;
    const ej = await ajax(d, sesskey, 'core_calendar_get_action_events_by_timesort', {
      timesortfrom: from, limitnum: 50,
    });
    const events: MoodleEvent[] = mapEvents(ej);

    const courses: MoodleCourseSnapshot[] = [];
    for (let i = 0; i < rawCourses.length; i++) {
      const c = rawCourses[i];
      if (!Number.isInteger(c?.id)) continue;
      if (i > 0) await new Promise((r) => setTimeout(r, delay));
      const url = `${d.origin}/course/view.php?id=${c.id}`;
      let items: MoodleCourseSnapshot['items'] = [];
      let echoLinks: string[] = [];
      try {
        const res = await d.fetchFn(url, { credentials: 'same-origin' });
        if (res.ok) {
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          items = parseCourseActivities(doc, c.id).map((it) => {
            const ev = events.find((e) => e.url && it.url && e.url.includes(`id=${it.id}`) && e.courseId === c.id);
            return ev ? { ...it, dueISO: ev.dueISO } : it;
          });
          echoLinks = parseEchoLinks(doc);
        }
      } catch { /* skip this course */ }
      courses.push({ id: c.id, fullname: c.fullname ?? '', shortname: c.shortname ?? '', url, echoLinks, items, ...datesOf(c) });
    }
    for (const c of skipped) {
      courses.push({ id: c.id, fullname: c.fullname ?? '', shortname: c.shortname ?? '', url: `${d.origin}/course/view.php?id=${c.id}`, echoLinks: [], items: [], ...datesOf(c), unfetched: scopeOf(c) as 'other-year' | 'excluded' });
    }

    const snapshot: MoodleSnapshot = {
      host: new URL(d.origin).host,
      scrapedAt: new Date(now()).toISOString(),
      courses,
      events,
    };
    await d.storage.set({ [d.keys.moodle]: snapshot, [LAST_SYNC_KEY]: now() });
    return {
      courses: courses.length,
      sheets: courses.reduce((n, c) => n + c.items.filter((i) => i.kind === 'sheet').length, 0),
      deadlines: events.length,
    };
  } catch (e) {
    try { await writeError(d.storage, d.keys.diagnostics, e instanceof Error ? e.message : String(e), now()); } catch { /* ignore */ }
    return null;
  }
}

export function showToast(doc: Document, text: string) {
  const el = doc.createElement('div');
  el.textContent = text;
  el.style.cssText =
    'position:fixed;top:16px;right:16px;z-index:2147483647;font:600 14px "Segoe UI",system-ui,sans-serif;background:#141517;' +
    'color:#F2F2F0;padding:12px 16px;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.3);';
  doc.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
