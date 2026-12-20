/**
 * Appearance: colour palette (night / stone / paper) and, on Night only, the night-sky backdrop.
 * - The palette is saved in prefs.appearance.palette (synced and backed up with the rest of the state)
 *   and cached in localStorage ('lc:palette') so public/palette-boot.js can apply it before first paint.
 * - The backdrop stays a per-device choice in localStorage ('lc:theme': 'sky' | 'plain').
 * The <html> element carries data-palette, data-theme and the derived data-backdrop the CSS keys on.
 */
import { useEffect } from 'react';
import type { AppState } from '@core';
import { useAppState } from '../../state/store';

export type Palette = 'night' | 'stone' | 'paper';
export type Backdrop = 'sky' | 'plain';

export const PALETTES: Palette[] = ['night', 'stone', 'paper'];
const PALETTE_KEY = 'lc:palette';
const THEME_KEY = 'lc:theme';

export function isPalette(x: unknown): x is Palette {
  return x === 'night' || x === 'stone' || x === 'paper';
}

/** The saved palette, falling back to Night. */
export function paletteOf(s: Pick<AppState, 'prefs'>): Palette {
  const p = s.prefs?.appearance?.palette;
  return isPalette(p) ? p : 'night';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the attribute still applies for this session */
  }
}

export function storedPalette(): Palette {
  const p = read(PALETTE_KEY);
  return isPalette(p) ? p : 'night';
}

export function storedBackdrop(): Backdrop {
  return read(THEME_KEY) === 'plain' ? 'plain' : 'sky';
}

/** Put the attributes on <html>. The sky only exists on Night. */
export function applyAppearance(palette: Palette = storedPalette(), backdrop: Backdrop = storedBackdrop()) {
  if (typeof document === 'undefined') return;
  const d = document.documentElement;
  d.dataset.palette = palette;
  d.dataset.theme = backdrop;
  d.dataset.backdrop = palette === 'night' && backdrop === 'sky' ? 'sky' : 'plain';
  const canvas = getComputedStyle(d).getPropertyValue('--c-canvas').trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && canvas) meta.setAttribute('content', `rgb(${canvas.split(/\s+/).join(',')})`);
}

export function setPaletteLocal(p: Palette) {
  write(PALETTE_KEY, p);
  applyAppearance(p);
}

export function setBackdrop(b: Backdrop) {
  write(THEME_KEY, b);
  applyAppearance(storedPalette(), b);
}

/** Keep <html> in step with the saved palette (state loaded from storage, or synced from the other side). */
export function useAppearanceSync() {
  const palette = useAppState(paletteOf);
  const explicit = useAppState((s) => isPalette(s.prefs?.appearance?.palette));
  useEffect(() => {
    // Before a choice is saved, keep whatever this device cached (it may predate the synced state).
    if (!explicit) {
      applyAppearance();
      return;
    }
    if (storedPalette() !== palette) write(PALETTE_KEY, palette);
    applyAppearance(palette);
  }, [palette, explicit]);
}
