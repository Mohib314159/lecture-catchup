/**
 * Schema migrations. Every load and every import goes through migrateState(), so data saved by
 * an older version (0.1.0 = schema v1) is upgraded in place without losing anything.
 *
 * Rules: never drop unknown fields, never reset user data, only fill defaults and convert.
 */
import { SCHEMA_VERSION, type AppState, type Preferences } from './types';

export const DEFAULT_PREFS: Preferences = {
  tracking: {
    coverageThreshold: 0.9,
    finalWindowMin: 5,
    finalWindowPrompt: true,
    autoTickFinalWindow: false,
    autoTickMinCoverage: 0.5,
  },
  playback: { defaultSpeed: 2, applyModuleSpeed: true },
  desktop: {
    prepareSitesOnLaunch: true,
    studyFullscreen: false,
    autoReturn: true,
    autoReturnSec: 10,
    openOnBrowserStart: false,
  },
  library: { autoCacheModules: [], maxCacheMB: 500, hideSolutions: true },
  tutor: { enabled: true, unlockMin: [10, 20, 40] },
};

/** Deep-fill missing preference keys with defaults, keeping every value the user set. */
export function withDefaultPrefs(p: Partial<Preferences> | undefined): Preferences {
  const src = (p ?? {}) as Partial<Record<keyof Preferences, Record<string, unknown>>>;
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Preferences)[]) {
    out[key] = { ...(DEFAULT_PREFS[key] as object), ...((src[key] as object | undefined) ?? {}) };
  }
  return out as unknown as Preferences;
}

export class MigrationError extends Error {}

/** Cheap shape check used before migrating imported or stored JSON. */
export function looksLikeState(x: unknown): x is Partial<AppState> {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return Array.isArray(o.modules) && Array.isArray(o.lectures) && Array.isArray(o.sheets);
}

/**
 * Upgrade any stored/imported state to the current schema. Idempotent: migrating current
 * data returns an equal object. Throws MigrationError if the input is not a Catch-up state
 * or comes from a NEWER schema than this build understands.
 */
export function migrateState(raw: unknown): AppState {
  if (!looksLikeState(raw)) throw new MigrationError('Not a Catch-up backup: modules, lectures or sheets missing.');
  const s = raw as AppState;
  const from = typeof s.version === 'number' ? s.version : 1;
  if (from > SCHEMA_VERSION) {
    throw new MigrationError(`This data is from a newer version of Catch-up (schema ${from}). Update the extension first.`);
  }
  let next: AppState = { ...s };

  if (from < 2) {
    // v1 -> v2: completion provenance, prefs, notes/bookmarks collections.
    next = {
      ...next,
      lectures: next.lectures.map((l) =>
        l.done && !l.completion
          ? { ...l, completion: { source: l.source === 'echo360' && (l.watchedFraction ?? 0) >= 0.9 ? 'coverage' : 'app', at: l.doneAt ?? new Date(0).toISOString() } }
          : l,
      ),
    };
  }

  next = {
    ...next,
    version: SCHEMA_VERSION,
    sessions: next.sessions ?? [],
    availability: { ...next.availability, overrides: next.availability?.overrides ?? {} },
    prefs: withDefaultPrefs(next.prefs),
    bookmarks: next.bookmarks ?? [],
    notes: next.notes ?? [],
    confusions: next.confusions ?? [],
    resourceEdits: next.resourceEdits ?? {},
    inbox: next.inbox ?? { seen: {}, dismissed: {} },
  };
  return next;
}

/** Preferences of a state, with defaults filled. Use this instead of reading state.prefs directly. */
export function prefsOf(s: Pick<AppState, 'prefs'>): Preferences {
  return withDefaultPrefs(s.prefs);
}
