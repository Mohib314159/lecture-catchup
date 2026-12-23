/**
 * The app's side of the local transcript library (docs/TRANSCRIPTS.md): the opt-in setting, reading
 * what the service worker stored, "Fetch transcript" and deletion. Nothing here leaves the device.
 */
import { useEffect, useSyncExternalStore } from 'react';
import {
  MSG_TRANSCRIPT_FETCH,
  idbTranscriptStore,
  memoryTranscriptStore,
  prefsOf,
  type TranscriptFetchReply,
  type TranscriptRecord,
  type TranscriptStore,
} from '@core';
import { getState, isExtension, mutate, useAppState } from './store';
import { sendToWorker } from './workspace';
import { toast } from '../lib/toast';

let store: TranscriptStore | null = null;
const db = () => (store ??= typeof indexedDB === 'undefined' ? memoryTranscriptStore() : idbTranscriptStore());

const NONE: ReadonlyMap<string, TranscriptRecord> = new Map();
let records = NONE;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export async function reloadTranscripts(): Promise<void> {
  try {
    records = new Map((await db().all()).map((r) => [r.lessonId, r]));
  } catch {
    records = NONE; // storage unavailable: search and settings just show nothing saved
  }
  listeners.forEach((l) => l());
}

/** Test seam. */
export function _setTranscriptStore(s: TranscriptStore | null): Promise<void> {
  store = s;
  return reloadTranscripts();
}

/** Saved transcripts by Echo360 lesson id; re-read when the window regains focus (the worker writes them). */
export function useTranscripts(): ReadonlyMap<string, TranscriptRecord> {
  useEffect(() => {
    void reloadTranscripts();
    const onFocus = () => void reloadTranscripts();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  return useSyncExternalStore(subscribe, () => records, () => records);
}

export const useSaveTranscripts = (): boolean => prefsOf({ prefs: useAppState((s) => s.prefs) }).transcripts?.save === true;

export function setSaveTranscripts(save: boolean): void {
  mutate((s) => ({ ...s, prefs: { ...prefsOf(s), transcripts: { save } } }));
}

export async function deleteTranscripts(lessonIds: string[]): Promise<void> {
  await db().delete(lessonIds);
  await reloadTranscripts();
}

export async function deleteAllTranscripts(): Promise<void> {
  await db().clear();
  await reloadTranscripts();
}

const MESSAGES: Record<TranscriptFetchReply['status'], string> = {
  ok: 'Transcript saved on this device',
  none: 'No transcript available for this lecture',
  'no-media': 'Open the lecture once and its transcript will be saved while it plays',
  'signed-out': 'Sign in to Echo360, then try again',
  error: 'Could not fetch the transcript. Open the lecture and try again',
  off: 'Saving transcripts is turned off in Settings',
};

/** The explicit "Fetch transcript" on one lecture. */
export async function fetchTranscript(lectureId: string): Promise<TranscriptFetchReply['status'] | undefined> {
  const state = getState();
  const lecture = state.lectures.find((l) => l.id === lectureId);
  if (!lecture?.url || !isExtension) return undefined;
  if (prefsOf(state).transcripts?.save !== true) {
    toast(MESSAGES.off);
    return 'off';
  }
  toast('Fetching transcript…', undefined, 30_000);
  const sectionId = state.modules.find((m) => m.id === lecture.moduleId)?.echoSectionId;
  const reply = await sendToWorker<TranscriptFetchReply>({ type: MSG_TRANSCRIPT_FETCH, url: lecture.url, ...(sectionId ? { sectionId } : {}) });
  const status = reply?.status && reply.status in MESSAGES ? reply.status : 'error';
  await reloadTranscripts();
  toast(MESSAGES[status]);
  return status;
}
