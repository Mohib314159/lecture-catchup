// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { DARK_PAPERS } from '@core/looks';
import { BLANK, DARK_BLANK, PAPERS } from '../../views/today/looks/padModel';
import { shownPalette, type Shade } from './appearance';

/**
 * Every ink on every paper it is printed on, for the pad and LaTeX looks, light and dark, read from the stylesheets
 * themselves. Text needs 4.5 to 1. Lines, boxes, marks and large numbers need 3 to 1.
 */
type Rgb = number[];
type PaperLook = 'pad' | 'proof';
// Read from disk: a test run hands out stylesheets empty.
const { readFileSync } = (await import(/* @vite-ignore */ `node:${'fs'}`)) as { readFileSync(path: string, encoding: 'utf8'): string };
const SHEETS = ['styles/index', 'components/shell/topnav', ...['band', 'pad', 'proof', 'proofNav'].map((f) => `views/today/looks/${f}`), 'views/workspace/sheetbar', 'views/welcome/welcome'];
const CSS = SHEETS.map((f) => readFileSync(`src/${f}.css`, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const RULES = [...CSS.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body], at) => {
  const vars = [...body.matchAll(/(--[\w-]+):\s*([^;]+)/g)].map((m) => [m[1], m[2].trim()] as const);
  return vars.length ? selectors.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), vars, at })) : [];
});

/** The custom properties on `part` (a class inside the page) once the cascade is done. */
function tokens(look: PaperLook, shade: Shade, part = ''): Map<string, string> {
  const palette = shownPalette(look, 'stone', shade);
  const page = document.createElement('html');
  page.dataset.look = look;
  page.dataset.palette = palette;
  page.innerHTML = '<body><div class="wl"><div class="tb-top"></div></div><div class="pd"></div><div class="pf"></div><div class="sb"></div></body>';
  const out = new Map<string, string>();
  for (const el of part ? [page, page.querySelector(part)!] : [page])
    RULES.filter((r) => r.selector === ':root' ? el === page : /^(html|\.)/.test(r.selector) && !r.selector.includes('::') && el.matches(r.selector))
      .sort((a, b) => weight(a.selector) - weight(b.selector) || a.at - b.at)
      .forEach((r) => r.vars.forEach(([k, v]) => out.set(k, v)));
  return out;
}
const weight = (selector: string) => (selector.match(/[[.:](?!not|is|has|where)/g) ?? []).length;

function color(value: string, on: Map<string, string>): Rgb {
  const v = value.replace(/var\((--[\w-]+)\)/g, (_, k: string) => on.get(k) ?? 'missing').trim();
  if (v.includes('var(')) return color(v, on);
  if (v.startsWith('#')) return hex(v);
  const n = v.replace(/^rgb\(|\)$/g, '').split(/[\s/]+/).map(Number);
  if (n.length < 3 || n.some(Number.isNaN)) throw new Error(`No colour in "${value}"`);
  return n.slice(0, 3);
}
const hex = (h: string): Rgb => (h.length === 4 ? [...h.slice(1)].map((c) => parseInt(c + c, 16)) : [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
const linear = (c: Rgb) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const light = (c: Rgb) => linear(c).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: Rgb, b: Rgb) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
function oklab(c: Rgb): [number, number, number] {
  const [r, g, b] = linear(c);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function check(t: Map<string, string>, inks: string[], papers: string[], least: number, name: string) {
  for (const ink of inks) for (const paper of papers) expect(contrast(color(`var(${ink})`, t), color(`var(${paper})`, t)), `${name}: ${ink} on ${paper}`).toBeGreaterThanOrEqual(least);
}

const GROUNDS = ['--c-canvas', '--c-surface', '--c-raised', '--c-overlay'];
const MODS = [1, 2, 3, 4, 5, 6, 7].map((n) => `--c-mod${n}`);

for (const look of ['pad', 'proof'] as const)
  for (const shade of ['light', 'dark'] as const) {
    const name = `${look} ${shade}`;
    describe(name, () => {
      const page = tokens(look, shade);

      it('text on every page', () => {
        check(page, ['--c-ink', '--c-ink-2', '--c-ink-3', '--c-bad', '--c-warn', '--c-good'], GROUNDS, 4.5, name);
        check(page, ['--c-accent'], ['--c-canvas', '--c-surface', '--c-raised'], 4.5, name);
        check(page, ['--c-accent-ink'], ['--c-accent'], 4.5, name);
        check(page, MODS, ['--c-canvas', '--c-surface'], 3, name);
        check(page, ['--focus'], GROUNDS, 3, name);
        if (shade === 'dark') check(page, ['--c-line-strong', '--c-ink-4'], ['--c-canvas'], 3, name);
      });

      it('the sheet workspace bar', () => {
        const bar = tokens(look, shade, '.sb');
        check(bar, ['--sb-ink'], ['--sb-bg', '--sb-btn'], 4.5, name);
        check(bar, ['--sb-on'], ['--sb-ink'], 4.5, name);
        if (look === 'proof') check(bar, ['--sb-red', '--sb-skip', '--sb-line'], ['--sb-bg'], 3, name);
        else if (shade === 'dark') check(bar, ['--sb-done'], ['--sb-left'], 3, name);
      });

      if (look === 'pad')
        it('Today: every sheet of the pad', () => {
          const pd = tokens(look, shade, '.pd');
          const ink = color('var(--pd-ink)', pd);
          for (const paper of shade === 'dark' ? [...DARK_PAPERS, DARK_BLANK] : [...PAPERS, BLANK]) expect(contrast(ink, hex(paper)), `${name}: ink on ${paper}`).toBeGreaterThanOrEqual(4.5);
          check(pd, ['--pd-on'], ['--pd-ink', '--pd-go-hover'], 4.5, name);
          check(pd, ['--pd-fold-ink'], ['--pd-fold', '--pd-fold-blank'], 4.5, name);
        });
      else
        it('Today: the page and its boxes', () => {
          const pf = tokens(look, shade, '.pf');
          check(pf, ['--pf-ink', '--pf-soft', '--pf-red'], ['--pf-paper', '--pf-sel'], 4.5, name);
          check(pf, ['--pf-paper'], ['--pf-ink', '--pf-go-hover'], 4.5, name);
          check(pf, ['--pf-box', '--px-on'], ['--pf-paper'], 3, name);
          if (shade === 'dark') check(pf, ['--px-off', '--px-two', '--pf-off'], ['--pf-paper'], 3, name);
        });

      if (shade === 'dark')
        it('the first screens', () => check(tokens(look, shade, '.tb-top'), ['--tb-ink'], ['--tb-band'], 4.5, name));
    });
  }

describe('the dark colours', () => {
  it('LaTeX is grey and one red: no purple, no blue-black', () => {
    const t = tokens('proof', 'dark');
    for (const k of [...GROUNDS, '--c-line', '--c-line-strong']) expect(new Set(color(`var(${k})`, t)).size, k).toBe(1);
    for (const k of ['--c-ink', '--c-ink-2', '--c-ink-3', '--c-ink-4', '--c-accent', '--focus', '--px-two']) {
      const [, a, b] = oklab(color(`var(${k})`, t));
      expect(Math.hypot(a, b), k).toBeLessThan(0.02);
      expect(b, k).toBeGreaterThanOrEqual(0);
    }
  });

  it('the dark papers are deep, never vivid, never green or teal, and no two look the same', () => {
    const labs = DARK_PAPERS.map((p) => oklab(hex(p)));
    labs.forEach(([l, a, b], i) => {
      expect(l, DARK_PAPERS[i]).toBeGreaterThan(0.38);
      expect(l, DARK_PAPERS[i]).toBeLessThan(0.54);
      expect(Math.hypot(a, b), DARK_PAPERS[i]).toBeLessThan(0.14);
      const [r, g, bl] = hex(DARK_PAPERS[i]);
      expect(g > r && g >= bl, DARK_PAPERS[i]).toBe(false);
      for (let j = 0; j < i; j++) expect(Math.hypot(l - labs[j][0], a - labs[j][1], b - labs[j][2]), `${DARK_PAPERS[i]} and ${DARK_PAPERS[j]}`).toBeGreaterThan(0.08);
    });
  });
});
