/**
 * Catch-up on an Echo360 lesson page: a small dot with a face in the corner (face.ts), inside a
 * Shadow DOM. It only renders what the controller gives it and reports clicks; it owns no tracking state.
 * All text goes through textContent (titles come from storage), never innerHTML.
 *
 * It must not get in the way of a lecture. Pointing at the dot, pressing it, tabbing to it or Alt+Shift+H opens one
 * line of buttons along the top; playing and pausing never do. Everything else (a note, tags, what to do next)
 * happens inside that same line. It speaks first only when it moved the video for you or the lecture is over; for the
 * last minutes Next lecture stands next to the dot, and waits to be pressed.
 */
import type { NavAction } from '@core';
import { BOOKMARK_TAGS, type CapturePatch } from './captures';
import { Face, eyeDigits, restLook, type Mood } from './face';
import { fmtClock, type VideoLeft } from './format';
import { SHORTCUTS, isTypingTarget } from './keys';
import type { pictureRect } from './picture';
import { useAppFont } from '../../lib/font';
import { OVERLAY_CSS } from './styles';

export interface PanelVM {
  title: string;
  /** The app's look, so the two match. */
  look?: string;
  /** That look in its dark colours. */
  dark?: boolean;
  color: string;
  /** The recording at this speed; null while its length is unknown or once it is over. */
  left: VideoLeft | null;
  ended: boolean;
  /** Write the minutes left on the dot. */
  minutes?: boolean;
  playing: boolean;
  /** Study-finish estimate including notes overhead and learned pace. */
  studyEta: string | null;
  /** Content watched, 0 to 1; missing until the length is known. */
  watched?: number;
  /** "18m active". */
  active: string;
  done: boolean;
  /** In the final minutes and not marked yet: Mark complete moves to the front. */
  nearEnd?: boolean;
  /** The last minutes, with a lecture to go on to: Next lecture stands next to the dot until it is pressed. */
  offerNext?: boolean;
  /** Which of "Starts here" / "Ends here" fits where playback is. */
  edge?: 'start' | 'end';
  /** This lecture has its own start or end. */
  ownTimes?: boolean;
  /** How it was completed; only when done. */
  completionText?: string;
  previousLectureTitle?: string;
  nextLectureTitle?: string;
  nextTaskTitle?: string;
}

export type CaptureKind = 'bookmark' | 'note' | 'confusion';

export interface PanelHandlers {
  toggleComplete(): void;
  /** Saves at once and returns the capture's id, so a tag, a reason or an undo can follow. */
  capture(kind: CaptureKind, sec: number, text?: string): string;
  amend(id: string, patch: CapturePatch): void;
  nav(action: NavAction): void;
  /** Current recording position, read when a capture starts. */
  currentSec(): number;
  /** "Ask ChatGPT about this frame" (ask.ts). The button is shown only when this is set. */
  ask?(): void;
  edge?(which: 'start' | 'end' | 'usual'): void;
  /** "Transcript" under More: offers to view or copy it. */
  transcript?(): void;
}

export interface LineAction {
  label: string;
  /** Shown when pointing at it. */
  title?: string;
  primary?: boolean;
  run: () => void;
}

export interface BannerSpec {
  id: string;
  text: string;
  actions?: LineAction[];
  /** Auto-hide after this long. */
  timeoutMs?: number;
  /** Wait inside the line until it is opened, instead of opening it over the lecture. */
  quiet?: boolean;
  /** Only words: pointing at it brings the buttons. */
  hint?: boolean;
}

export interface TransitionSpec {
  heading: string;
  /** Shown when pointing at the heading. */
  detail?: string;
  /** `counts` puts the countdown in that button: "Next lecture in 9 s". */
  actions: (LineAction & { quiet?: boolean; counts?: boolean })[];
  /** Seconds until `onCountdownDone`; omitted = no countdown. */
  countdownSec?: number;
  onCountdownDone?: () => void;
  /** Goes away by itself (the video is still playing). */
  timeoutMs?: number;
}

/** What is being written in the line. All but the note are saved before this opens. */
export type FormKind = 'note' | 'bookmark' | 'label' | 'confusion';

interface OpenForm {
  kind: FormKind;
  sec: number;
  /** The capture already saved. */
  id?: string;
  /** Save what was typed, if anything. */
  keep: () => void;
}

/** Where the dot was dragged to: from its nearer side, and from the top. */
interface Spot {
  side: 'left' | 'right';
  x: number;
  y: number;
}

const SPOT_KEY = 'lc-overlay-dot';
const MET_KEY = 'lc-overlay-met';
/** Position and folding of the card this replaced. */
const OLD_KEYS = ['lc-overlay-pos', 'lc-overlay-min', 'lc-overlay-fold'];
export const DOT_PX = 60;
const EDGE = 4;
/** Passing over the dot on the way to something else does not open it. */
export const HOVER_MS = 120;
export const LEAVE_MS = 700;
/** A saved bookmark or flag offers its tags or reason for this long. */
export const OFFER_MS = 5000;
const MOOD_MS = 4000;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  children: (Node | string | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

function readJSON<T>(key: string): T | undefined {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJSON(key: string, v: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage blocked: position just isn't remembered */
  }
}

const ICONS: Record<string, string> = {
  confusion: 'M8.5 9a3.6 3.6 0 1 1 5 3.3c-1 .5-1.5 1.2-1.5 2.4M12 18.7v.1',
  note: 'M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z',
  bookmark: 'M7 4h10v16l-5-4-5 4z',
  ask: 'M4 5h16v11h-8l-4.5 4v-4H4z',
  close: 'M6 6l12 12M18 6L6 18',
};

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export class OverlayPanel {
  readonly host: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly wrap: HTMLDivElement;
  private readonly face = new Face();
  private readonly els: {
    rest: HTMLButtonElement;
    line: HTMLDivElement;
    menu: HTMLDivElement;
    out: HTMLDivElement;
    nextOut: HTMLButtonElement;
    more: HTMLDivElement;
    form: HTMLDivElement;
    banner: HTMLDivElement;
    card: HTMLDivElement;
    keys: HTMLDivElement;
    eta: HTMLSpanElement;
    watched: HTMLSpanElement;
    complete: HTMLButtonElement;
    edge: HTMLButtonElement;
    usual: HTMLButtonElement;
    previousLecture: HTMLButtonElement;
    nextLecture: HTMLButtonElement;
    nextTask: HTMLButtonElement;
    live: HTMLDivElement;
  };
  private open = false;
  private openedAt = 0;
  private moreOpen = false;
  private hoverTimer: Timer;
  private leaveTimer: Timer;
  private pointerIn = false;
  /** Just closed by hand: stay closed until the pointer has left. */
  private dismissed = false;
  private pressing = false;
  /** Next lecture was closed by hand: it waits among the other buttons. */
  private outClosed = false;
  private banner: BannerSpec | null = null;
  private bannerTimer: Timer;
  private transition = false;
  private cardTimer: Timer;
  private countdown: ReturnType<typeof setInterval> | undefined;
  private endCount: (() => void) | null = null;
  private form: OpenForm | null = null;
  private formTimer: Timer;
  private mood: Mood | null = null;
  private moodTimer: Timer;
  private hopTimer: Timer;
  private spot: Spot | null = null;
  private lastVm: PanelVM | null = null;
  private readonly onResize = () => {
    this.place();
    this.fit();
  };

  constructor(private readonly handlers: PanelHandlers) {
    this.host = document.createElement('div');
    this.host.setAttribute('data-lc-overlay', '');
    this.host.style.cssText = `all:initial;position:fixed;top:${EDGE}px;left:auto;right:${EDGE}px;z-index:2147483646;display:block;`;
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;

    const btn = (act: string, text: string, title: string, withIcon?: string) =>
      h('button', { class: withIcon ? 'b has-icon' : 'b', type: 'button', 'data-act': act, title, 'aria-label': text }, [withIcon ? icon(withIcon) : null, h('span', { text })]);

    const rest = h('button', { class: 'rest', type: 'button', 'data-act': 'rest', 'aria-expanded': 'false' }, [this.face.svg]);
    const eta = h('span', { class: 'say eta' });
    const complete = h('button', { class: 'b', type: 'button', 'data-act': 'complete' });
    const menu = h('div', { class: 'view menu' }, [
      eta,
      btn('confusion', 'Confused', 'Flag this moment as confusing (Alt+Shift+Q)', 'confusion'),
      btn('note', 'Note', 'Write a note (Alt+Shift+N)', 'note'),
      btn('bookmark', 'Bookmark', 'Bookmark this moment (Alt+Shift+K)', 'bookmark'),
      handlers.ask ? btn('ask', 'Ask', 'Ask ChatGPT about this frame (Alt+Shift+W)', 'ask') : null,
      btn('more', 'More', 'Mark complete, other lectures, Catch-up'),
    ]);
    const watched = h('span', { class: 'say watched' });
    const edge = btn('edge', 'Lecture starts here', '');
    const usual = btn('usual', 'Usual times', 'Go back to the usual intro and outro for this lecture');
    edge.hidden = usual.hidden = true;
    const previousLecture = btn('previous-lecture', 'Previous lecture', '');
    const nextLecture = btn('next-lecture', 'Next lecture', '');
    const nextTask = btn('next-task', 'Next task', '');
    const more = h('div', { class: 'view more' }, [
      watched,
      complete,
      edge,
      usual,
      previousLecture,
      nextLecture,
      nextTask,
      handlers.transcript ? btn('transcript', 'Transcript', 'View or copy the transcript of this lecture') : null,
      btn('back', 'Catch-up', 'Go to the Catch-up window (this lecture stays open)'),
      btn('keys', 'Keys', 'Keyboard shortcuts'),
      this.closeButton('Back to the other buttons', () => this.showMore(false)),
    ]);
    const form = h('div', { class: 'view form' });
    const banner = h('div', { class: 'view banner', role: 'status', 'aria-live': 'polite' });
    const card = h('div', { class: 'view card', role: 'status' });
    const nextOut = btn('next-lecture', 'Next lecture', '');
    nextOut.className = 'b primary';
    const hide = this.closeButton('Hide', () => {
      this.outClosed = true;
      this.paint();
    });
    const out = h('div', { class: 'view out' }, [hide, nextOut]);
    const line = h('div', { class: 'line' }, [menu, out, more, form, banner, card]);
    const keys = h('div', { class: 'keys', hidden: '' }, [
      h('div', { class: 'kh' }, ['Hold ', h('kbd', { text: 'Alt' }), h('kbd', { text: 'Shift' }), ' and press']),
      ...SHORTCUTS.map((s) => h('div', { class: 'k' }, [h('kbd', { text: s.key }), h('span', { text: s.label })])),
      h('div', { class: 'kf', text: 'Drag the dot to keep it somewhere else.' }),
    ]);
    const live = h('div', { class: 'live', role: 'status', 'aria-live': 'polite' });
    this.wrap = h('div', { class: 'wrap', role: 'region', 'aria-label': 'Catch-up lecture controls', 'data-side': 'right', 'data-look': 'dot' }, [rest, line, keys, live]);
    this.root.append(style, this.wrap);
    this.els = { rest, line, menu, out, nextOut, more, form, banner, card, keys, eta, watched, complete, edge, usual, previousLecture, nextLecture, nextTask, live };
    this.paint();

    this.wrap.addEventListener('click', (e) => this.onClick(e));
    // Typing in our fields must not reach Echo360's page-level shortcuts (space = play, arrows = seek).
    for (const type of ['keydown', 'keyup', 'keypress'] as const) {
      this.root.addEventListener(type, (e) => {
        if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') this.onEscape();
        if (isTypingTarget(e)) e.stopPropagation();
      });
    }
    this.enableDrag(rest);

    this.host.addEventListener('pointerenter', () => {
      this.pointerIn = true;
      clearTimeout(this.leaveTimer);
      // Next lecture is there to be pressed: it must not move away as the pointer reaches it.
      if (this.els.out.hidden) this.openSoon();
    });
    rest.addEventListener('pointerenter', () => {
      if (!this.els.out.hidden) this.openSoon();
    });
    rest.addEventListener('pointerleave', () => {
      if (!this.els.out.hidden) clearTimeout(this.hoverTimer); // only on the way to it
    });
    this.host.addEventListener('pointerleave', (e) => {
      this.pointerIn = false;
      this.dismissed = false;
      clearTimeout(this.hoverTimer);
      // A finger "leaves" the moment it lifts: give it time to press something.
      this.closeSoon((e as PointerEvent).pointerType === 'touch' ? LEAVE_MS * 8 : LEAVE_MS);
    });
    this.root.addEventListener('focusin', (e) => {
      if (!this.pressing && e.target === rest) this.setOpen(true);
    });
    this.root.addEventListener('focusout', () => this.closeSoon());
  }

  mount(container: Element = document.body ?? document.documentElement): void {
    useAppFont();
    if (this.host.parentNode !== container) container.appendChild(this.host);
    this.spot = readJSON<Spot>(SPOT_KEY) ?? null;
    if (this.spot && !(Number.isFinite(this.spot.x) && Number.isFinite(this.spot.y))) this.spot = null;
    try {
      for (const k of OLD_KEYS) window.localStorage.removeItem(k);
    } catch {
      /* storage blocked */
    }
    window.addEventListener('resize', this.onResize);
    this.place();
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    for (const t of [this.hoverTimer, this.leaveTimer, this.bannerTimer, this.cardTimer, this.formTimer, this.moodTimer, this.hopTimer]) clearTimeout(t);
    clearInterval(this.countdown);
    this.host.remove();
  }

  render(vm: PanelVM): void {
    const was = this.lastVm;
    this.lastVm = vm;
    if (vm.look !== was?.look) {
      useAppFont(vm.look);
      this.wrap.dataset.look = restLook(vm.look);
      this.fit();
    }
    this.wrap.toggleAttribute('data-dark', !!vm.dark);
    const e = this.els;
    const time = vm.left ? `${vm.left.num} ${vm.left.unit}, ${vm.left.short}` : vm.ended ? 'Finished' : 'Waiting for the video';
    if (setText(e.eta, time)) this.fit();
    e.eta.title = [vm.title, vm.studyEta].filter(Boolean).join('. ');
    e.rest.setAttribute('aria-label', `${vm.title}. ${time}. Catch-up buttons`);
    const pct = vm.watched === undefined ? undefined : Math.floor(vm.watched * 100);
    // "52% watched, about 30 min with notes": the two things the full card used to say.
    const study = !vm.done && pct !== undefined ? vm.studyEta?.split(', ')[0].replace(/^A/, ', a') : undefined;
    setText(e.watched, vm.completionText ?? (pct === undefined ? '' : `${pct}% watched${study ?? ''}`));
    e.watched.title = [vm.studyEta, vm.active].filter(Boolean).join('. ');
    if (e.complete.dataset.done !== String(vm.done)) {
      e.complete.dataset.done = String(vm.done);
      e.complete.replaceChildren(h('span', { text: vm.done ? 'Undo complete' : 'Mark complete' }));
      e.complete.title = vm.done ? 'This lecture is marked complete. Take it back (Alt+Shift+D)' : 'Mark this lecture complete (Alt+Shift+D)';
    }
    // It waits under More until the end is near: marking a lecture done halfway through is nearly always a slip.
    const front = !vm.done && !!(vm.nearEnd || vm.ended);
    e.complete.className = front ? 'b primary' : 'b';
    if (front !== (e.complete.parentElement === e.menu)) (front ? e.eta : e.watched).after(e.complete);
    e.edge.hidden = !vm.edge;
    e.usual.hidden = !vm.ownTimes;
    if (vm.edge && e.edge.dataset.edge !== vm.edge) {
      e.edge.dataset.edge = vm.edge;
      const start = vm.edge === 'start';
      e.edge.replaceChildren(h('span', { text: start ? 'Lecture starts here' : 'Lecture ends here' }));
      e.edge.setAttribute('aria-label', start ? 'Lecture starts here' : 'Lecture ends here');
      e.edge.title = start
        ? 'This lecture really starts here: begin here next time, and leave what is before out of the watched %'
        : 'This lecture really ends here: leave what is after out of the watched %';
    }
    link(e.previousLecture, 'Go back to', vm.previousLectureTitle);
    link(e.nextLecture, 'Next lecture', vm.nextLectureTitle);
    link(e.nextOut, 'Next lecture', vm.nextLectureTitle);
    // Next to the dot on either side, so it stays put when the other buttons open.
    if (!!vm.offerNext !== (e.nextLecture.parentElement === e.menu)) vm.offerNext ? e.menu.append(e.nextLecture) : e.previousLecture.after(e.nextLecture);
    e.nextLecture.className = vm.offerNext && !front ? 'b primary' : 'b';
    if (!!vm.offerNext !== !!was?.offerNext) this.paint();
    link(e.nextTask, 'Next planned task', vm.nextTaskTitle);
    if (was && vm.done && !was.done) this.feel('happy', { ms: 2 * MOOD_MS, hop: true });
    else if (was && !vm.ended && ((front && !was.nearEnd && !was.ended) || (vm.offerNext && !was.offerNext))) this.feel('nearly', { hop: true });
    else if (was?.done && !vm.done && this.mood === 'happy') this.mood = null;
    this.drawFace();
  }

  /* ---------------- the dot ---------------- */

  private drawFace(): void {
    const vm = this.lastVm;
    if (!vm) return;
    const sec = vm.left?.sec;
    const mood: Mood =
      this.form?.kind === 'note' ? 'note' : (this.mood ?? (vm.ended ? (vm.done ? 'happy' : 'nearly') : sec === undefined ? 'waiting' : sec < 60 ? 'nearly' : 'awake'));
    this.face.set({ look: restLook(vm.look), dark: vm.dark, color: vm.color, mood, digits: vm.minutes ? eyeDigits(sec) : undefined, paused: !vm.playing, watched: vm.done && vm.ended ? 1 : (vm.watched ?? 0) });
  }

  /** Make a face for a moment. */
  private feel(mood: Mood, opts: { ms?: number; hop?: boolean } = {}): void {
    clearTimeout(this.moodTimer);
    this.mood = mood;
    this.moodTimer = setTimeout(() => {
      this.mood = null;
      this.drawFace();
    }, opts.ms ?? MOOD_MS);
    if (opts.hop) {
      this.wrap.classList.add('hop');
      clearTimeout(this.hopTimer);
      this.hopTimer = setTimeout(() => this.wrap.classList.remove('hop'), 1100);
    }
    this.drawFace();
  }

  /* ---------------- opening the line ---------------- */

  get isOpen(): boolean {
    return this.open;
  }

  /** Alt+Shift+H: open the buttons with the keyboard on the first one, or close them. */
  toggle(): void {
    if (this.open || this.form || this.transition) this.closeAll();
    else {
      this.setOpen(true);
      this.els.menu.querySelector('button')?.focus({ preventScroll: true });
    }
  }

  private setOpen(v: boolean): void {
    clearTimeout(this.hoverTimer);
    if (v && !this.open) this.openedAt = Date.now();
    this.open = v;
    if (!v) this.moreOpen = false;
    else if (this.banner?.hint) this.hideBanner();
    this.paint();
  }

  private closeAll(): void {
    this.form?.keep();
    this.endForm();
    if (this.transition) this.hideTransition();
    if (this.banner && !this.banner.quiet) this.hideBanner();
    (this.root.activeElement as HTMLElement | null)?.blur();
    this.dismissed = this.pointerIn;
    this.setOpen(false);
  }

  private openSoon(): void {
    if (this.dismissed || this.open) return;
    clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => {
      if (this.pointerIn && !this.pressing) this.setOpen(true);
    }, HOVER_MS);
  }

  private closeSoon(ms = LEAVE_MS): void {
    clearTimeout(this.leaveTimer);
    if (!this.open) return;
    this.leaveTimer = setTimeout(() => {
      if (!this.pointerIn && !this.root.activeElement) this.setOpen(false);
    }, ms);
  }

  private showMore(v: boolean): void {
    this.moreOpen = v;
    this.els.keys.hidden = true;
    this.paint();
  }

  private onEscape(): void {
    if (this.form) this.endForm();
    else if (!this.els.keys.hidden) this.els.keys.hidden = true;
    else this.closeAll();
  }

  /** One thing at a time: what is being written, then what has to be said, then the buttons. */
  private paint(): void {
    const e = this.els;
    const loud = this.banner && !this.banner.quiet;
    const view = this.form ? e.form : loud ? e.banner : this.transition ? e.card : !this.open ? (this.lastVm?.offerNext && !this.outClosed ? e.out : null) : this.banner ? e.banner : this.moreOpen ? e.more : e.menu;
    for (const v of [e.menu, e.out, e.more, e.form, e.banner, e.card]) v.hidden = v !== view;
    e.line.hidden = !view;
    if (view !== e.more) e.keys.hidden = true;
    this.wrap.classList.toggle('open', !!view);
    e.rest.setAttribute('aria-expanded', String(!!view && view !== e.out));
    this.fit();
  }

  /** Narrow player: first the words next to the icons go, then the line wraps. */
  private fit(): void {
    const { line, rest } = this.els;
    if (!this.host.isConnected || line.hidden) return;
    line.classList.remove('tight', 'tighter');
    const dot = rest.getBoundingClientRect();
    const room = (this.wrap.dataset.side === 'right' ? dot.left : window.innerWidth - dot.right) - 2 * EDGE;
    line.style.maxWidth = '';
    for (const step of ['tight', 'tighter']) if (line.offsetWidth > room) line.classList.add(step);
    if (line.classList.contains('tighter')) line.style.maxWidth = `${Math.max(180, room)}px`;
  }

  private closeButton(label: string, run: () => void): HTMLButtonElement {
    const x = h('button', { class: 'b x', type: 'button', title: label, 'aria-label': label }, [icon('close')]);
    x.addEventListener('click', (ev) => {
      ev.stopPropagation();
      run();
    });
    return x;
  }

  private actionButton(a: LineAction, cls: string): HTMLButtonElement {
    const b = h('button', { class: cls, type: 'button', text: a.label, title: a.title });
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      a.run();
      this.blurAfterMouse(ev);
    });
    return b;
  }

  /* ---------------- something to say ---------------- */

  showBanner(spec: BannerSpec): void {
    const b = this.els.banner;
    clearTimeout(this.bannerTimer);
    this.banner = spec;
    b.setAttribute('data-banner', spec.id);
    b.replaceChildren(
      h('span', { class: 'say', text: spec.text }),
      ...(spec.actions ?? []).map((a) => this.actionButton(a, a.primary ? 'b primary' : 'b')),
      ...(spec.hint ? [] : [this.closeButton('Dismiss', () => this.hideBanner(spec.id))]),
    );
    if (spec.quiet) setText(this.els.live, spec.text);
    if (spec.timeoutMs) this.bannerTimer = setTimeout(() => this.hideBanner(spec.id), spec.timeoutMs);
    this.paint();
  }

  hideBanner(id?: string): void {
    if (!this.banner || (id !== undefined && this.banner.id !== id)) return;
    clearTimeout(this.bannerTimer);
    this.banner = null;
    this.els.banner.replaceChildren();
    this.els.banner.removeAttribute('data-banner');
    setText(this.els.live, '');
    this.paint();
  }

  /** Once ever: nobody guesses that a face has buttons in it. */
  hello(): void {
    if (this.banner || this.form || this.transition || this.open || readJSON(MET_KEY)) return;
    writeJSON(MET_KEY, true);
    this.showBanner({ id: 'hello', text: 'Point here to save a note or a bookmark', hint: true, timeoutMs: 9000 });
  }

  get currentBanner(): string | null {
    return this.banner?.id ?? null;
  }

  /* ---------------- the lecture is over ---------------- */

  showTransition(t: TransitionSpec): void {
    const card = this.els.card;
    this.stopCountdown();
    clearTimeout(this.cardTimer);
    if (this.banner && !this.banner.quiet) this.hideBanner(); // older news
    const heading = h('span', { class: 'say', text: t.heading, ...(t.detail ? { title: t.detail } : {}) });
    card.replaceChildren(heading);
    for (const a of t.actions) {
      const run = () => {
        this.stopCountdown();
        a.run();
      };
      const b = this.actionButton({ ...a, run }, a.primary ? 'b primary' : a.quiet ? 'b quiet' : 'b');
      card.append(b);
      if (!a.counts || !t.countdownSec || !t.onCountdownDone) continue;
      let left = Math.round(t.countdownSec);
      const done = t.onCountdownDone;
      const show = () => setText(b, `${a.label} in ${left} s`);
      b.setAttribute('data-countdown', '');
      show();
      this.endCount = () => {
        b.removeAttribute('data-countdown');
        setText(b, a.label);
      };
      this.countdown = setInterval(() => {
        if (card.hidden) return; // a note is being written, or something else is on show: never leave unseen
        left -= 1;
        if (left > 0) show();
        else {
          this.stopCountdown();
          done();
        }
      }, 1000);
    }
    card.append(this.closeButton('Stay here', () => this.closeAll()));
    this.transition = true;
    const fade = () => {
      if (this.pointerIn) this.cardTimer = setTimeout(fade, 1000);
      else this.hideTransition();
    };
    if (t.timeoutMs) this.cardTimer = setTimeout(fade, t.timeoutMs);
    this.paint();
  }

  hideTransition(): void {
    clearTimeout(this.cardTimer);
    this.stopCountdown();
    this.transition = false;
    this.els.card.replaceChildren();
    this.paint();
  }

  get transitionOpen(): boolean {
    return this.transition;
  }

  get countdownRunning(): boolean {
    return this.countdown !== undefined;
  }

  /** Stop the countdown; its button stays, without the seconds. */
  stopCountdown(): void {
    clearInterval(this.countdown);
    this.countdown = undefined;
    this.endCount?.();
    this.endCount = null;
  }

  /* ---------------- capturing ---------------- */

  /** A bookmark and a "confused" flag are saved first; the line then offers a tag or a reason, and an undo. */
  openForm(kind: FormKind, saved?: { id: string; sec: number }): void {
    this.form?.keep();
    this.endForm();
    if (this.transition) this.hideTransition();
    const sec = saved?.sec ?? this.handlers.currentSec();
    const id = saved?.id ?? (kind === 'note' ? undefined : this.handlers.capture(kind === 'confusion' ? 'confusion' : 'bookmark', sec));
    const at = fmtClock(sec);
    const say = (text: string) => h('span', { class: 'say', text });
    const undo = () =>
      this.actionButton(
        {
          label: 'Undo',
          run: () => {
            this.handlers.amend(id!, { removed: true });
            this.endForm();
          },
        },
        'b quiet',
      );
    const el = this.els.form;
    el.setAttribute('data-form', kind);

    if (kind === 'bookmark') {
      const tags = BOOKMARK_TAGS.map((t) => {
        const chip = this.actionButton(
          {
            label: t.label,
            run: () => {
              this.handlers.amend(id!, { tag: t.tag });
              tags.forEach((x) => x.setAttribute('aria-pressed', String(x === chip)));
              this.formTimer = this.rearm(1200);
            },
          },
          'b chip',
        );
        chip.setAttribute('aria-pressed', 'false');
        chip.setAttribute('data-tag', t.tag);
        return chip;
      });
      const label = this.actionButton({ label: 'Label', run: () => this.openForm('label', { id: id!, sec }) }, 'b quiet');
      el.replaceChildren(say(`Bookmarked at ${at}`), ...tags, label, undo());
      this.form = { kind, sec, id, keep: () => undefined };
      this.feel('wink');
    } else {
      const field = {
        note: { say: `Note at ${at}`, hint: 'Type it here', name: 'Note' },
        label: { say: `Bookmarked at ${at}`, hint: 'Label', name: 'Bookmark label' },
        confusion: { say: `Flagged as confusing at ${at}`, hint: 'What\'s unclear? (optional)', name: 'What is unclear' },
      }[kind];
      const ta = h('textarea', { rows: '1', placeholder: field.hint, 'aria-label': field.name, maxlength: kind === 'label' ? '200' : '4000', title: 'Enter saves, Shift+Enter starts a new line' });
      const keep = () => {
        const text = ta.value.trim();
        if (!text) return;
        if (id) this.handlers.amend(id, { text });
        else this.handlers.capture('note', sec, text);
      };
      const save = () => {
        if (kind === 'note' && !ta.value.trim()) {
          ta.focus();
          return;
        }
        keep();
        this.endForm();
      };
      ta.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
        ev.preventDefault();
        save();
      });
      el.replaceChildren(
        say(field.say),
        ta,
        this.actionButton({ label: 'Save', run: save }, 'b primary'),
        id ? undo() : this.actionButton({ label: 'Cancel', run: () => this.endForm() }, 'b quiet'),
      );
      this.form = { kind, sec, id, keep };
      if (kind === 'confusion') this.feel('confused');
    }
    this.formTimer = id ? this.rearm(OFFER_MS) : undefined;
    this.drawFace();
    this.paint();
    // A flag is already saved: keep the space bar on the video unless they choose to say why.
    if (kind === 'note' || kind === 'label') this.els.form.querySelector('textarea')?.focus({ preventScroll: true });
  }

  /** Close the offer after a while, but never while it is being used. */
  private rearm(ms: number): Timer {
    clearTimeout(this.formTimer);
    return setTimeout(() => {
      if (this.pointerIn || this.els.form.contains(this.root.activeElement)) this.formTimer = this.rearm(1000);
      else {
        this.form?.keep();
        this.endForm();
      }
    }, ms);
  }

  endForm(): void {
    clearTimeout(this.formTimer);
    if (!this.form) return;
    this.form = null;
    this.els.form.replaceChildren();
    this.els.form.removeAttribute('data-form');
    this.closeSoon();
    this.drawFace();
    this.paint();
  }

  /** Save whatever is half written and close the field: the page or the lecture is going away. */
  keepDraft(): void {
    this.form?.keep();
    this.endForm();
  }

  get openFormKind(): FormKind | null {
    return this.form?.kind ?? null;
  }

  /* ---------------- where it sits ---------------- */

  /**
   * Called on every tick with the picture on screen. Until it is dragged, the dot keeps level with the top of the
   * player. It fades while the video plays only if it is over the picture rather than the black beside it. It never
   * changes size: whether it is over the picture would then depend on its size, and it went back and forth for good.
   */
  settle(picture: ReturnType<typeof pictureRect>): void {
    if (this.pressing) return;
    if (!this.spot && picture) this.place(Math.min(Math.max(0, picture.playerTop), window.innerHeight / 2));
    const d = this.els.rest.getBoundingClientRect();
    const over = !!picture && d.width > 0 && d.left < picture.right - 6 && picture.left + 6 < d.right && d.top < picture.bottom && picture.top < d.bottom;
    this.wrap.classList.toggle('faint', over && !!this.lastVm?.playing);
  }

  private top = 0;

  private place(top = this.top): void {
    this.top = top;
    const s: Spot = this.spot ?? { side: 'right', x: EDGE, y: top + EDGE };
    const x = Math.min(Math.max(0, s.x), Math.max(0, window.innerWidth - DOT_PX - EDGE));
    const y = Math.min(Math.max(EDGE, s.y), Math.max(EDGE, window.innerHeight - DOT_PX - EDGE));
    const st = this.host.style;
    st.left = s.side === 'left' ? `${Math.round(x)}px` : 'auto';
    st.right = s.side === 'right' ? `${Math.round(x)}px` : 'auto';
    st.top = `${Math.round(y)}px`;
    this.wrap.dataset.side = s.side;
    this.wrap.classList.toggle('low', y > window.innerHeight / 2);
  }

  private enableDrag(handle: HTMLElement): void {
    let start: { px: number; py: number; x: number; y: number } | null = null;
    let moved = false;
    handle.addEventListener('pointerdown', (e) => {
      const r = handle.getBoundingClientRect();
      start = { px: e.clientX, py: e.clientY, x: r.left, y: r.top };
      moved = false;
      this.pressing = true;
      handle.setPointerCapture?.(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.px;
      const dy = e.clientY - start.py;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) this.setOpen(false);
      moved = true;
      const left = start.x + dx;
      const side = left + DOT_PX / 2 > window.innerWidth / 2 ? 'right' : 'left';
      this.spot = { side, x: side === 'left' ? left : window.innerWidth - left - DOT_PX, y: start.y + dy };
      this.place();
    });
    const end = () => {
      start = null;
      this.pressing = false;
      if (moved && this.spot) writeJSON(SPOT_KEY, this.spot);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    // The click that ends a drag is not a press.
    handle.addEventListener(
      'click',
      (e) => {
        if (moved) e.stopImmediatePropagation();
        moved = false;
      },
      true,
    );
  }

  /* ---------------- clicks ---------------- */

  private onClick(e: MouseEvent): void {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    switch (act) {
      case 'rest':
        // Pointing at it opened it a moment ago: that press meant "open", not "close".
        if (this.banner && !this.banner.quiet && !this.form) {
          this.hideBanner(); // it has said its bit: the buttons are what the press is for
          this.setOpen(true);
        } else if (this.form || this.transition || (this.open && Date.now() - this.openedAt > 400)) this.closeAll();
        else this.setOpen(true);
        break;
      case 'more':
        this.showMore(true);
        break;
      case 'keys':
        this.els.keys.hidden = !this.els.keys.hidden;
        break;
      case 'ask':
        this.setOpen(false);
        this.handlers.ask?.();
        break;
      case 'transcript':
        this.showMore(false);
        this.handlers.transcript?.();
        break;
      case 'complete':
        this.handlers.toggleComplete();
        break;
      case 'edge':
        this.handlers.edge?.(btn.dataset.edge as 'start' | 'end');
        break;
      case 'usual':
        this.handlers.edge?.('usual');
        break;
      case 'note':
      case 'bookmark':
      case 'confusion':
        this.openForm(act);
        if (act === 'note') return; // keep focus in the field
        break;
      case 'back':
      case 'previous-lecture':
      case 'next-lecture':
      case 'next-task':
        this.handlers.nav(act);
        break;
      default:
        return;
    }
    this.blurAfterMouse(e);
  }

  /** After a mouse click, give focus back to the page so Space still plays/pauses the video. */
  private blurAfterMouse(e: MouseEvent): void {
    if (e.detail > 0) (e.target as HTMLElement).closest('button')?.blur();
  }
}

type Timer = ReturnType<typeof setTimeout> | undefined;

function link(b: HTMLButtonElement, what: string, title: string | undefined): void {
  b.hidden = !title;
  b.title = title ? `${what}: ${title}` : '';
}

/** True when it changed. */
function setText(el: HTMLElement, text: string): boolean {
  if (el.textContent === text) return false;
  el.textContent = text;
  return true;
}
