/** Addresses inside the demo build. Lecture pages have Echo360-shaped paths so the player code finds its lesson. */
export const LESSON_PREFIX = 'demo-lesson-';

export const lessonIdOf = (lectureId: string) => `${LESSON_PREFIX}${lectureId}`;
export const lecturePath = (lectureId: string) => `lesson/${lessonIdOf(lectureId)}/classroom/`;
export const lectureHref = (lectureId: string, base: string) => new URL(lecturePath(lectureId), base).href;

/** The demo's root folder, from either page (lecture pages sit three folders down). */
export function demoBase(href: string): string {
  return new URL('./', href.split(/[?#]/)[0].replace(/lesson\/[^/]+\/classroom\/[^/]*$/, '')).href;
}

/** What to do with a window.open from the demo: a lecture stays in this tab, a university site needs the extension. */
export function classifyOpen(url: string, base: string): 'lecture' | 'needs-extension' | 'pass' {
  let u: URL;
  try {
    u = new URL(url, base);
  } catch {
    return 'pass';
  }
  if (u.href.startsWith(new URL('lesson/', base).href)) return 'lecture';
  if (u.hostname === 'moodle.warwick.ac.uk' || /(^|\.)echo360\.[a-z.]+$/i.test(u.hostname)) return 'needs-extension';
  return 'pass';
}
