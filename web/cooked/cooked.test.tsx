// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { addDays, diffDays, weekday } from '@core';
import * as png from '../src/share/png';
import { answer, endOf, fromHash, LIMITS, planFor, startInputs, toHash, type Inputs } from './model';
import { Page } from './Page';

const T = '2027-01-04'; // a Monday
const start = startInputs(T);
const grid: Inputs[] = [];
for (const lectures of [0, 12, 87, 214])
  for (const sheets of [0, 5]) for (const hours of [0.5, 2, 6]) for (const speed of [1, 1.5]) grid.push({ ...start, lectures, sheets, hours, speed });

describe('the sum', () => {
  it('starts on an ordinary example due on a Friday', () => {
    expect(weekday(start.by)).toBe(5);
    expect(diffDays(T, start.by)).toBeGreaterThanOrEqual(28);
  });

  it('is the planner\u2019s own: the hours are the work, and no study day is overfull', () => {
    const v = { ...start, lectures: 30, length: 60, speed: 2, sheets: 2, hours: 3 };
    const p = planFor(v, T);
    expect(p.totals.remainingMin).toBeCloseTo((30 * 60 * 1.35) / 2 + 2 * 150, 5);
    for (const d of p.days) {
      expect(d.lectureMin + d.sheetMin).toBeLessThanOrEqual(180.5);
      if ([0, 6].includes(weekday(d.date))) expect(d.tasks).toEqual([]);
    }
    expect(p.days.at(-1)!.date).toBe(p.finishDate);
  });

  it('never calls something that does not fit less than crispy, or something that fits more than golden', () => {
    for (const v of grid) {
      const a = answer(v, T)!;
      if (a.plan.feasible) expect(a.level).toBeLessThanOrEqual(3);
      else expect(a.level).toBeGreaterThanOrEqual(4);
    }
  });

  it('checks every way out by doing it', () => {
    for (const v of grid) {
      const a = answer(v, T)!;
      const p0 = a.plan;
      if (!p0.feasible) {
        // Where there is an end at all there is a way to it.
        if (a.end) expect(a.ways.some((w) => w.fits)).toBe(true);
        if (a.end) expect(a.end > v.by).toBe(true);
        expect(a.ways.length).toBeLessThanOrEqual(4);
      }
      for (const w of a.ways) {
        const from = w.id === 'start' ? w.date! : T;
        const changed = { ...v, speed: w.speed ?? v.speed, hours: w.hours ?? v.hours, lectures: v.lectures - (w.leave ?? 0), by: w.id === 'later' ? w.date! : v.by };
        const p = planFor(changed, from);
        expect([w.id, p.feasible]).toEqual([w.id, w.fits]);
        // A date moved to the end leaves the end where it was, or a little before it.
        if (w.id === 'later') expect(p.finishDate! <= w.finish!).toBe(true);
        else expect(endOf(changed, from, p)).toBe(w.finish);
        if (w.id === 'leave') expect(planFor({ ...changed, lectures: changed.lectures + 1 }, T).feasible).toBe(false);
        if (w.id === 'start') expect(planFor(v, addDays(w.date!, 1)).feasible).toBe(false);
        // Never faster than 2x, and never a day longer than eight hours.
        if (w.speed && w.id !== 'slower') expect(w.speed).toBeLessThanOrEqual(2);
        if (w.hours) expect(w.hours).toBeLessThanOrEqual(8);
      }
    }
  });

  it('has no answer for a day that has gone', () => expect(answer({ ...start, by: '2027-01-03' }, T)).toBeNull());
});

describe('the numbers in a link', () => {
  it('come back as they were', () => {
    const v: Inputs = { lectures: 87, length: 55, speed: 1.75, sheets: 0, hours: 2.5, days: 6, by: '2027-02-19' };
    expect(fromHash(toHash(v), T)).toEqual(v);
  });
  it('are kept within reason, whatever the link says', () => {
    expect(fromHash('', T)).toEqual(start);
    expect(fromHash('#behind=%3Cb%3E&by=2027-02-31&hours=&speed=x', T)).toEqual(start);
    const v = fromHash('#behind=999999&minutes=-4&speed=9&hours=99&days=0&sheets=1e9&by=2099-01-01', T);
    expect(v).toEqual({ lectures: LIMITS.lectures[1], length: LIMITS.length[0], speed: 3, sheets: LIMITS.sheets[1], hours: LIMITS.hours[1], days: 1, by: start.by });
  });
});

describe('the page', () => {
  beforeEach(() => {
    location.hash = '';
    localStorage.clear();
    window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(png, 'toPng').mockResolvedValue(new Blob(['x']));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const rating = () => screen.getAllByRole('heading', { level: 2 })[0].textContent;

  it('answers as the numbers change, and keeps them to itself', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch');
    render(<Page today={T} />);
    expect(rating()).toBe('Golden brown.');
    type('Lectures behind', '214');
    await waitFor(() => expect(rating()).toBe('Charcoal.'));
    expect(screen.getByText('Ways out')).toBeTruthy();
    type('Lectures behind', '0');
    type('Problem sheets left', '0');
    await waitFor(() => expect(rating()).toBe('Still bread.'));
    expect(document.body.textContent).toContain('You may have come for the toast.');
    expect(fetching).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(location.hash).toBe('');
  });

  it('lets a number be cleared and typed again', async () => {
    render(<Page today={T} />);
    const box = screen.getByLabelText('Hours a day') as HTMLInputElement;
    fireEvent.change(box, { target: { value: '' } });
    expect(box.value).toBe('');
    fireEvent.change(box, { target: { value: '3.5' } });
    expect(box.value).toBe('3.5');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(box.value).toBe('3.5');
  });

  it('opens a link with its numbers, and says when its date has gone', () => {
    location.hash = toHash({ ...start, lectures: 87, by: '2026-12-01' });
    render(<Page today={T} />);
    expect((screen.getByLabelText('Lectures behind') as HTMLInputElement).value).toBe('87');
    expect(rating()).toBe('That day has gone.');
    expect(screen.queryByRole('button', { name: 'Make a picture' })).toBeNull();
  });

  it('leaves the date off the picture until it is switched on', async () => {
    render(<Page today={T} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make a picture' }));
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    for (const box of screen.getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(false);
  });
});
