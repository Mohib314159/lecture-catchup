// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../state/workspace', () => ({ openTask: () => {} }));

import { buildQueue } from '@core/queue';
import { actions, getState } from '../../state/store';
import { _resetSession, session } from '../../state/session';
import { timer } from '../../state/timer';
import { mkLecture, mkModule, mkSheet, mkState } from '../../../../core/test/helpers/fixtures';
import { QueuePanel, SessionHost, StartStudyingButton } from './index';

const keys = () => buildQueue(getState(), '2026-12-18').items.map((i) => i.key);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-18T09:00:00'));
  localStorage.clear();
  _resetSession();
  actions.importJSON(
    JSON.stringify(
      mkState({
        modules: [mkModule('m1'), mkModule('m2', { color: '#5FC4B4' })],
        lectures: [1, 2, 3].flatMap((i) => [mkLecture('m1', i), mkLecture('m2', i)]),
        sheets: [mkSheet('m1', 1, { afterLecture: 1 })],
        settings: { startDate: '2026-12-18', targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
      }),
    ),
  );
  timer.discard();
});
afterEach(() => {
  cleanup();
  session.stop();
  timer.discard();
  _resetSession();
  vi.useRealTimers();
});

describe('session components', () => {
  it('start button -> session bar -> transition card', () => {
    render(
      <>
        <StartStudyingButton />
        <SessionHost />
      </>,
    );
    expect(screen.getByText('Start studying')).toBeTruthy();
    fireEvent.click(screen.getByText('Start studying'));
    expect(screen.getByRole('region', { name: 'Study session' })).toBeTruthy();
    const first = keys()[0];
    act(() => actions.setLectureDone(first.split(':')[1], true));
    expect(screen.getByRole('dialog', { name: 'Task finished' })).toBeTruthy();
    fireEvent.click(screen.getByText('Start next'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('queue panel reorders with Alt+Arrow, skips and restores', () => {
    render(<QueuePanel />);
    const k = keys();
    const rows = () => screen.getAllByRole('listitem').filter((el) => el.getAttribute('draggable') === 'true');
    expect(rows().length).toBe(k.length);
    fireEvent.keyDown(rows()[0], { key: 'ArrowDown', altKey: true });
    expect(keys().slice(0, 2)).toEqual([k[1], k[0]]);
    fireEvent.click(screen.getAllByLabelText('Skip for today')[0]);
    expect(keys()).not.toContain(k[1]);
    fireEvent.click(screen.getByText(/Skipped for today/));
    fireEvent.click(screen.getByText('Restore'));
    expect(keys()).toContain(k[1]);
  });
});
