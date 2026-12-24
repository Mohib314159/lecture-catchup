/**
 * Appearance: the look (layout of Today and the menu), the colour palette (night / stone / paper) and, on the
 * original look with Night only, the night-sky backdrop.
 * - Look and palette are saved in prefs.appearance (synced and backed up with the rest of the state) and cached
 *   in localStorage ('lc:look', 'lc:palette') so public/palette-boot.js can apply them before first paint.
 * - The backdrop stays a per-device choice in localStorage ('lc:theme': 'sky' | 'plain').
 * The <html> element carries data-look, data-palette, data-theme and the derived data-backdrop the CSS keys on.
 */
import { useEffect } from 'react';
import type { AppState } from '@core';
import { useAppState } from '../../state/store';

export type Look = 'band' | 'classic';
export type Palette = 'night' | 'stone' | 'paper';
export type Backdrop = 'sky' | 'plain';

export const LOOKS: Look[] = ['band', 'classic'];
export const PALETTES: Palette[] = ['night', 'stone', 'paper'];
const LOOK_KEY = 'lc:look';
const PALETTE_KEY = 'lc:palette';
const THEME_KEY = 'lc:theme';

export function isLook(x: unknown): x is Look {
  return (LOOKS as unknown[]).includes(x);
}

export function isPalette(x: unknown): x is Palette {
  return x === 'night' || x === 'stone' || x === 'paper';
}

/** The saved look, falling back to the default. */
export function lookOf(s: Pick<AppState, 'prefs'>): Look {
  const l = s.prefs?.appearance?.look;
  return isLook(l) ? l : 'band';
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

export function storedLook(): Look {
  const l = read(LOOK_KEY);
  return isLook(l) ? l : 'band';
}

export function storedPalette(): Palette {
  const p = read(PALETTE_KEY);
  return isPalette(p) ? p : 'night';
}

export function storedBackdrop(): Backdrop {
  return read(THEME_KEY) === 'plain' ? 'plain' : 'sky';
}

/** Put the attributes on <html>. The sky only exists on the original look with Night. */
export function applyAppearance(palette: Palette = storedPalette(), backdrop: Backdrop = storedBackdrop(), look: Look = storedLook()) {
  if (typeof document === 'undefined') return;
  const d = document.documentElement;
  d.dataset.look = look;
  d.dataset.palette = palette;
  d.dataset.theme = backdrop;
  d.dataset.backdrop = look === 'classic' && palette === 'night' && backdrop === 'sky' ? 'sky' : 'plain';
  const canvas = getComputedStyle(d).getPropertyValue('--c-canvas').trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && canvas) meta.setAttribute('content', `rgb(${canvas.split(/\s+/).join(',')})`);
}

export function setLookLocal(l: Look) {
  write(LOOK_KEY, l);
  applyAppearance(storedPalette(), storedBackdrop(), l);
}

export function setPaletteLocal(p: Palette) {
  write(PALETTE_KEY, p);
  applyAppearance(p);
}

export function setBackdrop(b: Backdrop) {
  write(THEME_KEY, b);
  applyAppearance(storedPalette(), b);
}

export const useLook = (): Look => useAppState(lookOf);

/** Keep <html> in step with the saved look and palette (state loaded from storage, or synced from the other side). */
export function useAppearanceSync() {
  const look = useAppState(lookOf);
  const palette = useAppState(paletteOf);
  const explicit = useAppState((s) => isPalette(s.prefs?.appearance?.palette));
  useEffect(() => {
    if (storedLook() !== look) write(LOOK_KEY, look);
    // Before a palette is saved, keep whatever this device cached (it may predate the synced state).
    if (explicit && storedPalette() !== palette) write(PALETTE_KEY, palette);
    applyAppearance(explicit ? palette : storedPalette(), storedBackdrop(), look);
  }, [look, palette, explicit]);
}
