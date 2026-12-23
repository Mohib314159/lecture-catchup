/**
 * The "Ask ChatGPT" card: a quiet glass card at the top right of the player, in its own Shadow DOM.
 * It only renders what AskController gives it and reports clicks; it owns no state.
 * Focus is never moved into the card on open, so Space still reaches the player (play closes the card).
 * All text goes through textContent.
 */
import { ASK_PRESETS, QUESTION_MAX, type AskPreset } from './ask-prompt';
import { isTypingTarget } from './keys';
import { ASK_CSS } from './styles';

export type AskStatus = 'ready' | 'copying' | 'sent' | 'error';

export type AskCardVM =
  | { kind: 'capture-error'; message: string }
  | {
      kind: 'ask';
      /** Changes when a new frame is shown (rebuilds the card). */
      id: number;
      status: AskStatus;
      error?: string;
      /** "23:10": where the frame is from. */
      atLabel: string;
      preset: AskPreset;
      question: string;
      /** Exactly what will be copied (frame + caption band). */
      image: HTMLCanvasElement;
      /** Set (to its height in pixels) when the recording is playing at a quality too low for a sharp picture. */
      playingLow?: number;
      showing: 'current' | 'last';
      /** Clock label of the other ask to switch to, if there is one. */
      other?: string;
      modKey: 'Ctrl' | 'Cmd';
    };

export interface AskCardHandlers {
  close(): void;
  copy(): void;
  /** Capture the current frame again (after seeking while paused). */
  retake(): void;
  /** Capture error: try a fresh capture. */
  retry(): void;
  preset(p: AskPreset): void;
  question(q: string): void;
  showOther(): void;
  /** From the paste cue back to the question form. */
  edit(): void;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | undefined> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  el.append(...children);
  return el;
}

const LEAVE_MS = 160;

export class AskCard {
  readonly host: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly card: HTMLDivElement;
  private structure: string | null = null;
  private thumb: HTMLCanvasElement | null = null;
  private chips: HTMLButtonElement[] = [];
  private input: HTMLInputElement | null = null;
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly handlers: AskCardHandlers) {
    this.host = document.createElement('div');
    this.host.setAttribute('data-lc-ask', '');
    this.host.style.cssText = 'all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;display:block;';
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = ASK_CSS;
    this.card = h('div', { class: 'card', role: 'dialog', 'aria-label': 'Ask ChatGPT about this frame', hidden: '' });
    this.root.append(style, this.card);
    // Our clicks and typing must not reach Echo360's player (a click on its container toggles play; Space plays).
    for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup'] as const) {
      this.root.addEventListener(type, (e) => e.stopPropagation());
    }
    for (const type of ['keydown', 'keyup', 'keypress'] as const) {
      this.root.addEventListener(type, (e) => {
        if (isTypingTarget(e)) e.stopPropagation();
      });
    }
  }

  mount(container: Element): void {
    if (this.host.parentNode !== container) container.appendChild(this.host);
  }

  destroy(): void {
    clearTimeout(this.leaveTimer);
    this.host.remove();
  }

  /** Logical visibility (the fade-out may still be running). */
  get visible(): boolean {
    return this.card.getAttribute('data-open') === 'true';
  }

  contains(node: Node | null): boolean {
    return !!node && (node === this.host || this.root.contains(node));
  }

  place(top: number, right: number): void {
    this.host.style.top = `${Math.round(top)}px`;
    this.host.style.right = `${Math.round(right)}px`;
  }

  rect(): DOMRect {
    return this.card.getBoundingClientRect();
  }

  /** Hide without animation (while the tab is being screenshotted). */
  setHidden(hidden: boolean): void {
    this.host.style.visibility = hidden ? 'hidden' : '';
  }

  render(vm: AskCardVM | null): void {
    if (!vm) return this.leave();
    clearTimeout(this.leaveTimer);
    const key = vm.kind === 'ask' ? `ask|${vm.id}|${vm.status}|${vm.error ?? ''}|${vm.showing}|${vm.other ?? ''}` : `err|${vm.message}`;
    if (key !== this.structure || this.card.hidden) {
      this.structure = key;
      this.build(vm);
    }
    if (vm.kind === 'ask') this.update(vm);
    this.card.hidden = false;
    this.card.setAttribute('data-open', 'true');
  }

  private leave(): void {
    if (this.card.hidden || this.card.getAttribute('data-open') === 'false') return;
    this.card.setAttribute('data-open', 'false');
    this.structure = null;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.leaveTimer = setTimeout(() => {
      this.card.hidden = true;
      this.card.replaceChildren();
      this.thumb = null;
      this.input = null;
      this.chips = [];
    }, reduce ? 0 : LEAVE_MS);
  }

  /* ---------------- building ---------------- */

  private button(cls: string, text: string, run: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
    const b = h('button', { class: cls, type: 'button', text, ...attrs });
    b.addEventListener('click', (e) => {
      run();
      // After a mouse click give focus back to the page, so Space plays the video again.
      if (e.detail > 0) b.blur();
    });
    return b;
  }

  private header(at?: string): HTMLDivElement {
    return h('div', { class: 'head' }, [
      h('span', { class: 'label', text: 'Ask ChatGPT' }),
      ...(at ? [h('span', { class: 'at', text: at })] : []),
      h('span', { class: 'sp' }),
      this.button('x', '×', () => this.handlers.close(), { 'aria-label': 'Close (Esc)', title: 'Close (Esc)' }),
    ]);
  }

  private build(vm: AskCardVM): void {
    const c = this.card;
    c.replaceChildren();
    this.thumb = null;
    this.input = null;
    this.chips = [];
    c.setAttribute('data-kind', vm.kind);
    if (vm.kind === 'capture-error') {
      c.removeAttribute('data-status');
      c.append(
        this.header(),
        h('p', { class: 'msg', text: vm.message }),
        h('div', { class: 'row' }, [this.button('primary', 'Try again', () => this.handlers.retry()), this.button('ghost', 'Close', () => this.handlers.close())]),
      );
      return;
    }
    c.setAttribute('data-status', vm.status);
    const thumb = h('canvas', { class: 'thumb', role: 'img', 'aria-label': `Frame at ${vm.atLabel}, as it will be copied` });
    this.thumb = thumb;
    const meta = h('div', { class: 'meta' }, [
      this.button('link', 'Retake', () => this.handlers.retake(), { title: 'Capture the frame showing now' }),
      ...(vm.other
        ? [this.button('link', vm.showing === 'current' ? `Show last · ${vm.other}` : `Back to ${vm.other}`, () => this.handlers.showOther())]
        : []),
    ]);
    c.append(this.header(vm.atLabel), h('div', { class: 'media' }, [thumb]), meta);
    if (vm.playingLow && vm.status !== 'sent') {
      c.append(h('p', { class: 'foot', text: `Echo360 is playing at ${vm.playingLow}p, so this picture is soft. Pick a higher quality in the player's settings, play a few seconds, then ask again.` }));
    }

    if (vm.status === 'sent') {
      const k = (t: string) => h('kbd', { text: t });
      c.append(
        h('div', { class: 'cue', role: 'status' }, [
          h('div', { class: 'cue-title', text: 'Paste it in ChatGPT' }),
          h('div', { class: 'keys', 'aria-label': `${vm.modKey}+V, then Enter` }, [k(vm.modKey), h('span', { class: 'plus', text: '+' }), k('V'), h('span', { class: 'then', text: 'then' }), k('Enter')]),
        ]),
        h('div', { class: 'row' }, [this.button('ghost', 'Copy again', () => this.handlers.copy()), this.button('ghost', 'Change question', () => this.handlers.edit())]),
        h('p', { class: 'foot', text: 'Press play when you have it. This card closes.' }),
      );
      return;
    }

    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Question' });
    for (const p of ASK_PRESETS) {
      const chip = this.button('chip', p.label, () => this.handlers.preset(p.id), { 'data-preset': p.id, 'aria-pressed': 'false' });
      this.chips.push(chip);
      chips.append(chip);
    }
    const input = h('input', {
      class: 'q',
      type: 'text',
      placeholder: 'Add your own question (optional)',
      'aria-label': 'Your own question (optional)',
      maxlength: String(QUESTION_MAX),
      autocomplete: 'off',
      spellcheck: 'true',
    });
    input.value = vm.question;
    input.addEventListener('input', () => this.handlers.question(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        this.handlers.copy();
      }
    });
    this.input = input;
    const busy = vm.status === 'copying';
    const primary = this.button('primary', busy ? 'Copying…' : vm.status === 'error' ? 'Retry' : 'Copy & open ChatGPT', () => this.handlers.copy());
    if (busy) primary.disabled = true;
    c.append(chips, input);
    if (vm.status === 'error' && vm.error) c.append(h('div', { class: 'err', role: 'alert', text: vm.error }));
    c.append(primary, h('p', { class: 'foot', text: 'Copies the frame and your question. Nothing is sent until you paste.' }));
  }

  /** In-place updates that must not rebuild the card (typing keeps its caret). */
  private update(vm: Extract<AskCardVM, { kind: 'ask' }>): void {
    for (const chip of this.chips) chip.setAttribute('aria-pressed', String(chip.dataset.preset === vm.preset));
    if (this.input && this.input.value !== vm.question && !this.root.activeElement?.isSameNode(this.input)) this.input.value = vm.question;
    if (this.thumb) drawThumb(this.thumb, vm.image);
  }
}

/** Scale the copied image into the card (device-pixel sharp, at most 2x). */
function drawThumb(thumb: HTMLCanvasElement, img: HTMLCanvasElement): void {
  if (!(img.width > 0 && img.height > 0)) return;
  const dpr = Math.min(2, Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  const w = Math.round(310 * dpr);
  const hgt = Math.round((w * img.height) / img.width);
  if (thumb.width !== w) thumb.width = w;
  if (thumb.height !== hgt) thumb.height = hgt;
  const ctx = thumb.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, w, hgt);
  ctx.drawImage(img, 0, 0, w, hgt);
}
