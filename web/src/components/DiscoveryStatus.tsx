import { discoveryText, runDiscovery, useDiscovery } from '../state/discovery';
import { useLibraryStatus } from '../state/library';
import { useSiteAccess } from '../state/siteAccess';
import { isExtension } from '../state/store';

/** One quiet line: when new material was last checked, with "Check now". Extension app only, and only with a Moodle to check. */
export function DiscoveryStatus({ className = '' }: { className?: string }) {
  const v = useDiscovery();
  const site = useSiteAccess();
  const lib = useLibraryStatus();
  if (!isExtension || !site.moodle) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-1 text-sm text-ink-3 ${className}`}>
      <span aria-live="polite">{discoveryText(v, undefined, lib.lastSyncedAt)}</span>
      <button
        type="button"
        className="inline-flex h-9 items-center rounded-md px-2 font-medium text-ink-2 underline-offset-4 hover:bg-raised hover:text-ink hover:underline disabled:opacity-50"
        disabled={v.checking}
        onClick={() => void runDiscovery({ manual: true })}
      >
        Check now
      </button>
    </p>
  );
}
