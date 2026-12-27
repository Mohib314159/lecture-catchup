/**
 * "View transcript" and "Copy full transcript" in the lecture player. The words are stored by the
 * service worker, so it is asked for them; nothing opens unless the student pressed.
 */
import {
  MSG_TRANSCRIPT_OPEN,
  MSG_TRANSCRIPT_READ,
  type RuntimeMsg,
  type TranscriptReadReply,
} from '../../../../core/src/messages';
import { paragraphsOf, transcriptText } from '../../../../core/src/transcripts';
import type { BannerSpec } from './panel';

type Send = (msg: RuntimeMsg) => Promise<unknown>;

async function toClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
    }
  }
}

/** "Transcript" under More: the two things to do with it, in the same line. Nothing happens until one is pressed. */
export function offerTranscript(lessonId: string, send: Send, times: () => boolean, say: (b: BannerSpec) => void): void {
  const run = (what: 'view' | 'copy') => () => void transcriptAction(what, lessonId, send, times(), say);
  say({
    id: 'transcript',
    text: 'Transcript',
    timeoutMs: 10_000,
    actions: [
      { label: 'View transcript', title: 'Read it in the Catch-up window (this lecture stays open)', run: run('view') },
      { label: 'Copy full transcript', title: 'Copy what is saved for this lecture', run: run('copy') },
    ],
  });
}

export async function transcriptAction(what: 'view' | 'copy', lessonId: string, send: Send, times: boolean, say: (b: BannerSpec) => void): Promise<void> {
  const tell = (text: string, actions?: BannerSpec['actions']) => say({ id: 'transcript', text, timeoutMs: 6000, ...(actions ? { actions } : {}) });
  const view = async () => {
    const r = (await send({ type: MSG_TRANSCRIPT_OPEN, lessonId })) as { ok?: boolean } | undefined;
    if (!r?.ok) tell(r ? "This lecture isn't in your dashboard yet: open the app once to import it" : 'Catch-up was updated: reload this page');
  };
  try {
    if (what === 'view') return await view();
    const r = (await send({ type: MSG_TRANSCRIPT_READ, lessonId })) as TranscriptReadReply | undefined;
    if (!r) return tell('Catch-up was updated: reload this page');
    if (r.status !== 'ok' || !r.cues?.length) {
      return tell(r.status === 'none' ? 'Echo360 has no transcript for this lecture' : 'No transcript saved for this lecture yet', [{ label: 'View transcript', run: () => void view() }]);
    }
    const text = transcriptText(paragraphsOf(r.cues), times);
    tell((await toClipboard(text)) ? 'Transcript copied' : 'Copying was blocked by the browser');
  } catch {
    tell('Catch-up was updated: reload this page');
  }
}
