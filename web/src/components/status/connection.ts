/** The one plain connection status the app shows: never raw error text. Pure. */
import type { SyncState, SyncStatus } from '@core';
import { combineStatus, sourceLabel, type SourceKey } from '@core/syncstate';

export interface ConnectionProblem {
  kind: 'offline' | 'signed-out' | 'unreachable' | 'error';
  text: string;
  /** Sources a retry (or sign in) should act on. */
  sources: SourceKey[];
}

/** Null while everything is fine, still syncing, or never synced. */
export function connectionProblem(online: boolean, status: SyncStatus): ConnectionProblem | null {
  const overall = combineStatus(online, status as Partial<Record<SourceKey, { state: SyncState }>>);
  const sources = overall.affected;
  // Offline PDF saving is part of Moodle as far as the user is concerned.
  const names = [...new Set(sources.map((k) => sourceLabel(k === 'library' ? 'moodle' : k)))].join(' and ');
  if (!online) {
    return { kind: 'offline', sources, text: "You're offline. Planning and tracking still work; syncing resumes when you reconnect." };
  }
  if (overall.state === 'signed-out') return { kind: 'signed-out', sources, text: `Sign in to ${names} again to keep your lectures and sheets up to date. Warwick may ask for your usual second step (your authenticator).` };
  if (overall.state === 'offline') return { kind: 'unreachable', sources, text: `${names} can't be reached right now. Your saved data is all here.` };
  if (overall.state === 'error') return { kind: 'error', sources, text: `${names} didn't sync last time. Your saved data is safe.` };
  return null;
}

/** What the empty first screen says while nothing has been found: progress, or the one thing to press. */
export type Finding = { text: string } & ({ kind: 'busy' | 'offline' | 'stopped' | 'choose' } | { kind: 'signed-out'; source: 'moodle' | 'echo' });

export function findingState(online: boolean, status: SyncStatus, reading: boolean, courses: number): Finding {
  if (!online) return { kind: 'offline', text: "You're offline. This carries on when you reconnect." };
  const { moodle, echo } = status;
  if (moodle?.state === 'signed-out') return { kind: 'signed-out', source: 'moodle', text: 'Moodle needs you to sign in first.' };
  const busy = moodle?.state === 'syncing' ? moodle : echo?.state === 'syncing' ? echo : undefined;
  if (busy) {
    const p = busy.progress;
    return { kind: 'busy', text: `Reading ${busy === moodle ? 'Moodle' : 'Echo360'}${p && p.total > 0 ? `, ${p.done} of ${p.total}` : ''}. This can take a few minutes the first time.` };
  }
  if (reading || !moodle) return { kind: 'busy', text: 'Looking on Moodle. This can take a few minutes the first time.' };
  if (moodle.state === 'offline') return { kind: 'stopped', text: "Moodle can't be reached right now." };
  if (moodle.state === 'error') return { kind: 'stopped', text: "Moodle couldn't be read that time." };
  if (echo?.state === 'signed-out') return { kind: 'signed-out', source: 'echo', text: 'Echo360 needs you to sign in too.' };
  if (courses > 0) return { kind: 'choose', text: 'Moodle has been read, but none of your courses look like a module this year.' };
  return { kind: 'stopped', text: 'Nothing found yet.' };
}
