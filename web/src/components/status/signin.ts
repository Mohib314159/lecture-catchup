/**
 * Signing in to Moodle or Echo360: opens the site in its managed tab and remembers that you are part-way through,
 * so the page you pressed it on can say where to finish. Credentials and codes are never read.
 */
import { useSyncExternalStore } from 'react';
import { STORE_EDITION, type SyncState, type SyncStatus } from '@core';
import { signInMoodle } from '../../state/library';
import { askForSite } from '../../state/siteAccess';
import { openExternal } from '../../state/workspace';
import { useSyncStatus } from './useSyncStatus';

export type Source = 'moodle' | 'echo';

export const LABEL: Record<Source, string> = { moodle: 'Moodle', echo: 'Echo360' };
const SIGN_IN_URL: Record<Source, string> = {
  moodle: 'https://moodle.warwick.ac.uk/my/',
  echo: 'https://echo360.org.uk/',
};
/** The extension stops watching the sign-in tab after about this long; the page then offers Sign in again. */
const GIVE_UP_MS = 6 * 60_000;

/** When each sign-in was started (epoch ms). */
let started: Partial<Record<Source, number>> = {};
const listeners = new Set<() => void>();

function set(source: Source, at: number | undefined) {
  if (started[source] === at) return;
  started = { ...started, [source]: at };
  listeners.forEach((f) => f());
}

/** Moodle: show the managed Moodle tab and sync once it reaches a signed-in page. Echo360: show its tab. */
export function signIn(source: Source) {
  if (!STORE_EDITION) return open(source);
  // The store copy asks the browser for the site first. Echo360 lists are then added from the class page itself.
  void askForSite(source).then((ok) => {
    if (!ok) return;
    if (source === 'echo') openExternal(SIGN_IN_URL.echo, 'echo');
    else open(source);
  });
}

function open(source: Source) {
  const at = Date.now();
  set(source, at);
  const over = () => started[source] === at && set(source, undefined);
  setTimeout(over, GIVE_UP_MS);
  if (source === 'moodle') {
    void signInMoodle().then((state) => {
      if (state === 'unavailable') openExternal(SIGN_IN_URL.moodle, 'moodle');
      else over();
    });
    return;
  }
  openExternal(SIGN_IN_URL[source], source);
}

/** States that can only follow a sign-in that worked. */
const IN: SyncState[] = ['ok', 'syncing', 'idle'];

/** Sources whose sign-in was started and has not been seen to finish. Pure. */
export function stillSigningIn(from: Partial<Record<Source, number>>, status: SyncStatus): Source[] {
  return (['moodle', 'echo'] as const).filter((k) => {
    const at = from[k];
    if (at === undefined) return false;
    const s = status[k];
    return !(s && IN.includes(s.state) && Date.parse(s.at ?? '') > at);
  });
}

export function useSigningIn(): Source[] {
  const from = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => started,
  );
  return stillSigningIn(from, useSyncStatus());
}

/** Where to finish, said the same way everywhere. A code on the phone is entered (or approved) in that same tab. */
export function finishSignIn(sources: Source[]): string {
  const names = sources.map((k) => LABEL[k]).join(' and ');
  return `Finish signing in to ${names} in the tab that is open. If it wants a code from your phone, do that there too, then come back here.`;
}
