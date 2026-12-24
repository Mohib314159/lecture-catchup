/** The label that stays on every demo page, and the short notice for things only the extension can do. */
import { DEMO_LABEL } from '../../core/src/demo';
import { RESET_KEY } from './seed';

export const REPO_URL = 'https://github.com/Mohib314159/lecture-catchup';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

export function showBar(base: string): void {
  const reset = el('button', { type: 'button' }, 'Reset demo');
  reset.addEventListener('click', () => {
    sessionStorage.setItem(RESET_KEY, '1');
    const start = new URL('./#/today', base).href;
    if (location.href === start) location.reload();
    else {
      location.href = start;
      if (location.pathname === new URL(base).pathname) location.reload();
    }
  });
  const bar = el(
    'div',
    { id: 'demo-bar', role: 'note' },
    el('p', {}, `${DEMO_LABEL}. Nothing here is a real course, and nothing leaves your browser.`),
    el('div', {}, el('a', { href: `${new URL(base).pathname}#/welcome` }, 'Show me round'), reset, el('a', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub')),
  );
  document.body.prepend(bar);
  const measure = () => document.documentElement.style.setProperty('--demo-h', `${bar.offsetHeight}px`);
  measure();
  new ResizeObserver(measure).observe(bar);
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function demoNotice(text: string): void {
  let box = document.getElementById('demo-notice');
  if (!box) {
    box = el('div', { id: 'demo-notice', role: 'status' });
    document.body.append(box);
  }
  box.textContent = text;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (box!.hidden = true), 7000);
}

/** Shown instead of the app when this origin holds data the demo did not make. */
export function showForeignData(): void {
  document.body.replaceChildren(
    el(
      'main',
      { class: 'demo-blocked' },
      el('h1', {}, 'The demo did not start'),
      el('p', {}, 'This address already holds Catch-up data that the demo did not create, so it has been left untouched.'),
      el('p', {}, 'To try the demo, open this page in a private window.'),
    ),
  );
}
