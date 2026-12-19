import { navigate, type Route } from '../../router';
import { NAV } from './nav';
import { HAIRLINE, PANE } from './pane';

export function MobileTabBar({ route }: { route: Route }) {
  return (
    <nav
      aria-label="Main"
      className={`fixed inset-x-0 bottom-0 z-30 flex h-14 border-t md:hidden ${PANE} ${HAIRLINE}`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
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
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-2xs transition-colors duration-150 ${
              active ? 'text-ink' : 'text-ink-3'
            }`}
          >
            <Icon size={18} strokeWidth={1.75} />
            <span>{n.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
