import type { MoodleEvent, MoodleItem } from '@core';
import { classifyResource, labelNumber } from '../../../core/src/library';

const SHEET_RE = /(problem|example|exercise|support|assignment|homework)\s*sheet|sheet\s*\d+|exercises?\s*\d+/i;

export function parseSesskey(doc: Document): string | null {
  for (const s of Array.from(doc.querySelectorAll('script'))) {
    const m = (s.textContent ?? '').match(/"sesskey"\s*:\s*"([A-Za-z0-9]+)"/);
    if (m) return m[1];
  }
  const els = Array.from(doc.querySelectorAll('[href*="sesskey="], [action*="sesskey="]'));
  for (const el of els) {
    const v = el.getAttribute('href') ?? el.getAttribute('action') ?? '';
    const m = v.match(/sesskey=([A-Za-z0-9]+)/);
    if (m) return m[1];
  }
  const inp = doc.querySelector<HTMLInputElement>('input[name="sesskey"]');
  if (inp?.value) return inp.value;
  return null;
}

/** Same rule as the app's background sync (web/src/integrations/moodle/sync.ts moodleItemKind): solutions and number-less folders are never sheets. */
export function classify(type: string, title: string): MoodleItem['kind'] {
  if (type === 'assign') return 'assignment';
  if (type === 'quiz') return 'quiz';
  const k = classifyResource(title, type);
  if (k === 'solutions') return 'resource';
  const numbered = labelNumber(title) !== undefined;
  if (type === 'folder' && !numbered) return 'resource';
  if (SHEET_RE.test(title) || (k === 'sheet' && numbered)) return 'sheet';
  return 'resource';
}

function cleanTitle(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('.accesshide, .sr-only, .visually-hidden').forEach((n) => n.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function parseCourseActivities(doc: Document, courseId: number): MoodleItem[] {
  const base = doc.location?.href && doc.location.href !== 'about:blank' ? doc.location.href : 'https://moodle.warwick.ac.uk/';
  const out: MoodleItem[] = [];
  const seen = new Set<string>();
  const nodes = Array.from(doc.querySelectorAll('li.activity, [data-for="cmitem"]'));
  for (const node of nodes) {
    const a = node.querySelector<HTMLAnchorElement>('a.aalink, .activityname a');
    if (!a) continue;
    const href = a.getAttribute('href') ?? '';
    const m = href.match(/\/mod\/([a-z0-9_]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/i);
    if (!m) continue;
    const [, type, cmid] = m;
    if (seen.has(cmid)) continue;
    const nameEl = a.querySelector('.instancename') ?? a;
    const title = cleanTitle(nameEl);
    if (!title) continue;
    seen.add(cmid);
    let url = href;
    try { url = new URL(href, base).href; } catch { /* keep */ }
    out.push({ id: cmid, courseId, kind: classify(type, title), title, url });
  }
  return out;
}

export function parseEchoLinks(doc: Document): string[] {
  const out = new Set<string>();
  const base = doc.location?.href && doc.location.href !== 'about:blank' ? doc.location.href : 'https://moodle.warwick.ac.uk/';
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    const text = a.textContent ?? '';
    const inBlock = a.closest('[class*="echo" i], [data-block*="echo" i]') !== null;
    const isLti = /\/mod\/lti\/view\.php/.test(href);
    if (/echo360/i.test(href) || ((isLti || inBlock) && /echo/i.test(text))) {
      try { out.add(new URL(href, base).href); } catch { out.add(href); }
    }
  }
  return [...out];
}

interface RawEvent {
  id?: number;
  name?: string;
  timesort?: number;
  url?: string;
  modulename?: string;
  course?: { id?: number };
  courseid?: number;
}

/** Accepts the raw ajax response array, its first element, or the inner data. */
export function mapEvents(json: unknown): MoodleEvent[] {
  let data: any = json;
  if (Array.isArray(data)) data = data[0];
  if (data && typeof data === 'object' && 'data' in data) data = data.data;
  const events: RawEvent[] = Array.isArray(data?.events) ? data.events : [];
  const out: MoodleEvent[] = [];
  for (const e of events) {
    if (typeof e.timesort !== 'number' || e.id == null) continue;
    const ev: MoodleEvent = {
      id: e.id,
      name: e.name ?? '',
      dueISO: new Date(e.timesort * 1000).toISOString(),
    };
    const cid = e.course?.id ?? e.courseid;
    if (cid != null) ev.courseId = cid;
    if (e.url) ev.url = e.url;
    if (e.modulename) ev.modulename = e.modulename;
    out.push(ev);
  }
  return out;
}
