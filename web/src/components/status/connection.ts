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
