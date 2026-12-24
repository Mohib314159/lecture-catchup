// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import boot from '../../../public/palette-boot.js?raw';
import { applyAppearance, LIGHT_LOOKS, LOOKS, PALETTES, setLookLocal, setPaletteLocal, shownPalette, storedPalette } from './appearance';

const attr = (k: 'look' | 'palette' | 'backdrop') => document.documentElement.dataset[k];

describe('a light look shows Paper', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the saved palette for when another look is picked', () => {
    setPaletteLocal('stone');
    setLookLocal('pad');
    expect(attr('palette')).toBe('paper');
    expect(storedPalette()).toBe('stone');
    setLookLocal('band');
    expect(attr('palette')).toBe('stone');
  });

  it('stays on Paper when the palette is changed or applied again underneath', () => {
    setLookLocal('pad');
    setPaletteLocal('night');
    applyAppearance();
    expect(attr('palette')).toBe('paper');
    expect(attr('backdrop')).toBe('plain');
  });

  it('the boot script agrees before first paint, for every look and palette', () => {
    for (const look of LOOKS)
      for (const palette of PALETTES) {
        localStorage.setItem('lc:look', look);
        localStorage.setItem('lc:palette', palette);
        new Function(boot)();
        expect(attr('look')).toBe(look);
        expect(attr('palette')).toBe(shownPalette(look, palette));
      }
    expect(LIGHT_LOOKS).toEqual(['pad', 'proof']);
  });
});
