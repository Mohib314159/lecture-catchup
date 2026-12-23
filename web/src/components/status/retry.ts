import { MSG_ECHO_REFRESH } from '@core';
import type { SourceKey } from '@core/syncstate';
import { syncLibraryNow } from '../../state/library';
import { sendToWorker } from '../../state/workspace';

/** Ask the failed sources to sync again. */
export function retrySources(sources: readonly SourceKey[]) {
  if (sources.includes('echo')) void sendToWorker({ type: MSG_ECHO_REFRESH, force: true });
  if (sources.includes('moodle') || sources.includes('library')) void syncLibraryNow();
}
