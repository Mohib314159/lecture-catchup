/**
 * The study overlay on Echo360 lesson pages: a small, draggable, minimisable panel inside a Shadow
 * DOM. It only renders what the controller gives it and reports clicks; it owns no tracking state.
 * All text goes through textContent (titles come from storage), never innerHTML.
 */
import type { BookmarkTag, NavAction } from '@core';
import { BOOKMARK_TAGS } from './captures';
import { fmtClock } from './format';
import { SHORTCUTS, isTypingTarget } from './keys';
import { OVERLAY_CSS } from './styles';

export interface PanelVM {
  title: string;
  color: string;
  linked: boolean;
  /** Green recording ETA: "29 min left @ 2x · finishes at 0:33". */
  videoEta: string | null;
  /** Study-finish estimate including notes overhead and learned pace. */
  studyEta: string | null;
  studyFactor: number;
  /** "62% watched · 18m active". */
  meta: string;
  done: boolean;
  completionText: string;
  previousLectureTitle?: string;
  nextLectureTitle?: string;
  nextTaskTitle?: string;
}

export interface PanelHandlers {
  toggleComplete(): void;
  bookmark(sec: number, tag?: BookmarkTag, label?: string): void;
  note(sec: number, text: string): void;
  confusion(sec: number, text: string): void;
  nav(action: NavAction): void;
  /** Current recording position, read when a capture starts. */
  currentSec(): number;
  /** "Ask ChatGPT about this frame" (ask.ts). The button is shown only when this is set. */
  ask?(): void;
}

export interface BannerAction {
  label: string;
  primary?: boolean;
  run: () => void;
}

export interface BannerSpec {
  id: string;
  text: string;
  tone?: 'info' | 'good';
  actions?: BannerAction[];
  /** Auto-hide after this long. */
  timeoutMs?: number;
  /** Show a dismiss (×) button. Default true. */
  dismissible?: boolean;
  /** Called when the user closes it with the x button (not on timeout or replacement). */
  onDismiss?: () => void;
}

export interface TransitionSpec {
  heading: string;
  stat?: string;
  delta?: { text: string; tone: 'ahead' | 'behind' | 'even' };
  actions: (BannerAction & { quiet?: boolean })[];
  /** One quiet line under the buttons. */
  note?: string;
  /** Seconds until `onCountdownDone`; omitted = no countdown. */
  countdownSec?: number;
  countdownLabel?: string;
  onCountdownDone?: () => void;
}

type FormKind = 'note' | 'confusion' | 'bookmark-tag';

const POS_KEY = 'lc-overlay-pos';
const MIN_KEY = 'lc-overlay-min';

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

export class OverlayPanel {
  readonly host: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly wrap: HTMLDivElement;
  private readonly els: {
    dot: HTMLSpanElement;
    title: HTMLSpanElement;
    miniEta: HTMLSpanElement;
    minBtn: HTMLButtonElement;
    body: HTMLDivElement;
    videoEta: HTMLSpanElement;
    studyLine: HTMLDivElement;
    studyEta: HTMLSpanElement;
    meta: HTMLDivElement;
    complete: HTMLButtonElement;
    previousLecture: HTMLButtonElement;
    nextLecture: HTMLButtonElement;
    nextTask: HTMLButtonElement;
    formSlot: HTMLDivElement;
    keys: HTMLDivElement;
    card: HTMLDivElement;
    banner: HTMLDivElement;
  };
  private minimised: boolean;
  private bannerId: string | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | undefined;
  private countdown: ReturnType<typeof setInterval> | undefined;
  private countLine: HTMLElement | null = null;
  private form: FormKind | null = null;
  private lastVm: PanelVM | null = null;
  private readonly onResize = () => this.clamp();

  constructor(private readonly handlers: PanelHandlers) {
    this.host = document.createElement('div');
    this.host.setAttribute('data-lc-overlay', '');
    this.host.style.cssText = 'all:initial;position:fixed;top:72px;left:auto;right:16px;z-index:2147483646;display:block;';
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    this.root.append(style);

    const dot = h('span', { class: 'dot' });
    const title = h('span', { class: 'title' });
    const miniEta = h('span', { class: 'mini-eta' });
    const keysBtn = h('button', { class: 'icon', type: 'button', title: 'Keyboard shortcuts', 'aria-label': 'Keyboard shortcuts', text: '?' });
    const minBtn = h('button', { class: 'icon', type: 'button', 'data-act': 'min' });
    const askBtn = handlers.ask
      ? h('button', { class: 'icon ask', type: 'button', 'data-act': 'ask', title: 'Ask ChatGPT about this frame (Alt+Shift+W)', text: 'Ask' })
      : null;
    const hdr = h('div', { class: 'hdr' }, [dot, title, miniEta, askBtn, keysBtn, minBtn]);

    const videoEta = h('span', { class: 'eta' });
    const studyEta = h('span', { class: 'study' });
    const studyLine = h('div', { class: 'line', title: 'Rest of the video at this speed, plus your notes overhead and measured pace' }, [
      h('span', { class: 'lbl', text: 'Study' }),
      studyEta,
    ]);
    const meta = h('div', { class: 'meta' });
    const complete = h('button', { class: 'b', type: 'button', 'data-act': 'complete' });
    const bm = h('button', { class: 'b', type: 'button', 'data-act': 'bookmark', title: 'Bookmark this moment (Alt+Shift+K)', text: 'Bookmark' });
    const bmTag = h('button', { class: 'b', type: 'button', 'data-act': 'bookmark-tag', title: 'Bookmark with a tag (Alt+Shift+G)', 'aria-label': 'Bookmark with a tag', text: '▾' });
    const note = h('button', { class: 'b', type: 'button', 'data-act': 'note', title: 'Quick note (Alt+Shift+N)', text: 'Note' });
    const conf = h('button', { class: 'b', type: 'button', 'data-act': 'confusion', title: 'Flag as confusing (Alt+Shift+Q)', text: 'Confused' });
    const back = h('button', { class: 'b', type: 'button', 'data-act': 'back', title: 'Go to the Catch-up window (this lecture stays open)', text: '← Catch-up' });
    const previousLecture = h('button', { class: 'b', type: 'button', 'data-act': 'previous-lecture', text: '← Previous lecture' });
    const nextLecture = h('button', { class: 'b', type: 'button', 'data-act': 'next-lecture', text: 'Next lecture →' });
    const nextTask = h('button', { class: 'b', type: 'button', 'data-act': 'next-task', text: 'Next task →' });
    const formSlot = h('div');
    const keys = h('div', { class: 'keys', hidden: '' }, [
      ...SHORTCUTS.map((s) => h('div', {}, [h('kbd', { text: 'Alt' }), '+', h('kbd', { text: 'Shift' }), '+', h('kbd', { text: s.key }), ` ${s.label}`])),
    ]);
    const body = h('div', { class: 'body' }, [
      h('div', { class: 'line' }, [h('span', { class: 'lbl', text: 'Video' }), videoEta]),
      studyLine,
      meta,
      h('div', { class: 'row' }, [complete, h('span', { class: 'split' }, [bm, bmTag]), note, conf]),
      formSlot,
      keys,
      h('div', { class: 'row nav' }, [back, previousLecture, nextLecture, nextTask]),
    ]);
    const card = h('div', { class: 'card', hidden: '' });
    const banner = h('div', { class: 'banner', hidden: '', role: 'status', 'aria-live': 'polite' });
    const panel = h('div', { class: 'panel', role: 'region', 'aria-label': 'Catch-up lecture controls' }, [hdr, body, card, banner]);
    this.wrap = h('div', {}, [panel]);
    this.root.append(this.wrap);

    this.els = { dot, title, miniEta, minBtn, body, videoEta, studyLine, studyEta, meta, complete, previousLecture, nextLecture, nextTask, formSlot, keys, card, banner };
    this.minimised = readJSON<boolean>(MIN_KEY) === true;
    this.applyMinimised();

    panel.addEventListener('click', (e) => this.onClick(e));
    keysBtn.addEventListener('click', (e) => {
      keys.hidden = !keys.hidden;
      if (keys.hidden === false && this.minimised) this.setMinimised(false);
      this.blurAfterMouse(e);
    });
    // Typing in our fields must not reach Echo360's page-level shortcuts (space = play, arrows = seek).
    for (const type of ['keydown', 'keyup', 'keypress'] as const) {
      this.root.addEventListener(type, (e) => {
        if (isTypingTarget(e)) e.stopPropagation();
      });
    }
    this.enableDrag(hdr);
  }

  mount(container: Element = document.body ?? document.documentElement): void {
    if (this.host.parentNode !== container) container.appendChild(this.host);
    const pos = readJSON<{ x: number; y: number }>(POS_KEY);
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) this.place(pos.x, pos.y);
    window.addEventListener('resize', this.onResize);
    this.clamp();
  }

  get isMinimised(): boolean {
    return this.minimised;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this.countdown) clearInterval(this.countdown);
    this.host.remove();
  }

  render(vm: PanelVM): void {
    this.lastVm = vm;
    const e = this.els;
    e.dot.style.background = vm.color;
    setText(e.title, vm.title);
    e.title.title = vm.title;
    setText(e.videoEta, vm.videoEta ?? 'Waiting for the video…');
    setText(e.miniEta, vm.videoEta ?? vm.title);
    e.studyLine.hidden = !vm.studyEta;
    setText(e.studyEta, vm.studyEta ?? '');
    e.studyLine.title = `Rest of the video at this speed × ${vm.studyFactor.toFixed(2)} (notes overhead and your measured pace)`;
    setText(e.meta, `${vm.meta} · ${vm.completionText}`);
    setText(e.complete, vm.done ? 'Completed ✓ Undo' : 'Mark complete');
    e.complete.className = vm.done ? 'b done' : 'b primary';
    e.complete.title = vm.done ? 'Undo completion (Alt+Shift+D)' : 'Mark this lecture complete (Alt+Shift+D)';
    e.previousLecture.hidden = !vm.previousLectureTitle;
    e.previousLecture.title = vm.previousLectureTitle ? `Go back to: ${vm.previousLectureTitle}` : '';
    e.nextLecture.hidden = !vm.nextLectureTitle;
    e.nextLecture.title = vm.nextLectureTitle ? `Next lecture: ${vm.nextLectureTitle}` : '';
    e.nextTask.hidden = !vm.nextTaskTitle;
    e.nextTask.title = vm.nextTaskTitle ? `Next planned task: ${vm.nextTaskTitle}` : '';
  }

  /* ---------------- banners ---------------- */

  showBanner(spec: BannerSpec): void {
    const b = this.els.banner;
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerId = spec.id;
    b.replaceChildren();
    b.className = spec.tone === 'good' ? 'banner good' : 'banner';
    b.setAttribute('data-banner', spec.id);
    b.append(h('span', { class: 'bt', text: spec.text }));
    for (const a of spec.actions ?? []) {
      const btn = h('button', { class: a.primary ? 'b primary' : 'b', type: 'button', text: a.label });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        a.run();
      });
      b.append(btn);
    }
    if (spec.dismissible !== false) {
      const x = h('button', { class: 'icon', type: 'button', 'aria-label': 'Dismiss', text: '×' });
      x.addEventListener('click', (ev) => {
        ev.stopPropagation();
        spec.onDismiss?.();
        this.hideBanner(spec.id);
      });
      b.append(x);
      b.classList.add('can-close'); // the × keeps the corner however the buttons wrap
    }
    b.hidden = false;
    if (spec.timeoutMs) this.bannerTimer = setTimeout(() => this.hideBanner(spec.id), spec.timeoutMs);
  }

  hideBanner(id?: string): void {
    if (id !== undefined && this.bannerId !== id) return;
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerId = null;
    this.els.banner.hidden = true;
    this.els.banner.replaceChildren();
    this.els.banner.removeAttribute('data-banner');
  }

  get currentBanner(): string | null {
    return this.bannerId;
  }

  /* ---------------- completion card ---------------- */

  showTransition(t: TransitionSpec): void {
    const card = this.els.card;
    this.stopCountdown();
    card.replaceChildren();
    card.append(h('h3', { text: t.heading }));
    if (t.stat) card.append(h('div', { class: 'stat', text: t.stat }));
    if (t.delta) card.append(h('div', { class: t.delta.tone === 'even' ? 'stat' : t.delta.tone, text: t.delta.text }));
    const row = h('div', { class: 'row' });
    for (const a of t.actions) {
      const btn = h('button', { class: a.primary ? 'b primary' : a.quiet ? 'b ghost' : 'b', type: 'button', text: a.label });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.stopCountdown();
        a.run();
      });
      row.append(btn);
    }
    const stay = h('button', { class: 'b ghost', type: 'button', text: 'Stay here' });
    stay.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.hideTransition();
    });
    row.append(stay);
    card.append(row);
    if (t.note) card.append(h('div', { class: 'stat', role: 'status', text: t.note }));
    if (t.countdownSec && t.countdownSec > 0 && t.onCountdownDone) {
      let left = Math.round(t.countdownSec);
      const label = h('span', { 'data-countdown': '' });
      const cancel = h('button', { class: 'b ghost', type: 'button', text: 'Cancel' });
      const line = h('div', { class: 'count' }, [label, cancel]);
      const paint = () => setText(label, `${t.countdownLabel ?? 'Back to Catch-up'} in ${left} s`);
      paint();
      cancel.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.stopCountdown();
      });
      card.append(line);
      this.countLine = line;
      const done = t.onCountdownDone;
      this.countdown = setInterval(() => {
        left -= 1;
        if (left <= 0) {
          this.stopCountdown();
          done();
        } else paint();
      }, 1000);
    }
    card.hidden = false;
    this.els.body.hidden = true;
    if (this.minimised) this.setMinimised(false);
  }

  hideTransition(): void {
    this.stopCountdown();
    this.els.card.hidden = true;
    this.els.card.replaceChildren();
    this.els.body.hidden = false;
  }

  get transitionOpen(): boolean {
    return !this.els.card.hidden;
  }

  get countdownRunning(): boolean {
    return this.countdown !== undefined;
  }

  /** Stop (cancel) the auto-return countdown and remove its line. */
  stopCountdown(): void {
    if (this.countdown) clearInterval(this.countdown);
    this.countdown = undefined;
    this.countLine?.remove();
    this.countLine = null;
  }

  /* ---------------- capture forms ---------------- */

  openForm(kind: FormKind): void {
    if (this.minimised) this.setMinimised(false);
    if (this.transitionOpen) this.hideTransition();
    const sec = this.handlers.currentSec();
    this.form = kind;
    const slot = this.els.formSlot;
    slot.replaceChildren();
    const close = () => {
      this.form = null;
      slot.replaceChildren();
    };
    const head = h('div', { class: 'ft' });
    const save = h('button', { class: 'b primary', type: 'button', text: 'Save' });
    const cancel = h('button', { class: 'b ghost', type: 'button', text: 'Cancel' });
    const box = h('div', { class: 'form', 'data-form': kind });
    let submit: () => void;
    let focusEl: HTMLElement;

    if (kind === 'bookmark-tag') {
      setText(head, `Bookmark at ${fmtClock(sec)}`);
      let tag: BookmarkTag | undefined;
      const chips = h('div', { class: 'chips' });
      for (const t of BOOKMARK_TAGS) {
        const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', 'data-tag': t.tag, text: t.label });
        c.addEventListener('click', (ev) => {
          ev.stopPropagation();
          tag = tag === t.tag ? undefined : t.tag;
          chips.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.tag === tag)));
        });
        chips.append(c);
      }
      const label = h('input', { type: 'text', placeholder: 'Label (optional)', 'aria-label': 'Bookmark label', maxlength: '200' });
      submit = () => {
        this.handlers.bookmark(sec, tag, label.value);
        close();
      };
      label.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          submit();
        }
      });
      box.append(head, chips, label);
      focusEl = label;
    } else {
      setText(head, kind === 'note' ? `Note at ${fmtClock(sec)}` : `Confusing at ${fmtClock(sec)}`);
      const ta = h('textarea', {
        placeholder: kind === 'note' ? 'Quick note (Enter saves, Shift+Enter new line)' : "What's unclear? (optional)",
        'aria-label': kind === 'note' ? 'Note' : 'What is unclear',
        maxlength: '4000',
      });
      submit = () => {
        if (kind === 'note' && !ta.value.trim()) {
          ta.focus();
          return;
        }
        if (kind === 'note') this.handlers.note(sec, ta.value);
        else this.handlers.confusion(sec, ta.value);
        close();
      };
      ta.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          submit();
        }
      });
      box.append(head, ta);
      focusEl = ta;
    }
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      }
    });
    save.addEventListener('click', (ev) => {
      ev.stopPropagation();
      submit();
    });
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      close();
    });
    box.append(h('div', { class: 'row' }, [save, cancel]));
    slot.append(box);
    focusEl.focus({ preventScroll: true });
  }

  get openFormKind(): FormKind | null {
    return this.form;
  }

  /* ---------------- minimise / position ---------------- */

  toggleMinimised(): void {
    this.setMinimised(!this.minimised);
  }

  setMinimised(v: boolean): void {
    this.minimised = v;
    writeJSON(MIN_KEY, v);
    this.applyMinimised();
    this.clamp();
  }

  private applyMinimised(): void {
    this.wrap.className = this.minimised ? 'min' : '';
    setText(this.els.minBtn, this.minimised ? '+' : '–');
    this.els.minBtn.title = this.minimised ? 'Expand (Alt+Shift+H)' : 'Minimise (Alt+Shift+H)';
    this.els.minBtn.setAttribute('aria-label', this.minimised ? 'Expand' : 'Minimise');
    if (this.lastVm) this.render(this.lastVm);
  }

  private place(x: number, y: number): void {
    this.host.style.left = `${Math.round(x)}px`;
    this.host.style.top = `${Math.round(y)}px`;
    this.host.style.right = 'auto';
  }

  /** Keep the panel fully on screen (after a resize, minimise or restore). */
  private clamp(): void {
    if (!this.host.isConnected) return;
    const r = this.host.getBoundingClientRect();
    if (!r.width) return;
    const maxX = Math.max(0, window.innerWidth - r.width - 4);
    const maxY = Math.max(0, window.innerHeight - r.height - 4);
    const x = Math.min(Math.max(4, r.left), maxX);
    const y = Math.min(Math.max(4, r.top), maxY);
    if (Math.abs(x - r.left) > 0.5 || Math.abs(y - r.top) > 0.5) this.place(x, y);
  }

  private enableDrag(handle: HTMLElement): void {
    let start: { px: number; py: number; x: number; y: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const r = this.host.getBoundingClientRect();
      start = { px: e.clientX, py: e.clientY, x: r.left, y: r.top };
      handle.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start) return;
      this.place(start.x + e.clientX - start.px, start.y + e.clientY - start.py);
    });
    const end = () => {
      if (!start) return;
      start = null;
      this.clamp();
      const r = this.host.getBoundingClientRect();
      writeJSON(POS_KEY, { x: r.left, y: r.top });
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /* ---------------- clicks ---------------- */

  private onClick(e: MouseEvent): void {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    switch (act) {
      case 'min':
        this.toggleMinimised();
        break;
      case 'ask':
        this.handlers.ask?.();
        break;
      case 'complete':
        this.handlers.toggleComplete();
        break;
      case 'bookmark':
        this.handlers.bookmark(this.handlers.currentSec());
        break;
      case 'bookmark-tag':
      case 'note':
      case 'confusion':
        if (this.form === act) {
          this.form = null;
          this.els.formSlot.replaceChildren();
        } else this.openForm(act);
        return; // keep focus in the form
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

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
