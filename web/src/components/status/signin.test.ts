// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findingState } from './connection';
import { finishSignIn, stillSigningIn } from './signin';

const T = Date.parse('2026-10-01T10:00:00Z');
const later = '2026-10-01T10:02:00Z';
const before = '2026-10-01T09:00:00Z';

describe('part-way through signing in', () => {
  it('waits until the site is seen signed in after the button was pressed', () => {
    expect(stillSigningIn({}, { moodle: { state: 'signed-out', at: later } })).toEqual([]);
    expect(stillSigningIn({ moodle: T }, { moodle: { state: 'signed-out', at: later } })).toEqual(['moodle']);
    expect(stillSigningIn({ echo: T }, { echo: { state: 'idle', at: before } })).toEqual(['echo']);
    expect(stillSigningIn({ echo: T }, {})).toEqual(['echo']);
    expect(stillSigningIn({ moodle: T, echo: T }, { moodle: { state: 'syncing', at: later } })).toEqual(['echo']);
  });
  it('says where to finish, and that a phone code belongs there too', () => {
    const text = finishSignIn(['moodle']);
    expect(text).toMatch(/Moodle in the tab that is open/);
    expect(text).toMatch(/code from your phone/);
    expect(finishSignIn(['moodle', 'echo'])).toMatch(/Moodle and Echo360/);
  });
});

describe('the empty first screen', () => {
  it('never shows raw error text or claims to be offline when it is not', () => {
    const err = findingState(true, { moodle: { state: 'error', message: 'core_x: Moodle answered 503.' } }, false, 0);
    expect(err.kind).toBe('stopped');
    expect(err.text).not.toMatch(/503|offline/i);
    expect(findingState(true, { moodle: { state: 'offline' } }, false, 0).text).not.toMatch(/offline/i);
    expect(findingState(false, {}, false, 0).kind).toBe('offline');
  });
  it('asks for whichever sign-in is missing', () => {
    expect(findingState(true, { moodle: { state: 'signed-out' } }, false, 0)).toMatchObject({ kind: 'signed-out', source: 'moodle' });
    expect(findingState(true, { moodle: { state: 'ok' }, echo: { state: 'signed-out' } }, false, 0)).toMatchObject({ source: 'echo' });
  });
  it('points to Settings when Moodle was read but nothing looked like a module', () => {
    expect(findingState(true, { moodle: { state: 'ok' } }, false, 4).kind).toBe('choose');
    expect(findingState(true, { moodle: { state: 'syncing', progress: { done: 2, total: 7 } } }, false, 4).text).toMatch(/2 of 7/);
  });
});
