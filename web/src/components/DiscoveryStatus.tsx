import { discoveryText, runDiscovery, useDiscovery } from '../state/discovery';
import { isExtension } from '../state/store';

/** One quiet line: when new material was last checked, with "Check now". Extension app only. */
export function DiscoveryStatus({ className = '' }: { className?: string }) {
  const v = useDiscovery();
  if (!isExtension) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-2 text-xs text-ink-3 ${className}`}>
      <span aria-live="polite">{discoveryText(v)}</span>
      <button
        type="button"
        className="text-ink-2 underline-offset-4 hover:text-ink hover:underline disabled:opacity-50"
        disabled={v.checking}
        onClick={() => void runDiscovery({ manual: true })}
      >
        Check now
      </button>
    </p>
  );
}
