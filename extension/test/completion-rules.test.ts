import { describe, expect, it } from 'vitest';
import { CompletionRules, finalWindowSec, inFinalWindow, type RuleInput } from '../src/echo/completion-rules';
import type { Preferences } from '../../core/src/types';

const PREFS: Preferences['tracking'] = {
  coverageThreshold: 0.9,
  finalWindowMin: 5,
  finalWindowPrompt: true,
  autoTickFinalWindow: false,
  autoTickMinCoverage: 0.5,
};
const T0 = Date.UTC(2026, 11, 18, 14, 0, 0);

function rules() {
  let n = 0;
  return new CompletionRules(() => `ev${++n}`);
}

function input(over: Omit<Partial<RuleInput>, 'prefs'> & { prefs?: Partial<Preferences['tracking']> } = {}): RuleInput {
  const { prefs, ...rest } = over;
  return {
    now: T0,
    positionSec: 0,
    durationSec: 3600,
    coveredSec: 0,
    coverageCompleted: false,
    done: false,
    ...rest,
    prefs: { ...PREFS, ...(prefs ?? {}) },
  };
}

const kinds = (a: { kind: string }[]) => a.map((x) => x.kind);

describe('final window', () => {
  it('is 5 minutes for a normal lecture and at most 25% of a short one', () => {
    expect(finalWindowSec(3600, 5)).toBe(300);
    expect(finalWindowSec(480, 5)).toBe(120); // 8 min recording -> last 2 min
    expect(finalWindowSec(90, 5)).toBe(22.5);
    expect(finalWindowSec(3600, 0)).toBe(0);
    expect(finalWindowSec(undefined, 5)).toBe(0);
    expect(finalWindowSec(Number.POSITIVE_INFINITY, 5)).toBe(0);
    expect(inFinalWindow(3300, 3600, 5)).toBe(true);
    expect(inFinalWindow(3299, 3600, 5)).toBe(false);
  });
});

describe('coverage completion', () => {
  it('emits ONE coverage event when merged coverage first crosses the threshold', () => {
    const r = rules();
    expect(r.step(input({ coveredSec: 3000 }))).toEqual([]);
    const a = r.step(input({ coveredSec: 3240 }));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'emit', event: { id: 'ev1', type: 'complete', source: 'coverage', at: new Date(T0).toISOString() } });
    // Not re-emitted on later ticks, even if the user undid it (done false) before the record marker landed.
    expect(r.step(input({ coveredSec: 3300, done: false }))).toEqual([]);
  });

  it('never emits when the record already carries the sticky marker (reload after undo)', () => {
    expect(rules().step(input({ coveredSec: 3500, coverageCompleted: true }))).toEqual([]);
  });

  it('uses the configured threshold', () => {
    expect(kinds(rules().step(input({ coveredSec: 2900, prefs: { coverageThreshold: 0.8 } })))).toEqual(['emit']);
    expect(rules().step(input({ coveredSec: 3500, prefs: { coverageThreshold: 1 } }))).toEqual([]);
  });

  it('does nothing without a known duration', () => {
    expect(rules().step(input({ durationSec: undefined, coveredSec: 5000, positionSec: 5000 }))).toEqual([]);
  });
});

describe('final-window prompt and auto-tick', () => {
  it('seeking into the final window shows the prompt (auto-tick off); leaving hides it', () => {
    const r = rules();
    expect(r.step(input({ positionSec: 600 }))).toEqual([]);
    expect(kinds(r.step(input({ positionSec: 3400 })))).toEqual(['prompt']);
    expect(r.step(input({ positionSec: 3410 }))).toEqual([]); // once per entry
    expect(kinds(r.step(input({ positionSec: 100 })))).toEqual(['leave']);
    expect(kinds(r.step(input({ positionSec: 3500 })))).toEqual(['prompt']);
  });

  it('no prompt when disabled or already done', () => {
    expect(rules().step(input({ positionSec: 3400, prefs: { finalWindowPrompt: false } }))).toEqual([]);
    expect(rules().step(input({ positionSec: 3400, done: true }))).toEqual([]);
  });

  it('auto-tick with position alone: jumping to the end completes, with an Undo action', () => {
    const r = rules();
    const a = r.step(input({ positionSec: 3590, coveredSec: 20, prefs: { autoTickFinalWindow: true, autoTickMinCoverage: 0 } }));
    expect(kinds(a)).toEqual(['emit', 'auto-ticked']);
    expect(a[0]).toMatchObject({ event: { type: 'complete', source: 'final-window' } });
    expect(r.autoTickedThisPage).toBe(true);
  });

  it('auto-tick that needs prior watching only prompts until enough was covered', () => {
    const p = { autoTickFinalWindow: true, autoTickMinCoverage: 0.5 };
    const r = rules();
    expect(kinds(r.step(input({ positionSec: 3400, coveredSec: 600, prefs: p })))).toEqual(['prompt']);
    expect(r.step(input({ positionSec: 3420, coveredSec: 1700, prefs: p }))).toEqual([]);
    // Coverage reaches 50% while still inside the window: fires then.
    expect(kinds(r.step(input({ positionSec: 3430, coveredSec: 1800, prefs: p })))).toEqual(['emit', 'auto-ticked']);
  });

  it('an Undo is never fought: no second auto-tick on this page, even after re-entering', () => {
    const p = { autoTickFinalWindow: true, autoTickMinCoverage: 0 };
    const r = rules();
    expect(kinds(r.step(input({ positionSec: 3400, prefs: p })))).toEqual(['emit', 'auto-ticked']);
    const undo = r.markEvent(false, T0 + 5000);
    expect(undo).toMatchObject({ type: 'uncomplete', source: 'overlay' });
    expect(r.step(input({ positionSec: 3405, prefs: p }))).toEqual([]);
    r.step(input({ positionSec: 100, prefs: p }));
    expect(kinds(r.step(input({ positionSec: 3500, prefs: p })))).toEqual(['prompt']);
  });

  it('undoing a coverage completion inside the window does not trigger the auto-tick', () => {
    const p = { autoTickFinalWindow: true, autoTickMinCoverage: 0 };
    const r = rules();
    // Coverage completes while inside the window (entered already done -> not armed).
    expect(kinds(r.step(input({ positionSec: 3400, coveredSec: 3300, prefs: p })))).toEqual(['emit']);
    // User undoes (record now has the marker).
    r.markEvent(false, T0 + 1000);
    expect(r.step(input({ positionSec: 3410, coveredSec: 3310, coverageCompleted: true, done: false, prefs: p }))).toEqual([]);
  });

  it('a manual action disarms a pending auto-tick', () => {
    const p = { autoTickFinalWindow: true, autoTickMinCoverage: 0.5 };
    const r = rules();
    expect(kinds(r.step(input({ positionSec: 3400, coveredSec: 100, prefs: p })))).toEqual(['prompt']);
    const mark = r.markEvent(true, T0);
    expect(mark).toMatchObject({ type: 'complete', source: 'overlay' });
    r.markEvent(false, T0 + 1000); // and then changed their mind
    expect(r.step(input({ positionSec: 3410, coveredSec: 1900, prefs: p }))).toEqual([]);
  });

  it('short recordings: a 90 s clip has a 22.5 s window', () => {
    const r = rules();
    expect(r.step(input({ durationSec: 90, positionSec: 60 }))).toEqual([]);
    expect(kinds(r.step(input({ durationSec: 90, positionSec: 70 })))).toEqual(['prompt']);
  });

  it('event ids are unique per action', () => {
    const r = rules();
    const ids = [r.markEvent(true, T0).id, r.markEvent(false, T0).id, r.markEvent(true, T0).id];
    expect(new Set(ids).size).toBe(3);
  });
});
