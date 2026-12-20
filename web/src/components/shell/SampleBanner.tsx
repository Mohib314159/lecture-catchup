import { useState } from 'react';
import { X } from 'lucide-react';
import { useAppState } from '../../state/store';
import { HAIRLINE } from './pane';

const KEY = 'lc:sample-banner-dismissed';

export function SampleBanner() {
  const isSample = useAppState((s) => !!s.isSample);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  if (!isSample || dismissed) return null;
  return (
    <div className={`flex h-9 items-center gap-3 border-b bg-warn/[0.06] px-4 text-sm md:px-6 ${HAIRLINE}`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-ink-2">
        <span className="hidden sm:inline">Sample data: it disappears as soon as your real modules arrive.</span>
        <span className="sm:hidden">Sample data.</span>
      </span>
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          try {
            sessionStorage.setItem(KEY, '1');
          } catch {
            /* ignore */
          }
        }}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink"
        aria-label="Dismiss"
      >
        <X size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}
