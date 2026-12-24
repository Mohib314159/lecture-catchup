import { describe, expect, it, vi } from 'vitest';
import { recoverInterruptedSync } from './interruptedSync';

const deps = (p: Partial<Parameters<typeof recoverInterruptedSync>[0]> = {}) => ({
  lockFree: vi.fn(async () => {}),
  savedState: vi.fn(async (): Promise<string | undefined> => 'syncing'),
  busyHere: vi.fn(() => false),
  sync: vi.fn(async () => {}),
  settleMs: 0,
  ...p,
});

describe('a sync cut off by a closed window', () => {
  it('starts again when nobody is syncing but the saved status says so', async () => {
    let saved = 'syncing';
    const d = deps({ savedState: vi.fn(async () => saved), sync: vi.fn(async () => void (saved = 'ok')) });
    expect(await recoverInterruptedSync(d)).toBe(true);
    expect(d.sync).toHaveBeenCalledTimes(1);
  });

  it('waits for a window that is still syncing, and leaves it alone when it finishes', async () => {
    let saved = 'syncing';
    let release = () => {};
    const d = deps({ lockFree: vi.fn(() => new Promise<void>((r) => (release = r))), savedState: vi.fn(async () => saved) });
    const done = recoverInterruptedSync(d);
    await Promise.resolve();
    expect(d.savedState).not.toHaveBeenCalled();
    saved = 'ok';
    release();
    expect(await done).toBe(false);
    expect(d.sync).not.toHaveBeenCalled();
  });

  it('does nothing when this window has started a sync of its own meanwhile', async () => {
    const d = deps({ busyHere: vi.fn(() => true) });
    expect(await recoverInterruptedSync(d)).toBe(false);
    expect(d.sync).not.toHaveBeenCalled();
  });

  it('gives up after a few rounds instead of asking Moodle for ever', async () => {
    const d = deps();
    await recoverInterruptedSync(d);
    expect(d.sync).toHaveBeenCalledTimes(3);
  });
});
