import { Maximize2, Minimize2, Search } from 'lucide-react';
import type { Plan } from '@core';
import { today as todayFn } from '@core';
import { formatDate } from '../../lib/format';
import type { OverallProgress } from '../../lib/progress';
import { ui, useFullWidth } from '../../lib/ui';
import type { Route } from '../../router';
import { Mark } from './Mark';
import { TITLES } from './nav';
import { HeaderProgress } from './OverallProgress';
import { TimerChip } from './TimerChip';
import { BAR } from './pane';
import { modKey } from '../../lib/keys';
import { useAppearanceSync } from './appearance';
import { tint, hue } from '../ui';
import { AssistantButton } from '../assistant/AssistantButton';

export function Header({ route, progress, plan, phoneOnly = false }: { route: Route; progress: OverallProgress; plan: Plan; phoneOnly?: boolean }) {
  const today = todayFn();
  const wide = useFullWidth(route);
  const canWiden = route === 'backlog' || route === 'plan';
  useAppearanceSync();
  return (
    <header className={`[container-type:inline-size] sticky top-0 z-30 flex h-16 shrink-0 items-center gap-4 px-4 md:px-6 lc-header ${BAR} ${phoneOnly ? 'md:hidden' : ''}`}>
      <div className="flex min-w-0 flex-1 basis-0 items-baseline gap-2.5 [&>h1]:shrink-0">
        <span className="md:hidden">
          <Mark size={16} />
        </span>
        <h1 className="truncate text-lg font-semibold text-ink">{TITLES[route]}</h1>
        <span className="hidden truncate text-sm text-ink-3 2xl:inline">{formatDate(today, 'long')}</span>
        <span className="lc-header-date truncate text-sm text-ink-3 sm:hidden">{formatDate(today, 'short')}</span>
      </div>
      <button
        type="button"
        onClick={ui.openPalette}
        aria-label="Search and commands"
        className="lc-search hidden h-10 min-w-0 flex-1 max-w-[380px] items-center gap-2.5 rounded-full border border-line bg-raised/40 px-4 [@container(max-width:820px)]:w-10 [@container(max-width:820px)]:flex-none [@container(max-width:820px)]:justify-center [@container(max-width:820px)]:px-0 [@container(max-width:440px)]:!hidden text-sm text-ink-3 transition-colors duration-150 hover:border-line-strong hover:bg-raised/70 hover:text-ink-2 md:flex"
      >
        <Search size={18} strokeWidth={1.75} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left [@container(max-width:820px)]:hidden">Search lectures, sheets, notes</span>
        <span className="kbd whitespace-nowrap [@container(max-width:820px)]:hidden">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</span>
      </button>
      <div className="flex shrink-0 items-center justify-end gap-2 md:gap-3">
        {canWiden && (
          <button
            type="button"
            onClick={() => ui.toggleFullWidth(route)}
            aria-pressed={wide}
            title={wide ? 'Back to centred layout' : 'Use the full window width'}
            className="btn-ghost hidden px-2.5 lg:inline-flex"
          >
            {wide ? <Minimize2 size={18} strokeWidth={1.75} /> : <Maximize2 size={18} strokeWidth={1.75} />}
            <span className="hidden whitespace-nowrap 2xl:inline">{wide ? 'Centred' : 'Full width'}</span>
          </button>
        )}
        <TimerChip />
        <AssistantButton />
        <HeaderProgress progress={progress} plan={plan} />
        <button
          type="button"
          onClick={ui.openPalette}
          className="btn-ghost h-10 w-10 justify-center px-0 md:hidden"
          aria-label="Search and commands"
        >
          <Search size={16} strokeWidth={1.75} />
        </button>
      </div>
      {/* < md: thin full-width bar along the header's bottom edge */}
      <div className="absolute inset-x-0 -bottom-px md:hidden" aria-hidden>
        <MobileBar progress={progress} />
      </div>
    </header>
  );
}

function MobileBar({ progress }: { progress: OverallProgress }) {
  if (progress.empty) return null;
  return (
    <div className="flex h-[2px] w-full gap-px">
      {progress.modules
        .filter((m) => m.totalMin > 0)
        .map((m) => (
          <div key={m.id} className="h-full" style={{ flexGrow: m.totalMin, flexBasis: 0, backgroundColor: tint(m.color, 18) }}>
            <div className="h-full" style={{ width: `${Math.min(100, m.doneFraction * 100)}%`, backgroundColor: hue(m.color) }} />
          </div>
        ))}
    </div>
  );
}
