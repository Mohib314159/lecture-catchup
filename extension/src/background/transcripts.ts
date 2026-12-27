/**
 * Service worker side of the transcript library (docs/TRANSCRIPTS.md): the only writer of the local
 * store, gated on the opt-in setting; the explicit "Fetch transcript"; and "jump to this moment".
 */
import {
  MSG_SEEK,
  MSG_TRANSCRIPT_PULL,
  type ManagedRef,
  type TranscriptFetchReply,
  type TranscriptHaveReply,
  type TranscriptPullReply,
  type TranscriptReadReply,
  type TranscriptRunReply,
} from '../../../core/src/messages';
import { STORE_EDITION } from '../../../core/src/edition';
import { within } from '../../../core/src/limit';
import { idbTranscriptStore, type TranscriptStore } from '../../../core/src/transcript-store';
import { MAX_CUES, NONE_RETRY_MS, tidyCues, transcriptKeyOf } from '../../../core/src/transcripts';
import { lessonIdFromUrl } from '../echo/watch-tracker';
import { classifySiteUrl, echoSectionUrl, isLectureUrl } from './validate';
import { closeRefreshTab, openApp, openRefreshTab, peekRegistry, readPrefs, readState, tidyHelper } from './workspace';

type Msg = Record<string, unknown>;
type Sender = chrome.runtime.MessageSender;

let store: TranscriptStore | null = null;
const db = () => (store ??= idbTranscriptStore());
/** Test seam. */
export function _setTranscriptStore(s: TranscriptStore | null): void {
  store = s;
}

const enabled = async () => !STORE_EDITION && (await readPrefs()).transcripts?.save === true;

/** A content script may only ask about, or save, the lesson its own page is on. */
function ownLesson(msg: Msg, sender: Sender): string | undefined {
  const id = typeof msg.lessonId === 'string' && msg.lessonId.length <= 300 ? msg.lessonId : undefined;
  return id && lessonIdFromUrl(sender.url) === id ? id : undefined;
}

export async function onTranscriptHave(msg: Msg, sender: Sender): Promise<TranscriptHaveReply> {
  const lessonId = ownLesson(msg, sender);
  if (!lessonId || !(await enabled())) return { enabled: false };
  const rec = await db().get(lessonId);
  const have = !!rec && (rec.status === 'ok' || Date.now() - Date.parse(rec.fetchedAt) < NONE_RETRY_MS);
  return { enabled: true, have };
}

/** A saved transcript is never replaced by a later "none". */
async function save(lessonId: string, status: 'ok' | 'none', raw: unknown): Promise<number> {
  const cues = status === 'ok' && Array.isArray(raw) ? tidyCues(raw.slice(0, MAX_CUES)) : [];
  if (status === 'ok' && !cues.length) return 0;
  if (status === 'none' && (await db().get(lessonId))?.status === 'ok') return 0;
  await db().put({ lessonId, status, cues, fetchedAt: new Date().toISOString() });
  return cues.length;
}

export async function onTranscriptSave(msg: Msg, sender: Sender): Promise<{ ok: boolean }> {
  const lessonId = ownLesson(msg, sender);
  if (!lessonId || (msg.status !== 'ok' && msg.status !== 'none') || !(await enabled())) return { ok: false };
  await save(lessonId, msg.status, msg.cues);
  return { ok: true };
}

/** "Copy full transcript" in the lecture player: what is saved for the sender's own lesson. */
export async function onTranscriptRead(msg: Msg, sender: Sender): Promise<TranscriptReadReply> {
  const lessonId = ownLesson(msg, sender);
  const rec = lessonId ? await db().get(lessonId) : undefined;
  return rec ? { status: rec.status, cues: rec.cues } : { status: 'missing' };
}

/** "View transcript" in the lecture player: bring the app forward on that lecture's page. */
export async function onTranscriptOpen(msg: Msg, sender: Sender): Promise<{ ok: boolean }> {
  const lessonId = ownLesson(msg, sender);
  const lecture = lessonId ? (await readState())?.lectures.find((l) => transcriptKeyOf(l) === lessonId) : undefined;
  if (!lecture) return { ok: false };
  await openApp(`#/transcript/${encodeURIComponent(lecture.id)}`);
  return { ok: true };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A sleeping tab never answers. A live one fetches the transcript first, which takes a few seconds. */
const ASK_MS = 30_000;

/** Ask the content script in a tab; undefined if nothing is listening (yet). */
async function ask<T>(tabId: number, msg: unknown, ms = ASK_MS): Promise<T | undefined> {
  try {
    return (await within(chrome.tabs.sendMessage(tabId, msg), ms, undefined)) as T | undefined;
  } catch {
    return undefined;
  }
}

const tabUrl = async (tabId: number) => (await chrome.tabs.get(tabId).catch(() => undefined))?.url;

/** A harmless page to fetch from: the module's own, else the course list. */
const coursePage = (origin: string, sectionId: unknown) =>
  (typeof sectionId === 'string' ? echoSectionUrl(new URL(origin).hostname, sectionId) : undefined) ?? `${origin}/courses`;

/** Pull through a tab we already manage, else a temporary background tab on a course page. */
async function pull(origin: string, lessonId: string, sectionId: unknown, stepMs: number): Promise<TranscriptPullReply> {
  const msg = { type: MSG_TRANSCRIPT_PULL, lessonId };
  const reg = await peekRegistry();
  for (const ref of [reg.study, reg.tabs.echo]) {
    if (!ref || !(await tabUrl(ref.tabId))?.startsWith(origin + '/')) continue;
    const r = await ask<TranscriptPullReply>(ref.tabId, msg);
    if (r) return r;
  }
  const ref = await openRefreshTab(coursePage(origin, sectionId));
  try {
    for (let i = 0; i < 20; i++) {
      await sleep(stepMs);
      if (classifySiteUrl(await tabUrl(ref.tabId), 'echo') === 'signed-out') return { status: 'signed-out' };
      const r = await ask<TranscriptPullReply>(ref.tabId, msg);
      if (r) return r;
    }
    return { status: 'error' };
  } finally {
    await closeRefreshTab(ref);
    await tidyHelper().catch(() => undefined);
  }
}

export async function onTranscriptFetch(msg: Msg, _sender?: Sender, stepMs = 1000): Promise<TranscriptFetchReply> {
  if (!(await enabled())) return { status: 'off' };
  if (!isLectureUrl(msg.url)) return { status: 'error' };
  const lessonId = lessonIdFromUrl(msg.url as string);
  if (!lessonId) return { status: 'error' };
  const r = await pull(new URL(msg.url as string).origin, lessonId, msg.sectionId, stepMs);
  // The setting may have been switched off while we were waiting.
  if (!(await enabled())) return { status: 'off' };
  if (r.status === 'ok' || r.status === 'none') {
    const n = await save(lessonId, r.status, r.cues);
    return { status: n ? 'ok' : r.status === 'ok' ? 'error' : 'none', cues: n };
  }
  return { status: r.status };
}

/* ---------------- "Fetch all transcripts": one background tab for a whole run ---------------- */

/** The longest one lecture may wait for the background tab to answer. */
const STEP_LIMIT_MS = 45_000;

/** One lecture of a run, through `held.ref`, which is opened when first needed and kept for the next. */
export async function transcriptStep(msg: Msg, held: { ref?: ManagedRef; closed?: boolean }, stepMs = 1000): Promise<TranscriptRunReply> {
  if (!(await enabled())) return { status: 'off' };
  if (!isLectureUrl(msg.url)) return { status: 'error' };
  const lessonId = lessonIdFromUrl(msg.url as string);
  if (!lessonId) return { status: 'error' };
  const rec = await db().get(lessonId);
  if (rec?.status === 'ok') return { status: 'ok', cues: rec.cues.length, skipped: true };
  if (rec && Date.now() - Date.parse(rec.fetchedAt) < NONE_RETRY_MS) return { status: 'none', skipped: true };

  const origin = new URL(msg.url as string).origin;
  if (held.ref && !(await tabUrl(held.ref.tabId))) held.ref = undefined; // the student closed it
  if (!held.ref) held.ref = await openRefreshTab(coursePage(origin, msg.sectionId));
  let r: TranscriptPullReply | undefined;
  const end = Date.now() + STEP_LIMIT_MS;
  for (let i = 0; !r && i < 20 && Date.now() < end && !held.closed; i++) {
    if (classifySiteUrl(await tabUrl(held.ref.tabId), 'echo') === 'signed-out') return { status: 'signed-out' };
    r = await ask<TranscriptPullReply>(held.ref.tabId, { type: MSG_TRANSCRIPT_PULL, lessonId });
    if (!r) await sleep(stepMs);
  }
  if (!r) return { status: 'error' };
  if (!(await enabled())) return { status: 'off' };
  if (r.status !== 'ok' && r.status !== 'none') return { status: r.status };
  const n = await save(lessonId, r.status, r.cues);
  return { status: n ? 'ok' : r.status === 'ok' ? 'error' : 'none', cues: n };
}

async function endRun(held: { ref?: ManagedRef }): Promise<void> {
  const ref = held.ref;
  held.ref = undefined;
  if (!ref) return;
  await closeRefreshTab(ref);
  await tidyHelper().catch(() => undefined);
}

/** The page holds the connection for as long as the run lasts. */
export function serveTranscriptRun(port: chrome.runtime.Port, stepMs = 1000): void {
  const held: { ref?: ManagedRef; closed?: boolean } = {};
  let chain: Promise<void> = Promise.resolve();
  port.onMessage.addListener((msg: unknown) => {
    chain = chain.then(async () => {
      if (held.closed) return;
      const reply = await transcriptStep((msg ?? {}) as Msg, held, stepMs).catch((): TranscriptRunReply => ({ status: 'error' }));
      if (held.closed) return endRun(held);
      port.postMessage(reply);
    }).catch(() => undefined);
  });
  port.onDisconnect.addListener(() => {
    held.closed = true;
    void endRun(held);
  });
}

let seekSeq = 0;

/** Tell the study tab to jump. It may still be loading, so keep trying for half a minute. */
export async function seekStudy(url: string, sec: number, stepMs = 700): Promise<boolean> {
  const lessonId = lessonIdFromUrl(url);
  const mine = ++seekSeq;
  if (!lessonId) return false;
  for (let i = 0; i < 45 && mine === seekSeq; i++) {
    const tabId = (await peekRegistry()).study?.tabId;
    if (tabId !== undefined && (await ask<{ ok?: boolean }>(tabId, { type: MSG_SEEK, lessonId, sec }, 3_000))?.ok) return true;
    await sleep(stepMs);
  }
  return false;
}
