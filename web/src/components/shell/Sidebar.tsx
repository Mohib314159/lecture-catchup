import { Search } from 'lucide-react';
import { navigate, type Route } from '../../router';
import { isExtension, useExtensionData } from '../../state/store';
import { modKey } from '../../lib/keys';
import { ui } from '../../lib/ui';
import type { OverallProgress } from '../../lib/progress';
import { ModuleDot } from '../ui';
import { Mark } from './Mark';
import { NAV } from './nav';
import { HAIRLINE, PANE } from './pane';

export function Sidebar({ route, progress }: { route: Route; progress: OverallProgress }) {
  return (
    <aside className={`sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r md:flex ${PANE} ${HAIRLINE}`}>
      <div className="flex h-14 items-center gap-2.5 px-5">
        <Mark />
        <span className="font-display text-base font-bold tracking-tight text-ink">Catch-up</span>
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={ui.openPalette}
          className="flex h-8 w-full items-center gap-2 rounded border border-line bg-raised px-2.5 text-sm text-ink-3 transition-colors duration-150 hover:border-line-strong hover:text-ink-2"
        >
          <Search size={14} strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate whitespace-nowrap text-left">Search</span>
          <span className="kbd whitespace-nowrap">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</span>
        </button>
      </div>

      <nav className="mt-4 flex flex-col gap-px px-3" aria-label="Main">
        {NAV.map((n) => {
          const active = n.route === route;
          const Icon = n.icon;
          return (
            <a
              key={n.route}
              href={`#/${n.route}`}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(n.route);
              }}
              className={`group flex h-8 items-center gap-2.5 rounded px-2.5 text-sm transition-colors duration-150 ${
                active ? 'bg-raised font-medium text-ink' : 'text-ink-2 hover:bg-raised hover:text-ink'
              }`}
            >
              <Icon size={15} strokeWidth={1.75} className={active ? 'text-ink' : 'text-ink-3 group-hover:text-ink-2'} />
              <span className="flex-1">{n.label}</span>
              <span className={`kbd transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                {n.key}
              </span>
            </a>
          );
        })}
      </nav>

      {progress.modules.length > 0 && (
        <div className="mt-6 min-h-0 flex-1 overflow-y-auto px-3">
          <div className="label mb-1.5 px-2.5">Modules</div>
          <div className="flex flex-col gap-px">
            {progress.modules.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => navigate('backlog')}
                className="flex h-7 items-center gap-2.5 rounded px-2.5 text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-raised hover:text-ink"
                title={`${m.name}: ${m.lecturesLeft} lectures left`}
              >
                <ModuleDot color={m.color} />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="num text-xs text-ink-3">{m.lecturesLeft === 0 && m.sheetsLeft === 0 ? 'Done' : m.lecturesLeft}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {progress.modules.length === 0 && <div className="flex-1" />}

      <div className={`border-t px-3 py-3 ${HAIRLINE}`}>
        <ExtensionStatus />
        <button
          type="button"
          onClick={ui.openShortcuts}
          className="mt-1 flex h-7 w-full items-center justify-between rounded px-2.5 text-xs text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink-2"
        >
          <span>Keyboard shortcuts</span>
          <span className="kbd">?</span>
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
      className={`flex h-7 w-full items-center gap-2 rounded px-2.5 text-left text-xs transition-colors duration-150 hover:bg-raised ${
        connected ? 'text-ink-2' : 'text-ink-3 hover:text-ink-2'
      } ${compact ? '' : ''}`}
      title={connected ? 'Viewing on Echo360 is tracked automatically' : 'Set up the extension in Settings'}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${connected ? 'bg-good' : isExtension ? 'bg-warn' : 'bg-ink-4'}`} />
      <span className="truncate">{text}</span>
    </button>
  );
}
