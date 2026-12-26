/**
 * Appearance: the look (layout of Today and the menu), the colour palette (night / stone / paper) and, on the
 * original look with Night only, the night-sky backdrop.
 * - Look, palette and shade are saved in prefs.appearance (synced and backed up with the rest of the state) and cached
 *   in localStorage ('lc:look', 'lc:palette', 'lc:shade') so public/palette-boot.js can apply them before first paint.
 * - The pad and LaTeX looks have their own light and dark colours: light is drawn on 'paper' and dark on 'night', each
 *   with that look's tokens on top (topnav.css). The palette saved for the other looks waits.
 * - The backdrop stays a per-device choice in localStorage ('lc:theme': 'sky' | 'plain').
 * The <html> element carries data-look, data-palette, data-theme and the derived data-backdrop the CSS keys on.
 */
import { useEffect } from 'react';
import type { AppState } from '@core';
import { useAppState } from '../../state/store';

export type Look = 'band' | 'pad' | 'proof' | 'classic';
export type Palette = 'night' | 'stone' | 'paper';
export type Shade = 'light' | 'dark';
export type Backdrop = 'sky' | 'plain';

export const LOOKS: Look[] = ['band', 'pad', 'proof', 'classic'];
/** Looks that are light or dark instead of having a palette. */
export const PAPER_LOOKS: Look[] = ['pad', 'proof'];
export const PALETTES: Palette[] = ['night', 'stone', 'paper'];
const LOOK_KEY = 'lc:look';
const PALETTE_KEY = 'lc:palette';
const SHADE_KEY = 'lc:shade';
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

/** The saved light or dark, falling back to light. */
export const shadeOf = (s: Pick<AppState, 'prefs'>): Shade => (s.prefs?.appearance?.shade === 'dark' ? 'dark' : 'light');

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

export const storedShade = (): Shade => (read(SHADE_KEY) === 'dark' ? 'dark' : 'light');

export function storedBackdrop(): Backdrop {
  return read(THEME_KEY) === 'plain' ? 'plain' : 'sky';
}

/** The palette on screen, which is not the saved one while a paper look is on. */
export function shownPalette(look: Look, saved: Palette, shade: Shade): Palette {
  return PAPER_LOOKS.includes(look) ? (shade === 'dark' ? 'night' : 'paper') : saved;
}

/** Put the attributes on <html>. The sky only exists on the original look with Night. */
export function applyAppearance(palette: Palette = storedPalette(), backdrop: Backdrop = storedBackdrop(), look: Look = storedLook(), shade: Shade = storedShade()) {
  if (typeof document === 'undefined') return;
  const shown = shownPalette(look, palette, shade);
  const d = document.documentElement;
  d.dataset.look = look;
  d.dataset.palette = shown;
  d.dataset.theme = backdrop;
  d.dataset.backdrop = look === 'classic' && shown === 'night' && backdrop === 'sky' ? 'sky' : 'plain';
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

export function setShadeLocal(s: Shade) {
  write(SHADE_KEY, s);
  applyAppearance(undefined, undefined, undefined, s);
}

export function setBackdrop(b: Backdrop) {
  write(THEME_KEY, b);
  applyAppearance(storedPalette(), b);
}

export const useLook = (): Look => useAppState(lookOf);
export const useShade = (): Shade => useAppState(shadeOf);

/** Keep <html> in step with the saved look, palette and shade (state loaded from storage, or synced from the other side). */
export function useAppearanceSync() {
  const look = useAppState(lookOf);
  const palette = useAppState(paletteOf);
  const shade = useAppState(shadeOf);
  const explicit = useAppState((s) => isPalette(s.prefs?.appearance?.palette));
  useEffect(() => {
    if (storedLook() !== look) write(LOOK_KEY, look);
    if (storedShade() !== shade) write(SHADE_KEY, shade);
    // Before a palette is saved, keep whatever this device cached (it may predate the synced state).
    if (explicit && storedPalette() !== palette) write(PALETTE_KEY, palette);
    applyAppearance(explicit ? palette : storedPalette(), storedBackdrop(), look, shade);
  }, [look, palette, shade, explicit]);
}
