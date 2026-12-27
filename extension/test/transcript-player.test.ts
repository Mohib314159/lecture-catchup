// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MSG_TRANSCRIPT_OPEN, MSG_TRANSCRIPT_READ } from '../../core/src/messages';
import { memoryTranscriptStore } from '../../core/src/transcript-store';
import { _setTranscriptStore, onTranscriptOpen, onTranscriptRead } from '../src/background/transcripts';
import { offerTranscript, transcriptAction } from '../src/echo/overlay/transcript';
import { OverlayPanel, type BannerSpec } from '../src/echo/overlay/panel';

const LESSON = 'G_one';
const sender = { url: `https://echo360.org.uk/lesson/${LESSON}/classroom` } as chrome.runtime.MessageSender;

describe('transcript in the lecture player', () => {
  const store = memoryTranscriptStore();
  const copied: string[] = [];
  beforeEach(() => {
    store.data.clear();
    copied.length = 0;
    _setTranscriptStore(store);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const send = vi.fn(async (m: unknown) => {
    const msg = m as { type: string; lessonId: string };
    return msg.type === MSG_TRANSCRIPT_READ ? onTranscriptRead(msg, sender) : { ok: true };
  });

  it('offers View and Copy from Transcript under More, and asks for nothing until one is pressed', () => {
    let panel!: OverlayPanel;
    const asked = send.mock.calls.length;
    panel = new OverlayPanel({ toggleComplete: () => {}, capture: () => '', amend: () => {}, nav: () => {}, currentSec: () => 0, transcript: () => offerTranscript(LESSON, send, () => false, (b) => panel.showBanner(b)) });
    const root = panel.host.shadowRoot!;
    root.querySelector<HTMLButtonElement>('.more [data-act="transcript"]')!.click();
    expect([...root.querySelectorAll('.banner button.b')].map((b) => b.textContent).filter(Boolean)).toEqual(['View transcript', 'Copy full transcript']);
    expect(send.mock.calls.length).toBe(asked);
  });

  it('copies what is saved, says when nothing is, and opens nothing by itself', async () => {
    const said: BannerSpec[] = [];
    await transcriptAction('copy', LESSON, send, false, (b) => said.push(b));
    expect(said[0].text).toBe('No transcript saved for this lecture yet');
    expect(send.mock.calls.map(([m]) => (m as { type: string }).type)).toEqual([MSG_TRANSCRIPT_READ]);
    await store.put({ lessonId: LESSON, status: 'ok', cues: [{ start: 5, end: 9, text: 'Hello.' }], fetchedAt: '' });
    await transcriptAction('copy', LESSON, send, true, (b) => said.push(b));
    expect(copied).toEqual(['[0:05] Hello.']);
    await transcriptAction('view', LESSON, send, false, (b) => said.push(b));
    expect((send.mock.calls.at(-1)![0] as { type: string }).type).toBe(MSG_TRANSCRIPT_OPEN);
  });

  it('gives a page only its own lesson', async () => {
    await store.put({ lessonId: LESSON, status: 'ok', cues: [{ start: 0, end: 1, text: 'x' }], fetchedAt: '' });
    expect(await onTranscriptRead({ lessonId: 'G_other' }, sender)).toEqual({ status: 'missing' });
    expect(await onTranscriptOpen({ lessonId: 'G_other' }, sender)).toEqual({ ok: false });
  });
});
