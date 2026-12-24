import { describe, expect, it } from 'vitest';
import { MODULE_COLORS } from '../src/sample';
import { bandColours, contrast, toOklch } from '../src/bandColours';

describe('module bands', () => {
  it('draws the second module in coral, not its stored teal', () => {
    expect(bandColours('#5FC4B4')).toEqual({ band: '#ff754a', ink: '#1c0905', track: '#c33c00' });
  });

  it('reads at 7:1 or better on every module colour and on any colour a student picks', () => {
    const any = Array.from({ length: 72 }, (_, i) => {
      const h = i * 5;
      const f = (n: number) => {
        const k = (n + h / 30) % 12;
        return Math.round(255 * (0.5 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
      };
      return `#${f(0)}${f(8)}${f(4)}`;
    });
    for (const c of [...MODULE_COLORS, ...any, '#000000', '#ffffff', '#808080']) {
      const b = bandColours(c)!;
      expect(contrast(b.band, b.ink), c).toBeGreaterThanOrEqual(7);
      expect(contrast('#ffffff', b.ink), c).toBeGreaterThanOrEqual(7);
    }
  });

  it('gives every module the same weight, with yellows lifted out of the olive range', () => {
    for (const c of MODULE_COLORS) {
      const [L, , H] = toOklch(bandColours(c)!.band)!;
      if (H > 60 && H < 130) expect(L, c).toBeGreaterThan(0.81);
      else expect(Math.abs(L - 0.77), c).toBeLessThan(0.055); // coral is a touch deeper
    }
  });

  it('leaves the module without a usable colour to the neutral band', () => {
    expect(bandColours(undefined)).toBeNull();
    expect(bandColours('rgb(var(--c-ink-3))')).toBeNull();
  });
});
