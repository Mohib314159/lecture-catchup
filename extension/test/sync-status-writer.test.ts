import { beforeEach, describe, expect, it } from 'vitest';
import { signInAgain, updateStatus } from '../src/background/sites';
import { reduceSource } from '../../core/src/syncstate';

const KEY = 'lc:syncStatus';
let store: Record<string, unknown>;

beforeEach(() => {
  store = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
      },
    },
  };
});

describe('background sync status writer', () => {
  it('writing echo keeps the moodle entry (written by the app) and vice versa', async () => {
    const moodle = { state: 'ok', at: '2026-12-20T09:00:00.000Z', attempts: 0, message: 'Moodle synced' };
    store[KEY] = { moodle, library: { state: 'idle' } };
    await updateStatus('echo', (prev) => reduceSource(prev, { type: 'start', now: Date.now() }, 'echo'));
    let st = store[KEY] as Record<string, { state: string }>;
    expect(st.moodle).toEqual(moodle);
    expect(st.library).toEqual({ state: 'idle' });
    expect(st.echo.state).toBe('syncing');

    await updateStatus('moodle', (prev) => reduceSource(prev, { type: 'signedOut', now: Date.now() }, 'moodle'));
    st = store[KEY] as Record<string, { state: string }>;
    expect(st.moodle.state).toBe('signed-out');
    expect(st.echo.state).toBe('syncing');
    expect(st.library).toEqual({ state: 'idle' });
  });

  it('concurrent writers to different sources both land', async () => {
    await Promise.all([
      updateStatus('echo', (p) => reduceSource(p, { type: 'start', now: 1 }, 'echo')),
      updateStatus('moodle', (p) => reduceSource(p, { type: 'start', now: 2 }, 'moodle')),
    ]);
    const st = store[KEY] as Record<string, { state: string }>;
    expect(st.echo.state).toBe('syncing');
    expect(st.moodle.state).toBe('syncing');
  });
});

describe('expired session wording', () => {
  it('asks to sign in again and only says Warwick may ask for the second step', () => {
    const text = signInAgain('Moodle');
    expect(text).toBe('Sign in to Moodle again. Press Sign in, then come back. Warwick may ask for your usual second step (your authenticator).');
    expect(text).not.toMatch(/detected|MFA/i);
  });
});
