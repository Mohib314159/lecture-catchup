import { MSG_ECHO_REFRESH, STORE_EDITION } from '@core';
import type { SourceKey } from '@core/syncstate';
import { syncLibraryNow } from '../../state/library';
import { sendToWorker } from '../../state/workspace';

/** Ask the failed sources to sync again. The store copy reads Echo360 only from a page you open yourself. */
export function retrySources(sources: readonly SourceKey[]) {
  if (sources.includes('echo') && !STORE_EDITION) void sendToWorker({ type: MSG_ECHO_REFRESH, force: true });
  if (sources.includes('moodle') || sources.includes('library')) void syncLibraryNow();
}
