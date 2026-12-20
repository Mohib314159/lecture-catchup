/**
 * Echo section content script -> service worker: "this tab's frame just parsed section <id>".
 * The worker knows which course link it opened in that tab, so it can record which Moodle course the
 * section belongs to (lc:echoCourseMap) without guessing from timing. Carries no page content.
 */
export const MSG_SECTION_SEEN = 'lc/section-seen';
