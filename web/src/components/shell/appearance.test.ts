// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import boot from '../../../public/palette-boot.js?raw';
import { migrateState } from '@core';
import { applyAppearance, LOOKS, PALETTES, PAPER_LOOKS, setLookLocal, setPaletteLocal, setShadeLocal, shadeOf, shownPalette, storedPalette } from './appearance';
import { chooseShade } from './LookPicker';
import { getState, mutate } from '../../state/store';

const attr = (k: 'look' | 'palette' | 'backdrop') => document.documentElement.dataset[k];

describe('the pad and LaTeX are light or dark', () => {
  beforeEach(() => localStorage.clear());

  it('are light until dark is chosen, and leave the saved palette alone', () => {
    setPaletteLocal('stone');
    for (const look of PAPER_LOOKS) {
      setLookLocal(look);
      setShadeLocal('light');
      expect(attr('palette')).toBe('paper');
      setShadeLocal('dark');
      expect(attr('palette')).toBe('night');
      expect(attr('backdrop')).toBe('plain');
      expect(storedPalette()).toBe('stone');
    }
    for (const look of ['band', 'classic'] as const) {
      setLookLocal(look);
      expect(attr('palette')).toBe('stone');
    }
  });

  it('a state saved before the choice existed is light, and a chosen dark is kept with everything else', () => {
    mutate((s) => ({ ...s, prefs: { ...s.prefs!, appearance: { look: 'proof', palette: 'stone' } } }));
    expect(shadeOf(getState())).toBe('light');
    expect(migrateState(getState()).prefs?.appearance).toEqual({ look: 'proof', palette: 'stone' });
    chooseShade('dark');
    expect(getState().prefs?.appearance).toEqual({ look: 'proof', palette: 'stone', shade: 'dark' });
    expect(migrateState(JSON.parse(JSON.stringify(getState()))).prefs?.appearance).toEqual({ look: 'proof', palette: 'stone', shade: 'dark' });
    expect(attr('palette')).toBe('night');
  });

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

  it('the boot script agrees before first paint, for every look, palette and light or dark', () => {
    for (const look of LOOKS)
      for (const palette of PALETTES)
        for (const shade of ['light', 'dark', null] as const) {
          localStorage.setItem('lc:look', look);
          localStorage.setItem('lc:palette', palette);
          if (shade) localStorage.setItem('lc:shade', shade);
          else localStorage.removeItem('lc:shade');
          new Function(boot)();
          expect(attr('look')).toBe(look);
          expect(attr('palette')).toBe(shownPalette(look, palette, shade ?? 'light'));
          const drawn = [attr('palette'), attr('backdrop')];
          applyAppearance();
          expect([attr('palette'), attr('backdrop')]).toEqual(drawn);
        }
    expect(PAPER_LOOKS).toEqual(['pad', 'proof']);
  });
});
