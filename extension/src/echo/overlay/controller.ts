/**
 * Glue between the lesson page's tracker, Catch-up's state and the overlay panel.
 * lesson-content.ts creates one controller per tracked lesson (frame with the video) and calls
 * tick() once a second. The controller:
 *  - runs the completion rules on the MERGED record and hands new events to the tracker;
 *  - offers Mark complete in the final minutes, an Undo after an auto-tick, the resume note and what comes next;
 *  - writes bookmarks, notes and confusion flags to lc:captures;
 *  - routes Back / Previous lecture / Next lecture / Next task through the service worker (with fallbacks).
 * It never writes lc:state and never pauses (except when the student presses Ask, see ask.ts), seeks
 * (except the one-time resume, the fresh-start intro skip and the Skip intro button) or closes the video.
 * Intro / outro minutes come from trackingFor (per-module overrides); coverage is content coverage.
 */
import { STORE_EDITION } from '../../../../core/src/edition';
import { STORAGE_KEYS, type AppState, type CaptureEvent, type EchoWatchRecord, type Lecture, type WatchEvent } from '../../../../core/src/types';
import type { NavAction } from '../../../../core/src/messages';
import { lectureForLesson, previousLectureInModule } from '../../../../core/src/next';
import { effectiveCompletion } from '../../../../core/src/sync';
import { today as todayISO } from '../../../../core/src/dates';
import { CompletionRules, effectiveDuration, explicitlyUndone, type RuleInput } from '../completion-rules';
import { contentFraction, trackingFor } from '../../../../core/src/coverage';
import { hasPendingSeek } from '../seek';
import { decideIntroSkip, decideOutro, introButtonTarget, introSkipSec, inLastMinutes, skipSettings } from '../skip-rules';
import { RESUME_MIN_SEC, formatActive, lessonIdFromUrl, type TrackedWatchRecord } from '../watch-tracker';
import { amendCapture, appendCapture, makeCapture, type CapturePatch } from './captures';
import { offerTranscript } from './transcript';
import { buildContext, darkLook, type OverlayContext } from './context';
import { aheadBehindText, completionLabel, fmtClock, fmtMin, studyEtaText, videoLeft } from './format';
import { commandForKey, isTypingTarget } from './keys';
import { isEchoUrl, navFailureMessage, navigate, type NavDeps } from './nav';
import { stepBack, visit } from './trail';
import { pictureRect } from './picture';
import { OverlayPanel, type PanelVM, type TransitionSpec } from './panel';
import { AskController } from './ask';
import { IntroButton } from './intro-button';
import { lessonFromContext } from './ask-prompt';

/** Never resume within this much of the end. */
export const RESUME_TAIL_SEC = 30;

type Edges = NonNullable<EchoWatchRecord['edges']>;
/** A marked start or end is saved after this long, so Undo leaves nothing behind (no tick, no watched %). */
export const EDGE_UNDO_MS = 8000;

export interface ControllerDeps {
  lessonId: string;
  getVideo(): HTMLVideoElement | null;
  /** Merged watch record for this lesson (stored ∪ this page), or null before any data. */
  getView(): TrackedWatchRecord | null;
  /** Append a completion event to the tracker and flush it to storage now. */
  addEvent(ev: WatchEvent, opts?: { coverage?: boolean }): void;
  getState(): AppState | undefined;
  pageTitle(): string | undefined;
  newId(): string;
  send: NavDeps['send'];
  /** Navigate this tab (fallback for Next lecture when the service worker doesn't answer). */
  assign(url: string): void;
  /** True once lc:watch and lc:state have been read, so the resume decision sees the stored position. */
  storageReady?(): boolean;
  /** Save this lecture's own start / end. */
  setEdges?(edges: Edges): void;
  storedEdges?(): Edges | undefined;
  /**
   * lc:captures as last seen, so a note can be written while the page is closing (no time to read first).
   * Undefined when it was never read.
   */
  storedCaptures?(): { list: unknown } | undefined;
  /** Position saved by an EARLIER visit (storage only). The merged view can already hold this page's own position 0. */
  storedPositionSec?(): number | undefined;
}

/** Where to resume, or undefined. Pure. */
export function resumeTarget(storedSec: number | undefined, durationSec: number, currentSec: number): number | undefined {
  if (!(typeof storedSec === 'number' && Number.isFinite(storedSec))) return undefined;
  if (!(durationSec > 0) || currentSec >= RESUME_MIN_SEC) return undefined; // Echo360 already resumed
  if (storedSec < RESUME_MIN_SEC || storedSec >= durationSec - RESUME_TAIL_SEC) return undefined;
  return storedSec;
}

const NOSKIP_KEY = (lessonId: string) => `lc-noskip:${lessonId}`;
function introSuppressed(lessonId: string): boolean {
  try {
    return localStorage.getItem(NOSKIP_KEY(lessonId)) === '1';
  } catch {
    return false;
  }
}
function suppressIntro(lessonId: string): void {
  try {
    localStorage.setItem(NOSKIP_KEY(lessonId), '1');
  } catch {
    /* private mode: the skip just may repeat on reload */
  }
}

export class LessonOverlayController {
  /** The outro countdown to the next lecture is running (the video keeps playing, so it is not an 'ended' countdown). */
  private advancing = false;
  /** "Take a break" was pressed, or the student came back here with Previous lecture: nothing moves on by itself on this page. */
  private onBreak = false;
  /** In the final minutes and not marked yet. */
  private nearEnd = false;
  /** The lesson open in this tab before this one, and whether this one was opened by going back. */
  private readonly trail: { previous?: string; returned: boolean };
  private readonly panel: OverlayPanel;
  /** "Ask ChatGPT about this frame": its card, capture and handoff. */
  private readonly ask: AskController;
  private readonly rules: CompletionRules;
  /** Intro mode 'button': the Skip intro button and its per-page state. */
  private readonly introButton: IntroButton;
  private introPassed = false;
  private introDismissed = false;
  private ctx: OverlayContext;
  private resumeChecked = false;
  /** Where the lecture was when the player loaded its video again. */
  private putBack: { sec: number; durationSec: number } | undefined;
  private wasEnded = false;
  private capturesChain: Promise<void> = Promise.resolve();
  private boundVideo: HTMLVideoElement | null = null;
  private destroyed = false;
  private leaving = false;
  /** Changes to the captures still being written, in order. */
  private unsaved: ((stored: unknown) => CaptureEvent[])[] = [];
  private pendingEdges: { edges: Edges; timer: ReturnType<typeof setTimeout> } | null = null;
  private lastEventStep = 0;
  private readonly onVideoEvent = (e?: Event) => {
    const t = Date.now();
    // timeupdate fires ~4x/s: step the rules at most every 400 ms; seeks and duration changes always.
    if (e?.type !== 'timeupdate' || t - this.lastEventStep >= 400) {
      this.lastEventStep = t;
      this.runRules(t);
    }
    if (e?.type !== 'timeupdate') this.renderNow(t);
  };
  private readonly onKey = (e: KeyboardEvent) => this.handleKey(e);
  private readonly onFullscreen = () => this.placeForFullscreen();

  constructor(private readonly deps: ControllerDeps) {
    this.rules = new CompletionRules(deps.newId);
    this.ctx = buildContext(deps.getState(), deps.lessonId, todayISO(), deps.pageTitle());
    this.trail = visit(deps.lessonId);
    this.onBreak = this.trail.returned;
    this.panel = new OverlayPanel({
      toggleComplete: () => this.toggleComplete(),
      capture: (kind, sec, text) => this.capture(kind, sec, text),
      amend: (id, patch) => this.amend(id, patch),
      nav: (a) => (a === 'next-lecture' ? this.leaveForNext() : void this.nav(a)),
      currentSec: () => this.deps.getVideo()?.currentTime ?? 0,
      ask: () => this.ask.toggle(),
      edge: (which) => this.markEdge(which),
      transcript: STORE_EDITION ? undefined : () => offerTranscript(this.deps.lessonId, this.deps.send, () => this.ctx.prefs.transcripts?.times === true, (spec) => this.panel.showBanner(spec)),
    });
    this.ask = new AskController({
      getVideo: () => this.deps.getVideo(),
      lesson: () => lessonFromContext(this.ctx),
      send: (msg) => this.deps.send(msg),
      panelHost: () => this.panel.host,
    });
    this.introButton = new IntroButton({
      skip: () => this.skipIntroNow(),
      dismiss: () => {
        this.introDismissed = true;
        this.introButton.setVisible(false);
      },
    });
    this.placeForFullscreen();
    window.addEventListener('keydown', this.onKey, true);
    document.addEventListener('fullscreenchange', this.onFullscreen);
  }

  get context(): OverlayContext {
    return this.ctx;
  }

  /** lc:state changed: recompute module, lecture, estimates and next items. */
  refreshContext(): void {
    this.ctx = buildContext(this.deps.getState(), this.deps.lessonId, todayISO(), this.deps.pageTitle());
    this.renderNow();
  }

  /** The player loaded its video again by itself (the connection dropped, say) and starts at 0: go back to where it was. */
  startedAgain(sec: number, durationSec: number): void {
    if (this.resumeChecked) this.putBack = { sec, durationSec };
  }

  /** Catch-up was restarted under this page. The lecture goes on being counted (kept.ts); notes need a fresh page. */
  cutOff(): void {
    this.panel.showBanner({
      id: 'restarted',
      quiet: true,
      text: 'Catch-up was updated. What you watch is still counted. Reload this page to save notes',
      actions: [{ label: 'Reload', run: () => location.reload() }],
    });
  }

  /** The page is closing or the lecture is swapped: a note being typed is saved, and a lecture watched is ticked. */
  keepDraft(): void {
    this.leaving = true;
    const now = this.ruleInput(Date.now());
    const event = now && !now.autoTickBlocked && !now.done && this.rules.leave(now);
    if (event) this.deps.addEvent(event, { coverage: true });
    this.panel.keepDraft();
    this.commitEdges();
    this.leaving = false;
  }

  destroy(): void {
    this.keepDraft();
    this.destroyed = true;
    this.bindVideo(null);
    window.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('fullscreenchange', this.onFullscreen);
    this.ask.destroy();
    this.introButton.destroy();
    this.panel.destroy();
  }

  /** Where Previous lecture goes: the one open here before this, else the one before it in the module. */
  private previousLecture(): Lecture | undefined {
    const state = this.deps.getState();
    if (!state) return undefined;
    const from = this.trail.previous ? lectureForLesson(state, this.trail.previous) : undefined;
    if (from?.url && from.id !== this.ctx.lecture?.id) return from;
    return this.ctx.lecture ? previousLectureInModule(state, this.ctx.lecture.id) : undefined;
  }

  /** One step per second from lesson-content's main loop. */
  tick(now: number = Date.now()): void {
    if (this.destroyed) return;
    if (!this.panel.host.isConnected) this.placeForFullscreen(); // the SPA replaced <body>
    this.bindVideo(this.deps.getVideo());
    this.ask.tick();
    this.runRules(now);
    this.renderNow(now);
  }

  /** Usable duration right now (see effectiveDuration); never cached, so a late durationchange counts. */
  private durationNow(video: HTMLVideoElement, view: TrackedWatchRecord | null): number | undefined {
    let seekableEnd: number | undefined;
    try {
      const sk = video.seekable;
      if (sk && sk.length > 0) seekableEnd = sk.end(sk.length - 1);
    } catch {
      /* not seekable yet */
    }
    return effectiveDuration(video.duration, seekableEnd, view?.durationSec);
  }

  /**
   * Completion rules + resume + ended handling. Called every second AND on seeked / timeupdate /
   * durationchange / loadedmetadata, so seeking straight into the final window (or a duration that
   * arrives late) is noticed at once instead of up to a second later, at any playback rate.
   */
  private runRules(now: number): void {
    const video = this.deps.getVideo();
    if (!video) return;
    const view = this.deps.getView();
    const duration = this.durationNow(video, view);
    if (duration === undefined) return;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      this.maybeResume(video, duration, view);
      this.maybePutBack(video);
    }
    if (this.resumeChecked) this.panel.hello();
    const status = effectiveCompletion(this.ctx.lecture, view ?? undefined);
    const tracking = this.tracking(duration);
    this.updateIntroButton(video, duration, tracking);
    const actions = this.rules.step(this.ruleInput(now)!);
    let done = status.done;
    for (const a of actions) {
      if (a.kind === 'emit') {
        this.deps.addEvent(a.event, { coverage: a.event.source === 'coverage' });
        if (a.event.type === 'complete') done = true;
        if (a.event.source === 'coverage' && !status.done) {
          // The dot looks pleased; the words and the Undo wait in its line, so nothing opens over the lecture.
          this.panel.showBanner({
            id: 'auto',
            quiet: true,
            text: 'Marked complete, you have watched most of it',
            actions: [{ label: 'Undo', run: () => this.setComplete(false, false) }],
            timeoutMs: 60_000,
          });
        }
      } else if (a.kind === 'auto-ticked' || a.kind === 'reached-end') {
        this.onAutoTicked();
      }
    }
    this.nearEnd = this.rules.promptWanted(done, tracking);

    const ended = video.ended;
    // A countdown to the next lecture that is still running when the recording ends keeps going.
    if (ended && !this.wasEnded && !(this.advancing && this.panel.countdownRunning)) this.showCard(true);
    // Never auto-return while the video is playing again (seeked back and pressed play).
    if (!this.panel.countdownRunning) this.advancing = false;
    if (!ended && !video.paused && this.panel.countdownRunning && !this.advancing) this.panel.stopCountdown();
    // Went back to a part of it: what to do next is no longer the question.
    if (!ended && this.wasEnded && this.panel.transitionOpen) this.panel.hideTransition();
    this.wasEnded = ended;
  }

  /** What the completion rules go by, or undefined while the length of the recording is unknown. */
  private ruleInput(now: number): RuleInput | undefined {
    const video = this.deps.getVideo();
    const view = this.deps.getView();
    const duration = video ? this.durationNow(video, view) : undefined;
    if (!video || duration === undefined) return undefined;
    const tracking = this.tracking(duration);
    const { done } = effectiveCompletion(this.ctx.lecture, view ?? undefined);
    return {
      now,
      positionSec: video.currentTime,
      durationSec: duration,
      coveredSec: view?.coveredSec ?? 0,
      stillOn: !video.ended,
      // Content coverage: the configured intro and outro are left out (core/src/coverage.ts).
      ...(view ? { coverageFraction: contentFraction({ ...view, edges: this.edges() }, tracking, this.ctx.module?.id, duration) } : {}),
      // An explicit undo of this lecture (here, earlier, or in the app) is never overridden by auto-tick.
      autoTickBlocked: explicitlyUndone(done, this.ctx.lecture, view),
      coverageCompleted: !!view?.completed,
      done,
      prefs: tracking,
    };
  }

  /** Next lecture is on show: the last minutes of this one. */
  private nextWanted(durationSec: number | undefined, video: HTMLVideoElement | null): boolean {
    return !!video && !video.ended && !this.advancing && !!this.ctx.next.lecture && inLastMinutes(video.currentTime, durationSec, this.edges()?.endSec);
  }

  /** Going on in the last minutes says this one is finished, if enough of it was watched. */
  private leaveForNext(): void {
    const now = this.ruleInput(Date.now());
    if (now && this.nextWanted(now.durationSec, this.deps.getVideo()) && !now.done && !now.autoTickBlocked && now.prefs.autoTickFinalWindow && this.rules.watchedEnough(now)) this.deps.addEvent(this.rules.markEvent(true, now.now));
    void this.nav('next-lecture');
  }

  /** Tracking prefs with this lecture's module overrides (intro / outro minutes) applied. */
  private tracking(durationSec?: number): OverlayContext['prefs']['tracking'] {
    const t = trackingFor(this.ctx.prefs.tracking, this.ctx.module?.id);
    const end = this.edges()?.endSec;
    // A marked end moves the final minutes with it.
    return end !== undefined && durationSec !== undefined && end < durationSec ? { ...t, finalWindowMin: (durationSec - end) / 60 } : t;
  }

  /** This lecture's own start / end, if it has one. */
  private edges(): Edges | undefined {
    const seen = this.deps.getView()?.edges;
    const stored = this.deps.storedEdges?.();
    return (stored?.at ?? -1) > (seen?.at ?? -1) ? stored : seen;
  }

  /** "Starts here" / "Ends here" at the current moment, or back to the usual lengths. */
  private markEdge(which: 'start' | 'end' | 'usual'): void {
    const video = this.deps.getVideo();
    if (!video) return;
    this.commitEdges();
    const sec = Math.round(video.currentTime);
    const edges: Edges = { at: Date.now() };
    if (which !== 'usual') {
      const { startSec, endSec } = this.edges() ?? {};
      if (startSec !== undefined) edges.startSec = startSec;
      if (endSec !== undefined) edges.endSec = endSec;
      edges[which === 'start' ? 'startSec' : 'endSec'] = sec;
    }
    this.pendingEdges = { edges, timer: setTimeout(() => this.commitEdges(), EDGE_UNDO_MS) };
    this.panel.showBanner({
      id: 'edge',
      text: which === 'usual' ? 'Back to the usual intro and outro' : `This lecture ${which === 'start' ? 'starts' : 'ends'} at ${fmtClock(sec)}`,
      actions: [
        {
          label: 'Undo',
          run: () => {
            clearTimeout(this.pendingEdges?.timer);
            this.pendingEdges = null;
            this.panel.hideBanner('edge');
          },
        },
      ],
      timeoutMs: EDGE_UNDO_MS,
    });
  }

  private commitEdges(): void {
    if (!this.pendingEdges) return;
    clearTimeout(this.pendingEdges.timer);
    const { edges } = this.pendingEdges;
    this.pendingEdges = null;
    this.deps.setEdges?.(edges);
  }

  /**
   * Intro mode 'button': show Skip intro inside the intro of a long recording, once the resume decision
   * is made (so it never flashes before a resume seek), until playback has been past the intro on this page.
   */
  private updateIntroButton(video: HTMLVideoElement, duration: number, tracking: OverlayContext['prefs']['tracking']): void {
    const own = this.edges()?.startSec;
    const skip = introSkipSec(duration, tracking, false, own);
    if (skip > 0 && Number.isFinite(video.currentTime) && video.currentTime >= skip) this.introPassed = true;
    const target = this.resumeChecked
      ? introButtonTarget({ durationSec: duration, positionSec: video.currentTime, prefs: tracking, passed: this.introPassed, dismissed: this.introDismissed, ownSec: own })
      : undefined;
    this.introButton.setVisible(target !== undefined);
  }

  /** The Skip intro button: jump every video past the intro (a user action, so no chip). */
  private skipIntroNow(): void {
    const video = this.deps.getVideo();
    this.introButton.setVisible(false);
    if (!video) return;
    const to = introSkipSec(this.durationNow(video, this.deps.getView()), this.tracking(), false, this.edges()?.startSec);
    this.introPassed = true;
    if (to > 0 && video.currentTime < to) this.seekAll(to);
  }

  /** Final-window auto-complete: say so with an Undo, then count down to the next lecture (or offer it). */
  private onAutoTicked(): void {
    const set = skipSettings(this.ctx.prefs.tracking);
    const next = this.ctx.next.lecture;
    const mode = decideOutro({ hasNextLecture: !!next, autoAdvance: set.autoAdvance && !this.onBreak });
    if (mode === 'countdown' && next) {
      this.panel.hideBanner('auto');
      this.advancing = true;
      this.showCard(false, { advanceSec: set.delaySec });
      return;
    }
    this.panel.showBanner({
      id: 'auto',
      quiet: true,
      text: 'Marked complete',
      actions: [
        ...(mode === 'button' ? [{ label: 'Next lecture', primary: true, run: () => void this.nav('next-lecture') }] : []),
        ...(this.ctx.next.sheet ? [{ label: 'Problem sheet', run: () => void this.nav('sheet') }] : []),
        { label: 'Undo', run: () => this.setComplete(false, false) },
      ],
      timeoutMs: 60_000,
    });
  }

  /* ---------------- rendering ---------------- */

  private renderNow(now: number = Date.now()): void {
    if (this.destroyed) return;
    const video = this.deps.getVideo();
    const view = this.deps.getView();
    const status = effectiveCompletion(this.ctx.lecture, view ?? undefined);
    const playback = {
      durationSec: video && Number.isFinite(video.duration) ? video.duration : undefined,
      positionSec: video?.currentTime ?? 0,
      speed: video?.playbackRate ?? 1,
      paused: !video || video.paused || video.ended,
    };
    // Content coverage (intro and outro left out), the same number the dashboard shows.
    const own = this.edges();
    const frac = view ? contentFraction({ ...view, edges: own }, this.tracking(), this.ctx.module?.id, playback.durationSec) : undefined;
    const previous = this.previousLecture();
    const vm: PanelVM = {
      title: this.ctx.title,
      look: this.ctx.prefs.appearance?.look,
      dark: darkLook(this.ctx.prefs.appearance),
      color: this.ctx.color,
      left: videoLeft(playback, now),
      ended: !!video?.ended,
      minutes: this.ctx.prefs.tracking.minutesOnDot === true,
      playing: !playback.paused,
      studyEta: this.ctx.linked ? studyEtaText(playback, this.ctx.studyFactor, now) : null,
      ...(frac !== undefined ? { watched: frac } : {}),
      active: `${formatActive(view?.activeSec ?? 0)} active`,
      done: status.done,
      nearEnd: this.nearEnd,
      offerNext: this.nextWanted(playback.durationSec, video),
      ...(this.deps.setEdges && playback.durationSec ? { edge: playback.positionSec < playback.durationSec / 2 ? ('start' as const) : ('end' as const) } : {}),
      ownTimes: own?.startSec !== undefined || own?.endSec !== undefined,
      ...(status.done ? { completionText: completionLabel(true, status.completion?.source, frac) } : {}),
      ...(previous ? { previousLectureTitle: previous.title } : {}),
      ...(this.ctx.next.lecture ? { nextLectureTitle: this.ctx.next.lecture.title } : {}),
      ...(this.ctx.next.task ? { nextTaskTitle: this.ctx.next.task.title } : {}),
    };
    this.panel.render(vm);
    this.panel.settle(pictureRect());
  }

  private bindVideo(v: HTMLVideoElement | null): void {
    if (v === this.boundVideo) return;
    const events = ['ratechange', 'seeked', 'play', 'pause', 'loadedmetadata', 'durationchange', 'timeupdate'] as const;
    for (const e of events) this.boundVideo?.removeEventListener(e, this.onVideoEvent);
    this.boundVideo = v;
    for (const e of events) v?.addEventListener(e, this.onVideoEvent);
  }

  private placeForFullscreen(): void {
    const fe = document.fullscreenElement;
    // A fullscreen <video> can't host children; then the panel simply isn't visible.
    const container = fe && fe.tagName !== 'VIDEO' ? fe : document.body ?? document.documentElement;
    this.panel.mount(container);
    this.ask.mount(container); // the Ask card follows the panel into an element in full screen
    this.introButton.mount(container);
  }

  /* ---------------- resume ---------------- */

  private maybeResume(video: HTMLVideoElement, duration: number, view: TrackedWatchRecord | null): void {
    if (this.resumeChecked) return;
    if (this.deps.storageReady && !this.deps.storageReady()) return; // decide once the stored position is known
    this.resumeChecked = true;
    if (hasPendingSeek(this.deps.lessonId)) return; // a requested jump to a moment wins over resume and intro skip
    // This page's own position is near 0 on a fresh visit: it must not hide the place the app remembers
    // (a restored backup has that place but no player record).
    const here = view?.positionSec;
    const stored = this.deps.storedPositionSec?.() ?? (here !== undefined && here >= RESUME_MIN_SEC ? here : (this.ctx.lecture?.positionSec ?? here));
    // Gone back to with Previous lecture: pick up where it was left, even in its last seconds.
    const place = this.trail.returned && stored !== undefined ? Math.min(stored, duration - RESUME_TAIL_SEC - 1) : stored;
    const target = resumeTarget(place, duration, video.currentTime);
    if (target === undefined) {
      this.maybeSkipIntro(video, duration, stored);
      return;
    }
    this.pickUp(target);
  }

  /** The same recording, loaded again: only ever back to where it was, never past an intro. */
  private maybePutBack(video: HTMLVideoElement): void {
    const was = this.putBack;
    if (!was) return;
    this.putBack = undefined;
    if (hasPendingSeek(this.deps.lessonId) || Math.abs(video.duration - was.durationSec) > 2) return;
    const target = resumeTarget(was.sec, video.duration, video.currentTime);
    if (target !== undefined) this.pickUp(target);
  }

  private pickUp(target: number): void {
    this.seekAll(target);
    this.panel.showBanner({
      id: 'resume',
      text: `Picked up at ${fmtClock(target)}`,
      actions: [
        {
          label: 'Start over',
          run: () => {
            for (const v of Array.from(document.querySelectorAll('video'))) {
              try {
                v.currentTime = 0;
              } catch {
                /* ignore */
              }
            }
            this.panel.hideBanner('resume');
          },
        },
      ],
      timeoutMs: 8000,
    });
  }

  /** Fresh start of a long recording: jump past the intro once, with a chip to undo it. */
  private maybeSkipIntro(video: HTMLVideoElement, duration: number, stored: number | undefined): void {
    const to = decideIntroSkip({
      durationSec: duration,
      positionSec: video.currentTime,
      ...(stored !== undefined ? { storedPositionSec: stored } : {}),
      suppressed: introSuppressed(this.deps.lessonId),
      ownSec: this.edges()?.startSec,
      prefs: this.tracking(),
    });
    if (to === undefined) return;
    this.seekAll(to);
    this.panel.showBanner({
      id: 'intro',
      text: 'Skipped intro',
      actions: [
        {
          label: 'Watch from start',
          run: () => {
            suppressIntro(this.deps.lessonId);
            this.seekAll(0);
            this.panel.hideBanner('intro');
          },
        },
      ],
      timeoutMs: 8000,
    });
  }

  private seekAll(sec: number): void {
    for (const v of Array.from(document.querySelectorAll('video'))) {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        try {
          v.currentTime = sec;
        } catch {
          /* not seekable yet */
        }
      }
    }
  }

  /* ---------------- completion ---------------- */

  private toggleComplete(): void {
    const status = effectiveCompletion(this.ctx.lecture, this.deps.getView() ?? undefined);
    this.setComplete(!status.done, !status.done);
  }

  /** Manual Mark complete / Undo from the overlay (source 'overlay'). */
  private setComplete(done: boolean, showCard: boolean): void {
    const status = effectiveCompletion(this.ctx.lecture, this.deps.getView() ?? undefined);
    if (status.done === done) return;
    this.deps.addEvent(this.rules.markEvent(done, Date.now()));
    this.nearEnd = false;
    this.panel.hideBanner('auto');
    if (done && showCard) this.showCard(false);
    if (!done) {
      if (this.panel.transitionOpen) this.panel.hideTransition();
      this.panel.showBanner({ id: 'undone', text: 'Marked not complete', timeoutMs: 3000 });
    }
    this.renderNow();
  }

  /**
   * What to do now, in the line. Opens by itself only because the lecture is over (or was just marked complete);
   * it moves on by itself only after 'ended', or when the student has asked for that.
   */
  private showCard(ended: boolean, opts: { advanceSec?: number } = {}): void {
    const view = this.deps.getView();
    const { done } = effectiveCompletion(this.ctx.lecture, view ?? undefined);
    const activeMin = (view?.activeSec ?? 0) / 60;
    const est = this.ctx.estimateMin;
    const { lecture: next, sheet, task } = this.ctx.next;
    const desk = this.ctx.prefs.desktop;
    const advancing = opts.advanceSec !== undefined && !this.onBreak;
    // With a lecture to go on to, nothing moves until one of the two is pressed.
    const returning = ended && desk.autoReturn && !next && !advancing && !this.onBreak;
    const back = () => void this.nav('back');
    const actions: TransitionSpec['actions'] = [];
    if (!done) actions.push({ label: 'Mark complete', primary: true, run: () => this.setComplete(true, true) });
    if (next) actions.push({ label: 'Next lecture', title: next.title, primary: done, counts: advancing, run: () => void this.nav('next-lecture') });
    if (sheet) actions.push({ label: 'Problem sheet', title: sheet.title, run: () => void this.nav('sheet') });
    if (!next && task && task.refId !== sheet?.id) actions.push({ label: 'Next task', primary: done, run: () => void this.nav('next-task') });
    if (returning || !actions.length) actions.push({ label: 'Back to Catch-up', primary: done && actions.every((a) => !a.primary), counts: returning, run: back });
    else if (!advancing) actions.push({ label: 'Catch-up', title: 'Go to the Catch-up window (this lecture stays open)', quiet: true, run: back });
    if (advancing) {
      actions.push({
        label: 'Take a break',
        run: () => {
          this.onBreak = true;
          this.advancing = false;
          this.showCard(ended); // the same choices, without a countdown
        },
      });
    }
    // Every completion, manual or automatic, can be taken back from here (stops any countdown).
    if (done) actions.push({ label: 'Undo', quiet: true, run: () => this.setComplete(false, false) });
    this.panel.showTransition({
      heading: `${this.onBreak && !this.trail.returned ? 'On a break' : done ? 'Lecture complete' : 'Recording finished'}, ${fmtMin(activeMin)}`,
      ...(est !== undefined ? { detail: [`Estimate ${fmtMin(est)}`, aheadBehindText(activeMin, est)].filter(Boolean).join('. ') } : {}),
      actions,
      ...(advancing
        ? { countdownSec: opts.advanceSec, onCountdownDone: () => void this.nav('next-lecture') }
        : returning
          ? { countdownSec: desk.autoReturnSec > 0 ? desk.autoReturnSec : 10, onCountdownDone: back }
          : ended
            ? {}
            : { timeoutMs: 10_000 }),
    });
  }

  /* ---------------- captures ---------------- */

  private capture(kind: CaptureEvent['kind'], sec: number, text?: string): string {
    const ev = makeCapture(this.deps.newId(), kind, this.deps.lessonId, sec, Date.now(), text);
    this.updateCaptures((stored) => appendCapture(stored, ev), kind === 'note' ? `Note saved at ${fmtClock(sec)}` : undefined);
    return ev.id;
  }

  /** A tag, a label or a reason for something already saved, or its undo. */
  private amend(id: string, patch: CapturePatch): void {
    const said = patch.removed ? 'Removed' : patch.text ? 'Saved' : undefined; // a tag shows as pressed
    this.updateCaptures((stored) => amendCapture(stored, id, this.deps.newId(), patch), said);
  }

  /** One write after another, so a quick second change never works on an old list. */
  private updateCaptures(change: (stored: unknown) => CaptureEvent[], said?: string): void {
    const key = STORAGE_KEYS.captures;
    const seen = this.leaving ? this.deps.storedCaptures?.() : undefined;
    if (seen) {
      // Write at once: a closing page doesn't live long enough to read the list first. Whatever was still on its
      // way goes in too, and is dropped from the queue so that it can't write an older list over this one.
      const list = [...this.unsaved, change].reduce<unknown>((stored, c) => c(stored), seen.list);
      this.unsaved = [];
      try {
        void chrome.storage.local.set({ [key]: list }).catch(() => undefined);
      } catch {
        /* context invalidated */
      }
      return;
    }
    this.unsaved.push(change);
    this.capturesChain = this.capturesChain
      .then(async () => {
        const got = await chrome.storage.local.get(key);
        if (!this.unsaved.includes(change)) return;
        await chrome.storage.local.set({ [key]: change(got[key]) });
        this.unsaved = this.unsaved.filter((c) => c !== change);
        if (said && !this.destroyed) this.panel.showBanner({ id: 'captured', text: said, timeoutMs: 2500 });
      })
      .catch(() => {
        this.panel.endForm();
        this.panel.showBanner({ id: 'captured', text: 'Could not save. Reload the page and try again.', timeoutMs: 6000 });
      });
  }

  /* ---------------- navigation ---------------- */

  private async nav(action: NavAction): Promise<void> {
    this.panel.stopCountdown();
    let detail: { reason?: string; noReply: boolean } = { noReply: false };
    const previous = action === 'previous-lecture' ? this.previousLecture() : undefined;
    const previousLessonId = previous?.echoLessonId ?? (previous?.url ? lessonIdFromUrl(previous.url) : undefined);
    // Before asking: the page may be gone by the time the answer comes.
    const undoStep = previousLessonId ? stepBack(previousLessonId) : undefined;
    const res = await navigate(
      action,
      {
        lessonId: this.deps.lessonId,
        ...(previousLessonId ? { previousLessonId } : {}),
        ...(previous?.url && isEchoUrl(previous.url) ? { previousLectureUrl: previous.url } : {}),
        ...(this.ctx.next.lecture?.url ? { nextLectureUrl: this.ctx.next.lecture.url } : {}),
        ...(this.ctx.next.task ? { nextTask: { kind: this.ctx.next.task.kind, ...(this.ctx.next.task.url ? { url: this.ctx.next.task.url } : {}) } } : {}),
      },
      { send: this.deps.send, assign: this.deps.assign, onDetail: (d) => (detail = d) },
    );
    if (res === 'failed') {
      undoStep?.();
      const specific = navFailureMessage(action, detail, !chrome.runtime?.id);
      this.panel.showBanner({
        id: 'nav',
        text:
          specific ??
          (action === 'back'
            ? 'Could not reach Catch-up. Open it from the toolbar icon.'
            : 'Could not open it from here. Use Back to Catch-up instead.'),
        timeoutMs: specific ? 6000 : 8000,
      });
    }
  }

  /* ---------------- keyboard ---------------- */

  private handleKey(e: KeyboardEvent): void {
    if (isTypingTarget(e)) return;
    const cmd = commandForKey(e);
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    switch (cmd) {
      case 'bookmark':
      case 'label':
      case 'note':
      case 'confusion':
        this.panel.openForm(cmd);
        break;
      case 'toggle-complete':
        this.toggleComplete();
        break;
      case 'buttons':
        this.panel.toggle();
        break;
      case 'ask':
        this.ask.toggle();
        break;
    }
  }
}
