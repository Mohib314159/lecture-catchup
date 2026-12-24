/**
 * A Moodle sync runs in the app window that started it. If that window closes halfway, the saved status still
 * says "syncing", which greys out Sync now and stops the automatic sync. The window doing the work holds a
 * browser lock for as long as it is alive, so once the lock is free a status that still says "syncing" was
 * left behind, and the sync is started again.
 */
export interface RecoverDeps {
  /** Resolves once no window holds the sync lock (at once if the window that held it is gone). */
  lockFree: () => Promise<void>;
  /** The saved Moodle status, as every window sees it. */
  savedState: () => Promise<string | undefined>;
  /** True while this window is running a sync itself. */
  busyHere: () => boolean;
  /** Starts a sync; does nothing if another window has just started one. */
  sync: () => Promise<void>;
  /** A window that finished normally may still be saving its last status when it lets go of the lock. */
  settleMs?: number;
}

const MAX_ROUNDS = 3;

/** Returns true if a sync that was cut off had to be started again. */
export async function recoverInterruptedSync(d: RecoverDeps): Promise<boolean> {
  let restarted = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    await d.lockFree();
    await new Promise((r) => setTimeout(r, d.settleMs ?? 1500));
    if (d.busyHere() || (await d.savedState()) !== 'syncing') return restarted;
    restarted = true;
    await d.sync();
  }
  return restarted;
}
