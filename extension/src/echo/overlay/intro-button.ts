/**
 * The Skip intro button (intro mode 'button'): one large, quiet button at the bottom right of the
 * player while the intro plays, in its own Shadow DOM so Echo360's styles can't reach it. It only
 * renders and reports clicks; skip-rules.ts decides when it is wanted and the controller seeks.
 * Clicks and keys never reach Echo360's player (a click on its container toggles play).
 */

export const INTRO_BUTTON_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.wrap { display: flex; align-items: center; gap: 6px; animation: lc-skip-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.skip {
  display: inline-flex; align-items: center; gap: 10px;
  height: 46px; padding: 0 18px 0 20px; border-radius: 6px;
  font: 600 15px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
  letter-spacing: 0.01em; color: #F2F2F0; cursor: pointer;
  background: rgba(20, 21, 23, 0.88);
  -webkit-backdrop-filter: blur(16px) saturate(140%);
  backdrop-filter: blur(16px) saturate(140%);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  -webkit-font-smoothing: antialiased;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.skip:hover { background: rgba(28, 29, 35, 0.9); border-color: rgba(255, 255, 255, 0.28); }
.skip:active { background: rgba(36, 37, 44, 0.92); }
.skip svg { width: 16px; height: 16px; flex: none; opacity: 0.9; }
.close {
  width: 28px; height: 28px; border-radius: 8px; border: none; padding: 0; cursor: pointer;
  background: transparent; color: rgba(242, 242, 240, 0.75); font: 500 16px/1 system-ui, sans-serif;
}
.close:hover { color: #F2F2F0; background: rgba(20, 21, 23, 0.7); }
.skip:focus-visible, .close:focus-visible { outline: 2px solid #F2F2F0; outline-offset: 2px; }
@keyframes lc-skip-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .wrap { animation: none; } .skip { transition: none; } }
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A "skip forward" glyph (play triangle + bar), drawn with DOM calls, never innerHTML. */
function skipIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const tri = document.createElementNS(SVG_NS, 'path');
  tri.setAttribute('d', 'M3 2.5v11l8-5.5z');
  tri.setAttribute('fill', 'currentColor');
  const bar = document.createElementNS(SVG_NS, 'rect');
  bar.setAttribute('x', '11.5');
  bar.setAttribute('y', '2.5');
  bar.setAttribute('width', '2');
  bar.setAttribute('height', '11');
  bar.setAttribute('rx', '0.6');
  bar.setAttribute('fill', 'currentColor');
  svg.append(tri, bar);
  return svg;
}

export interface IntroButtonHandlers {
  skip(): void;
  dismiss(): void;
}

export class IntroButton {
  readonly host: HTMLDivElement;
  private readonly wrap: HTMLDivElement;
  private shown = false;

  constructor(handlers: IntroButtonHandlers) {
    this.host = document.createElement('div');
    this.host.setAttribute('data-lc-skip-intro', '');
    // Above Echo360's control bar, clear of the top-right panel.
    this.host.style.cssText = 'all:initial;position:fixed;right:28px;bottom:92px;z-index:2147483646;display:block;';
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = INTRO_BUTTON_CSS;
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'skip';
    skip.setAttribute('data-act', 'skip-intro');
    const label = document.createElement('span');
    label.textContent = 'Skip intro';
    skip.append(label, skipIcon());
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.setAttribute('data-act', 'skip-intro-close');
    close.setAttribute('aria-label', 'Hide Skip intro');
    close.title = 'Hide';
    close.textContent = '×';
    this.wrap = document.createElement('div');
    this.wrap.className = 'wrap';
    this.wrap.hidden = true;
    this.wrap.append(skip, close);
    root.append(style, this.wrap);

    for (const type of ['click', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'keydown', 'keyup']) {
      this.wrap.addEventListener(type, (e) => e.stopPropagation());
    }
    skip.addEventListener('click', () => handlers.skip());
    close.addEventListener('click', () => handlers.dismiss());
  }

  get visible(): boolean {
    return this.shown;
  }

  /** Put it in the page (or the fullscreen element) once; idempotent. */
  mount(container: Element): void {
    if (this.host.parentNode !== container) container.append(this.host);
  }

  setVisible(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.wrap.hidden = !on;
  }

  destroy(): void {
    this.host.remove();
  }
}
