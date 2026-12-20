/**
 * Fallback order for reaching Moodle from the extension page:
 *   1. the extension page's own fetch (as before);
 *   2. on a sign-in symptom: ask the service worker for a session warm-up (a real navigation renews the
 *      Moodle session through Warwick single sign-on), then retry the page fetch once;
 *   3. still failing: run it through the authenticated Moodle tab (tab transport);
 * "signed out" is only reported when the warm-up itself says so (the helper tab sat on a real sign-in page).
 * Any other failure is a transient error (fromSession('error')), never a sign-in prompt.
 * The transport that worked is remembered in memory for a while so failures are not repeated per request.
 */
import type { MoodleSessionReply } from '@core/messages';
import { createTabFetch, chromeTabDeps, type TabDeps } from './tab-transport';

export type Mode = 'direct' | 'tab';

export interface AccessDeps {
  tab: TabDeps;
  now: () => number;
}

export interface AccessOptions<E extends Error = Error> {
  /** Is this error a sign-in symptom (worth a warm-up and retry)? */
  isSignInSymptom(e: unknown): boolean;
  /** Error to throw when the warm-up reports a problem (signed-out / offline); or undefined to rethrow the original. */
  fromSession(state: MoodleSessionReply['state'], original: unknown): E | undefined;
}

const REMEMBER_MS = 15 * 60_000;
const WARM_FRESH_MS = 45_000;

export class MoodleAccess {
  private mode: Mode = 'direct';
  private modeAt = 0;
  private warm?: { at: number; p: Promise<MoodleSessionReply | undefined> };
  private tabFetch?: typeof fetch;

  constructor(private deps: AccessDeps) {}

  get currentMode(): Mode {
    return this.mode === 'tab' && this.deps.now() - this.modeAt > REMEMBER_MS ? 'direct' : this.mode;
  }

  /** Reset remembered state (tests, or after the user signs in). */
  reset(): void {
    this.mode = 'direct';
    this.warm = undefined;
    this.tabFetch = undefined;
  }

  warmUp(force = false): Promise<MoodleSessionReply | undefined> {
    const now = this.deps.now();
    if (!force && this.warm && now - this.warm.at < WARM_FRESH_MS) return this.warm.p;
    const p = this.deps.tab.session(false);
    this.warm = { at: now, p };
    void p.then((r) => {
      if (!r || r.state !== 'signed-in') this.warm = undefined;
    });
    return p;
  }

  private tab(): typeof fetch {
    return (this.tabFetch ??= createTabFetch(this.deps.tab));
  }

  /** One attempt through the Moodle tab, without changing the remembered transport. */
  runOnTab<T>(attempt: (fetchFn: typeof fetch | undefined) => Promise<T>): Promise<T> {
    return attempt(this.tab());
  }

  /** Run `attempt` with the best transport. `attempt(undefined)` = the page's own fetch. */
  async run<T>(attempt: (fetchFn: typeof fetch | undefined) => Promise<T>, o: AccessOptions): Promise<T> {
    if (this.currentMode === 'tab') {
      try {
        return await attempt(this.tab());
      } catch (e) {
        if (!o.isSignInSymptom(e)) throw e;
        // The remembered tab may be stale: renew once, retry through the tab, else give up as signed out.
        this.tabFetch = undefined;
        const s = await this.warmUp(true);
        const state = s?.state ?? 'error';
        if (state !== 'signed-in') throw o.fromSession(state, e) ?? e;
        try {
          return await attempt(this.tab());
        } catch (e2) {
          if (!o.isSignInSymptom(e2)) throw e2;
          throw o.fromSession('error', e2) ?? e2;
        }
      }
    }
    let first: unknown;
    try {
      return await attempt(undefined);
    } catch (e) {
      if (!o.isSignInSymptom(e)) throw e;
      first = e;
    }
    const s = await this.warmUp();
    const state = s?.state ?? 'error';
    if (state !== 'signed-in') throw o.fromSession(state, first) ?? first;
    try {
      return await attempt(undefined);
    } catch (e) {
      if (!o.isSignInSymptom(e)) throw e;
    }
    this.mode = 'tab';
    this.modeAt = this.deps.now();
    this.tabFetch = undefined;
    try {
      return await attempt(this.tab());
    } catch (e) {
      // The background tab says we are signed in, so a bounce here is a hiccup, not a sign-out.
      if (!o.isSignInSymptom(e)) throw e;
      throw o.fromSession('error', e) ?? e;
    }
  }
}

let shared: MoodleAccess | undefined;
/** The page-wide instance (real chrome wiring). */
export function moodleAccess(): MoodleAccess {
  return (shared ??= new MoodleAccess({ tab: chromeTabDeps(), now: () => Date.now() }));
}
