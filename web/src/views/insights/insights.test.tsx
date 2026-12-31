// @vitest-environment jsdom
/** Insights: what it compares with, and time logged for a module that is gone. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { demoState } from '@core/demo';
import { mutate } from '../../state/store';
import { DailyBars } from './DailyBars';
import { dailyTotals } from './data';
import InsightsView from './InsightsView';

window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ');

describe('insights', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says which part of last week this week is held against, also across New Year', () => {
    const at = (day: string) => {
      vi.setSystemTime(new Date(`${day}T10:00:00`));
      mutate(() => demoState('2027-01-04'));
      const out = text(render(<InsightsView />).container);
      cleanup();
      return /vs [\dhm ]+? (by \w+ )?last week/.exec(out)?.[0].replace(/[\d]+[hm] ?/g, '').replace(/ +/g, ' ');
    };
    expect(at('2027-01-01')).toBe('vs by Fri last week');
    expect(at('2027-01-03')).toBe('vs last week');
  });

  it('left open over New Year, the calendar turns the page', () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T23:50:00'));
    mutate(() => demoState('2026-12-31'));
    const { container } = render(<InsightsView />);
    expect(text(container)).toContain('December 2026');
    vi.setSystemTime(new Date('2027-01-01T00:05:00'));
    act(() => void vi.advanceTimersByTime(21_000));
    expect(text(container)).toContain('January 2027');
  });

  it('time logged for a removed module is still in the bars, so they add up to the total', () => {
    const s = demoState('2026-12-31');
    const days = dailyTotals(s.sessions, '2026-12-31', 28);
    const legend = (gone: number) => text(render(<DailyBars days={days} modules={s.modules.slice(gone)} goalMin={0} today="2026-12-31" />).container);
    expect(legend(0)).not.toContain('Other modules');
    cleanup();
    expect(legend(1)).toContain('Other modules');
  });
});
