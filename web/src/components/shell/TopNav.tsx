/**
 * The menu along the top, on every look but the original (which keeps the sidebar). It is on every page, so
 * the menu stays put as you move around. Phones keep the header and the tab bar.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Maximize2, Minimize2, Search } from 'lucide-react';
import { STORE_EDITION, today as todayFn, type SyncState } from '@core';
import { modKey } from '../../lib/keys';
import { ui, useFullWidth } from '../../lib/ui';
import { navigate, type Route } from '../../router';
import { isExtension, useAppState, useExtensionData } from '../../state/store';
import { useRevisitDue } from '../../views/today/looks/parts';
import { AssistantButton } from '../assistant/AssistantButton';
import { finishSignIn, LABEL, signIn, useSigningIn } from '../status/signin';
import { sitesText } from '../status/storeSites';
import { useSyncStatus } from '../status/useSyncStatus';
import { useSiteAccess } from '../../state/siteAccess';
import { NAV, TITLES } from './nav';
import { fitNav } from './fitNav';
import { useInboxBadge } from './optional';
import { TimerChip } from './TimerChip';
import { useLook } from './appearance';
import './topnav.css';

const TROUBLE: SyncState[] = ['error', 'offline'];

/** Where the data comes from: silent dot when all is well, words when you have to do something. */
function Sources() {
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const ext = useExtensionData();
  const site = useSiteAccess();
  const rows = (['moodle', 'echo'] as const).filter((k) => status[k]).map((k) => ({ key: k, s: status[k]! }));
  const out = rows.find((r) => r.s.state === 'signed-out');
  if (out) {
    return (
      <button type="button" className="tn-item text-warn" onClick={() => signIn(out.key)} title={signingIn.includes(out.key) ? finishSignIn([out.key]) : undefined}>
        Sign in to {LABEL[out.key]}
      </button>
    );
  }
  const busy = rows.find((r) => r.s.state === 'syncing');
  const trouble = rows.find((r) => TROUBLE.includes(r.s.state));
  const courses = ext ? Object.keys(ext.echoSections ?? {}).length : 0;
  const store = STORE_EDITION && isExtension ? sitesText(site, courses, ext?.moodle?.courses.length ?? 0) : null;
  const text = busy
    ? `${LABEL[busy.key]} is syncing${busy.s.progress?.total ? `, ${busy.s.progress.done} of ${busy.s.progress.total}` : ''}`
    : trouble
      ? `${LABEL[trouble.key]} could not be reached, trying again soon`
      : store
        ? store.text
      : isExtension
        ? courses > 0
          ? `Connected, ${courses} Echo360 ${courses === 1 ? 'course' : 'courses'}`
          : 'Extension on. Open an Echo360 course to connect it'
        : 'Extension not connected';
  const dot = busy ? 'bg-accent animate-pulse' : trouble ? 'bg-warn' : store ? (store.on ? 'bg-good' : 'bg-ink-4') : isExtension ? (courses > 0 ? 'bg-good' : 'bg-warn') : 'bg-ink-4';
  return (
    <button type="button" className="tn-item tn-dot" onClick={() => navigate('settings')} title={text} aria-label={text}>
      <span className={`h-2 w-2 rounded-full ${dot}`} />
    </button>
  );
}

export function TopNav({ route }: { route: Route }) {
  const inbox = useInboxBadge();
  const state = useAppState((s) => s);
  const revisit = useRevisitDue(state, todayFn());
  const counts: Partial<Record<Route, number>> = { inbox, revisit };
  const wide = useFullWidth(route);
  const look = useLook();
  // The LaTeX look sets the menu and page titles in its own font on every page, the pad only the titles; each is
  // only fetched for its look.
  useEffect(() => {
    if (look === 'pad') void import('./padHeads');
    if (look === 'proof') void import('../../views/today/looks/proofNav');
  }, [look]);
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => (bar.current ? fitNav(bar.current) : undefined), [look]);
  const canWiden = route === 'backlog' || route === 'plan';
  const listed = NAV.some((n) => n.route === route);
  return (
    <header ref={bar} className="tn lc-bar">
      <div className="tn-in">
        <a href="#/today" className="tn-mark" onClick={(e) => (e.preventDefault(), navigate('today'))}>
          Catch-up
        </a>
        <nav aria-label="Main" className="tn-nav">
          {NAV.map((n) => {
            const count = counts[n.route] ?? 0;
            const active = n.route === route;
            return (
              <a
                key={n.route}
                href={`#/${n.route}`}
                aria-current={active ? 'page' : undefined}
                aria-label={count > 0 ? `${n.label}, ${count}` : undefined}
                title={`${n.label} (${n.key})`}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(n.route);
                }}
              >
                {n.label}
                {count > 0 && <span className="tn-count"> {count > 99 ? '99+' : count}</span>}
              </a>
            );
          })}
        </nav>
        {listed ? <h1 className="sr-only">{TITLES[route]}</h1> : <h1 className="tn-title">{TITLES[route]}</h1>}
        <div className="tn-side">
          <TimerChip />
          {canWiden && (
            <button type="button" className="tn-item tn-wide" onClick={() => ui.toggleFullWidth(route)} aria-pressed={wide} title={wide ? 'Back to centred layout' : 'Use the full window width'} aria-label={wide ? 'Centred' : 'Full width'}>
              {wide ? <Minimize2 size={16} strokeWidth={1.75} /> : <Maximize2 size={16} strokeWidth={1.75} />}
            </button>
          )}
          <Sources />
          <button type="button" className="tn-item" onClick={ui.openPalette} aria-label="Search and commands" title="Search lectures, sheets, notes">
            <Search size={16} strokeWidth={1.75} className="tn-icon" />
            <span className="tn-word">Search</span>
            <span className="tn-key">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</span>
          </button>
          <AssistantButton />
        </div>
      </div>
    </header>
  );
}
