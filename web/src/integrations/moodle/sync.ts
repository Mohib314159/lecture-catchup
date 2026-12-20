/**
 * Background Moodle sync, run from the extension's app page (no tabs):
 *   /my/ -> sesskey (memory only) -> enrolled courses + upcoming events (ajax) -> each course page
 *   (bounded concurrency, paced) -> folder pages -> MoodleSnapshot (same shape as the visible-page
 *   import, so sheet import keeps working) + LibrarySnapshot (merged: stable ids, removed flags).
 * Pure apart from the injected client: storage and status are the caller's job.
 */
import type { LibraryCourse, LibrarySnapshot, Module, MoodleCourseSnapshot, MoodleEvent, MoodleItem, MoodleSnapshot } from '@core';
import { classifyResource, labelNumber, mergeLibrary, weekFromSection, type ObservedResource } from '@core/library';
import { MoodleError, type MoodleClient, type RequestLog } from './client';
import { cleanFileUrl } from './download';
import { describePageStructure, extractSesskey, parseCoursePage, parseFolderPage, type FolderFile, type PageStructure, type ParsedActivity, type ParsedCourse } from './parse';
import { mapPool, sleep } from './pool';

export interface MoodleSyncOptions {
  client: MoodleClient;
  modules: Module[];
  prevLibrary?: LibrarySnapshot;
  prevMoodle?: MoodleSnapshot;
  now?: () => Date;
  /** Course pages fetched at once. Default 2. */
  concurrency?: number;
  /** Pause before each extra page fetch per worker, ms. Default 400. */
  pacingMs?: number;
  maxCourses?: number;
  /**
   * Which listed courses to read. 'other-year' / 'excluded' courses are not fetched at all; they are kept
   * in the Moodle snapshot without items (so their modules can be archived) and their uncached Library
   * entries are dropped. Default: read every course.
   */
  courseScope?: (c: CourseListing) => 'fetch' | 'other-year' | 'excluded';
  maxSectionPages?: number;
  onProgress?: (done: number, total: number, label?: string) => void;
  signal?: AbortSignal;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface CourseDiag {
  id: number;
  shortname: string;
  ok: boolean;
  error?: string;
  activities: number;
  byType: Record<string, number>;
  sections: number;
  folders: number;
  folderFiles: number;
  embeddedFiles: number;
  echoLinks: number;
  completionMarks: number;
  sectionPagesFetched: number;
  structure?: PageStructure;
}

export interface SyncDiagnostics {
  startedAt: string;
  finishedAt?: string;
  ok: boolean;
  error?: string;
  courseCount: number;
  resourceCount: number;
  eventCount: number;
  courses: CourseDiag[];
  requests: RequestLog[];
}

export interface MoodleSyncResult {
  moodle: MoodleSnapshot;
  library: LibrarySnapshot;
  diagnostics: SyncDiagnostics;
  failedCourseIds: number[];
}

interface RawCourse {
  id: number;
  fullname?: string;
  shortname?: string;
  viewurl?: string;
  idnumber?: string;
  startdate?: number;
  enddate?: number;
}

/** What the course filter sees (no page content yet). */
export type CourseListing = Pick<RawCourse, 'id' | 'fullname' | 'shortname' | 'idnumber' | 'startdate' | 'enddate'>;

interface RawEvent {
  id?: number;
  name?: string;
  timesort?: number;
  url?: string;
  modulename?: string;
  course?: { id?: number };
  courseid?: number;
  instance?: number;
}

/* ------------------------------------------------------------------ */
/* Mapping helpers                                                     */
/* ------------------------------------------------------------------ */

export function mapEvents(data: unknown): MoodleEvent[] {
  const events: RawEvent[] = Array.isArray((data as { events?: unknown })?.events) ? (data as { events: RawEvent[] }).events : [];
  const out: MoodleEvent[] = [];
  for (const e of events) {
    if (typeof e.timesort !== 'number' || typeof e.id !== 'number') continue;
    const ev: MoodleEvent = { id: e.id, name: e.name ?? '', dueISO: new Date(e.timesort * 1000).toISOString() };
    const cid = e.course?.id ?? e.courseid;
    if (typeof cid === 'number') ev.courseId = cid;
    if (e.url) ev.url = e.url;
    if (e.modulename) ev.modulename = e.modulename;
    out.push(ev);
  }
  return out;
}

/** The pre-V2 importer's sheet rule, kept so existing sheet imports behave the same. */
const LEGACY_SHEET_RE = /(problem|example|exercise|support|assignment|homework)\s*sheet|sheet\s*\d+|exercises?\s*\d+/i;

/** MoodleItem kind (feeds the plan's sheet import). Solutions and number-less folders are never sheets. */
export function moodleItemKind(modType: string, title: string): MoodleItem['kind'] {
  if (modType === 'assign') return 'assignment';
  if (modType === 'quiz') return 'quiz';
  const k = classifyResource(title, modType);
  if (k === 'solutions') return 'resource';
  const numbered = labelNumber(title) !== undefined;
  if (modType === 'folder' && !numbered) return 'resource';
  if (LEGACY_SHEET_RE.test(title) || (k === 'sheet' && numbered)) return 'sheet';
  return 'resource';
}

/** 'MA270_PS3.pdf' -> 'MA270 PS3'. */
export function fileTitle(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}

const VAGUE_LINK = /^(here|link|pdf|download|file|this|click here|view|open)$/i;

/** Activity types listed in the Library. Hand-ins and quizzes are listed (open on Moodle) but never downloaded. */
// Assignment hand-in pages are not listed: their due dates reach the plan through the Moodle snapshot,
// and the question sheet itself is a file resource next to them.
const LISTED = new Set(['resource', 'folder', 'url', 'page', 'book', 'quiz']);

function weekOf(sectionName: string | undefined, sectionNumber: number | undefined, format: string | undefined): number | undefined {
  return weekFromSection(sectionName) ?? (format === 'weeks' && sectionNumber && sectionNumber > 0 ? sectionNumber : undefined);
}

function fileResource(
  courseId: number,
  key: string,
  f: FolderFile,
  base: { moduleId?: string; section?: string; sectionNumber?: number; week?: number; position: number; url: string },
  modType: 'folder' | 'file',
  origin: string,
  contextTitle?: string,
): ObservedResource {
  const title = modType === 'file' && f.text && f.text.length >= 3 && !VAGUE_LINK.test(f.text) ? f.text : fileTitle(f.name);
  const own = classifyResource(title, modType, f.name);
  const ctx = contextTitle ? classifyResource(contextTitle, modType) : 'other';
  const kind = ctx === 'solutions' ? 'solutions' : own === 'other' ? ctx : own;
  const r: ObservedResource = { id: `moodle:${courseId}:${key}:${f.path}`, courseId, title, kind, modType, url: base.url, fileName: f.name, position: base.position };
  const fileUrl = cleanFileUrl(f.url, origin);
  if (fileUrl) r.fileUrl = fileUrl;
  if (f.mimeHint) r.mimeType = f.mimeHint;
  if (base.moduleId) r.moduleId = base.moduleId;
  if (base.section) r.section = base.section;
  if (base.sectionNumber !== undefined) r.sectionNumber = base.sectionNumber;
  if (base.week !== undefined) r.week = base.week;
  return r;
}

/** Observed library resources of one parsed course. */
export function courseResources(courseId: number, parsed: ParsedCourse, origin: string, moduleId?: string): ObservedResource[] {
  const out: ObservedResource[] = [];
  for (const a of parsed.activities) {
    const week = weekOf(a.sectionName, a.sectionNumber, parsed.format);
    const base = { moduleId, section: a.sectionName, sectionNumber: a.sectionNumber, week, position: a.position, url: a.url };
    if (a.modType === 'label') {
      (a.embedded ?? []).forEach((f, i) => out.push(fileResource(courseId, a.cmid, f, { ...base, position: a.position + (i + 1) / 1000 }, 'file', origin)));
      continue;
    }
    if (!LISTED.has(a.modType)) continue;
    if (a.modType === 'folder' && a.files?.length) {
      a.files.forEach((f, i) => out.push(fileResource(courseId, a.cmid, f, { ...base, position: a.position + (i + 1) / 1000 }, 'folder', origin, a.title)));
      continue;
    }
    const r: ObservedResource = {
      id: `moodle:${courseId}:${a.cmid}`,
      courseId,
      title: a.title,
      kind: classifyResource(a.title, a.modType),
      modType: a.modType,
      url: a.url,
      position: a.position,
    };
    if (moduleId) r.moduleId = moduleId;
    if (a.mimeHint) r.mimeType = a.mimeHint;
    if (a.sectionName) r.section = a.sectionName;
    if (a.sectionNumber !== undefined) r.sectionNumber = a.sectionNumber;
    if (week !== undefined) r.week = week;
    if (a.completion) r.completion = a.completion;
    out.push(r);
  }
  for (const sf of parsed.sectionFiles) {
    const week = weekOf(sf.sectionName, sf.sectionNumber, parsed.format);
    const key = `s${sf.sectionNumber ?? 'x'}`;
    sf.files.forEach((f, i) =>
      out.push(
        fileResource(
          courseId,
          key,
          f,
          { moduleId, section: sf.sectionName, sectionNumber: sf.sectionNumber, week, position: -1 + (i + 1) / 1000, url: `${origin}/course/view.php?id=${courseId}${sf.sectionNumber ? `#section-${sf.sectionNumber}` : ''}` },
          'file',
          origin,
        ),
      ),
    );
  }
  return out;
}

function cmidFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).searchParams.get('id') ?? undefined;
  } catch {
    return undefined;
  }
}

function courseItems(courseId: number, parsed: ParsedCourse, events: MoodleEvent[]): MoodleItem[] {
  return parsed.activities
    .filter((a) => a.modType !== 'label' && a.modType !== 'subsection')
    .map((a) => {
      const item: MoodleItem = { id: a.cmid, courseId, kind: moodleItemKind(a.modType, a.title), title: a.title, url: a.url };
      const ev = events.find((e) => (e.courseId === undefined || e.courseId === courseId) && cmidFromUrl(e.url) === a.cmid && !!e.url?.includes(`/mod/${a.modType}/`));
      if (ev) item.dueISO = ev.dueISO;
      return item;
    });
}

function linkedModule(modules: Module[], courseId: number): string | undefined {
  return modules.find((m) => m.moodleCourseId === courseId && !m.archived)?.id;
}

function countBy<T>(xs: T[], key: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
}

/* ------------------------------------------------------------------ */
/* Sync                                                                */
/* ------------------------------------------------------------------ */

interface CourseOutcome {
  course: RawCourse;
  parsed?: ParsedCourse;
  diag: CourseDiag;
}

function courseDates(c: RawCourse): Pick<MoodleCourseSnapshot, 'idnumber' | 'startdate' | 'enddate'> {
  const out: Pick<MoodleCourseSnapshot, 'idnumber' | 'startdate' | 'enddate'> = {};
  if (typeof c.idnumber === 'string' && c.idnumber) out.idnumber = c.idnumber.slice(0, 100);
  if (typeof c.startdate === 'number' && Number.isFinite(c.startdate) && c.startdate > 0) out.startdate = c.startdate;
  if (typeof c.enddate === 'number' && Number.isFinite(c.enddate) && c.enddate > 0) out.enddate = c.enddate;
  return out;
}

/**
 * Drop what should not be in the Library: assignment hand-in pages, and entries of courses outside
 * this year's scope that were never saved offline. Saved copies are kept (hidden by the course scope).
 */
export function pruneLibrary(lib: LibrarySnapshot, outOfScope: Set<number>): LibrarySnapshot {
  const resources: LibrarySnapshot['resources'] = {};
  for (const [id, r] of Object.entries(lib.resources)) {
    if (r.cached || id.startsWith('local:')) resources[id] = r;
    else if (r.modType === 'assign' || outOfScope.has(r.courseId)) continue;
    else resources[id] = r;
  }
  const out: LibrarySnapshot = { ...lib, resources };
  if (lib.courses) out.courses = lib.courses.filter((c) => !outOfScope.has(c.id));
  if (outOfScope.size) out.outOfScopeCourseIds = [...outOfScope].sort((a, b) => a - b);
  else delete out.outOfScopeCourseIds;
  return out;
}

export async function syncMoodle(o: MoodleSyncOptions): Promise<MoodleSyncResult> {
  const client = o.client;
  const origin = client.origin;
  const nowDate = (o.now ?? (() => new Date()))();
  const nowISO = nowDate.toISOString();
  const concurrency = o.concurrency ?? 2;
  const pacing = o.pacingMs ?? 400;
  const nap = o.sleepFn ?? sleep;
  const diagnostics: SyncDiagnostics = { startedAt: nowISO, ok: false, courseCount: 0, resourceCount: 0, eventCount: 0, courses: [], requests: [] };

  // 1. Session: the Dashboard page carries the sesskey (kept in this function's memory only).
  const my = await client.page('/my/');
  const sesskey = extractSesskey(my.html);
  if (!sesskey) throw new MoodleError('parse', 'Could not read your Moodle session from the Dashboard. Try signing in to Moodle again.');

  // 2. Enrolled courses (in progress; fall back to all if Moodle classifies none as in progress).
  type CoursesData = { courses?: RawCourse[] };
  let data = await client.ajax<CoursesData>(sesskey, 'core_course_get_enrolled_courses_by_timeline_classification', {
    offset: 0,
    limit: 0,
    classification: 'inprogress',
    sort: 'fullname',
  });
  let raw = (data?.courses ?? []).filter((c) => typeof c?.id === 'number');
  if (!raw.length) {
    data = await client.ajax<CoursesData>(sesskey, 'core_course_get_enrolled_courses_by_timeline_classification', { offset: 0, limit: 0, classification: 'all', sort: 'fullname' });
    raw = (data?.courses ?? []).filter((c) => typeof c?.id === 'number');
  }
  // Filter BEFORE reading any course page: last year's courses are never fetched or downloaded.
  const scopeOf = (c: RawCourse) => {
    const listing: CourseListing = { id: c.id, fullname: c.fullname, shortname: c.shortname, idnumber: c.idnumber, startdate: c.startdate, enddate: c.enddate };
    return o.courseScope ? o.courseScope(listing) : 'fetch';
  };
  const skipped = raw.map((c) => ({ c, scope: scopeOf(c) })).filter((x): x is { c: RawCourse; scope: 'other-year' | 'excluded' } => x.scope !== 'fetch');
  const skippedIds = new Set(skipped.map((x) => x.c.id));
  raw = raw.filter((c) => !skippedIds.has(c.id)).slice(0, o.maxCourses ?? 25);

  // 3. Upcoming deadlines. A failure here does not stop the sync (previous events are kept).
  let events: MoodleEvent[] = o.prevMoodle?.events ?? [];
  try {
    const ev = await client.ajax(sesskey, 'core_calendar_get_action_events_by_timesort', {
      timesortfrom: Math.floor(nowDate.getTime() / 1000) - 14 * 86400,
      limitnum: 50,
    });
    events = mapEvents(ev);
  } catch (e) {
    if (e instanceof MoodleError && (e.kind === 'signed-out' || e.kind === 'aborted')) throw e;
  }

  // 4. Course pages, two at a time, paced.
  let done = 0;
  o.onProgress?.(0, raw.length, 'Courses');
  const outcomes = await mapPool<RawCourse, CourseOutcome>(
    raw,
    concurrency,
    async (course, i) => {
      if (i >= concurrency) await nap(pacing, o.signal);
      const diag: CourseDiag = {
        id: course.id, shortname: course.shortname ?? '', ok: false, activities: 0, byType: {}, sections: 0, folders: 0, folderFiles: 0,
        embeddedFiles: 0, echoLinks: 0, completionMarks: 0, sectionPagesFetched: 0,
      };
      try {
        const page = await client.page(`/course/view.php?id=${course.id}`);
        const parsed = parseCoursePage(page.doc, { courseId: course.id, baseUrl: page.url });
        diag.structure = describePageStructure(page.doc);

        // One section per page: the main page lists only sections, so read each section page.
        if (parsed.activities.length === 0 && parsed.sectionPageLinks.length) {
          const seen = new Set<string>();
          for (const link of parsed.sectionPageLinks.slice(0, o.maxSectionPages ?? 30)) {
            await nap(pacing, o.signal);
            const sp = await client.page(link);
            const p2 = parseCoursePage(sp.doc, { courseId: course.id, baseUrl: sp.url });
            diag.sectionPagesFetched++;
            for (const a of p2.activities) {
              if (seen.has(a.cmid)) continue;
              seen.add(a.cmid);
              parsed.activities.push({ ...a, position: parsed.activities.length });
            }
            parsed.sectionFiles.push(...p2.sectionFiles);
            for (const l of p2.echoLinks) if (!parsed.echoLinks.includes(l)) parsed.echoLinks.push(l);
            if (!parsed.format && p2.format) parsed.format = p2.format;
          }
        }

        // Folders that are not shown inline: read the folder page (read-only).
        for (const a of parsed.activities) {
          if (a.modType !== 'folder' || a.files) continue;
          await nap(pacing, o.signal);
          try {
            const fp = await client.page(`/mod/folder/view.php?id=${a.cmid}`);
            a.files = parseFolderPage(fp.doc, fp.url);
          } catch (e) {
            if (e instanceof MoodleError && (e.kind === 'signed-out' || e.kind === 'aborted')) throw e;
          }
        }

        diag.ok = true;
        diag.activities = parsed.activities.length;
        diag.byType = countBy(parsed.activities, (a: ParsedActivity) => a.modType);
        diag.sections = parsed.sections.length;
        diag.folders = parsed.activities.filter((a) => a.modType === 'folder').length;
        diag.folderFiles = parsed.activities.reduce((n, a) => n + (a.files?.length ?? 0), 0);
        diag.embeddedFiles = parsed.activities.reduce((n, a) => n + (a.embedded?.length ?? 0), 0) + parsed.sectionFiles.reduce((n, s) => n + s.files.length, 0);
        diag.echoLinks = parsed.echoLinks.length;
        diag.completionMarks = parsed.activities.filter((a) => a.completion).length;
        return { course, parsed, diag };
      } catch (e) {
        if (e instanceof MoodleError && (e.kind === 'signed-out' || e.kind === 'aborted')) throw e;
        diag.error = e instanceof Error ? e.message : String(e);
        return { course, diag };
      } finally {
        o.onProgress?.(++done, raw.length, course.shortname);
      }
    },
    o.signal,
  );

  // 5. Snapshots.
  const prevCourses = new Map((o.prevMoodle?.courses ?? []).map((c) => [c.id, c]));
  const prevCount = new Map<number, number>();
  for (const r of Object.values(o.prevLibrary?.resources ?? {})) prevCount.set(r.courseId, (prevCount.get(r.courseId) ?? 0) + 1);

  const courseSnaps: MoodleCourseSnapshot[] = [];
  const observed: ObservedResource[] = [];
  const synced: number[] = [];
  const failed: number[] = [];
  const libCourses: LibraryCourse[] = [];
  for (const { course, parsed, diag } of outcomes) {
    diagnostics.courses.push(diag);
    const url = `${origin}/course/view.php?id=${course.id}`;
    libCourses.push({ id: course.id, fullname: course.fullname ?? '', shortname: course.shortname ?? '', url });
    if (!parsed) {
      failed.push(course.id);
      const prev = prevCourses.get(course.id);
      if (prev) courseSnaps.push(prev);
      continue;
    }
    courseSnaps.push({
      id: course.id,
      fullname: course.fullname ?? '',
      shortname: course.shortname ?? '',
      url,
      echoLinks: parsed.echoLinks,
      items: courseItems(course.id, parsed, events),
      ...courseDates(course),
    });
    const found = courseResources(course.id, parsed, origin, linkedModule(o.modules, course.id));
    observed.push(...found);
    // Never mark a whole course "removed" because the parser found nothing on a page that had resources before.
    if (found.length > 0 || !prevCount.get(course.id)) synced.push(course.id);
  }

  for (const { c, scope } of skipped) {
    courseSnaps.push({ id: c.id, fullname: c.fullname ?? '', shortname: c.shortname ?? '', url: `${origin}/course/view.php?id=${c.id}`, echoLinks: [], items: [], ...courseDates(c), unfetched: scope });
  }

  const library = pruneLibrary(mergeLibrary(o.prevLibrary, observed, { now: nowISO, syncedCourseIds: synced, courses: libCourses }), skippedIds);
  const moodle: MoodleSnapshot = { host: new URL(origin).host, scrapedAt: nowISO, courses: courseSnaps, events };

  diagnostics.ok = true;
  diagnostics.finishedAt = new Date().toISOString();
  diagnostics.courseCount = courseSnaps.length;
  diagnostics.resourceCount = observed.length;
  diagnostics.eventCount = events.length;
  return { moodle, library, diagnostics, failedCourseIds: failed };
}
