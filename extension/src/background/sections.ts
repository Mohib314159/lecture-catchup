/**
 * Pure: which Echo360 pages an Echo refresh should open. Union of
 *  - Moodle EchoVideo links (lc:moodle courses[].echoLinks): Echo360 section URLs or Moodle LTI links,
 *  - module.echoSectionId (lc:state),
 *  - sections already imported (lc:echoSections),
 * deduped by section id (LTI links by activity id). Lesson/video pages are never included.
 */
import type { AppState, EchoSectionSnapshot, MoodleSnapshot } from '@core';
import { echoSectionIdFromUrl, echoSectionUrl, isEchoHost, refreshableUrl } from './validate';

export interface RefreshTarget {
  /** Page to open in the helper window. */
  url: string;
  /** Section id when known up front (direct section URL); undefined for Moodle LTI links. */
  sectionId?: string;
}

const DEFAULT_HOST = 'echo360.org.uk';

export function gatherRefreshTargets(
  state: Pick<AppState, 'modules'> | null,
  echoSections: Record<string, EchoSectionSnapshot> | undefined,
  moodle: MoodleSnapshot | undefined,
): RefreshTarget[] {
  const bySection = new Map<string, RefreshTarget>();
  const lti = new Map<string, RefreshTarget>();
  const sections = echoSections && typeof echoSections === 'object' ? echoSections : {};
  const knownHost = Object.values(sections).find((s) => s && typeof s.host === 'string' && isEchoHost(s.host))?.host ?? DEFAULT_HOST;
  const hostFor = (id: string) => {
    const h = sections[id]?.host;
    return typeof h === 'string' && isEchoHost(h) ? h : knownHost;
  };
  const addSection = (id: string | undefined, host: string) => {
    if (!id || bySection.has(id)) return;
    const url = echoSectionUrl(host, id);
    if (url) bySection.set(id, { url, sectionId: id });
  };

  // 1. Moodle EchoVideo block links (every module's course, including ones not linked yet).
  for (const c of Array.isArray(moodle?.courses) ? moodle!.courses : []) {
    for (const link of Array.isArray(c?.echoLinks) ? c.echoLinks : []) {
      const url = refreshableUrl(link);
      if (!url) continue;
      const sid = echoSectionIdFromUrl(url);
      if (sid) addSection(sid, new URL(url).hostname);
      else if (!lti.has(url)) lti.set(url, { url });
    }
  }
  // 2. Modules linked to a section.
  for (const m of Array.isArray(state?.modules) ? state!.modules : []) {
    if (m && !m.archived && typeof m.echoSectionId === 'string') addSection(m.echoSectionId.toLowerCase(), hostFor(m.echoSectionId.toLowerCase()));
  }
  // 3. Sections imported before.
  for (const [id, s] of Object.entries(sections)) {
    const sid = (echoSectionIdFromUrl(s?.url) ?? id).toLowerCase();
    addSection(sid, hostFor(id));
  }
  return [...bySection.values(), ...lti.values()];
}

/** Echo links in a Moodle snapshot (for spotting newly found sections). */
export function moodleEchoLinks(moodle: unknown): string[] {
  const m = moodle as MoodleSnapshot | undefined;
  const out: string[] = [];
  for (const c of Array.isArray(m?.courses) ? m!.courses : []) for (const l of Array.isArray(c?.echoLinks) ? c.echoLinks : []) if (typeof l === 'string') out.push(l);
  return out;
}
