/**
 * The copy built for the browser stores (`LC_STORE=1`, scripts/make-store.mjs; the builds replace the line below). It does what a stranger installing it
 * can be asked to agree to: it asks for a site only when you connect it, reads an Echo360 class list only when you open
 * that page and press the button on it, and never fetches transcripts. It opens no window that was not asked for and none
 * that cannot be seen, cannot see other tabs, and hands out no script files. The copy installed from the folder is unaffected.
 */
declare const __LC_STORE__: boolean | undefined;
export const STORE_EDITION: boolean = typeof __LC_STORE__ !== 'undefined' && __LC_STORE__ === true;

/** The sites the store copy asks for, one at a time, when they are connected. */
export type SiteName = 'moodle' | 'echo';
export const SITE_ORIGINS: Record<SiteName, string[]> = {
  echo: ['echo360.org.uk', 'echo360.org', 'echo360.org.au', 'echo360.com'].flatMap((h) => [`https://${h}/*`, `https://*.${h}/*`]),
  // The second one is where Warwick's Moodle keeps its files.
  moodle: ['https://moodle.warwick.ac.uk/*', 'https://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com/*'],
};
