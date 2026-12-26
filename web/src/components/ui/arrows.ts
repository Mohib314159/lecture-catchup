import type { KeyboardEvent } from 'react';

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Arrow keys in a row of choices: move to the next one, wrapping round, and choose it. */
export function onArrows(e: KeyboardEvent<HTMLElement>) {
  const step = STEP[e.key];
  if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]')];
  const to = all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length];
  if (!to) return;
  e.preventDefault();
  e.stopPropagation();
  to.focus();
  to.click();
}
