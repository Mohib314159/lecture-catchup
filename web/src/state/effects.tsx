/**
 * App-wide background effects, mounted once in App. Each feature registers its startup work here
 * (one line each) so features never have to edit App.tsx:
 *  - desktop/workspace: tell the service worker the app window is open, prepare sites on launch
 *  - Moodle library: background sync on launch (bounded, authenticated, no visible tabs)
 *  - automatic backups
 *  - daily check for new course material
 *  - daily read of a connected Tabula timetable
 *  - reading saved PDFs ahead of the first search
 *  - error capture for the redacted diagnostics report
 */
import { useEffect } from 'react';
import { listenForFollow } from './follow';
import { startWorkspaceEffects } from './workspace';
import { startLibraryEffects } from './library';
import { startBackupEffects } from './backup';
import { startDiscoveryEffects } from './discovery';
import { installErrorCapture } from './diagnostics';
import { startOnboardingEffects } from './onboarding';
import { startSearchEffects } from './search';
import { startTabulaEffects } from './tabula';

export function AppEffects() {
  useEffect(() => {
    const stops = [installErrorCapture(), startWorkspaceEffects(), listenForFollow(), startLibraryEffects(), startBackupEffects(), startDiscoveryEffects(), startOnboardingEffects(), startSearchEffects(), startTabulaEffects()];
    return () => stops.forEach((s) => s?.());
  }, []);
  return null;
}
