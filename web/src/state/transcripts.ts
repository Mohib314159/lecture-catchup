/**
 * The app's side of the local transcript library (docs/TRANSCRIPTS.md): the opt-in setting, reading
 * what the service worker stored, "Fetch transcript" and deletion. Nothing here leaves the device.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  MSG_TRANSCRIPT_FETCH,
  TranscriptIndex,
  idbTranscriptStore,
  memoryTranscriptStore,
  paragraphsOf,
  prefsOf,
  transcriptKeyOf,
  transcriptText,
  type Lecture,
  type TranscriptFetchReply,
  type TranscriptRecord,
  type TranscriptStore,
  STORE_EDITION,
} from '@core';
import { getState, isExtension, mutate, useAppState } from './store';
import { sendToWorker } from './workspace';
import { copyText } from './assistant/handoff';
import { navigate } from '../router';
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

/** False until storage has been read once, so a page does not say "not saved" before it knows. */
let loaded = false;

export async function reloadTranscripts(): Promise<void> {
  try {
    records = new Map((await db().all()).map((r) => [r.lessonId, r]));
  } catch {
    records = NONE; // storage unavailable: search and settings just show nothing saved
  }
  loaded = true;
  listeners.forEach((l) => l());
}

export const useTranscriptsLoaded = (): boolean => useSyncExternalStore(subscribe, () => loaded, () => loaded);

/** The transcripts saved right now, read from storage. */
export async function savedTranscripts(): Promise<ReadonlyMap<string, TranscriptRecord>> {
  await reloadTranscripts();
  return records;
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

/** Transcripts by the minute, for whole questions (core TranscriptIndex). Built when first needed. */
const byMinute = new TranscriptIndex();
let filling: Promise<void> | null = null;
/** A 50-minute lecture takes about 10 ms, so the page never stalls between these. */
const PER_STEP = 2;

function fillMinutes(): Promise<void> {
  filling ??= (async () => {
    for (;;) {
      const ok = [...records.values()].filter((r) => r.status === 'ok');
      byMinute.keepOnly(new Set(ok.map((r) => r.lessonId)));
      const todo = ok.filter((r) => !byMinute.has(r));
      if (!todo.length) return;
      for (const r of todo.slice(0, PER_STEP)) byMinute.put(r);
      await new Promise((r) => setTimeout(r, 0));
    }
  })().finally(() => (filling = null));
  return filling;
}

/** The minute index once everything saved is in it; null before that or when `active` is off. */
export function useTranscriptMinutes(active: boolean): TranscriptIndex | null {
  const records = useTranscripts();
  const [ready, setReady] = useState<ReadonlyMap<string, TranscriptRecord> | null>(null);
  useEffect(() => {
    let on = active;
    if (active) void fillMinutes().then(() => on && setReady(records));
    return () => {
      on = false;
    };
  }, [active, records]);
  return active && ready ? byMinute : null;
}

export async function transcriptMinutes(...args: Parameters<TranscriptIndex['minutes']>): Promise<ReturnType<TranscriptIndex['minutes']>> {
  await fillMinutes();
  return byMinute.minutes(...args);
}

export const useSaveTranscripts = (): boolean => prefsOf({ prefs: useAppState((s) => s.prefs) }).transcripts?.save === true;

export function setSaveTranscripts(save: boolean): void {
  mutate((s) => ({ ...s, prefs: { ...prefsOf(s), transcripts: { ...prefsOf(s).transcripts, save } } }));
}

/** The reader's "Times" switch: whether copied and downloaded text carries its times. */
export const useTranscriptTimes = (): boolean => prefsOf({ prefs: useAppState((s) => s.prefs) }).transcripts?.times === true;

export function setTranscriptTimes(times: boolean): void {
  mutate((s) => ({ ...s, prefs: { ...prefsOf(s), transcripts: { save: prefsOf(s).transcripts?.save === true, times } } }));
}

export async function deleteTranscripts(lessonIds: string[]): Promise<void> {
  await db().delete(lessonIds);
  await reloadTranscripts();
}

export async function deleteAllTranscripts(): Promise<void> {
  await db().clear();
  await reloadTranscripts();
}

/** Whether there is a recording a transcript could come from. */
export const canHaveTranscript = (l: Pick<Lecture, 'url'>): boolean => !STORE_EDITION && !!l.url?.includes('/lesson/');

const MESSAGES: Record<TranscriptFetchReply['status'], string> = {
  ok: 'Transcript saved on this device',
  none: 'No transcript available for this lecture',
  'no-media': 'Open the lecture once and its transcript will be saved while it plays',
  'signed-out': 'Sign in to Echo360, then try again',
  error: 'Could not fetch the transcript. Open the lecture and try again',
  off: 'Saving transcripts is turned off in Settings',
};

export const sizeWords = (text: string): string => {
  const n = text.split(/\s+/).filter(Boolean).length;
  return `${n.toLocaleString('en-GB')} ${n === 1 ? 'word' : 'words'}`;
};

/** Put some of a transcript on the clipboard and say what happened. */
export async function copyTranscript(text: string): Promise<boolean> {
  const ok = await copyText(text);
  toast(ok ? `Copied ${sizeWords(text)}` : 'Copying was blocked by the browser');
  return ok;
}

/** "Copy full transcript" in a lecture's menu. With none saved it offers the page, which can fetch it. */
export async function copyFullTranscript(lectureId: string): Promise<void> {
  const l = getState().lectures.find((x) => x.id === lectureId);
  const key = l && transcriptKeyOf(l);
  const rec = key ? (await savedTranscripts()).get(key) : undefined;
  if (rec?.status === 'ok') await copyTranscript(transcriptText(paragraphsOf(rec.cues), prefsOf(getState()).transcripts?.times === true));
  else toast(rec ? 'No transcript available for this lecture' : 'No transcript saved yet', { label: 'View', run: () => navigate('transcript', lectureId) });
}

/** The explicit "Fetch transcript" on one lecture. */
export async function fetchTranscript(lectureId: string): Promise<TranscriptFetchReply['status'] | undefined> {
  if (STORE_EDITION) return undefined;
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
