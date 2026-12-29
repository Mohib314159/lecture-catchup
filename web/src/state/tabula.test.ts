// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened: string[] = [];
vi.mock('./workspace', () => ({ openExternal: (u: string) => void opened.push(u) }));

import { act, renderHook } from '@testing-library/react';
import { getState, mutate } from './store';
import { mkState } from '../../../core/test/helpers/fixtures';
import { _resetTabula, connectTabula, disconnectTabula, fetchTimetable, signInToTabula, startTabulaEffects, tabulaFeed, useTabula } from './tabula';

const NOW = new Date('2027-01-11T09:00:00');
const body = (n = 1) => JSON.stringify({ success: true, events: Array.from({ length: n }, (_, i) => ({ context: 'MA270', eventType: 'Lecture', name: 'MA270L', startDateTime: `2027-01-1${2 + i}T10:00:00Z`, endDateTime: `2027-01-1${2 + i}T11:00:00Z` })) });
const res = (status: number, text = '', type = 'basic') => ({ status, ok: status >= 200 && status < 300, type, text: async () => text }) as unknown as Response;

const fetcher = vi.fn<(u: string, o: RequestInit) => Promise<Response>>();
let allowed = false;
let says = true;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  opened.length = 0;
  allowed = false;
  says = true;
  fetcher.mockReset().mockResolvedValue(res(200, body()));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('chrome', {
    permissions: {
      request: async () => (allowed = allowed || says),
      contains: async () => allowed,
      remove: async () => ((allowed = false), true),
    },
  });
  mutate(() => mkState());
  _resetTabula();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('asking Tabula', () => {
  it('uses the browser sign-in for your own timetable and does not follow to a sign-in page', async () => {
    await fetchTimetable('2027-01-11');
    const [url, o] = fetcher.mock.calls[0];
    expect(new URL(url).origin).toBe('https://tabula.warwick.ac.uk');
    expect(new URL(url).pathname).toBe('/api/v1/member/me/timetable/events');
    expect(o).toMatchObject({ credentials: 'include', redirect: 'manual' });
    expect(Object.keys(o.headers!)).toEqual(['Accept']);
  });
  it('tells the reasons apart', async () => {
    const why = async (r: Response | Error) => {
      if (r instanceof Error) fetcher.mockRejectedValueOnce(r);
      else fetcher.mockResolvedValueOnce(r);
      return fetchTimetable('2027-01-11');
    };
    expect(await why(res(0, '', 'opaqueredirect'))).toBe('signed-out');
    expect(await why(res(401))).toBe('signed-out');
    expect(await why(res(403))).toBe('signed-out');
    expect(await why(res(200, '<!doctype html><form>'))).toBe('signed-out');
    expect(await why(res(503))).toBe('down');
    expect(await why(new TypeError('no'))).toBe('down');
    expect(await why(res(200, '{"success":true}'))).toBe('unreadable');
    expect(await why(res(200, 'nope'))).toBe('unreadable');
    expect(await why(res(200, body(0)))).toBe('empty');
  });
});

describe('connecting', () => {
  it('asks the browser first, and asks Tabula nothing if you say no', async () => {
    says = false;
    await connectTabula();
    expect(fetcher).not.toHaveBeenCalled();
    says = true;
    await connectTabula();
    expect(tabulaFeed(getState())?.classes).toHaveLength(1);
    expect(getState().availability.busy).toEqual({ '2027-01-12': 60 });
  });
  it('replaces its own calendar only, and disconnecting takes away just that', async () => {
    mutate(() => mkState({ calendars: [{ id: 'cal-1', name: 'Work', importedAt: '2027-01-01', eventCount: 1, blocks: { '2027-01-14': [[600, 660]] }, from: '2027-01-01', to: '2027-06-01' }] }));
    await connectTabula();
    fetcher.mockResolvedValue(res(200, body(2)));
    await connectTabula();
    expect(getState().calendars!.map((c) => [c.id, c.eventCount])).toEqual([['cal-1', 1], ['tabula', 2]]);
    await disconnectTabula();
    expect(getState().calendars!.map((c) => c.id)).toEqual(['cal-1']);
    expect(getState().availability.busy).toEqual({ '2027-01-14': 60 });
    expect(allowed).toBe(false);
  });
  it('keeps the classes it has when Tabula does not answer or has none', async () => {
    await connectTabula();
    for (const r of [res(401), res(500), res(200, body(0)), res(200, '{}')]) {
      fetcher.mockResolvedValueOnce(r);
      await connectTabula();
      expect(tabulaFeed(getState())?.classes).toHaveLength(1);
    }
  });
  it('tries again by itself after you signed in, a few times at most, and says when it still will not', async () => {
    const { result } = renderHook(() => useTabula());
    const stop = startTabulaEffects();
    fetcher.mockResolvedValue(res(401));
    await act(connectTabula);
    expect(result.current).toEqual({ busy: false, problem: 'signed-out' });
    act(signInToTabula);
    expect(opened).toEqual(['https://tabula.warwick.ac.uk/profiles/timetable']);
    for (let i = 0; i < 6; i++) {
      window.dispatchEvent(new Event('focus'));
      await settle();
    }
    expect(fetcher).toHaveBeenCalledTimes(1 + 3);
    expect(result.current).toEqual({ busy: false, problem: 'signed-out', stillNo: true });
    act(signInToTabula);
    fetcher.mockResolvedValue(res(200, body()));
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(result.current).toEqual({ busy: false });
    expect(tabulaFeed(getState())).toBeDefined();
    stop?.();
  });
});

describe('once a day', () => {
  const back = async () => {
    window.dispatchEvent(new Event('focus'));
    await settle();
  };
  it('reads a connected timetable again the next day, once, and never one that is not connected', async () => {
    const stop = startTabulaEffects();
    allowed = true;
    await back();
    expect(fetcher).not.toHaveBeenCalled();
    await connectTabula();
    await back();
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2027-01-12T09:00:00'));
    fetcher.mockResolvedValue(res(401));
    await back();
    await back();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(opened).toEqual([]);
    expect(tabulaFeed(getState())).toBeDefined();
    stop?.();
  });
  it('asks nothing once the browser permission is gone', async () => {
    await connectTabula();
    allowed = false;
    vi.setSystemTime(new Date('2027-01-12T09:00:00'));
    const stop = startTabulaEffects();
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(1);
    stop?.();
  });
});
