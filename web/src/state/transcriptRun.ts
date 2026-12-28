/**
 * "Fetch all transcripts" for one module (docs/TRANSCRIPTS.md): one lecture at a time with a pause,
 * through the single background tab the service worker keeps for the run. The page only reads
 * transcripts it gets back; nothing about lectures, watching or progress is changed. Closing Catch-up
 * closes the connection, which ends the run.
 */
import { useSyncExternalStore } from 'react';
import { NONE_RETRY_MS, STORE_EDITION, TRANSCRIPT_RUN_PORT, transcriptKeyOf, type Lecture, type TranscriptRecord, type TranscriptRunReply, type TranscriptRunStep } from '@core';
import { getState } from './store';
import { canHaveTranscript, reloadTranscripts, savedTranscripts } from './transcripts';

export const PAUSE_MS = 2_000;
/** Three in a row means something is wrong, and asking on would only pester Echo360. */
const MAX_IN_A_ROW = 3;

export interface TranscriptRun {
  moduleId: string;
  running: boolean;
  /** How many this run set out to fetch, and how far it is. */
  total: number;
  tried: number;
  saved: number;
  none: number;
  failed: number;
  /** Why it ended early. */
  stopped?: 'user' | 'signed-out' | 'errors' | 'no-media' | 'off';
  /** Not tried yet, so it can carry on from here. */
  rest: string[];
}

export interface RunLink {
  /** Undefined when the connection to the service worker was lost. */
  step(msg: TranscriptRunStep): Promise<TranscriptRunReply | undefined>;
  close(): void;
}

function portLink(): RunLink {
  const port = chrome.runtime.connect({ name: TRANSCRIPT_RUN_PORT });
  let answer: ((r: TranscriptRunReply | undefined) => void) | undefined;
  let dead = false;
  port.onMessage.addListener((r: TranscriptRunReply) => answer?.(r));
  port.onDisconnect.addListener(() => {
    dead = true;
    answer?.(undefined);
  });
  return {
    step: (msg) =>
      dead
        ? Promise.resolve(undefined)
        : new Promise((resolve) => {
            answer = resolve;
            port.postMessage(msg);
          }),
    close: () => port.disconnect(),
  };
}

/** The lectures a run would ask about, in order: those with a recording, not saved, and not "none" this week. */
export function toFetch(lectures: readonly Lecture[], records: ReadonlyMap<string, TranscriptRecord>, moduleId: string, now = Date.now()): Lecture[] {
  const seen = new Set<string>();
  return lectures
    .filter((l) => l.moduleId === moduleId && canHaveTranscript(l))
    .sort((a, b) => a.index - b.index)
    .filter((l) => {
      const key = transcriptKeyOf(l);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      const r = records.get(key);
      return !r || (r.status === 'none' && now - Date.parse(r.fetchedAt) >= NONE_RETRY_MS);
    });
}

let run: TranscriptRun | undefined;
let stop: (() => void) | undefined;
const listeners = new Set<() => void>();
const set = (next: TranscriptRun) => {
  run = next;
  listeners.forEach((l) => l());
};

export const useTranscriptRun = (): TranscriptRun | undefined =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => run,
    () => run,
  );

export const stopTranscriptRun = (): void => stop?.();

export async function startTranscriptRun(
  moduleId: string,
  opts: { only?: string[]; link?: () => RunLink; pause?: number } = {},
): Promise<void> {
  if (STORE_EDITION) return;
  if (run?.running) return;
  const { link: connect = portLink, pause = PAUSE_MS } = opts;
  let stopped = false;
  let wake = () => {};
  const halted = new Promise<'stop'>((resolve) => {
    stop = () => {
      stopped = true;
      resolve('stop');
      wake();
    };
  });
  set({ moduleId, running: true, total: 0, tried: 0, saved: 0, none: 0, failed: 0, rest: [] });
  const records = await savedTranscripts();
  const state = getState();
  const todo = toFetch(state.lectures, records, moduleId).filter((l) => !opts.only || opts.only.includes(l.id));
  const sectionId = state.modules.find((m) => m.id === moduleId)?.echoSectionId;
  set({ ...run!, total: todo.length, rest: todo.map((l) => l.id) });

  let link: RunLink | undefined;
  let inARow = 0;
  let noMedia = 0;
  try {
    for (const [i, l] of todo.entries()) {
      if (i > 0 && !stopped) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, pause);
          wake = () => (clearTimeout(t), resolve());
        });
      }
      if (stopped) break;
      const msg = { url: l.url!, ...(sectionId ? { sectionId } : {}) };
      let reply: TranscriptRunReply | 'stop' | undefined;
      // A connection lost to a restarted service worker is opened once more for the same lecture.
      for (let attempt = 0; attempt < 2 && !reply; attempt++) {
        link ??= connect();
        reply = await Promise.race([link.step(msg), halted]);
        if (!reply) link = undefined;
      }
      if (reply === 'stop') break;
      const status = reply?.status ?? 'error';
      // Not an answer about this lecture: it stays to be tried.
      if (status === 'off' || status === 'signed-out') {
        set({ ...run!, stopped: status });
        break;
      }
      const bad = status === 'error' || status === 'no-media';
      inARow = bad ? inARow + 1 : 0;
      noMedia = status === 'no-media' ? noMedia + 1 : bad ? noMedia : 0;
      set({
        ...run!,
        tried: run!.tried + 1,
        saved: run!.saved + (status === 'ok' ? 1 : 0),
        none: run!.none + (status === 'none' ? 1 : 0),
        failed: run!.failed + (bad ? 1 : 0),
        rest: run!.rest.filter((id) => id !== l.id),
      });
      await reloadTranscripts();
      if (inARow >= MAX_IN_A_ROW) {
        set({ ...run!, stopped: noMedia >= MAX_IN_A_ROW ? 'no-media' : 'errors' });
        break;
      }
    }
  } catch {
    set({ ...run!, stopped: 'errors' });
  } finally {
    link?.close();
    stop = undefined;
    set({ ...run!, running: false, ...(stopped ? { stopped: 'user' as const } : {}) });
    await reloadTranscripts();
  }
}

/** Test seam. */
export function _resetTranscriptRun(): void {
  run = undefined;
}
