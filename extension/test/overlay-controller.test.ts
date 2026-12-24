// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonOverlayController, type ControllerDeps } from '../src/echo/overlay/controller';
import type { TrackedWatchRecord } from '../src/echo/watch-tracker';
import { sampleState } from '../../core/src/sample';
import { migrateState } from '../../core/src/migrate';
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

function setup(state: AppState, viewOver: Partial<TrackedWatchRecord> = {}, lessonId = LESSON): Harness {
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
    addEvent: (ev, opts) => {
      events.push(ev);
      if (opts?.coverage) view.completed = true;
    },
    getState: () => state,
    pageTitle: () => 'Echo title',
    newId: () => `id${++n}`,
    send,
    assign: vi.fn(),
  };
  const ctl = new LessonOverlayController(deps);
  const host = document.querySelector('[data-lc-overlay]') as HTMLElement;
  return { ctl, view, events, send, store, shadow: host.shadowRoot!, v, st };
}

const q = (h: Harness, sel: string) => h.shadow.querySelector(sel) as HTMLElement | null;
const banner = (h: Harness) => q(h, '.banner:not([hidden])')?.getAttribute('data-banner') ?? null;
const clickText = (h: Harness, root: string, text: string) => {
  const b = Array.from(h.shadow.querySelectorAll<HTMLButtonElement>(`${root} button`)).find((x) => x.textContent === text);
  if (!b) throw new Error(`no button "${text}" in ${root}`);
  b.click();
};

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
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
    expect(banner(h)).toBe('prompt');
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
    expect(q(h, '[data-countdown]')!.textContent).toMatch(/^Next: .* in 3 s$/);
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
    expect(q(h, '[data-countdown]')?.textContent).toMatch(/^Next: /);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', lessonId: LESSON });
    h.ctl.destroy();
  });

  it('the recording ending does not replace the countdown to the next lecture', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(), { coveredSec: 2000, intervals: [[0, 2000]] });
    h.ctl.tick();
    h.st.currentTime = 3590;
    h.st.paused = false;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toMatch(/^Next: /);
    h.st.currentTime = 3600;
    h.st.ended = true;
    h.st.paused = true;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toMatch(/^Next: /);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.send.mock.calls.map((c) => c[0].action)).toEqual(['next-lecture']);
    h.ctl.destroy();
  });

  it('Cancel stops the countdown; seeking in again does not retrigger', async () => {
    vi.useFakeTimers();
    const h = setup(linkedState(autoOn({ autoAdvanceDelaySec: 3 })));
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.v.dispatchEvent(new Event('seeked'));
    clickText(h, '.count', 'Cancel');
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
    expect(card.textContent).toContain("Paused. Start the next lecture when you're ready.");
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
  it('renders the module title, the time left and a separately labelled study estimate', () => {
    const s = linkedState();
    const h = setup(s);
    h.st.paused = false;
    h.ctl.tick();
    const lec = s.lectures.find((l) => l.echoLessonId === LESSON)!;
    expect(q(h, '.title')!.textContent).toContain(lec.title);
    expect(q(h, '.eta')!.textContent).toMatch(/^30min leftat 2x, ends /);
    expect(q(h, '.study')!.textContent).toMatch(/with notes, done by /);
    // Rate change re-renders immediately (no wait for the next tick).
    h.st.playbackRate = 3;
    h.v.dispatchEvent(new Event('ratechange'));
    expect(q(h, '.eta')!.textContent).toMatch(/^20min leftat 3x/);
    h.ctl.destroy();
  });

  it('seeking into the final window shows the prompt; Mark complete emits an overlay event and the card (no countdown)', () => {
    const h = setup(linkedState());
    h.ctl.tick();
    expect(banner(h)).toBeNull();
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(banner(h)).toBe('prompt');
    clickText(h, '.banner', 'Mark complete');
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ type: 'complete', source: 'overlay' });
    expect(q(h, '.card:not([hidden])')).not.toBeNull();
    expect(q(h, '[data-countdown]')).toBeNull(); // auto-return only after 'ended'
    expect(q(h, '.card')!.textContent).toContain('Lecture complete');
    expect(q(h, '.card')!.textContent).toMatch(/Active 30 min · estimate/);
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
    expect(q(h, '[data-act="complete"]')!.textContent).toBe('Completed Undo');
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
    expect(banner(h)).toBe('prompt');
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
    expect(banner(h)).toBe('prompt');
    h.ctl.destroy();
  });

  it('the prompt survives another banner and comes back; closing it with x keeps it away', () => {
    const h = setup(linkedState());
    h.ctl.tick();
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(banner(h)).toBe('prompt');
    // Something else replaces the one banner slot (e.g. a bookmark confirmation) and times out.
    (h.ctl as unknown as { panel: { showBanner(s: unknown): void; hideBanner(id?: string): void } }).panel.showBanner({ id: 'captured', text: 'Bookmarked' });
    expect(banner(h)).toBe('captured');
    h.ctl.tick();
    expect(banner(h)).toBe('captured'); // never steals a banner the user is reading
    (h.ctl as unknown as { panel: { hideBanner(id?: string): void } }).panel.hideBanner('captured');
    h.ctl.tick();
    expect(banner(h)).toBe('prompt');
    (q(h, '.banner .icon') as HTMLButtonElement).click();
    h.ctl.tick();
    h.ctl.tick();
    expect(banner(h)).toBeNull();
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
    expect(banner(h)).toBe('prompt');
    h.ctl.destroy();
  });

  it('with an unknown live duration the stored recording length still defines the window', () => {
    const h = setup(linkedState(), { durationSec: 3600 });
    h.st.duration = Infinity;
    h.st.currentTime = 3400;
    h.ctl.tick();
    expect(banner(h)).toBe('prompt');
    h.ctl.destroy();
  });

  it('auto-tick needs the unique coverage, not just the position', () => {
    const prefs = (s: AppState) => Object.assign(s.prefs!.tracking, { autoTickFinalWindow: true, autoTickMinCoverage: 0.5, autoAdvance: false });
    const low = setup(linkedState(prefs), { coveredSec: 300 });
    low.ctl.tick();
    low.st.currentTime = 3400;
    low.ctl.tick();
    expect(low.events).toHaveLength(0);
    expect(banner(low)).toBe('prompt');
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
    expect(banner(h)).toBeNull();
    s.prefs!.tracking.finalWindowPrompt = true;
    h.ctl.refreshContext();
    h.ctl.tick();
    expect(banner(h)).toBe('prompt');
    h.ctl.destroy();
  });

  it('coverage completion is announced with an Undo (it used to be silent)', () => {
    const h = setup(linkedState(), { coveredSec: 3300 });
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
    h.ctl.tick();
    expect(h.events.map((e) => e.source)).toEqual(['coverage']);
    expect(h.view.completed).toBe(true);
    h.ctl.destroy();
  });

  it('resumes once at the stored position with a Start over chip', () => {
    const h = setup(linkedState(), { positionSec: 1390 });
    h.ctl.tick();
    expect(h.st.currentTime).toBe(1390);
    expect(banner(h)).toBe('resume');
    expect(q(h, '.banner')!.textContent).toContain('Resumed at 23:10');
    clickText(h, '.banner', 'Start over');
    expect(h.st.currentTime).toBe(0);
    h.ctl.tick();
    expect(h.st.currentTime).toBe(0); // only once
    h.ctl.destroy();
  });

  it("'ended' shows the card with a cancelable countdown that returns to Catch-up; playing again cancels it", async () => {
    vi.useFakeTimers();
    const h = setup(linkedState());
    h.ctl.tick();
    h.st.currentTime = 3600;
    h.st.ended = true;
    h.ctl.tick();
    expect(q(h, '[data-countdown]')!.textContent).toBe('Back to Catch-up in 10 s');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'back', lessonId: LESSON });
    h.ctl.destroy();

    document.body.innerHTML = '';
    const h2 = setup(linkedState());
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

  it('bookmark, note and confusion append CaptureEvents to lc:captures', async () => {
    const h = setup(linkedState());
    h.st.currentTime = 1390;
    h.ctl.tick();
    q(h, '[data-act="bookmark"]')!.click();
    q(h, '[data-act="note"]')!.click();
    const ta = q(h, '[data-form="note"] textarea') as HTMLTextAreaElement;
    ta.value = 'Heine-Borel';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    q(h, '[data-act="bookmark-tag"]')!.click();
    (q(h, '[data-tag="theorem"]') as HTMLButtonElement).click();
    clickText(h, '[data-form="bookmark-tag"]', 'Save');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const caps = h.store['lc:captures'] as { kind: string; sec: number; text?: string; tag?: string; lessonId: string }[];
    expect(caps.map((c) => [c.kind, c.sec, c.text, c.tag])).toEqual([
      ['bookmark', 1390, undefined, undefined],
      ['note', 1390, 'Heine-Borel', undefined],
      ['bookmark', 1390, undefined, 'theorem'],
    ]);
    expect(caps.every((c) => c.lessonId === LESSON)).toBe(true);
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
    (h.shadow.querySelector('.card .b.ghost') as HTMLButtonElement | null)?.click(); // "Stay here" closes the card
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
    expect(h.send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', lessonId: LESSON });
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
      const text = () => q(h, '.banner:not([hidden]) .bt')?.textContent ?? null;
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

  it('minimise keeps the time left visible and is remembered', () => {
    const h = setup(linkedState());
    h.st.paused = false;
    h.ctl.tick();
    q(h, '[data-act="min"]')!.click();
    expect(h.shadow.querySelector('.min')).not.toBeNull();
    expect(q(h, '.mini-eta')!.textContent).toMatch(/^30 min left, ends /);
    expect(localStorage.getItem('lc-overlay-min')).toBe('true');
    h.ctl.destroy();
  });
});

describe('folding away while the video plays', () => {
  const setupPlaying = () => {
    const h = setup(linkedState());
    h.st.paused = false;
    h.ctl.tick();
    return h;
  };
  const folded = (h: Harness) => h.shadow.querySelector('.folded') !== null;
  const host = (h: Harness) => h.shadow.host as HTMLElement;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('folds to the strip after a few seconds, opens under the pointer and on pause', () => {
    const h = setupPlaying();
    expect(folded(h)).toBe(false);
    vi.advanceTimersByTime(4100);
    expect(folded(h)).toBe(true);
    expect(q(h, '.mini-eta')!.textContent).toMatch(/^30 min left, ends /);
    host(h).dispatchEvent(new Event('pointerenter'));
    expect(folded(h)).toBe(false);
    vi.advanceTimersByTime(20_000); // the pointer is still on it
    expect(folded(h)).toBe(false);
    host(h).dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(1600);
    expect(folded(h)).toBe(true);
    h.st.paused = true;
    h.v.dispatchEvent(new Event('pause'));
    expect(folded(h)).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(folded(h)).toBe(false);
    expect(localStorage.getItem('lc-overlay-min')).toBeNull(); // not the - button: nothing is remembered
    h.ctl.destroy();
  });

  it('stays open while a note is being written, and when folding is turned off', () => {
    const h = setupPlaying();
    q(h, '[data-act="note"]')!.click();
    vi.advanceTimersByTime(20_000);
    expect(folded(h)).toBe(false);
    clickText(h, '.form', 'Cancel');
    vi.advanceTimersByTime(4100);
    expect(folded(h)).toBe(true);
    const box = q(h, '[data-fold]') as HTMLInputElement;
    host(h).dispatchEvent(new Event('pointerenter'));
    box.click();
    host(h).dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(20_000);
    expect(folded(h)).toBe(false);
    expect(localStorage.getItem('lc-overlay-fold')).toBe('false');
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
    expect(button(h).textContent).toBe('Previous');
    expect(button(h).title).toBe('Go back to: Lecture 1');
    button(h).click();
    await Promise.resolve();
    expect(h.send.mock.calls[0][0]).toEqual({ type: 'lc/nav', action: 'previous-lecture', lessonId: 'LESSON-3', toLessonId: 'LESSON-1' });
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
