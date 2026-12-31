/**
 * Every page name in the top menu stays in sight. How much room there is depends on the window, the ChatGPT panel, the
 * look's font, the counts and a running timer, so the menu is measured, and tightened one step at a time (topnav.css,
 * data-tight) until everything fits.
 */
const STEPS = 5;
/** A timer's name shorter than this says nothing, so it goes and leaves the clock. */
const NAME_PX = 56;

const over = (el: Element | null) => !!el && el.scrollWidth > el.clientWidth + 1;

function fits(tn: HTMLElement): boolean {
  if (['.tn-in', '.tn-nav', '.tn-side', '.lc-timer-chip'].some((s) => over(tn.querySelector(s)))) return false;
  const name = tn.querySelector('.lc-timer-name');
  return !name || !over(name) || name.clientWidth >= NAME_PX || getComputedStyle(name).display === 'none';
}

export function fitNav(tn: HTMLElement): () => void {
  let last = '';
  const fit = () => {
    // The clock ticks every second; only its length matters.
    const now = `${tn.clientWidth} ${tn.textContent?.replace(/\d/g, '0')}`;
    if (now === last) return;
    last = now;
    tn.dataset.measuring = '';
    for (let step = 0; step <= STEPS; step++) {
      tn.dataset.tight = String(step);
      if (fits(tn)) break;
    }
    delete tn.dataset.measuring;
  };
  const again = () => {
    last = '';
    fit();
  };
  fit();
  const words = new MutationObserver(fit);
  words.observe(tn, { childList: true, characterData: true, subtree: true });
  const size = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
  size?.observe(tn);
  document.fonts?.addEventListener?.('loadingdone', again);
  return () => {
    words.disconnect();
    size?.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', again);
  };
}
