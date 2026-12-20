/**
 * Pure: which Echo360 pages an Echo refresh should open. Union of
 *  - Moodle EchoVideo links (lc:moodle courses[].echoLinks): Echo360 section URLs or Moodle LTI links,
 *  - module.echoSectionId of active modules (lc:state),
 *  - sections already imported (lc:echoSections) that came from one of this year's Moodle courses,
 * deduped by section id (LTI links by activity id). Lesson/video pages are never included.
 */
import type { AppState, EchoSectionSnapshot, MoodleSnapshot } from '@core';
import { echoSectionIdFromUrl, echoSectionUrl, isEchoHost, refreshableUrl } from './validate';
import { isPastEchoSection } from '../../../core/src/academic-year';

export interface RefreshTarget {
  /** Page to open in the helper window. */
  url: string;
  /** Section id when known up front (direct section URL); undefined for Moodle LTI links. */
  sectionId?: string;
  /** Moodle course whose Echo360 link this page came from (recorded in lc:echoCourseMap when a section parses there). */
  courseId?: number;
}

const DEFAULT_HOST = 'echo360.org.uk';

/** Refreshable Echo link URL -> Moodle course id, from the Moodle snapshot. */
export function courseOfLinks(moodle: MoodleSnapshot | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of Array.isArray(moodle?.courses) ? moodle!.courses : []) {
    for (const link of Array.isArray(c?.echoLinks) ? c.echoLinks : []) {
      const url = refreshableUrl(link);
      if (url && typeof c.id === 'number' && !out.has(url)) out.set(url, c.id);
    }
  }
  return out;
}

/**
 * Echo links of courses that have not yet yielded a recorded section (no echoCourseMap entry points at
 * them): what automatic discovery should open after a Moodle sync.
 */
export function undiscoveredLinks(moodle: unknown, echoCourseMap: Record<string, number> | undefined): string[] {
  const mapped = new Set(Object.values(echoCourseMap ?? {}));
  const out: string[] = [];
  for (const c of Array.isArray((moodle as MoodleSnapshot | undefined)?.courses) ? (moodle as MoodleSnapshot).courses : []) {
    if (typeof c?.id !== 'number' || mapped.has(c.id)) continue;
    for (const l of Array.isArray(c.echoLinks) ? c.echoLinks : []) if (typeof l === 'string' && refreshableUrl(l)) out.push(l);
  }
  return out;
}

/**
 * Order: Moodle LTI links first (they authenticate Echo360 through Moodle), then direct section URLs,
 * but a direct section is skipped when its course (echoCourseMap) already has an LTI link to open.
 */
export function gatherRefreshTargets(
  state: Pick<AppState, 'modules'> | null,
  echoSections: Record<string, EchoSectionSnapshot> | undefined,
  moodle: MoodleSnapshot | undefined,
  echoCourseMap?: Record<string, number>,
  now: Date | number = Date.now(),
): RefreshTarget[] {
  const bySection = new Map<string, RefreshTarget>();
  const lti = new Map<string, RefreshTarget>();
  const sections = echoSections && typeof echoSections === 'object' ? echoSections : {};
  const knownHost = Object.values(sections).find((s) => s && typeof s.host === 'string' && isEchoHost(s.host))?.host ?? DEFAULT_HOST;
  const hostFor = (id: string) => {
    const h = sections[id]?.host;
    return typeof h === 'string' && isEchoHost(h) ? h : knownHost;
  };
  const addSection = (id: string | undefined, host: string, courseId?: number) => {
    if (!id || bySection.has(id)) return;
    const url = echoSectionUrl(host, id);
    if (url) bySection.set(id, { url, sectionId: id, ...(courseId !== undefined ? { courseId } : {}) });
  };
  const ltiCourses = new Set<number>();
  const mapOf = (id: string) => (echoCourseMap && typeof echoCourseMap === 'object' ? echoCourseMap[id] : undefined);

  // 1. Moodle EchoVideo block links (every module's course, including ones not linked yet).
  for (const c of Array.isArray(moodle?.courses) ? moodle!.courses : []) {
    for (const link of Array.isArray(c?.echoLinks) ? c.echoLinks : []) {
      const url = refreshableUrl(link);
      if (!url) continue;
      const sid = echoSectionIdFromUrl(url);
      if (sid) addSection(sid, new URL(url).hostname, c.id);
      else if (!lti.has(url)) {
        lti.set(url, { url, courseId: c.id });
        ltiCourses.add(c.id);
      }
    }
  }
  // 2. Modules linked to a section.
  for (const m of Array.isArray(state?.modules) ? state!.modules : []) {
    if (m && !m.archived && typeof m.echoSectionId === 'string') {
      const id = m.echoSectionId.toLowerCase();
      if (!ltiCourses.has(mapOf(id) ?? -1)) addSection(id, hostFor(id), mapOf(id));
    }
  }
  // 3. Sections imported before, only when they came from one of this year's Moodle courses (the
  //    Moodle list is the filter: last year's and excluded courses are left out of it). A section
  //    linked to an active module was added in step 2; anything else is not revisited.
  const current = new Set<number>();
  for (const c of Array.isArray(moodle?.courses) ? moodle!.courses : []) if (!c?.unfetched && typeof c?.id === 'number') current.add(c.id);
  for (const [id, s] of Object.entries(sections)) {
    const sid = (echoSectionIdFromUrl(s?.url) ?? id).toLowerCase();
    const course = mapOf(sid);
    if (course === undefined || !current.has(course) || isPastEchoSection(s, now)) continue;
    if (!ltiCourses.has(course)) addSection(sid, hostFor(id), course);
  }
  return [...lti.values(), ...bySection.values()];
}

/** Echo links in a Moodle snapshot (for spotting newly found sections). */
export function moodleEchoLinks(moodle: unknown): string[] {
  const m = moodle as MoodleSnapshot | undefined;
  const out: string[] = [];
  for (const c of Array.isArray(m?.courses) ? m!.courses : []) for (const l of Array.isArray(c?.echoLinks) ? c.echoLinks : []) if (typeof l === 'string') out.push(l);
  return out;
}
