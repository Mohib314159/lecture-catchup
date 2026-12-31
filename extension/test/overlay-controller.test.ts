// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonOverlayController, type ControllerDeps } from '../src/echo/overlay/controller';
import type { TrackedWatchRecord } from '../src/echo/watch-tracker';
import { sampleState } from '../../core/src/sample';
import { DEFAULT_PREFS, migrateState } from '../../core/src/migrate';
import type { AppState, WatchEvent } from '../../core/src/types';

const LESSON = 'LESSON-1';

/** A <video> whose media state the test controls. */
function fakeVideo(duration = 3600) {
  const v = document.createElement('video');
  const st = { duration, currentTime: 0, paused: true, ended: false, playbackRate: 2 };
  for (const k of Object.keys(st) as (keyof typeof st)[]) {
    Object.defineProperty(v, k, { get: () => st[k], set: (x) => ((st as Record<string, unknown>)[k] = x), configurable: true });
  }
  document.body.appendChild(v);
  return { v, st };
}

function linkedState(over: (s: AppState) => void = () => {}): AppState {
  const s = migrateState(sampleState('2026-12-18'));
  const m = s.modules[0];
  const ls = s.lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index);
  for (const l of ls) {
    l.done = false;
    delete l.completion;
    delete l.doneAt;
  }
  ls[0].echoLessonId = LESSON;
  ls[1].url = 'https://echo360.org.uk/lesson/LESSON-2/classroom';
  s.prefs!.tracking.skipIntroMin = 0; // intro skipping has its own tests below
  // Both are off unless the student turns them on ("the last minutes" below is about that).
  Object.assign(s.prefs!.tracking, { finalWindowMin: 5, autoAdvance: true });
  over(s);
  return s;
}

interface Harness {
  ctl: LessonOverlayController;
  view: TrackedWatchRecord;
  events: WatchEvent[];
  send: ReturnType<typeof vi.fn>;
  store: Record<string, unknown>;
  shadow: ShadowRoot;
  v: HTMLVideoElement;
  st: { duration: number; currentTime: number; paused: boolean; ended: boolean; playbackRate: number };
}

function setup(state: AppState, viewOver: Partial<TrackedWatchRecord> = {}, lessonId = LESSON, more: Partial<ControllerDeps> = {}): Harness {
  const store: Record<string, unknown> = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
      },
    },
  };
  const { v, st } = fakeVideo();
  const events: WatchEvent[] = [];
  const view: TrackedWatchRecord = {
    lessonId,
    url: 'u',
    coveredSec: 0,
    maxPositionSec: 0,
    activeSec: 1800,
    intervals: [],
    lastSpeed: 2,
    completed: false,
    activeByDate: {},
    firstSeenAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    durationSec: 3600,
    ...viewOver,
  };
  let n = 0;
  const send = vi.fn().mockResolvedValue({ ok: true });
  const deps: ControllerDeps = {
    lessonId,
    getVideo: () => v,
    getView: () => ({ ...view, events: [...events] }),
    setEdges: (edges) => (view.edges = edges),
    addEvent: (ev, opts) => {
      events.push(ev);
      if (opts?.coverage) view.completed = true;
    },
    getState: () => state,
    pageTitle: () => 'Echo title',
    newId: () => `id${++n}`,
    send,
    assign: vi.fn(),
    ...more,
  };
  const ctl = new LessonOverlayController(deps);
  const host = document.querySelector('[data-lc-overlay]') as HTMLElement;
  return { ctl, view, events, send, store, shadow: host.shadowRoot!, v, st };
}

const q = (h: Harness, sel: string) => h.shadow.querySelector(sel) as HTMLElement | null;
/** What it has to say, whether the line is open or it waits inside. */
const banner = (h: Harness) => q(h, '.banner')?.getAttribute('data-banner') ?? null;
/** The one line over the lecture: which part of it is on screen, or null when only the dot is. */
const line = (h: Harness) => (q(h, '.line')!.hidden ? null : h.shadow.querySelector('.view:not([hidden])')!.classList[1]);
/** Mark complete has come to the front of the buttons. */
const offered = (h: Harness) => q(h, '.menu > [data-act="complete"].primary') !== null;
const face = (h: Harness) => q(h, '.rest svg')!.getAttribute('data-mood');
/** Type into the open field and press Enter. */
const type = (h: Harness, text: string) => {
  const ta = q(h, '.form textarea') as HTMLTextAreaElement;
  ta.value = text;
  ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
};
const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const clickText = (h: Harness, root: string, text: string) => {
  const b = Array.from(h.shadow.querySelectorAll<HTMLButtonElement>(`${root} button`)).find((x) => x.textContent === text);
  if (!b) throw new Error(`no button "${text}" in ${root}`);
  b.click();
};

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  localStorage.setItem('lc-overlay-met', 'true'); // the one-time hint has its own test
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the app look, light and dark', () => {
  const dot = (look: 'pad' | 'proof' | 'band', shade?: 'light' | 'dark') => {
    const state = linkedState((s) => (s.prefs!.appearance = { look, palette: 'night', ...(shade ? { shade } : {}) }));
    const h = setup(state);
    h.ctl.tick();
    const seen = () => ({ dark: h.shadow.querySelector('[data-look]')!.hasAttribute('data-dark'), drawn: q(h, '.rest svg')!.innerHTML });
    return { h, state, seen };
  };

  it('draws the pad and the box dark once dark is chosen, and back', () => {
    for (const look of ['pad', 'proof'] as const) {
      const { h, state, seen } = dot(look);
      const light = seen();
      expect(light.dark).toBe(false);
      state.prefs!.appearance!.shade = 'dark';
      h.ctl.refreshContext();
      h.ctl.tick();
      const dark = seen();
      expect(dark.dark).toBe(true);
      expect(dark.drawn).toContain(look === 'pad' ? '#55453F' : '#0D0D0D');
      expect(dark.drawn).not.toBe(light.drawn);
      state.prefs!.appearance!.shade = 'light';
      h.ctl.refreshContext();
      h.ctl.tick();
      expect(seen()).toEqual(light);
      h.ctl.destroy();
    }
  });

  it('leaves the round dot alone', () => {
    const { h, seen } = dot('band', 'dark');
    expect(seen().dark).toBe(false);
    h.ctl.destroy();
  });
});

describe('intro skip and outro advance', () => {
  it('fresh start of a long recording seeks to 5:00 with a chip; Watch from start undoes it for the lesson', () => {
    const h = setup(linkedState((s) => (s.prefs!.tracking.skipIntroMin = 5)));
    h.ctl.tick();
    expect(h.st.currentTime).toBe(300);
    expect(banner(h)).toBe('intro');
    expect(q(h, '.banner')!.textContent).toContain('Skipped intro');
    clickText(h, '.banner', 'Watch from start');
    expect(h.st.currentTime).toBe(0);
    h.ctl.destroy();
    const again = setup(linkedState((s) => (s.prefs!.tracking.skipIntroMin = 5)));
    again.ctl.tick();
    expect(again.st.currentTime).toBe(0); // suppressed for this lesson
    again.ctl.destroy();
  });

  it('resuming never skips', () => {
    const h = setup(linkedState((s) => (s.prefs!.tracking.skipIntroMin = 5)), { positionSec: 1390 });
    h.ctl.tick();
    expect(h.st.currentTime).toBe(1390);
    expect(banner(h)).toBe('resume');
    h.ctl.destroy();
  });

  it('resumes from the place the app remembers when the player has no record of its own (restored backup)', () => {
    const remembered = linkedState((s) => (s.prefs!.tracking.skipIntroMin = 5));
    remembered.lectures.find((l) => l.echoLessonId === LESSON)!.positionSec = 1500;
    const h = setup(remembered, { positionSec: 0.4 }); // this visit's own position, a moment after loading
    h.ctl.tick();
    expect(h.st.currentTime).toBe(1500);
    expect(banner(h)).toBe('resume');
    h.ctl.destroy();
  });

  it('the skipped intro counts as covered (coverage over the content range)', () => {
    // 3600 s, 90% = 3240: the intro (300 s) plus 2940 s watched is enough.
    const h = setup(linkedState((s) => (s.prefs!.tracking.skipIntroMin = 5)), { coveredSec: 2940, intervals: [[300, 3240]] });
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(h.events.map((e) => e.source)).toEqual(['coverage']);
    h.ctl.destroy();
  });

  const introHost = () => document.querySelector('[data-lc-skip-intro]') as HTMLElement | null;
  const introVisible = () => !(introHost()!.shadowRoot!.querySelector('.wrap') as HTMLElement).hidden;
  const pressIntro = (act: string) => (introHost()!.shadowRoot!.querySelector(`[data-act="${act}"]`) as HTMLButtonElement).click();
  const buttonMode = (s: AppState) => Object.assign(s.prefs!.tracking, { introMode: 'button', skipIntroMin: 5 });

  it('button mode: never seeks by itself; Skip intro jumps to its end and does not come back', () => {
    const h = setup(linkedState(buttonMode));
    h.ctl.tick();
    expect(h.st.currentTime).toBe(0);
    expect(introVisible()).toBe(true);
    pressIntro('skip-intro');
    expect(h.st.currentTime).toBe(300);
    expect(introVisible()).toBe(false);
    h.st.currentTime = 60; // back to rewatch the intro on purpose
    h.ctl.tick();
    expect(introVisible()).toBe(false);
    h.ctl.destroy();
    expect(introHost()).toBeNull();
  });

  it('button mode: hidden by its x, after resuming past the intro, and on short recordings', () => {
    const h = setup(linkedState(buttonMode));
    h.ctl.tick();
    pressIntro('skip-intro-close');
    h.ctl.tick();
    expect(introVisible()).toBe(false);
    expect(h.st.currentTime).toBe(0);
    h.ctl.destroy();
    document.body.innerHTML = '';
    const resumed = setup(linkedState(buttonMode), { positionSec: 1390 });
    resumed.ctl.tick();
    expect(resumed.st.currentTime).toBe(1390);
    resumed.ctl.tick();
    expect(introVisible()).toBe(false);
    resumed.ctl.destroy();
    document.body.innerHTML = '';
    const short = setup(linkedState(buttonMode), { durationSec: 600 });
    short.st.duration = 600;
    short.ctl.tick();
    expect(introVisible()).toBe(false);
    short.ctl.destroy();
  });

  it('a module override sets where the auto skip lands', () => {
    const h = setup(linkedState((s) => Object.assign(s.prefs!.tracking, { skipIntroMin: 5, moduleOverrides: { [s.modules[0].id]: { introMin: 8 } } })));
    h.ctl.tick();
    expect(h.st.currentTime).toBe(480);
    h.ctl.destroy();
  });

  it('an undo from an earlier visit blocks auto-tick after a reload; Mark complete is still offered', () => {
    const h = setup(linkedState(autoOn()));
    h.events.push({ id: 'old', type: 'uncomplete', source: 'overlay', at: new Date().toISOString() });
    h.ctl.tick();
    h.st.currentTime = 3550;
    h.st.paused = false;
    h.ctl.tick();
    h.ctl.tick();
    expect(h.events).toHaveLength(1);
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  const autoOn = (extra: Record<string, unknown> = {}) => (s: AppState) => Object.assign(s.prefs!.tracking, { autoTickFinalWindow: true, autoTickMinCoverage: 0, ...extra });

  it('entering the final window auto-completes and counts down to the next lecture; the countdown survives playback', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(autoOn({ autoAdvanceDelaySec: 3 })));
    h.ctl.tick();
    h.st.paused = false;
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(h.events.map((e) => [e.type, e.source])).toEqual([['complete', 'final-window']]);
    expect(q(h, '[data-countdown]')!.textContent).toBe('Next lecture in 3 s');
    h.ctl.tick(); // still playing: must NOT cancel
    expect(q(h, '[data-countdown]')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'lc/nav', action: 'next-lecture' }));
    h.ctl.destroy();
  });

  it('watched straight through: counts down to the next lecture although coverage completed it first', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState());
    h.st.paused = false;
    // 60 minutes at normal defaults: 90% of the content is reached before the final 5 minutes.
    for (let sec = 0; sec <= 3310; sec += 10) {
      h.st.currentTime = sec;
      h.view.intervals = [[0, sec]];
      h.view.coveredSec = sec;
      h.ctl.tick();
    }
    expect(h.events.map((e) => e.source)).toEqual(['coverage']);
    expect(q(h, '[data-countdown]')?.textContent).toMatch(/^Next lecture in \d+ s$/);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', at: expect.any(Number), lessonId: LESSON });
    h.ctl.destroy();
  });

  it('the recording ending does not replace the countdown to the next lecture', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(), { coveredSec: 2000, intervals: [[0, 2000]] });
    h.ctl.tick();
    h.st.currentTime = 3590;
    h.st.paused = false;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toMatch(/^Next lecture in \d+ s$/);
    h.st.currentTime = 3600;
    h.st.ended = true;
    h.st.paused = true;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toMatch(/^Next lecture in \d+ s$/);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.send.mock.calls.map((c) => c[0].action)).toEqual(['next-lecture']);
    h.ctl.destroy();
  });

  it('closing the line stops the countdown; seeking in again does not retrigger', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(autoOn({ autoAdvanceDelaySec: 3 })));
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    (q(h, '.card .x') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.send).not.toHaveBeenCalled();
    h.st.currentTime = 10;
    h.v.dispatchEvent(new Event('seeked'));
    h.st.currentTime = 3450;
    h.v.dispatchEvent(new Event('seeked'));
    expect(h.events).toHaveLength(1);
    h.ctl.destroy();
  });

  it('Take a break stops the countdown, keeps Next lecture ready and never advances afterwards', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(autoOn({ autoAdvanceDelaySec: 3 })));
    h.ctl.tick();
    h.st.paused = false;
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(q(h, '[data-countdown]')).not.toBeNull();
    clickText(h, '.card', 'Take a break');
    expect(q(h, '[data-countdown]')).toBeNull();
    const card = q(h, '.card')!;
    expect(card.textContent).toContain('On a break');
    expect(card.textContent).not.toContain('Take a break');
    expect(Array.from(card.querySelectorAll('button')).find((b) => b.textContent === 'Next lecture')!.classList.contains('primary')).toBe(true);
    // The recording then ends: no countdown of either kind, and nothing is navigated.
    h.st.ended = true;
    h.ctl.tick();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q(h, '[data-countdown]')).toBeNull();
    expect(h.send).not.toHaveBeenCalled();
    clickText(h, '.card', 'Next lecture');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.send).toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('autoAdvance off: completes and offers a Next lecture button, no countdown', () => {
    const h = setup(linkedState(autoOn({ autoAdvance: false })));
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(h.events).toHaveLength(1);
    expect(q(h, '[data-countdown]')).toBeNull();
    expect(banner(h)).toBe('auto');
    expect(Array.from(h.shadow.querySelectorAll('.banner button')).map((b) => b.textContent)).toContain('Next lecture');
    h.ctl.destroy();
  });

  it('offers the problem sheet this lecture unlocks on the end card', () => {
    const h = setup(linkedState((s) => {
      autoOn({ autoAdvance: false })(s);
      const m = s.modules[0];
      const first = s.lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index)[0];
      s.sheets = s.sheets.filter((x) => x.moduleId !== m.id);
      s.sheets.push({ id: 'real-sheet', moduleId: m.id, title: 'Sheet 1', estMin: 90, afterLecture: first.index, progress: 0, done: false, source: 'manual' });
    }));
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(Array.from(h.shadow.querySelectorAll('.banner button')).map((b) => b.textContent)).toContain('Problem sheet');
    h.ctl.destroy();
  });

  it('the status line says how it was completed', () => {
    const h = setup(linkedState(autoOn({ autoAdvance: false })));
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(q(h, '.meta, [data-act="complete"]')).not.toBeNull();
    expect(h.shadow.textContent).toContain('Auto-completed · reached the end');
    h.ctl.destroy();
  });
});

describe('overlay controller', () => {
  it('says what is left and names the lecture; the study estimate is one point away', () => {
    const s = linkedState();
    const h = setup(s);
    h.st.paused = false;
    h.ctl.tick();
    const lec = s.lectures.find((l) => l.echoLessonId === LESSON)!;
    expect(q(h, '.rest')!.getAttribute('aria-label')).toContain(lec.title);
    expect(q(h, '.rest')!.textContent).toBe(''); // a face, not a clock
    expect(q(h, '.eta')!.textContent).toMatch(/^30 min left, ends /);
    expect(q(h, '.eta')!.title).toMatch(/with notes, done by /);
    // Rate change re-renders immediately (no wait for the next tick).
    h.st.playbackRate = 3;
    h.v.dispatchEvent(new Event('ratechange'));
    expect(q(h, '.eta')!.textContent).toMatch(/^20 min left/);
    expect(q(h, '.rest')!.textContent).toBe('');
    h.ctl.destroy();
  });

  it('writes the minutes left on the dot, the pad and the box only when asked to', () => {
    for (const [look, on] of [['band', '30'], ['pad', '30'], ['proof', '30']] as const) {
      for (const minutesOnDot of [undefined, false, true]) {
        const h = setup(linkedState((s) => {
          s.prefs!.appearance = { look, palette: 'night' };
          s.prefs!.tracking.minutesOnDot = minutesOnDot;
        }));
        h.st.paused = false;
        h.ctl.tick();
        expect(q(h, '.rest svg')!.textContent).toBe(minutesOnDot ? on : '');
        h.st.currentTime = 3590; // seconds left
        h.ctl.tick();
        if (!minutesOnDot) expect(q(h, '.rest svg')!.textContent).toBe('');
        h.ctl.destroy();
      }
    }
  });

  it('the final window brings Mark complete forward without opening anything; pressing it says what is next (no countdown)', () => {
    const h = setup(linkedState());
    h.ctl.tick();
    expect(banner(h)).toBeNull();
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(offered(h)).toBe(true);
    expect(line(h)).toBe('out'); // Next lecture, next to the dot
    expect(face(h)).toBe('nearly');
    q(h, '[data-act="complete"]')!.click();
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ type: 'complete', source: 'overlay' });
    expect(q(h, '.card:not([hidden])')).not.toBeNull();
    expect(q(h, '[data-countdown]')).toBeNull(); // auto-return only after 'ended'
    expect(q(h, '.card')!.textContent).toContain('Lecture complete');
    expect(q(h, '.card')!.textContent).toContain('Lecture complete, 30 min');
    expect(q(h, '.card .say')!.title).toMatch(/^Estimate /);
    expect(line(h)).toBe('card');
    expect(face(h)).toBe('happy');
    expect(offered(h)).toBe(false);
    h.ctl.destroy();
  });

  it('auto-tick on: jumping to the end completes with Undo; Undo sticks (no re-tick)', () => {
    const h = setup(linkedState((s) => Object.assign(s.prefs!.tracking, { autoTickFinalWindow: true, autoTickMinCoverage: 0, autoAdvance: false })));
    h.ctl.tick();
    h.st.currentTime = 3550;
    h.st.paused = false;
    h.ctl.tick();
    expect(h.events.map((e) => [e.type, e.source])).toEqual([['complete', 'final-window']]);
    expect(banner(h)).toBe('auto');
    expect(q(h, '[data-act="complete"]')!.textContent).toBe('Undo complete');
    expect(line(h)).toBe('out'); // still watching: a pleased face, nothing over the board
    expect(face(h)).toBe('happy');
    clickText(h, '.banner', 'Undo');
    expect(h.events.map((e) => [e.type, e.source])).toEqual([
      ['complete', 'final-window'],
      ['uncomplete', 'overlay'],
    ]);
    h.ctl.tick();
    h.ctl.tick();
    expect(h.events).toHaveLength(2);
    expect(q(h, '[data-act="complete"]')!.textContent).toBe('Mark complete');
    h.ctl.destroy();
  });

  it('seeked is enough: the prompt appears on the event, without waiting for the next tick', () => {
    const h = setup(linkedState());
    h.ctl.tick(); // binds the video
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  it('timeupdate alone notices playback entering the window at 4x', () => {
    const h = setup(linkedState());
    h.st.playbackRate = 4;
    h.st.paused = false;
    h.ctl.tick();
    h.st.currentTime = 3299;
    h.v.dispatchEvent(new Event('timeupdate'));
    expect(banner(h)).toBeNull();
    h.st.currentTime = 3304;
    h.v.dispatchEvent(new Event('timeupdate'));
    // throttled to 400 ms: the second one may be skipped, the next second tick catches it
    h.ctl.tick();
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  it('a duration that is NaN/Infinity at first is picked up when it arrives (durationchange)', () => {
    const h = setup(linkedState(), { durationSec: undefined });
    h.st.duration = NaN;
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(banner(h)).toBeNull();
    h.st.duration = Infinity;
    h.ctl.tick();
    expect(banner(h)).toBeNull();
    h.st.duration = 3600;
    h.v.dispatchEvent(new Event('durationchange'));
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  it('with an unknown live duration the stored recording length still defines the window', () => {
    const h = setup(linkedState(), { durationSec: 3600 });
    h.st.duration = Infinity;
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  it('auto-tick needs the unique coverage, not just the position', () => {
    const prefs = (s: AppState) => Object.assign(s.prefs!.tracking, { autoTickFinalWindow: true, autoTickMinCoverage: 0.5, autoAdvance: false });
    const low = setup(linkedState(prefs), { coveredSec: 300 });
    low.ctl.tick();
    low.st.currentTime = 3400;
    low.ctl.tick();
    expect(low.events).toHaveLength(0);
    expect(offered(low)).toBe(true);
    low.ctl.destroy();
    const high = setup(linkedState(prefs), { coveredSec: 1900 });
    high.ctl.tick();
    high.st.currentTime = 3400;
    high.ctl.tick();
    expect(high.events.map((e) => e.source)).toEqual(['final-window']);
    expect(banner(high)).toBe('auto');
    high.ctl.destroy();
  });

  it('a prefs change takes effect on refreshContext without recreating the controller', () => {
    const s = linkedState();
    const h = setup(s);
    h.ctl.tick();
    h.st.currentTime = 3400;
    s.prefs!.tracking.finalWindowPrompt = false;
    h.ctl.refreshContext();
    h.ctl.tick();
    expect(offered(h)).toBe(false);
    s.prefs!.tracking.finalWindowPrompt = true;
    h.ctl.refreshContext();
    h.ctl.tick();
    expect(offered(h)).toBe(true);
    h.ctl.destroy();
  });

  it('coverage completion is announced with an Undo (it used to be silent)', () => {
    const h = setup(linkedState((s) => Object.assign(s.prefs!.tracking, { autoAdvance: false })), { coveredSec: 3300 });
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(banner(h)).toBe('auto');
    clickText(h, '.banner', 'Undo');
    expect(h.events.map((e) => e.type)).toEqual(['complete', 'uncomplete']);
    h.ctl.tick();
    expect(h.events).toHaveLength(2); // sticky coverage marker: never re-emitted
    h.ctl.destroy();
  });

  it('coverage crossing the threshold emits exactly one coverage event', () => {
    const h = setup(linkedState(), { coveredSec: 3300 });
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.ctl.tick();
    h.ctl.tick();
    expect(h.events.map((e) => e.source)).toEqual(['coverage']);
    expect(h.view.completed).toBe(true);
    h.ctl.destroy();
  });

  it('says once ever what the dot is for, and only when it has nothing else to say', () => {
    localStorage.removeItem('lc-overlay-met');
    const h = setup(linkedState(), { positionSec: 1390 });
    h.ctl.tick();
    expect(banner(h)).toBe('resume');
    h.ctl.destroy();
    const p = setup(linkedState());
    p.ctl.tick();
    expect(banner(p)).toBe('hello');
    expect(q(p, '.banner button')).toBeNull();
    q(p, '.rest')!.focus(); // pointing at it does the same
    expect(banner(p)).toBeNull();
    expect(q(p, '.menu')!.hidden).toBe(false);
    p.ctl.destroy();
    const again = setup(linkedState());
    again.ctl.tick();
    expect(banner(again)).toBeNull();
    again.ctl.destroy();
  });

  it('resumes once at the stored position with a Start over chip', () => {
    const h = setup(linkedState(), { positionSec: 1390 });
    h.ctl.tick();
    expect(h.st.currentTime).toBe(1390);
    expect(banner(h)).toBe('resume');
    expect(q(h, '.banner')!.textContent).toContain('Picked up at 23:10');
    clickText(h, '.banner', 'Start over');
    expect(h.st.currentTime).toBe(0);
    h.ctl.tick();
    expect(h.st.currentTime).toBe(0); // only once
    h.ctl.destroy();
  });

  /** Nothing comes after this lecture. */
  const lastOne = (x: AppState) => void (x.lectures = x.lectures.filter((l) => l.echoLessonId === LESSON || l.moduleId !== x.modules[0].id));

  it("'ended' shows the card with a cancelable countdown that returns to Catch-up after the last lecture; playing again cancels it", async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(lastOne));
    h.ctl.tick();
    h.st.currentTime = 3600;
    h.st.ended = true;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toBe('Back to Catch-up in 10 s');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'back', at: expect.any(Number), lessonId: LESSON });
    h.ctl.destroy();

    document.body.innerHTML = '';
    const h2 = setup(linkedState(lastOne));
    h2.ctl.tick();
    h2.st.currentTime = 3600;
    h2.st.ended = true;
    h2.ctl.tick();
    expect(q(h2, '[data-countdown]')).not.toBeNull();
    // Seek back and play: never auto-return while the video is playing.
    h2.st.ended = false;
    h2.st.paused = false;
    h2.st.currentTime = 3000;
    h2.ctl.tick();
    expect(q(h2, '[data-countdown]')).toBeNull();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h2.send).not.toHaveBeenCalled();
    h2.ctl.destroy();
  });

  it('no countdown when auto-return is off', () => {
    const h = setup(linkedState((s) => (s.prefs!.desktop.autoReturn = false)));
    h.ctl.tick();
    h.st.ended = true;
    h.st.currentTime = 3600;
    h.ctl.tick();
    expect(q(h, '.card:not([hidden])')).not.toBeNull();
    expect(q(h, '[data-countdown]')).toBeNull();
    h.ctl.destroy();
  });

  it('a bookmark is saved on the first press; a tag, a label or an undo can follow', async () => {
    const h = setup(linkedState());
    h.st.currentTime = 1390;
    h.ctl.tick();
    const caps = () => h.store['lc:captures'] as Record<string, unknown>[];
    q(h, '[data-act="bookmark"]')!.click();
    await flush();
    expect(caps()).toEqual([expect.objectContaining({ id: 'id1', kind: 'bookmark', sec: 1390, lessonId: LESSON })]);
    expect(q(h, '.form')!.textContent).toContain('Bookmarked at 23:10');
    expect(face(h)).toBe('wink');
    (q(h, '[data-tag="theorem"]') as HTMLButtonElement).click();
    await flush();
    expect(caps()).toEqual([expect.objectContaining({ sec: 1390, tag: 'theorem', replaces: ['id1'] })]);
    clickText(h, '.form', 'Label');
    type(h, 'Heine-Borel');
    await flush();
    expect(caps()).toEqual([expect.objectContaining({ tag: 'theorem', text: 'Heine-Borel' })]);
    q(h, '[data-act="bookmark"]')!.click();
    clickText(h, '.form', 'Undo');
    await flush();
    expect(caps()).toHaveLength(2);
    expect(caps()[1]).toMatchObject({ removed: true });
    expect(line(h)).toBe('banner'); // "Removed"
    h.ctl.destroy();
  });

  it('Confused saves at once and does not take the keyboard; a note is saved when it is written', async () => {
    const h = setup(linkedState());
    h.st.currentTime = 1390;
    h.ctl.tick();
    q(h, '[data-act="confusion"]')!.click();
    expect(h.shadow.activeElement).toBeNull(); // Space still pauses the video
    await flush();
    const caps = () => (h.store['lc:captures'] as { kind: string; sec: number; text?: string }[]).map((c) => [c.kind, c.sec, c.text]);
    expect(caps()).toEqual([['confusion', 1390, undefined]]);
    type(h, 'why finite?');
    await flush();
    q(h, '[data-act="note"]')!.click();
    expect(face(h)).toBe('note');
    expect((h.shadow.activeElement as HTMLElement).tagName).toBe('TEXTAREA');
    clickText(h, '.form', 'Save'); // empty: nothing to save
    expect(line(h)).toBe('form');
    type(h, 'Heine-Borel');
    await flush();
    expect(caps()).toEqual([
      ['confusion', 1390, 'why finite?'],
      ['note', 1390, 'Heine-Borel'],
    ]);
    h.ctl.destroy();
  });

  it('shortcuts: Alt+Shift+D toggles completion; keys typed in our fields never reach the page', () => {
    const h = setup(linkedState());
    h.ctl.tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'D', altKey: true, shiftKey: true, bubbles: true }));
    expect(h.events.map((e) => e.type)).toEqual(['complete']);
    // Space is never ours.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    expect(h.events).toHaveLength(1);
    // Typing in the note box: the page (Echo360) does not see the keys.
    const pageKeys: string[] = [];
    document.addEventListener('keydown', (e) => pageKeys.push(e.key));
    h.ctl.tick();
    q(h, '[data-act="note"]')!.click();
    const ta = q(h, '[data-form="note"] textarea')!;
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true }));
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', code: 'KeyD', altKey: true, shiftKey: true, bubbles: true, composed: true }));
    expect(pageKeys).toEqual([]);
    expect(h.events).toHaveLength(1);
    h.ctl.destroy();
  });

  it('nav buttons use the service worker and report when nothing answers', async () => {
    const h = setup(linkedState());
    h.ctl.tick();
    q(h, '[data-act="next-lecture"]')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', at: expect.any(Number), lessonId: LESSON });
    h.send.mockResolvedValue(undefined);
    q(h, '[data-act="back"]')!.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(banner(h)).toBe('nav');
    h.ctl.destroy();
  });

  it('shows a calm message for each failed nav reply, then it goes away', async () => {
    vi.useFakeTimers();
    try {
      const h = setup(linkedState());
      h.ctl.tick();
      const text = () => q(h, '.banner:not([hidden]) .say')?.textContent ?? null;
      const click = async (act: string) => {
        q(h, `[data-act="${act}"]`)!.click();
        await vi.advanceTimersByTimeAsync(10);
      };
      h.send.mockResolvedValue({ ok: false, reason: 'no-next' });
      await click('next-lecture');
      expect(text()).toBe('That was the last lecture in this module');
      h.send.mockResolvedValue({ ok: false, reason: 'no-lecture' });
      await click('next-lecture');
      expect(text()).toMatch(/isn't in your dashboard yet/);
      h.send.mockImplementation(() => {
        throw new Error('Extension context invalidated.');
      });
      await click('back');
      expect(text()).toBe('Catch-up was updated: reload this page');
      await vi.advanceTimersByTimeAsync(9000);
      expect(text()).toBeNull();
      h.ctl.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('staying out of the way', () => {
  const setupPlaying = () => {
    const h = setup(linkedState());
    h.st.paused = false;
    h.ctl.tick();
    return h;
  };
  const point = (h: Harness, on: boolean) => h.shadow.host.dispatchEvent(new Event(on ? 'pointerenter' : 'pointerleave'));
  const press = (h: Harness, code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, altKey: true, shiftKey: true, bubbles: true }));
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits with moving on until a note is finished, and pressing the dot swaps a message for the buttons', () => {
    const h = setup(
      linkedState((s) => {
        Object.assign(s.prefs!.desktop, { autoReturn: true, autoReturnSec: 3 });
        s.lectures = s.lectures.filter((l) => l.echoLessonId === LESSON || l.moduleId !== s.modules[0].id);
      }),
    );
    h.ctl.tick();
    press(h, 'KeyN');
    expect(line(h)).toBe('form');
    h.st.ended = true;
    h.st.paused = true;
    h.v.dispatchEvent(new Event('ended'));
    h.ctl.tick();
    vi.advanceTimersByTime(30_000);
    expect(line(h)).toBe('form');
    const ta = q(h, 'textarea')!;
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(line(h)).toBe('card');
    expect(q(h, '[data-countdown]')!.textContent).toBe('Back to Catch-up in 3 s');
    h.ctl.destroy();

    const p = setup(linkedState(), { positionSec: 1390 });
    p.ctl.tick();
    expect(line(p)).toBe('banner');
    q(p, '.rest')!.click();
    expect(line(p)).toBe('menu');
    p.ctl.destroy();
  });

  it('is only a dot while playing and while paused; pointing at it opens the buttons, leaving closes them', () => {
    const h = setupPlaying();
    vi.advanceTimersByTime(20_000);
    expect(line(h)).toBeNull();
    expect(face(h)).toBe('awake');
    h.st.paused = true;
    h.v.dispatchEvent(new Event('pause'));
    expect(line(h)).toBeNull();
    expect(face(h)).toBe('asleep');
    point(h, true);
    vi.advanceTimersByTime(60);
    point(h, false); // just passing by
    vi.advanceTimersByTime(2000);
    expect(line(h)).toBeNull();
    point(h, true);
    vi.advanceTimersByTime(20_000);
    expect(line(h)).toBe('menu');
    point(h, false);
    vi.advanceTimersByTime(800);
    expect(line(h)).toBeNull();
    h.ctl.destroy();
  });

  it('pressing the dot opens and closes it, and it stays shut until the pointer comes back', () => {
    const h = setupPlaying();
    point(h, true);
    vi.advanceTimersByTime(200);
    q(h, '.rest')!.click(); // a press just after pointing means "open"
    expect(line(h)).toBe('menu');
    vi.advanceTimersByTime(1000);
    q(h, '.rest')!.click();
    vi.advanceTimersByTime(5000);
    expect(line(h)).toBeNull();
    point(h, false);
    point(h, true);
    vi.advanceTimersByTime(200);
    expect(line(h)).toBe('menu');
    h.ctl.destroy();
  });

  it('Alt+Shift+H opens it for the keyboard, Escape closes it', () => {
    const h = setupPlaying();
    press(h, 'KeyH');
    expect(line(h)).toBe('menu');
    expect((h.shadow.activeElement as HTMLElement).dataset.act).toBe('confusion');
    vi.advanceTimersByTime(60_000);
    expect(line(h)).toBe('menu');
    h.shadow.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    expect(line(h)).toBeNull();
    expect(h.shadow.activeElement).toBeNull();
    h.ctl.destroy();
  });

  it('a saved flag leaves by itself, keeping what was typed; a note waits for you', async () => {
    const h = setupPlaying();
    press(h, 'KeyQ');
    expect(line(h)).toBe('form');
    expect(face(h)).toBe('confused');
    (q(h, '.form textarea') as HTMLTextAreaElement).value = 'the last step';
    await vi.advanceTimersByTimeAsync(5100);
    expect((h.store['lc:captures'] as { text?: string }[])[0].text).toBe('the last step');
    await vi.advanceTimersByTimeAsync(3000);
    expect(line(h)).toBeNull();
    press(h, 'KeyN');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(line(h)).toBe('form');
    clickText(h, '.form', 'Cancel');
    await vi.advanceTimersByTimeAsync(1000);
    expect(line(h)).toBeNull();
    h.ctl.destroy();
  });

  it('More keeps the rest one press away', () => {
    const h = setupPlaying();
    q(h, '.rest')!.click();
    q(h, '[data-act="more"]')!.click();
    expect(line(h)).toBe('more');
    expect(q(h, '.more [data-act="complete"]')!.textContent).toBe('Mark complete');
    expect(q(h, '.keys')!.hidden).toBe(true);
    q(h, '[data-act="keys"]')!.click();
    expect(q(h, '.keys')!.hidden).toBe(false);
    (q(h, '.more .x') as HTMLButtonElement).click();
    expect(line(h)).toBe('menu');
    expect(q(h, '.keys')!.hidden).toBe(true);
    h.ctl.destroy();
  });

  it('remembers where it was dragged, and a drag is not a press', () => {
    const h = setupPlaying();
    const dot = q(h, '.rest')!;
    const at = (type: string, x: number, y: number) => dot.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1 }));
    at('pointerdown', 10, 10);
    at('pointermove', 40, 300);
    at('pointerup', 40, 300);
    dot.click();
    expect(line(h)).toBeNull();
    expect(JSON.parse(localStorage.getItem('lc-overlay-dot')!)).toEqual({ side: 'left', x: 30, y: 290 });
    expect((h.shadow.host as HTMLElement).style.left).toBe('30px');
    h.ctl.destroy();
  });
});

describe('Previous lecture', () => {
  /** Lessons 1 to 3 of the first module, all with recordings. */
  const three = (over: (s: AppState) => void = () => {}) =>
    linkedState((s) => {
      const ls = s.lectures.filter((l) => l.moduleId === s.modules[0].id).sort((a, b) => a.index - b.index);
      ls.slice(0, 3).forEach((l, i) => {
        l.title = `Lecture ${i + 1}`;
        l.echoLessonId = `LESSON-${i + 1}`;
        l.url = `https://echo360.org.uk/lesson/LESSON-${i + 1}/classroom`;
      });
      over(s);
    });
  const button = (h: Harness) => q(h, '[data-act="previous-lecture"]') as HTMLButtonElement;

  it('goes back to the lecture that was open before, not just the one before in the module', async () => {
    const s = three();
    setup(s, {}, 'LESSON-1').ctl.destroy();
    const h = setup(s, {}, 'LESSON-3');
    h.ctl.tick();
    expect(button(h).hidden).toBe(false);
    expect(button(h).textContent).toBe('Previous lecture');
    expect(button(h).title).toBe('Go back to: Lecture 1');
    button(h).click();
    await Promise.resolve();
    expect(h.send.mock.calls[0][0]).toEqual({ type: 'lc/nav', action: 'previous-lecture', at: expect.any(Number), lessonId: 'LESSON-3', toLessonId: 'LESSON-1' });
    h.ctl.destroy();
  });

  it('with nothing open before: the one before in the module, and no button on the first lecture', () => {
    const second = setup(three(), {}, 'LESSON-2');
    second.ctl.tick();
    expect(button(second).title).toBe('Go back to: Lecture 1');
    second.ctl.destroy();
    sessionStorage.clear();
    const first = setup(three(), {}, 'LESSON-1');
    first.ctl.tick();
    expect(button(first).hidden).toBe(true);
    first.ctl.destroy();
  });

  it('works from a lecture that is not in the dashboard', () => {
    const s = three();
    setup(s, {}, 'LESSON-2').ctl.destroy();
    const h = setup(s, {}, 'SOMETHING-ELSE');
    h.ctl.tick();
    expect(button(h).title).toBe('Go back to: Lecture 2');
    h.ctl.destroy();
  });

  it('the lecture you return to picks up where you left it and does not send you off again', async () => {
    vi.useFakeTimers();
    const s = three((x) => Object.assign(x.prefs!.tracking, { autoTickFinalWindow: true, finalWindowMin: 5, autoTickMinCoverage: 0, autoAdvance: true, autoAdvanceDelaySec: 3 }));
    // Lecture 1 is near its end and counts down to lecture 2...
    const one = setup(s, {}, 'LESSON-1');
    one.ctl.tick();
    one.st.paused = false;
    one.st.currentTime = 3400;
    one.v.dispatchEvent(new Event('seeked'));
    await vi.advanceTimersByTimeAsync(3100);
    expect(one.send.mock.calls.map((c) => c[0].action)).toEqual(['next-lecture']);
    one.ctl.destroy();
    document.body.innerHTML = '';
    // ...where Previous lecture is pressed.
    const two = setup(s, {}, 'LESSON-2');
    two.ctl.tick();
    button(two).click();
    two.ctl.destroy();
    document.body.innerHTML = '';
    const back = setup(s, { positionSec: 3590 }, 'LESSON-1');
    back.st.paused = false;
    back.ctl.tick();
    expect(back.st.currentTime).toBe(3569); // its last seconds again, not the start
    back.v.dispatchEvent(new Event('seeked'));
    back.st.ended = true;
    back.ctl.tick();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q(back, '[data-countdown]')).toBeNull();
    expect(back.send).not.toHaveBeenCalled();
    // Going on again is still one click.
    clickText(back, '.card', 'Next lecture');
    await vi.advanceTimersByTimeAsync(0);
    expect(back.send.mock.calls.map((c) => c[0].action)).toEqual(['next-lecture']);
    back.ctl.destroy();
  });

  it('pressing it again keeps going back, and a failed try leaves the trail as it was', async () => {
    const s = three();
    for (const id of ['LESSON-3', 'LESSON-1', 'LESSON-2']) setup(s, {}, id).ctl.destroy();
    const two = setup(s, {}, 'LESSON-2');
    two.send.mockResolvedValue({ ok: false, reason: 'no-url' });
    two.ctl.tick();
    expect(button(two).title).toBe('Go back to: Lecture 1');
    button(two).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(q(two, '.banner')!.textContent).toContain("Couldn't find a link for that lecture");
    two.ctl.destroy();
    const same = setup(s, {}, 'LESSON-2');
    same.ctl.tick();
    expect(button(same).title).toBe('Go back to: Lecture 1');
    button(same).click();
    same.ctl.destroy();
    const one = setup(s, {}, 'LESSON-1');
    one.ctl.tick();
    expect(button(one).title).toBe('Go back to: Lecture 3');
    one.ctl.destroy();
  });
});

describe('a half-written note', () => {
  it('is saved when the lecture page goes away', async () => {
    const h = setup(linkedState());
    h.st.currentTime = 700;
    h.ctl.tick();
    (q(h, '[data-act="note"]') as HTMLButtonElement).click();
    (q(h, '.form textarea') as HTMLTextAreaElement).value = 'why is it compact';
    h.ctl.destroy();
    await flush();
    expect(h.store['lc:captures']).toMatchObject([{ kind: 'note', sec: 700, text: 'why is it compact' }]);
  });

  const write = (h: Harness, text: string) => {
    h.st.currentTime = 700;
    h.ctl.tick();
    (q(h, '[data-act="note"]') as HTMLButtonElement).click();
    (q(h, '.form textarea') as HTMLTextAreaElement).value = text;
  };
  const saved = (h: Harness) => (h.store['lc:captures'] as { kind: string; text?: string }[]).map((c) => c.text ?? c.kind);

  it('never replaces notes this page has not read', async () => {
    const h = setup(linkedState(), {}, LESSON, { storedCaptures: () => undefined });
    h.store['lc:captures'] = [{ kind: 'note', id: 'old', lessonId: 'L0', sec: 5, at: '2026-12-11T10:00:00.000Z', text: 'from last week' }];
    write(h, 'new one');
    h.ctl.keepDraft();
    await flush();
    expect(saved(h)).toEqual(['from last week', 'new one']);
  });

  it('keeps a bookmark that was still being saved when the page closed', async () => {
    const old = [{ kind: 'note', id: 'old', lessonId: 'L0', sec: 5, at: '2026-12-11T10:00:00.000Z', text: 'from last week' }];
    const h = setup(linkedState(), {}, LESSON, { storedCaptures: () => ({ list: old }) });
    h.store['lc:captures'] = old;
    h.st.currentTime = 650;
    h.ctl.tick();
    (q(h, '[data-act="bookmark"]') as HTMLButtonElement).click();
    write(h, 'new one');
    h.ctl.keepDraft();
    await flush();
    expect(saved(h)).toEqual(['from last week', 'bookmark', 'new one']);
  });
});

describe('a lecture with its own start', () => {
  const press = (h: Harness, act: string) => (q(h, `[data-act="${act}"]`) as HTMLButtonElement).click();

  it('"Lecture starts here" is saved after the Undo window, and Undo leaves nothing', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState());
    h.st.currentTime = 700;
    h.ctl.tick();
    press(h, 'edge');
    clickText(h, '.banner', 'Undo');
    vi.advanceTimersByTime(20_000);
    expect(h.view.edges).toBeUndefined();
    press(h, 'edge');
    expect(q(h, '.banner')!.textContent).toContain('This lecture starts at 11:40');
    expect(h.view.edges).toBeUndefined();
    vi.advanceTimersByTime(9000);
    expect(h.view.edges).toMatchObject({ startSec: 700 });
  });

  it('a fresh start later jumps to the marked place, whatever the module intro is', () => {
    const h = setup(linkedState(), { edges: { startSec: 700, at: 1 } });
    const s = linkedState((x) => (x.prefs!.tracking.introMode = 'auto'));
    h.ctl.destroy();
    const again = setup(s, { edges: { startSec: 700, at: 1 } });
    again.ctl.tick();
    expect(again.st.currentTime).toBe(700);
  });
});

describe('the last minutes: nothing moves by itself', () => {
  /** What everyone has unless they change it. */
  const plain = (over: (s: AppState) => void = () => {}) =>
    linkedState((s) => {
      Object.assign(s.prefs!.tracking, { finalWindowMin: 0, autoAdvance: false });
      over(s);
    });
  const watchTo = (h: Harness, sec: number) => {
    h.st.paused = false;
    h.st.currentTime = sec;
    h.view.coveredSec = sec;
    h.view.intervals = [[0, sec]];
    h.view.positionSec = sec;
    h.ctl.tick();
  };
  const nextOut = (h: Harness) => q(h, '.out [data-act="next-lecture"]') as HTMLButtonElement;
  beforeEach(() => vi.useFakeTimers());

  it('data saved by an older version has both off as soon as it is read', () => {
    const old = sampleState('2026-12-18');
    old.prefs = { ...DEFAULT_PREFS, tracking: { ...DEFAULT_PREFS.tracking, finalWindowMin: 5, autoAdvance: true } };
    const read = migrateState(old);
    expect(read.prefs!.tracking).toMatchObject({ finalWindowMin: 0, autoAdvance: false });
    read.prefs!.tracking.finalWindowMin = 3; // chosen since: kept
    expect(migrateState(read).prefs!.tracking.finalWindowMin).toBe(3);
  });

  it('Next lecture comes out of the dot with five minutes left and waits, while the lecture plays to its end unticked', async () => {
    const h = setup(plain());
    watchTo(h, 3290);
    expect(line(h)).toBeNull();
    watchTo(h, 3301);
    expect(line(h)).toBe('out');
    expect(nextOut(h).title).toMatch(/^Next lecture: /);
    expect(q(h, '.rest')!.getAttribute('aria-expanded')).toBe('false');
    for (let sec = 3310; sec < 3595; sec += 10) {
      watchTo(h, sec);
      await vi.advanceTimersByTimeAsync(5000);
      expect(line(h)).toBe('out');
    }
    expect(h.events).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
    // Over: ticked, and it asks what is next without a countdown of any kind.
    watchTo(h, 3598);
    h.st.currentTime = 3600;
    h.st.ended = true;
    h.st.paused = true;
    h.ctl.tick();
    expect(h.events.map((e) => [e.type, e.source])).toEqual([['complete', 'coverage']]);
    expect(line(h)).toBe('card');
    expect(q(h, '[data-countdown]')).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.send).not.toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('pressing it goes on, and says this one is finished if enough of it was watched', () => {
    const h = setup(plain());
    watchTo(h, 3400);
    nextOut(h).click();
    expect(h.events.map((e) => [e.type, e.source])).toEqual([['complete', 'overlay']]);
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', at: expect.any(Number), lessonId: LESSON });
    h.ctl.destroy();

    const jumped = setup(plain());
    jumped.st.currentTime = 3400;
    jumped.ctl.tick();
    nextOut(jumped).click();
    expect(jumped.events).toEqual([]);
    expect(jumped.send).toHaveBeenCalled();
    jumped.ctl.destroy();
  });

  it('earlier on, going to the next lecture says nothing about this one', () => {
    const h = setup(plain());
    watchTo(h, 2400);
    q(h, '.more [data-act="next-lecture"]')!.click();
    expect(h.events).toEqual([]);
    expect(h.send).toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('does not move from under the pointer; the dot opens the other buttons with it still there', () => {
    const h = setup(plain());
    watchTo(h, 3400);
    h.shadow.host.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(1000);
    expect(line(h)).toBe('out');
    q(h, '.rest')!.dispatchEvent(new Event('pointerenter')); // brushed on the way to it
    vi.advanceTimersByTime(60);
    q(h, '.rest')!.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(1000);
    expect(line(h)).toBe('out');
    q(h, '.rest')!.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(1000);
    expect(line(h)).toBe('menu');
    expect(q(h, '.menu')!.lastElementChild!.getAttribute('data-act')).toBe('next-lecture');
    h.shadow.host.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(1000);
    expect(line(h)).toBe('out');
    (q(h, '.out .x') as HTMLButtonElement).click();
    expect(line(h)).toBeNull();
    watchTo(h, 3410);
    expect(line(h)).toBeNull(); // hidden for good on this page
    watchTo(h, 100);
    expect(q(h, '.more [data-act="next-lecture"]')).not.toBeNull(); // back where it was
    h.ctl.destroy();
  });

  it('leaving with most of it watched ticks it; leaving halfway, or after an untick, does not', () => {
    const most = setup(plain());
    watchTo(most, 3400);
    most.ctl.keepDraft();
    expect(most.events.map((e) => e.source)).toEqual(['coverage']);
    most.ctl.destroy();
    expect(most.events).toHaveLength(1);

    const half = setup(plain());
    watchTo(half, 1800);
    half.ctl.destroy();
    expect(half.events).toEqual([]);

    const undone = setup(plain());
    undone.events.push({ id: 'old', type: 'uncomplete', source: 'overlay', at: new Date().toISOString() });
    watchTo(undone, 3400);
    undone.ctl.destroy();
    expect(undone.events).toHaveLength(1);
  });

  it('shows nothing without a lecture to go on to', () => {
    const h = setup(plain((s) => (s.lectures = s.lectures.filter((l) => l.echoLessonId === LESSON || l.moduleId !== s.modules[0].id))));
    watchTo(h, 3400);
    expect(line(h)).toBeNull();
    h.ctl.destroy();
  });

  it('with the countdown switched on, it waits for the real end', async () => {
    const h = setup(plain((s) => Object.assign(s.prefs!.tracking, { autoAdvance: true, autoAdvanceDelaySec: 3 })));
    watchTo(h, 3400);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.send).not.toHaveBeenCalled();
    watchTo(h, 3597);
    expect(q(h, '[data-countdown]')!.textContent).toBe('Next lecture in 3 s');
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ action: 'next-lecture' }));
    h.ctl.destroy();
  });
});
