import { afterEach, describe, expect, it } from 'vitest';
import { fitNav } from './fitNav';

/** A menu in which each step frees 100px: `need` is what it takes up at step 0. */
function menu(width: number, need: () => number) {
  document.body.innerHTML = '<header><div class="tn-in"><nav class="tn-nav">Today Modules</nav><div class="tn-side"><span class="clock">0:01</span></div></div></header>';
  const tn = document.querySelector('header')!;
  const inner = tn.querySelector('.tn-in')!;
  Object.defineProperty(inner, 'clientWidth', { value: width });
  Object.defineProperty(inner, 'scrollWidth', { get: () => Math.max(width, need() - 100 * Number(tn.dataset.tight)) });
  return tn;
}
const later = () => new Promise((r) => setTimeout(r));

describe('the top menu makes room for every page name', () => {
  let stop = () => {};
  afterEach(() => stop());

  it('is only as tight as it has to be', () => {
    const roomy = menu(1000, () => 900);
    stop = fitNav(roomy);
    expect(roomy.dataset.tight).toBe('0');
    stop();
    const full = menu(1000, () => 1190);
    stop = fitNav(full);
    expect(full.dataset.tight).toBe('2');
  });

  it('gives the room back when a running timer goes, and does nothing while it only ticks', async () => {
    let need = 1290;
    let asked = 0;
    const tn = menu(1000, () => (asked++, need));
    stop = fitNav(tn);
    expect(tn.dataset.tight).toBe('3');
    const before = asked;
    tn.querySelector('.clock')!.textContent = '0:02';
    await later();
    expect(asked).toBe(before);
    need = 950;
    tn.querySelector('.clock')!.remove();
    await later();
    expect(tn.dataset.tight).toBe('0');
  });

  it('stops at the last step when nothing helps', () => {
    const tn = menu(300, () => 5000);
    stop = fitNav(tn);
    expect(tn.dataset.tight).toBe('5');
  });
});
