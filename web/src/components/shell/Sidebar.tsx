import { Keyboard, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { STORE_EDITION } from '@core';
import { navigate, type Route } from '../../router';
import { plural } from '../../share/words';
import { useSiteAccess } from '../../state/siteAccess';
import { isExtension, useExtensionData } from '../../state/store';
import { ui, useSidebarCollapsed } from '../../lib/ui';
import type { OverallProgress } from '../../lib/progress';
import { sitesText } from '../status/storeSites';
import { ModuleDot } from '../ui';
import { Mark } from './Mark';
import { NAV } from './nav';
import { HAIRLINE, PANE } from './pane';
import { SyncStatusPillSlot, useInboxBadge } from './optional';

export function Sidebar({ route, progress }: { route: Route; progress: OverallProgress }) {
  const rail = useSidebarCollapsed();
  const inbox = useInboxBadge();
  const badges: Partial<Record<Route, number>> = { inbox };

  return (
    <aside
      aria-label="Sidebar"
      className={`sticky top-0 hidden h-screen shrink-0 flex-col transition-[width] duration-150 md:flex ${PANE} ${
        rail ? 'w-[68px]' : 'w-[248px]'
      }`}
    >
      <div className={`flex h-16 shrink-0 items-center ${rail ? 'justify-center' : 'gap-2.5 px-6'}`}>
        <Mark />
        {!rail && <span className="font-display text-base font-bold tracking-tight text-ink">Catch-up</span>}
      </div>

      <nav className={`mt-1 flex shrink-0 flex-col gap-0.5 ${rail ? 'items-center px-2' : 'px-3'}`} aria-label="Main">
        {NAV.map((n) => {
          const active = n.route === route;
          const Icon = n.icon;
          const count = badges[n.route] ?? 0;
          const countText = count > 99 ? '99+' : String(count);
          return (
            <a
              key={n.route}
              href={`#/${n.route}`}
              aria-current={active ? 'page' : undefined}
              aria-label={count > 0 ? `${n.label}, ${count} new` : rail ? n.label : undefined}
              title={rail ? `${n.label} (${n.key})` : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(n.route);
              }}
              className={`group relative flex items-center rounded text-sm transition-colors duration-150 ${
                rail ? 'h-10 w-10 justify-center' : 'h-10 w-full gap-3 px-3'
              } ${active ? 'bg-ink/[0.07] font-medium text-ink' : 'text-ink-2 hover:bg-ink/[0.04] hover:text-ink'}`}
            >
              <Icon size={18} strokeWidth={1.75} className={active ? 'text-ink' : 'text-ink-3 group-hover:text-ink-2'} />
              {!rail && <span className="flex-1">{n.label}</span>}
              {count > 0 &&
                (rail ? (
                  <span aria-hidden className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />
                ) : (
                  <span className="num inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 text-2xs font-semibold text-accent-ink">
                    {countText}
                  </span>
                ))}
              {/* The count pill takes the key hint's place, so Inbox never shows two badges side by side. */}
              {!rail && count === 0 && (
                <span className="kbd opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                  {n.key}
                </span>
              )}
            </a>
          );
        })}
      </nav>

      {/* Modules scroll if the window is short; the footer below always stays visible. */}
      {progress.modules.length > 0 ? (
        <div className={`mt-6 min-h-0 flex-1 overflow-y-auto ${rail ? 'px-2' : 'px-3'}`}>
          {!rail && <div className="label mb-1 px-3">Lectures left</div>}
          <div className={`flex flex-col gap-px ${rail ? 'items-center border-t pt-3 ' + HAIRLINE : ''}`}>
            {progress.modules.map((m) => {
              const empty = m.totalLectures + m.totalSheets === 0;
              const done = !empty && m.lecturesLeft === 0 && m.sheetsLeft === 0;
              const words = empty ? `${m.name}: nothing added yet` : `${m.name}: ${plural(m.lecturesLeft, 'lecture')} left`;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => navigate('backlog', m.id)}
                  className={`flex items-center rounded text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-ink/[0.04] hover:text-ink ${
                    rail ? 'h-9 w-10 justify-center' : 'h-9 w-full gap-3 px-3'
                  }`}
                  title={words}
                  aria-label={words}
                >
                  <ModuleDot color={m.color} />
                  {!rail && (
                    <>
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="num text-xs text-ink-3">{empty ? 'Empty' : done ? 'Done' : m.lecturesLeft}</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      <div className={`shrink-0 space-y-0.5 border-t py-2 ${HAIRLINE} ${rail ? 'flex flex-col items-center px-2' : 'px-3'}`}>
        {SyncStatusPillSlot && (
          <div className={rail ? '' : 'px-1 pb-1'}>
            <SyncStatusPillSlot compact={rail} />
          </div>
        )}
        <ExtensionStatus compact={rail} />
        <div className={rail ? 'flex flex-col items-center gap-0.5' : 'flex items-center justify-between'}>
          <button
            type="button"
            onClick={ui.toggleSidebar}
            aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-keyshortcuts="["
            title={rail ? 'Expand sidebar ([)' : 'Collapse sidebar ([)'}
            className={`flex h-9 items-center gap-2 rounded text-xs text-ink-3 transition-colors duration-150 hover:bg-ink/[0.04] hover:text-ink-2 ${rail ? 'w-9 justify-center' : 'px-2.5'}`}
          >
            {rail ? <PanelLeftOpen size={18} strokeWidth={1.75} /> : <PanelLeftClose size={18} strokeWidth={1.75} />}
            {!rail && 'Collapse'}
          </button>
          <button
            type="button"
            onClick={ui.openShortcuts}
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts="?"
            title="Keyboard shortcuts (?)"
            className="flex h-9 w-9 items-center justify-center rounded text-ink-3 transition-colors duration-150 hover:bg-ink/[0.04] hover:text-ink-2"
          >
            <Keyboard size={18} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </aside>
  );
}

export function ExtensionStatus({ compact = false }: { compact?: boolean }) {
  const ext = useExtensionData();
  const sections = ext ? Object.keys(ext.echoSections ?? {}).length : 0;
  const site = useSiteAccess();
  const store = STORE_EDITION && isExtension ? sitesText(site, sections, ext?.moodle?.courses.length ?? 0) : null;
  const connected = store ? store.on : isExtension && sections > 0;
  const text = store
    ? store.on || site.echo || site.moodle
      ? store.text
      : 'No site connected'
    : connected
    ? `Echo360 connected · ${sections} ${sections === 1 ? 'course' : 'courses'}`
    : isExtension
      ? 'Extension on · open an Echo360 course'
      : 'Extension not connected';
  return (
    <button
      type="button"
      onClick={() => navigate('settings')}
      className={`flex h-9 items-center gap-2 rounded text-left text-xs transition-colors duration-150 hover:bg-ink/[0.04] ${
        compact ? 'w-9 justify-center' : 'w-full px-2.5'
      } ${connected ? 'text-ink-2' : 'text-ink-3 hover:text-ink-2'}`}
      title={connected ? 'Viewing on Echo360 is tracked automatically' : text + ' (Settings)'}
      aria-label={text}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-good' : store ? 'bg-ink-4' : isExtension ? 'bg-warn' : 'bg-ink-4'}`} />
      {!compact && <span className="truncate">{text}</span>}
    </button>
  );
}
