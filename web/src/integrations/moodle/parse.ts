/**
 * Parsers for Moodle pages fetched in the background (DOMParser documents). Pure functions, no network.
 *
 * Written against STANDARD Moodle 3.11-4.5 markup because Warwick's exact theme is unverified:
 *   activities  li.activity / [data-for="cmitem"], data-id or id="module-N", modtype_* classes,
 *               .activityname/.instancename (minus .accesshide), [data-activityname]
 *   sections    li.section / [data-for="section"], [data-sectionname] / .sectionname / [data-for="section_title"],
 *               data-number / id="section-N"; Moodle 4.4+ subsections resolve to their own section
 *   completion  4.x toggle buttons (data-toggletype), completion badges/dropdown text, 3.x completion icons
 *   folders     pluginfile links under /mod_folder/content/<revision>/..., inline or on the folder page
 *   files       pluginfile links inside labels and section summaries
 *   Echo360     links to echo360 hosts, LTI activities named Echo, links in a block titled Echo
 * Every miss is reported through describePageStructure() for the redacted diagnostics.
 */

export interface FolderFile {
  /** Path inside the folder without Moodle's revision number, e.g. 'Week 3/Sheet3.pdf'. Stable across file updates. */
  path: string;
  /** Last path segment, decoded. */
  name: string;
  /** Absolute pluginfile URL as found on the page. */
  url: string;
  mimeHint?: string;
  /** The link's visible text (for files linked from labels/summaries). */
  text?: string;
}

export interface ParsedActivity {
  cmid: string;
  modType: string;
  title: string;
  /** Absolute /mod/<type>/view.php?id=<cmid> URL. */
  url: string;
  sectionName?: string;
  sectionNumber?: number;
  /** 0-based order on the page. */
  position: number;
  completion?: 'complete' | 'incomplete';
  /** MIME type guessed from the activity icon or "PDF document" details. */
  mimeHint?: string;
  /** Files shown inline (folders displayed on the course page). */
  files?: FolderFile[];
  /** Files linked from a label's text. */
  embedded?: FolderFile[];
}

export interface ParsedSectionFiles {
  sectionName?: string;
  sectionNumber?: number;
  files: FolderFile[];
}

export interface ParsedCourse {
  title?: string;
  /** 'weeks' | 'topics' | ... from the body class format-*. */
  format?: string;
  activities: ParsedActivity[];
  sections: { number?: number; name: string }[];
  /** Files linked from section summaries. */
  sectionFiles: ParsedSectionFiles[];
  /** Links to per-section pages when the course shows one section per page. */
  sectionPageLinks: string[];
  echoLinks: string[];
}

const DEFAULT_BASE = 'https://moodle.warwick.ac.uk/';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function abs(href: string | null | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href, base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Visible text of an element without screen-reader-only and hidden helper text. */
export function visibleText(el: Element | null | undefined): string {
  if (!el) return '';
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('.accesshide, .sr-only, .visually-hidden, .hidden, script, style, [aria-hidden="true"]').forEach((n) => n.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function attrText(v: string | null | undefined): string {
  return (v ?? '').replace(/\s+/g, ' ').trim();
}

function decodeSeg(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const ICON_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  document: 'application/msword',
  powerpoint: 'application/vnd.ms-powerpoint',
  spreadsheet: 'application/vnd.ms-excel',
  archive: 'application/zip',
  image: 'image/*',
  text: 'text/plain',
  markup: 'text/html',
  video: 'video/*',
  audio: 'audio/*',
  sourcecode: 'text/plain',
};

const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/msword',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.ms-powerpoint',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.ms-excel',
  zip: 'application/zip',
  tex: 'text/plain',
  txt: 'text/plain',
  png: 'image/*',
  jpg: 'image/*',
  jpeg: 'image/*',
  mp4: 'video/*',
  ipynb: 'text/plain',
  m: 'text/plain',
  py: 'text/plain',
};

export function mimeFromName(name: string): string | undefined {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? EXT_MIME[m[1].toLowerCase()] : undefined;
}

function mimeFromNode(node: Element): string | undefined {
  for (const img of Array.from(node.querySelectorAll('img'))) {
    const m = /\/f\/([a-z]+)/i.exec(img.getAttribute('src') ?? '');
    if (m && ICON_MIME[m[1].toLowerCase()]) return ICON_MIME[m[1].toLowerCase()];
  }
  const details = visibleText(node.querySelector('.resourcelinkdetails, .activity-altcontent .text-muted, .dimmed_text'));
  if (/\bpdf\b/i.test(details)) return 'application/pdf';
  if (/\bword\b/i.test(details)) return 'application/msword';
  if (/powerpoint|presentation/i.test(details)) return 'application/vnd.ms-powerpoint';
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Session and login                                                   */
/* ------------------------------------------------------------------ */

/** The Moodle sesskey from a page's HTML (M.cfg.sesskey, a logout link or a form field). Never log it. */
export function extractSesskey(html: string): string | null {
  const m =
    /"sesskey"\s*:\s*"([A-Za-z0-9]{6,32})"/.exec(html) ??
    /M\.cfg\.sesskey\s*=\s*["']([A-Za-z0-9]{6,32})["']/.exec(html) ??
    /[?&]sesskey=([A-Za-z0-9]{6,32})/.exec(html) ??
    /name=["']sesskey["'][^>]*value=["']([A-Za-z0-9]{6,32})["']/.exec(html) ??
    /value=["']([A-Za-z0-9]{6,32})["'][^>]*name=["']sesskey["']/.exec(html);
  return m ? m[1] : null;
}

/** True for Moodle's login page, a page shown to a logged-out visitor, or an SSO sign-in form. */
export function isLoginPage(doc: Document, url?: string): boolean {
  if (url && /\/login\/(index|signup)\.php/i.test(url)) return true;
  const body = doc.body;
  if (body && /^page-login-/.test(body.id)) return true;
  if (body?.classList.contains('notloggedin')) return true;
  if (doc.querySelector('form#login input[name="password"], form[action*="/login/index.php"] input[type="password"]')) return true;
  // SSO pages (a username + password form) that somehow end up on the Moodle origin. A lone password
  // field (e.g. a course enrolment key) is not a sign-in page.
  if (doc.querySelector('input[type="password"]') && doc.querySelector('input[name="username"], input[name="j_username"], input[name="userName"], input[type="email"]')) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Course page                                                         */
/* ------------------------------------------------------------------ */

const SECTION_SEL = 'li.section, [data-for="section"], .course-section';
const ACTIVITY_SEL = 'li.activity, [data-for="cmitem"]';

function sectionOf(node: Element): Element | null {
  return node.parentElement?.closest(SECTION_SEL) ?? null;
}

function sectionName(sec: Element, doc: Document): string | undefined {
  const attr = attrText(sec.getAttribute('data-sectionname'));
  if (attr) return attr;
  const h = sec.querySelector('.sectionname, [data-for="section_title"], .section-title, h3, h4');
  // Only accept a heading that belongs to this section, not to a nested subsection.
  if (h && h.closest(SECTION_SEL) === sec) {
    const t = visibleText(h);
    if (t) return t;
  }
  const labelled = sec.getAttribute('aria-labelledby');
  if (labelled) {
    const t = visibleText(doc.getElementById(labelled));
    if (t) return t;
  }
  return attrText(sec.getAttribute('aria-label')) || undefined;
}

function sectionNumber(sec: Element): number | undefined {
  for (const a of ['data-number', 'data-sectionnum', 'data-sectionid']) {
    const v = sec.getAttribute(a);
    if (v && /^\d+$/.test(v)) return parseInt(v, 10);
  }
  const m = /^section-(\d+)$/.exec(sec.id);
  return m ? parseInt(m[1], 10) : undefined;
}

function activityTitle(node: Element, link: Element | null): string {
  const inst = node.querySelector('.instancename');
  const t1 = visibleText(inst);
  if (t1) return t1;
  const named = node.matches('[data-activityname]') ? node : node.querySelector('[data-activityname]');
  const t2 = attrText(named?.getAttribute('data-activityname'));
  if (t2) return t2;
  const t3 = visibleText(node.querySelector('.activityname, .activitytitle'));
  if (t3) return t3;
  return visibleText(link);
}

/** Completion state from standard markup, or undefined when the activity shows none. */
export function parseCompletion(node: Element): 'complete' | 'incomplete' | undefined {
  // Moodle 4.0+ manual completion button.
  const toggle = node.querySelector('[data-action="toggle-manual-completion"]');
  if (toggle) {
    const t = toggle.getAttribute('data-toggletype') ?? '';
    if (/undo/i.test(t)) return 'complete';
    if (/mark-done/i.test(t)) return 'incomplete';
  }
  // Moodle 3.x icons: completion-manual-y / completion-auto-pass / ...-n / ...-fail.
  const icon = node.querySelector('img[src*="completion-"], [class*="completion-auto-"], [class*="completion-manual-"]');
  if (icon) {
    const s = `${icon.getAttribute('src') ?? ''} ${icon.getAttribute('class') ?? ''}`;
    if (/completion-(?:manual|auto)-(?:y|pass)\b/.test(s)) return 'complete';
    if (/completion-(?:manual|auto)-(?:n|fail)\b/.test(s)) return 'incomplete';
  }
  // Moodle 4.x badges / 4.3+ dropdown: read the words in the completion area.
  const region = node.querySelector(
    '[data-region="completion-info"], [data-region="completionrequirements"], .completion-info, .activity-completion, .automatic-completion-conditions',
  );
  if (region) {
    // Raw text on purpose: Moodle puts the state ("To do:", "Done:") in screen-reader-only spans.
    const raw = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const badges = Array.from(region.querySelectorAll('.badge, [data-region="completionrequirement"], button'));
    if (badges.length) {
      const states = badges.map((b) => {
        const text = raw(b);
        const cls = b.getAttribute('class') ?? '';
        if (/to do|not completed|mark as done|failed/i.test(text)) return 'n';
        if (/\bdone\b|completed/i.test(text) || /success/.test(cls)) return 'y';
        return '?';
      });
      if (states.includes('n')) return 'incomplete';
      if (states.includes('y')) return 'complete';
    }
    const text = raw(region);
    if (/to do|not completed|mark as done/i.test(text)) return 'incomplete';
    if (/\bdone\b|completed/i.test(text)) return 'complete';
  }
  return undefined;
}

/** Files under /pluginfile.php/ inside an element (folder trees, label text, section summaries). */
export function pluginfileLinks(root: Element | Document, base: string, component?: RegExp): FolderFile[] {
  const out: FolderFile[] = [];
  const seen = new Set<string>();
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href*="pluginfile.php"]'))) {
    const url = abs(a.getAttribute('href'), base);
    if (!url) continue;
    const u = new URL(url);
    const m = /\/pluginfile\.php\/\d+\/(.+)$/.exec(u.pathname);
    if (!m) continue;
    const rest = m[1];
    if (component && !component.test(rest)) continue;
    // Drop "<component>/<filearea>/<itemid or revision>/" so the path survives Moodle bumping the revision.
    const parts = rest.split('/');
    const isFolder = parts[0] === 'mod_folder' && parts[1] === 'content';
    const tail = isFolder ? parts.slice(3) : parts.slice(2).filter((p, i) => !(i === 0 && /^\d+$/.test(p)));
    const path = tail.map(decodeSeg).join('/');
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const name = decodeSeg(parts[parts.length - 1]);
    const shown = visibleText(a.querySelector('.fp-filename') ?? a);
    const f: FolderFile = { path, name: name || shown, url };
    const mime = mimeFromName(name) ?? mimeFromNode(a.parentElement ?? a);
    if (mime) f.mimeHint = mime;
    if (shown && shown !== name) f.text = shown.slice(0, 160);
    out.push(f);
  }
  return out;
}

export function parseCoursePage(doc: Document, opts: { courseId: number; baseUrl?: string }): ParsedCourse {
  const base = opts.baseUrl ?? DEFAULT_BASE;
  const body = doc.body;
  const format = /\bformat-([a-z0-9_]+)\b/.exec(body?.className ?? '')?.[1];
  const title = visibleText(doc.querySelector('.page-header-headings h1, #page-header h1, h1')) || undefined;

  const activities: ParsedActivity[] = [];
  const seen = new Set<string>();
  let position = 0;

  for (const node of Array.from(doc.querySelectorAll(ACTIVITY_SEL))) {
    const cls = node.getAttribute('class') ?? '';
    const link =
      node.querySelector<HTMLAnchorElement>('a.aalink[href*="/mod/"]') ??
      node.querySelector<HTMLAnchorElement>('.activityname a[href], .activitytitle a[href]') ??
      node.querySelector<HTMLAnchorElement>('a[href*="/mod/"][href*="view.php"]');
    const href = abs(link?.getAttribute('href'), base);
    const hrefType = href ? /\/mod\/([a-z0-9_]+)\/view\.php/i.exec(href)?.[1] : undefined;
    const modType = /\bmodtype_([a-z0-9_]+)\b/.exec(cls)?.[1] ?? hrefType;
    if (!modType || modType === 'subsection') continue;
    const cmid =
      (node.getAttribute('data-id') && /^\d+$/.test(node.getAttribute('data-id')!) ? node.getAttribute('data-id')! : undefined) ??
      /^module-(\d+)$/.exec(node.id)?.[1] ??
      (href ? new URL(href).searchParams.get('id') ?? undefined : undefined);
    if (!cmid || seen.has(cmid)) continue;

    const sec = sectionOf(node);
    const a: ParsedActivity = {
      cmid,
      modType,
      title: '',
      url: href ?? new URL(`/mod/${modType}/view.php?id=${cmid}`, base).href,
      position: position++,
    };
    if (sec) {
      const sn = sectionName(sec, doc);
      if (sn) a.sectionName = sn;
      const num = sectionNumber(sec);
      if (num !== undefined) a.sectionNumber = num;
    }
    const completion = parseCompletion(node);
    if (completion) a.completion = completion;

    if (modType === 'label') {
      const files = pluginfileLinks(node, base);
      if (files.length) {
        a.title = visibleText(node).slice(0, 120);
        a.embedded = files;
        seen.add(cmid);
        activities.push(a);
      }
      continue;
    }
    a.title = activityTitle(node, link);
    if (!a.title || !href) continue;
    const mime = mimeFromNode(node);
    if (mime) a.mimeHint = mime;
    if (modType === 'folder') {
      const files = pluginfileLinks(node, base, /^mod_folder\//);
      if (files.length) a.files = files;
    }
    seen.add(cmid);
    activities.push(a);
  }

  const sections: ParsedCourse['sections'] = [];
  const sectionFiles: ParsedSectionFiles[] = [];
  for (const sec of Array.from(doc.querySelectorAll(SECTION_SEL))) {
    const name = sectionName(sec, doc);
    const number = sectionNumber(sec);
    if (name) sections.push({ number, name });
    const summary = Array.from(sec.querySelectorAll('.summary, .summarytext, [data-for="sectioninfo"], .section-summary, .course-description-item')).find(
      (el) => el.closest(SECTION_SEL) === sec && !el.closest(ACTIVITY_SEL),
    );
    if (summary) {
      const files = pluginfileLinks(summary, base);
      if (files.length) sectionFiles.push({ sectionName: name, sectionNumber: number, files });
    }
  }

  const sectionPageLinks = new Set<string>();
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href*="/course/view.php"], a[href*="/course/section.php"]'))) {
    const href = abs(a.getAttribute('href'), base);
    if (!href) continue;
    const u = new URL(href);
    if (u.pathname.endsWith('/course/section.php') && u.searchParams.get('id')) sectionPageLinks.add(`${u.origin}${u.pathname}?id=${u.searchParams.get('id')}`);
    else if (u.searchParams.get('id') === String(opts.courseId) && /^\d+$/.test(u.searchParams.get('section') ?? '') && u.searchParams.get('section') !== '0') {
      sectionPageLinks.add(`${u.origin}${u.pathname}?id=${opts.courseId}&section=${u.searchParams.get('section')}`);
    }
  }

  // URL / LTI activities named "Echo..." (e.g. "EchoVideo recordings") also lead to the Echo360 section.
  const echoLinks = parseEchoLinks(doc, base);
  for (const a of activities) if ((a.modType === 'lti' || a.modType === 'url') && /echo/i.test(a.title) && !echoLinks.includes(a.url)) echoLinks.push(a.url);

  return { title, format, activities, sections, sectionFiles, sectionPageLinks: [...sectionPageLinks], echoLinks };
}

/* ------------------------------------------------------------------ */
/* Folder page                                                         */
/* ------------------------------------------------------------------ */

export function parseFolderPage(doc: Document, baseUrl?: string): FolderFile[] {
  const base = baseUrl ?? DEFAULT_BASE;
  const root = doc.querySelector('#region-main, [role="main"], .foldertree') ?? doc;
  return pluginfileLinks(root, base, /^mod_folder\//);
}

/* ------------------------------------------------------------------ */
/* Echo360                                                             */
/* ------------------------------------------------------------------ */

const ECHO_HOST = /(^|\.)echo360\.(org|com|net)(\.[a-z]{2})?$/i;

/**
 * Echo360 section links on a course page: direct echo360 links anywhere, links inside a block whose
 * title mentions Echo (Warwick's "EchoVideo Lecture capture" block), and LTI activities named Echo.
 */
export function parseEchoLinks(doc: Document, baseUrl?: string): string[] {
  const base = baseUrl ?? DEFAULT_BASE;
  const out = new Set<string>();
  const add = (href: string | null) => {
    const u = abs(href, base);
    if (u) out.add(u);
  };
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const href = abs(a.getAttribute('href'), base);
    if (!href) continue;
    const host = new URL(href).hostname;
    if (ECHO_HOST.test(host)) {
      add(href);
      continue;
    }
    const isLti = /\/mod\/lti\/(view|launch)\.php/.test(href);
    const inEchoContainer = a.closest('[class*="echo" i], [data-block*="echo" i], [id*="echo" i]') !== null;
    if ((isLti || inEchoContainer) && /echo/i.test(`${a.textContent ?? ''} ${a.getAttribute('title') ?? ''}`)) add(href);
    else if (isLti && a.closest('[class*="echo" i]')) add(href);
  }
  // Blocks titled "Echo..." (e.g. "EchoVideo Lecture capture"): every link inside, minus Moodle's own controls.
  for (const block of Array.from(doc.querySelectorAll('section.block, aside .block, div.block, [data-block]'))) {
    const heading = visibleText(block.querySelector('h2, h3, h4, h5, .card-title, .header .title, [id$="-header"]'));
    if (!/echo/i.test(heading)) continue;
    for (const a of Array.from(block.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const href = abs(a.getAttribute('href'), base);
      if (!href || /\/(blocks|course|user|my|admin)\/[^?]*\.php/.test(new URL(href).pathname) || href.includes('#')) continue;
      add(href);
    }
  }
  return [...out];
}

/* ------------------------------------------------------------------ */
/* Diagnostics: page structure without any content                     */
/* ------------------------------------------------------------------ */

const PROBES: Record<string, string> = {
  'li.activity': 'li.activity',
  '[data-for=cmitem]': '[data-for="cmitem"]',
  'li.section': 'li.section',
  '[data-for=section]': '[data-for="section"]',
  '[data-sectionname]': '[data-sectionname]',
  '.sectionname': '.sectionname',
  '[data-for=section_title]': '[data-for="section_title"]',
  '.activityname': '.activityname',
  '.instancename': '.instancename',
  '[data-activityname]': '[data-activityname]',
  'a.aalink': 'a.aalink',
  'pluginfile links': 'a[href*="pluginfile.php"]',
  'completion toggles': '[data-action="toggle-manual-completion"]',
  'completion regions': '[data-region="completion-info"], [data-region="completionrequirements"], .activity-completion',
  'completion icons (3.x)': 'img[src*="completion-"]',
  blocks: 'section.block, div.block, [data-block]',
  'echo360 links': 'a[href*="echo360"]',
  'lti links': 'a[href*="/mod/lti/"]',
  'password inputs': 'input[type="password"]',
};

export interface PageStructure {
  bodyId?: string;
  /** Only structural body classes (format-*, theme-*, pagelayout-*, notloggedin, path-*). */
  bodyClasses: string[];
  counts: Record<string, number>;
  modTypes: Record<string, number>;
  blockTitles: string[];
  /** First activity's markup with all text and URLs blanked, to see which classes Warwick uses. */
  sampleActivity?: string;
}

function skeleton(el: Element, budget = 3000): string {
  const clone = el.cloneNode(true) as Element;
  const walker = clone.ownerDocument.createTreeWalker(clone, 4 /* SHOW_TEXT */);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const t of texts) {
    const n = (t.textContent ?? '').trim().length;
    t.textContent = n ? 'x'.repeat(Math.min(n, 6)) : t.textContent;
  }
  const keep = /^(class|id|role|data-for|data-region|data-action|data-toggletype|data-type|data-number|data-id|data-sectionid|aria-hidden)$/;
  for (const n of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
    for (const attr of Array.from(n.attributes)) {
      if (attr.name === 'href' || attr.name === 'src') {
        try {
          const u = new URL(attr.value, DEFAULT_BASE);
          n.setAttribute(attr.name, u.pathname.replace(/\/\d{5,}\//g, '/N/'));
        } catch {
          n.removeAttribute(attr.name);
        }
      } else if (!keep.test(attr.name)) n.removeAttribute(attr.name);
    }
  }
  const html = clone.outerHTML.replace(/\s+/g, ' ');
  return html.length > budget ? `${html.slice(0, budget)}...` : html;
}

export function describePageStructure(doc: Document): PageStructure {
  const counts: Record<string, number> = {};
  for (const [k, sel] of Object.entries(PROBES)) counts[k] = doc.querySelectorAll(sel).length;
  const modTypes: Record<string, number> = {};
  for (const n of Array.from(doc.querySelectorAll('[class*="modtype_"]'))) {
    const m = /\bmodtype_([a-z0-9_]+)\b/.exec(n.getAttribute('class') ?? '');
    if (!m) continue;
    // Moodle repeats the class on inner elements; count each activity once.
    if (n.parentElement?.closest(`.modtype_${m[1]}`)) continue;
    modTypes[m[1]] = (modTypes[m[1]] ?? 0) + 1;
  }
  const blockTitles = Array.from(doc.querySelectorAll('section.block, div.block, [data-block]'))
    .map((b) => visibleText(b.querySelector('h2, h3, h4, h5, .card-title')).slice(0, 60))
    .filter(Boolean);
  const first = doc.querySelector(ACTIVITY_SEL);
  return {
    bodyId: doc.body?.id || undefined,
    bodyClasses: (doc.body?.className ?? '').split(/\s+/).filter((c) => /^(format-|theme-|pagelayout-|path-|notloggedin$|editing$)/.test(c)),
    counts,
    modTypes,
    blockTitles,
    sampleActivity: first ? skeleton(first) : undefined,
  };
}
