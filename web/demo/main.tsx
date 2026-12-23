/**
 * Public demo entry: made-up data, then the real dashboard. Built only by vite.demo.config.ts.
 * Nothing from the app is imported before the storage check, because the app reads storage as it loads.
 */
import '../src/styles/index.css';
import './demo.css';
import { showBar, showForeignData, demoNotice } from './bar';
import { classifyOpen, demoBase } from './links';
import { adoptCaptures, inspect, seed, storePdfs } from './seed';
import { storage } from './chrome';
import { installBridge } from '../../extension/src/bridge/handler';

const NEEDS = 'Needs the installed extension. This demo does not sign in to or open any university site.';

async function boot() {
  const base = demoBase(location.href);
  const found = await inspect(base);
  if (found === 'foreign') return showForeignData();
  if (found === 'seed') await seed(base, __DEMO_PDFS__);
  adoptCaptures();

  // The welcome steps are about installing and connecting, which a demo cannot do.
  const skipWelcome = () => {
    if (location.hash.startsWith('#/welcome')) location.replace('#/today');
  };
  skipWelcome();
  window.addEventListener('hashchange', skipWelcome);

  // Lectures stay in this tab; university sites are only reachable with the extension.
  const open = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const kind = classifyOpen(String(url ?? ''), base);
    if (kind === 'lecture') location.assign(String(url));
    else if (kind === 'needs-extension') demoNotice(NEEDS);
    else return open(url, target, features);
    return window;
  };
  // Coming back with the browser's Back button must show what was watched.
  window.addEventListener('pageshow', (e) => e.persisted && location.reload());

  // The same bridge the extension puts on a hosted copy of the dashboard: it reports what was watched.
  installBridge({ win: window, doc: document, storage: storage.local, onChanged: storage.onChanged, open: () => demoNotice(NEEDS) });

  // PDFs are only waited for when the first screen shows one; otherwise they follow the first paint.
  const pdfs = () => storePdfs(base, __DEMO_PDFS__).catch(() => demoNotice('The demo PDFs could not be loaded. Reload to try again.'));
  const first = /^#\/(sheet|library|search)/.test(location.hash);
  if (first) await pdfs();
  await import('../src/main');
  showBar(base);
  if (!first) void pdfs();
}

void boot();
