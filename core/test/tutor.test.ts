import { describe, expect, it } from 'vitest';
import { buildPrompt, nextUnlockInSec, normalizeUnlockMin, unlockLevel } from '../src/tutor';

const ctx = {
  moduleName: 'Algebra 3',
  sheetTitle: 'Sheet 2',
  questionLabel: '3b',
  questionText: 'Show that every subgroup of index 2 is normal.',
  attempt: 'Let H have index 2, so G = H u gH.',
  confusion: 'not sure why left cosets equal right cosets',
};

describe('unlock maths', () => {
  const m: [number, number, number] = [10, 20, 40];
  it('levels at the thresholds', () => {
    expect(unlockLevel(0, m)).toBe(0);
    expect(unlockLevel(599, m)).toBe(0);
    expect(unlockLevel(600, m)).toBe(1);
    expect(unlockLevel(1199, m)).toBe(1);
    expect(unlockLevel(1200, m)).toBe(2);
    expect(unlockLevel(2400, m)).toBe(3);
    expect(unlockLevel(99999, m)).toBe(3);
  });
  it('countdown to next level', () => {
    expect(nextUnlockInSec(0, m)).toBe(600);
    expect(nextUnlockInSec(540, m)).toBe(60);
    expect(nextUnlockInSec(600, m)).toBe(600);
    expect(nextUnlockInSec(2399.2, m)).toBe(1);
    expect(nextUnlockInSec(2400, m)).toBeNull();
  });
  it('is robust to bad input', () => {
    expect(unlockLevel(-5, m)).toBe(0);
    expect(unlockLevel(NaN, m)).toBe(0);
    expect(normalizeUnlockMin([30, 5, NaN])).toEqual([30, 30, 40]);
    expect(unlockLevel(600, undefined)).toBe(1);
    expect(unlockLevel(0, [0, 5, 10])).toBe(1);
  });
});

describe('prompts', () => {
  it('includes exactly the supplied context', () => {
    for (const lv of [1, 2, 3] as const) {
      const p = buildPrompt(lv, ctx);
      expect(p).toContain('Algebra 3');
      expect(p).toContain('Show that every subgroup of index 2 is normal.');
      expect(p).toContain('G = H u gH');
      expect(p).toContain('left cosets equal right cosets');
      expect(p).toContain('second-year undergraduate mathematics at Warwick');
      expect(p).toMatch(/no more than I asked/);
    }
  });
  it('levels 1 and 2 never request a solution', () => {
    for (const lv of [1, 2] as const) {
      const p = buildPrompt(lv, ctx);
      expect(p).not.toMatch(/complete worked solution/i);
      expect(p).toMatch(/Do not (give|write)/);
    }
    expect(buildPrompt(1, ctx)).toMatch(/ONE small nudge/);
    expect(buildPrompt(2, ctx)).toMatch(/more specific hint/);
  });
  it('level 3 explicitly asks for the full solution', () => {
    expect(buildPrompt(3, ctx)).toMatch(/explicitly asking for a complete worked solution/);
  });
  it('handles empty attempt and omits missing sections', () => {
    const p = buildPrompt(1, { questionText: 'Q', attempt: '  ' });
    expect(p).toContain('Nothing written down yet');
    expect(p).not.toContain('Module:');
    expect(p).not.toContain('confusing');
  });
});
