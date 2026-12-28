/**
 * A demo lecture page: a video, plus the extension's real content scripts (speed control, watch tracking
 * and the study panel) run against a stand-in for the extension APIs (chrome.ts).
 */
import '@fontsource-variable/inter';
import './demo.css';
import './lecture.css';
import { lectureForLesson, nextLectureInModule, nextPlannedTask, sheetForLecture } from '../../core/src/next';
import { today } from '../../core/src/dates';
import { idbTranscriptStore } from '../../core/src/transcript-store';
import { STORAGE_KEYS, type AppState } from '../../core/src/types';
import { MSG_ASSISTANT_HANDOFF, MSG_NAV, MSG_OPEN_DASHBOARD, MSG_SEEK, MSG_TRANSCRIPT_HAVE, MSG_TRANSCRIPT_OPEN, MSG_TRANSCRIPT_READ } from '../../core/src/messages';
import { lessonIdFromUrl } from '../../extension/src/echo/watch-tracker';
import { demoNotice, showBar, showForeignData } from './bar';
import { installChrome, tellPlayer } from './chrome';
import { demoBase, lectureHref } from './links';
import { inspect, seed } from './seed';

const SPEEDS = [1, 1.5, 2, 2.5, 3];

async function boot() {
  const base = demoBase(location.href);
  const found = await inspect(base);
  if (found === 'foreign') return showForeignData();
  if (found === 'seed') await seed(base, __DEMO_PDFS__);
  showBar(base);

  const lessonId = lessonIdFromUrl(location.href) ?? '';
  const transcripts = idbTranscriptStore();
  const state = (): AppState => JSON.parse(localStorage.getItem(STORAGE_KEYS.state)!);
  const lecture = lectureForLesson(state(), lessonId);
  const module = state().modules.find((m) => m.id === lecture?.moduleId);
  const title = lecture ? `${module?.name} · ${lecture.title}` : 'Demo lecture';
  document.getElementById('title')!.textContent = title;
  document.title = `${title} · Catch-up demo`;

  const go = (hash: string) => {
    setTimeout(() => location.assign(new URL(`./${hash}`, base)), 0);
    return { ok: true };
  };
  const goLecture = (id: string) => {
    setTimeout(() => location.assign(lectureHref(id, base)), 0);
    return { ok: true };
  };
  document.getElementById('home')!.setAttribute('href', new URL('./#/today', base).href);

  /** What the extension's service worker would do with the player's messages. */
  installChrome((msg) => {
    if (msg?.type === MSG_OPEN_DASHBOARD) return go('#/today');
    if (msg?.type === MSG_NAV) {
      const s = state();
      const cur = lectureForLesson(s, lessonId);
      if (msg.action === 'back') return go('#/today');
      if (msg.action === 'next-lecture') {
        const next = cur && nextLectureInModule(s, cur.id);
        return next ? goLecture(next.id) : { ok: false, reason: 'no-next' };
      }
      if (msg.action === 'sheet') {
        const sheet = cur && sheetForLecture(s, cur);
        return sheet ? go(`#/sheet/${sheet.id}`) : { ok: false, reason: 'no-next' };
      }
      const task = nextPlannedTask(s, today(), cur?.id);
      if (!task) return { ok: false, reason: 'no-next' };
      return task.kind === 'sheet' ? go(`#/sheet/${task.refId}`) : goLecture(task.refId);
    }
    if (msg?.type === MSG_ASSISTANT_HANDOFF) {
      demoNotice('Needs the installed extension to open ChatGPT beside the player. The frame is on your clipboard.');
      return { ok: false, reason: 'no-window' };
    }
    // Nothing to fetch from here: the transcripts there are were put in with the made-up data.
    if (msg?.type === MSG_TRANSCRIPT_HAVE) return { enabled: true, have: true };
    if (msg?.type === MSG_TRANSCRIPT_READ) return transcripts.get(lessonId).then((t) => t ?? { status: 'missing' });
    if (msg?.type === MSG_TRANSCRIPT_OPEN) {
      const l = lectureForLesson(state(), lessonId);
      return l ? go(`#/transcript/${l.id}`) : { ok: false };
    }
    return {};
  });

  const video = document.getElementById('video') as HTMLVideoElement;
  video.src = new URL('fixtures/lecture.webm', base).href;

  // Same order as on Echo360: the speed control's page half first, then the content scripts.
  // @ts-expect-error a plain script rather than a module; importing it runs it
  await import('../../extension/src/speed/injector');
  await import('../../extension/src/speed/content');
  await import('../../extension/src/echo/lesson-content');
  // Opened at a moment, from a transcript, a bookmark or a note.
  const at = /^#t=(\d+)$/.exec(location.hash);
  if (at) tellPlayer({ type: MSG_SEEK, lessonId, sec: Number(at[1]) });

  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const time = document.getElementById('player-controls')!;
  video.addEventListener('timeupdate', () => (time.textContent = `${clock(video.currentTime)} / ${clock(video.duration || 3000)}`));

  const group = document.querySelector('.speeds')!;
  const buttons = SPEEDS.map((speed) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${speed}x`;
    b.addEventListener('click', () => (window as unknown as { setSpeed(s: number): void }).setSpeed(speed));
    group.append(b);
    return b;
  });
  const mark = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(Math.abs(video.playbackRate - SPEEDS[i]) < 0.01)));
  video.addEventListener('ratechange', mark);
  mark();
  void video.play().catch(() => undefined);
}

void boot();
