import { useEffect, useRef } from 'react';
import { navigate, type Route } from '../../router';
import { NAV } from './nav';
import { HAIRLINE, PANE } from './pane';
import { useInboxBadge } from './optional';

export function MobileTabBar({ route }: { route: Route }) {
  const inbox = useInboxBadge();
  const bar = useRef<HTMLElement>(null);
  // Eight tabs do not fit a phone: the bar scrolls, and keeps the active tab in view.
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [route]);

  return (
    <nav
      ref={bar}
      aria-label="Main"
      className={`fixed inset-x-0 bottom-0 z-30 flex h-14 overflow-x-auto border-t md:hidden ${PANE} ${HAIRLINE}`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)', scrollbarWidth: 'none' }}
    >
      {NAV.map((n) => {
        const active = n.route === route;
        const Icon = n.icon;
        const count = n.route === 'inbox' ? inbox : 0;
        return (
          <a
            key={n.route}
            href={`#/${n.route}`}
            aria-current={active ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate(n.route);
            }}
            className={`relative flex min-w-[56px] flex-1 flex-col items-center justify-center gap-1 text-2xs transition-colors duration-150 ${
              active ? 'text-ink' : 'text-ink-3'
            }`}
          >
            {active && <span aria-hidden className="absolute inset-x-3 top-0 h-[2px] rounded-b bg-accent" />}
            <span className="relative">
              <Icon size={18} strokeWidth={1.75} />
              {count > 0 && <span aria-label={`${count} new`} className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full bg-accent" />}
            </span>
            <span>{n.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
