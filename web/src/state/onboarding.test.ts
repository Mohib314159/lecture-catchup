// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, STORAGE_KEYS } from '@core';

async function boot(stored?: object, hash = '') {
  localStorage.clear();
  location.hash = hash;
  if (stored) localStorage.setItem(STORAGE_KEYS.state, JSON.stringify(stored));
  vi.resetModules();
  const m = await import('./onboarding');
  const done = m.maybeShowWelcome();
  await vi.advanceTimersByTimeAsync(2000);
  await done;
  return m;
}

const real = { ...emptyState(), modules: [{ id: 'm1', name: 'Algebra', colour: '#888' }] };

describe('first run', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('shows the welcome once to a new install', async () => {
    const m = await boot();
    expect(location.hash).toBe('#/welcome');
    location.hash = '';
    await m.maybeShowWelcome();
    expect(location.hash).toBe('');
  });
  it('never redirects someone with real data', async () => {
    const m = await boot(real);
    expect(location.hash).toBe('');
    expect(localStorage.getItem(m.WELCOME_KEY)).toBe('1');
  });
  it('leaves deep links alone', async () => {
    const m = await boot(undefined, '#/backlog');
    expect(location.hash).toBe('#/backlog');
    expect(localStorage.getItem(m.WELCOME_KEY)).toBeNull();
  });
});
