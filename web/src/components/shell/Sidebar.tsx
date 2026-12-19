import { PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { navigate, type Route } from '../../router';
import { isExtension, useExtensionData } from '../../state/store';
import { modKey } from '../../lib/keys';
import { ui, useSidebarCollapsed } from '../../lib/ui';
import type { OverallProgress } from '../../lib/progress';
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
      className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r transition-[width] duration-150 md:flex ${PANE} ${HAIRLINE} ${
        rail ? 'w-[64px]' : 'w-[232px]'
      }`}
    >
      <div className={`flex h-14 shrink-0 items-center ${rail ? 'justify-center' : 'gap-2.5 px-5'}`}>
        <Mark />
        {!rail && <span className="font-display text-base font-bold tracking-tight text-ink">Catch-up</span>}
      </div>

      <div className={`shrink-0 ${rail ? 'flex justify-center px-2' : 'px-3'}`}>
        {rail ? (
          <button
            type="button"
            onClick={ui.openPalette}
            className="flex h-9 w-9 items-center justify-center rounded border border-line bg-raised text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink"
            aria-label="Search and commands"
            title={`Search (${modKey === '⌘' ? '⌘K' : 'Ctrl K'})`}
          >
            <Search size={15} strokeWidth={1.75} />
          </button>
        ) : (
          <button
            type="button"
            onClick={ui.openPalette}
            className="flex h-9 w-full items-center gap-2 rounded border border-line bg-raised px-2.5 text-sm text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink"
          >
            <Search size={14} strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate whitespace-nowrap text-left">Search</span>
            <span className="kbd whitespace-nowrap">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</span>
          </button>
        )}
      </div>

      <nav className={`mt-3 flex shrink-0 flex-col gap-px ${rail ? 'items-center px-2' : 'px-3'}`} aria-label="Main">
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
                rail ? 'h-9 w-9 justify-center' : 'h-9 w-full gap-2.5 px-2.5'
              } ${active ? 'bg-raised font-medium text-ink' : 'text-ink-2 hover:bg-raised hover:text-ink'}`}
            >
              {active && <span aria-hidden className="absolute -left-3 top-2 h-5 w-[3px] rounded-r bg-accent" style={rail ? { left: -8 } : undefined} />}
              <Icon size={16} strokeWidth={1.75} className={active ? 'text-ink' : 'text-ink-3 group-hover:text-ink-2'} />
              {!rail && <span className="flex-1">{n.label}</span>}
              {count > 0 &&
                (rail ? (
                  <span aria-hidden className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />
                ) : (
                  <span className="num inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-2xs font-semibold text-white">
                    {countText}
                  </span>
                ))}
              {!rail && (
                <span className={`kbd transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`}>
                  {n.key}
                </span>
              )}
            </a>
          );
        })}
      </nav>

      {/* Modules scroll if the window is short; the footer below always stays visible. */}
      {progress.modules.length > 0 ? (
        <div className={`mt-4 min-h-0 flex-1 overflow-y-auto ${rail ? 'px-2' : 'px-3'}`}>
          {!rail && <div className="label mb-1.5 px-2.5">Modules</div>}
          <div className={`flex flex-col gap-px ${rail ? 'items-center border-t pt-3 ' + HAIRLINE : ''}`}>
            {progress.modules.map((m) => {
              const done = m.lecturesLeft === 0 && m.sheetsLeft === 0;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => navigate('backlog')}
                  className={`flex items-center rounded text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-raised hover:text-ink ${
                    rail ? 'h-8 w-9 justify-center' : 'h-8 w-full gap-2.5 px-2.5'
                  }`}
                  title={`${m.name}: ${m.lecturesLeft} lectures left`}
                  aria-label={`${m.name}: ${m.lecturesLeft} lectures left`}
                >
                  <ModuleDot color={m.color} />
                  {!rail && (
                    <>
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="num text-xs text-ink-3">{done ? 'Done' : m.lecturesLeft}</span>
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
        {!rail && (
          <button
            type="button"
            onClick={ui.openShortcuts}
            className="flex h-8 w-full items-center justify-between rounded px-2.5 text-xs text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink-2"
          >
            <span>Keyboard shortcuts</span>
            <span className="kbd">?</span>
          </button>
        )}
        <button
          type="button"
          onClick={ui.toggleSidebar}
          aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-keyshortcuts="["
          title={rail ? 'Expand sidebar ([)' : 'Collapse sidebar ([)'}
          className={`flex h-8 items-center rounded text-xs text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink-2 ${
            rail ? 'w-9 justify-center' : 'w-full justify-between px-2.5'
          }`}
        >
          {rail ? (
            <PanelLeftOpen size={15} strokeWidth={1.75} />
          ) : (
            <>
              <span className="flex items-center gap-2">
                <PanelLeftClose size={14} strokeWidth={1.75} /> Collapse
              </span>
              <span className="kbd">[</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}

export function ExtensionStatus({ compact = false }: { compact?: boolean }) {
  const ext = useExtensionData();
  const sections = ext ? Object.keys(ext.echoSections ?? {}).length : 0;
  const connected = isExtension && sections > 0;
  const text = connected
    ? `Echo360 connected · ${sections} ${sections === 1 ? 'course' : 'courses'}`
    : isExtension
      ? 'Extension on · open an Echo360 course'
      : 'Extension not connected';
  return (
    <button
      type="button"
      onClick={() => navigate('settings')}
      className={`flex h-8 items-center gap-2 rounded text-left text-xs transition-colors duration-150 hover:bg-raised ${
        compact ? 'w-9 justify-center' : 'w-full px-2.5'
      } ${connected ? 'text-ink-2' : 'text-ink-3 hover:text-ink-2'}`}
      title={connected ? 'Viewing on Echo360 is tracked automatically' : text + ' (Settings)'}
      aria-label={text}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-good' : isExtension ? 'bg-warn' : 'bg-ink-4'}`} />
      {!compact && <span className="truncate">{text}</span>}
    </button>
  );
}
