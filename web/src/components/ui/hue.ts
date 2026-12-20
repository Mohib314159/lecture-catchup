/**
 * Colours that follow the palette.
 * - tok('ink-3') -> 'rgb(var(--c-ink-3))' for inline styles and SVG.
 * - hue(module.color) maps a data colour (module colours are stored as hex) to its palette-tuned
 *   variant: the seven core MODULE_COLORS become --c-mod1..7; any other colour is mixed towards ink
 *   on the light palette (--mod-mix) so it still reads on paper.
 * - tint(color, pct) is a translucent version for tracks and fills.
 */
import { MODULE_COLORS } from '@core';

export type Token =
  | 'canvas' | 'surface' | 'raised' | 'overlay' | 'line' | 'line-strong'
  | 'ink' | 'ink-2' | 'ink-3' | 'ink-4' | 'accent' | 'accent-ink' | 'good' | 'warn' | 'bad';

export const tok = (t: Token, alpha?: number) => (alpha == null ? `rgb(var(--c-${t}))` : `rgb(var(--c-${t}) / ${alpha})`);

const INDEX = new Map(MODULE_COLORS.map((c, i) => [c.toLowerCase(), i + 1]));

export function hue(color: string | undefined | null): string {
  if (!color) return tok('ink-3');
  if (color.startsWith('rgb(var(') || color.startsWith('var(') || color.startsWith('color-mix(')) return color;
  const i = INDEX.get(color.toLowerCase());
  if (i) return `rgb(var(--c-mod${i}))`;
  return `color-mix(in oklab, ${color}, rgb(var(--c-ink)) var(--mod-mix, 0%))`;
}

/** `color` at `pct` percent over transparent, e.g. a track behind a module's progress. */
export const tint = (color: string, pct: number) => `color-mix(in srgb, ${hue(color)} ${pct}%, transparent)`;
