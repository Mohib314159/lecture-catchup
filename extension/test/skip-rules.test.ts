import { describe, expect, it } from 'vitest';
import { coveredWithIntro, decideIntroSkip, decideOutro, introSkipSec, skipSettings } from '../src/echo/skip-rules';

describe('skipSettings fallbacks', () => {
  it('defaults 5 / 15 / true / 8', () => {
    expect(skipSettings(undefined)).toEqual({ introMin: 5, minDurationMin: 15, autoAdvance: true, delaySec: 8 });
    expect(skipSettings({ skipIntroMin: 2, autoAdvance: false, autoAdvanceDelaySec: 3 })).toMatchObject({ introMin: 2, autoAdvance: false, delaySec: 3 });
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
