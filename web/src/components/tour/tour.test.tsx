// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { placeCard } from './steps';
import { TourHost } from './Tour';
import { endTour, startTour } from './tourState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('where the tour card goes', () => {
  const card = { w: 360, h: 200 };
  const win = { w: 1536, h: 730 };
  it('goes below, then beside, then above, and is always on screen', () => {
    expect(placeCard({ x: 0, y: 64, w: 1536, h: 270 }, card, win)).toEqual({ x: 64, y: 352 });
    expect(placeCard({ x: 60, y: 350, w: 980, h: 380 }, card, win)).toEqual({ x: 1058, y: 350 });
    expect(placeCard({ x: 1140, y: 350, w: 340, h: 380 }, card, win)).toEqual({ x: 762, y: 350 });
    expect(placeCard({ x: 0, y: 640, w: 1536, h: 90 }, card, win)).toEqual({ x: 64, y: 422 });
  });
  it('fits a phone, and sits in the middle when nothing is lit', () => {
    for (const box of [null, { x: 0, y: 0, w: 390, h: 844 }, { x: 0, y: 780, w: 390, h: 64 }]) {
      const p = placeCard(box, card, { w: 390, h: 844 });
      expect(p.x).toBeGreaterThanOrEqual(12);
      expect(p.x + card.w).toBeLessThanOrEqual(378);
      expect(p.y).toBeGreaterThanOrEqual(12);
      expect(p.y + card.h).toBeLessThanOrEqual(832);
    }
  });
});

describe('the tour', () => {
  beforeAll(() => {
    Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    Element.prototype.scrollIntoView = () => undefined;
  });
  it('visits only what is on the page, moves with the keys and leaves on Escape', async () => {
    document.body.innerHTML = '<section aria-label="Next up"></section><nav aria-label="Main"></nav><div id="r"></div>';
    const root = createRoot(document.getElementById('r')!);
    act(() => root.render(<TourHost />));
    const title = () => document.querySelector('#tour-title')?.textContent;
    const key = (k: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    expect(title()).toBeUndefined();
    await act(async () => startTour());
    expect(title()).toBe('Start here');
    expect(document.querySelector('.tour-acts > span')!.textContent).toBe('1 of 3');
    key('ArrowRight');
    expect(title()).toBe('Everything else');
    key('ArrowLeft');
    expect(title()).toBe('Start here');
    key('Escape');
    expect(title()).toBeUndefined();
    await act(async () => startTour());
    for (let i = 0; i < 3; i++) act(() => document.querySelector<HTMLElement>('.tour-next')!.click());
    expect(title()).toBeUndefined();
    act(() => endTour());
    act(() => root.unmount());
  });
  it('starts from the empty first screen when nothing has been found yet', async () => {
    document.body.innerHTML = '<div class="lc-find"></div><nav aria-label="Main"></nav><div id="r"></div>';
    const root = createRoot(document.getElementById('r')!);
    act(() => root.render(<TourHost />));
    await act(async () => startTour());
    expect(document.querySelector('#tour-title')!.textContent).toBe('Your modules turn up here');
    act(() => endTour());
    act(() => root.unmount());
  });
});
