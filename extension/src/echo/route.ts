/**
 * Route detection for Echo360, a React SPA. Content scripts are only injected on
 * full page loads, and isolated-world scripts cannot hook the page's
 * history.pushState, so we poll location.href (plus popstate/hashchange).
 */
export type EchoRoute =
  | { kind: 'section'; sectionId: string }
  | { kind: 'lesson'; lessonId: string }
  | { kind: 'other' };

const SECTION_RE = /^\/section\/([^/?#]+)/;
const LESSON_RE = /^\/lesson\/([^/?#]+)/;

function dec(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function parseEchoRoute(url: string | undefined | null): EchoRoute {
  if (!url) return { kind: 'other' };
  let path: string;
  try { path = new URL(url).pathname; } catch { return { kind: 'other' }; }
  const s = SECTION_RE.exec(path);
  if (s) return { kind: 'section', sectionId: dec(s[1]).toLowerCase() };
  const l = LESSON_RE.exec(path);
  if (l) return { kind: 'lesson', lessonId: dec(l[1]) };
  return { kind: 'other' };
}

/** Calls cb immediately and whenever location.href changes. Returns an unsubscribe. */
export function onRouteChange(cb: (route: EchoRoute, href: string) => void, pollMs = 500): () => void {
  let last: string | null = null;
  const check = () => {
    const href = location.href;
    if (href === last) return;
    last = href;
    cb(parseEchoRoute(href), href);
  };
  const timer = setInterval(check, pollMs);
  window.addEventListener('popstate', check);
  window.addEventListener('hashchange', check);
  check();
  return () => {
    clearInterval(timer);
    window.removeEventListener('popstate', check);
    window.removeEventListener('hashchange', check);
  };
}
