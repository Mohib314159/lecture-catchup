import { describe, expect, it } from 'vitest';
import { coveredWithIntro, decideIntroSkip, decideOutro, introButtonTarget, introSkipSec, skipSettings } from '../src/echo/skip-rules';
import { contentFraction, trackingFor } from '../../core/src/coverage';

describe('skipSettings fallbacks', () => {
  it('defaults: intro 5 min over 15 min, no jump to the next lecture', () => {
    expect(skipSettings(undefined)).toEqual({ mode: 'auto', introMin: 5, minDurationMin: 15, autoAdvance: false, delaySec: 8 });
    expect(skipSettings({ skipIntroMin: 2, autoAdvance: true, autoAdvanceDelaySec: 3 })).toMatchObject({ introMin: 2, autoAdvance: true, delaySec: 3 });
  });
});

describe('decideIntroSkip', () => {
  const base = { durationSec: 3000, positionSec: 0, prefs: {} };
  it('fresh long recording: seek to 5:00', () => expect(decideIntroSkip(base)).toBe(300));
  it('also from a few seconds in, or a stored position under 30 s', () => {
    expect(decideIntroSkip({ ...base, positionSec: 12, storedPositionSec: 20 })).toBe(300);
  });
  it('never when resuming (stored >= 30 s, or already past 30 s)', () => {
    expect(decideIntroSkip({ ...base, storedPositionSec: 900 })).toBeUndefined();
    expect(decideIntroSkip({ ...base, positionSec: 120 })).toBeUndefined();
  });
  it('off, suppressed, unknown or short recordings do nothing', () => {
    expect(decideIntroSkip({ ...base, prefs: { skipIntroMin: 0 } })).toBeUndefined();
    expect(decideIntroSkip({ ...base, suppressed: true })).toBeUndefined();
    expect(decideIntroSkip({ ...base, durationSec: undefined })).toBeUndefined();
    expect(decideIntroSkip({ ...base, durationSec: 900 })).toBeUndefined(); // exactly 15 min: not longer
    expect(decideIntroSkip({ ...base, durationSec: 901 })).toBeDefined();
  });
  it('honours the configured length', () => expect(decideIntroSkip({ ...base, prefs: { skipIntroMin: 2 } })).toBe(120));
});

describe('intro credit', () => {
  it('introSkipSec is 0 when not applicable', () => {
    expect(introSkipSec(3000, {}, false)).toBe(300);
    expect(introSkipSec(600, {}, false)).toBe(0);
    expect(introSkipSec(3000, {}, true)).toBe(0);
  });
  it('counts the intro as covered without double counting watched intro seconds', () => {
    expect(coveredWithIntro([[300, 1300]], 1000, 300)).toBe(1300);
    expect(coveredWithIntro([[100, 400]], 300, 300)).toBe(400);
    expect(coveredWithIntro([[100, 400]], 300, 0)).toBe(300);
  });
});

describe('decideOutro', () => {
  it('countdown / button / none', () => {
    expect(decideOutro({ hasNextLecture: true, autoAdvance: true })).toBe('countdown');
    expect(decideOutro({ hasNextLecture: true, autoAdvance: false })).toBe('button');
    expect(decideOutro({ hasNextLecture: false, autoAdvance: true })).toBe('none');
  });
});

describe('intro mode', () => {
  const base = { durationSec: 3000, positionSec: 0 };
  it('old data keeps its behaviour: no mode means auto-skip, skipIntroMin 0 means off', () => {
    expect(skipSettings({}).mode).toBe('auto');
    expect(skipSettings({ skipIntroMin: 0 }).mode).toBe('off');
    expect(skipSettings({ skipIntroMin: 0, introMode: 'button' }).mode).toBe('button');
  });
  it('only auto mode ever seeks by itself', () => {
    expect(decideIntroSkip({ ...base, prefs: { introMode: 'auto' } })).toBe(300);
    expect(decideIntroSkip({ ...base, prefs: { introMode: 'button' } })).toBeUndefined();
    expect(decideIntroSkip({ ...base, prefs: { introMode: 'off' } })).toBeUndefined();
  });
});

describe('introButtonTarget (Skip intro button)', () => {
  const b = { durationSec: 3000, positionSec: 0, prefs: { introMode: 'button' as const }, passed: false, dismissed: false };
  it('is offered inside the intro of a long recording and jumps to its end', () => {
    expect(introButtonTarget(b)).toBe(300);
    expect(introButtonTarget({ ...b, positionSec: 120 })).toBe(300); // e.g. resumed into the intro: offered, never forced
  });
  it('hides in the last seconds of the intro, once past it, or when closed', () => {
    expect(introButtonTarget({ ...b, positionSec: 298 })).toBeUndefined();
    expect(introButtonTarget({ ...b, passed: true })).toBeUndefined(); // seeking back to rewatch the intro is left alone
    expect(introButtonTarget({ ...b, dismissed: true })).toBeUndefined();
  });
  it('never on short or unknown recordings, or in the other modes', () => {
    expect(introButtonTarget({ ...b, durationSec: 900 })).toBeUndefined();
    expect(introButtonTarget({ ...b, durationSec: undefined })).toBeUndefined();
    expect(introButtonTarget({ ...b, prefs: { introMode: 'auto' } })).toBeUndefined();
    expect(introButtonTarget({ ...b, prefs: { introMode: 'off' } })).toBeUndefined();
    expect(introButtonTarget({ ...b, prefs: { introMode: 'button', skipIntroMin: 0 } })).toBeUndefined();
  });
  it('is capped at a quarter of the recording, like the auto skip', () => {
    expect(introButtonTarget({ ...b, durationSec: 1000, prefs: { introMode: 'button', skipIntroMin: 8 } })).toBe(250);
  });
});

describe('per-module intro / outro', () => {
  const prefs = { skipIntroMin: 5, finalWindowMin: 5, moduleOverrides: { ma: { introMin: 2, outroMin: 10 }, mb: { introMin: 0 } } };
  it('a module override changes the intro the rules use; other modules keep the defaults', () => {
    expect(decideIntroSkip({ durationSec: 3000, positionSec: 0, prefs: trackingFor(prefs, 'ma') })).toBe(120);
    expect(decideIntroSkip({ durationSec: 3000, positionSec: 0, prefs: trackingFor(prefs, 'mb') })).toBeUndefined();
    expect(decideIntroSkip({ durationSec: 3000, positionSec: 0, prefs: trackingFor(prefs, 'other') })).toBe(300);
    expect(trackingFor(prefs, 'ma').finalWindowMin).toBe(10);
    expect(trackingFor(prefs, 'other')).toBe(prefs);
  });
});

describe('content coverage on the player', () => {
  it('watching everything between the intro and the outro is 100%, however the edges were skipped', () => {
    const rec = { intervals: [[300, 2700]] as [number, number][], coveredSec: 2400, durationSec: 3000 };
    expect(contentFraction(rec, { finalWindowMin: 5 })).toBe(1);
    expect(contentFraction(rec, {})).toBeCloseTo(2400 / 2700); // no outro unless one is set
    expect(contentFraction(rec, { contentCoverage: false })).toBe(0.8);
  });
  it('seeking adds nothing: a jump to the end leaves the content uncovered', () => {
    // The tracker only records played intervals (watch-tracker tests); a seek shows up as a gap.
    const rec = { intervals: [[0, 60], [2990, 3000]] as [number, number][], coveredSec: 70, durationSec: 3000 };
    expect(contentFraction(rec, { finalWindowMin: 5 })).toBe(0);
  });
});
