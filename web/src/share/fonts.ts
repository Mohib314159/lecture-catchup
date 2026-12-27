/** The fonts each look's pictures use, loaded before anything is drawn (a canvas never waits for one by itself). */
import type { Look } from './types';

const SETS: Record<Look, { css: () => Promise<unknown[]>; faces: string[] }> = {
  band: { css: () => Promise.all([import('@fontsource-variable/plus-jakarta-sans')]), faces: ['500 40px "Plus Jakarta Sans Variable"', '800 40px "Plus Jakarta Sans Variable"'] },
  classic: { css: () => Promise.all([import('@fontsource-variable/plus-jakarta-sans')]), faces: ['500 40px "Plus Jakarta Sans Variable"', '700 40px "Plus Jakarta Sans Variable"'] },
  pad: {
    css: () => Promise.all([import('@fontsource/besley/latin-900.css'), import('@fontsource/albert-sans/latin-500.css'), import('@fontsource/albert-sans/latin-700.css')]),
    faces: ['900 40px "Besley"', '500 40px "Albert Sans"', '700 40px "Albert Sans"'],
  },
  proof: {
    css: () => Promise.all([import('@fontsource/cmu-serif/latin-500.css'), import('@fontsource/cmu-serif/latin-500-italic.css'), import('@fontsource/cmu-serif/latin-700.css')]),
    faces: ['500 40px "CMU Serif"', 'italic 500 40px "CMU Serif"', '700 40px "CMU Serif"'],
  },
};

const SAMPLE = 'Catch-up 0123456789 \u00d7 \u201c\u2019\u2026\u2013';

/** How long to wait for a stylesheet somebody else has asked for. */
const WAIT_MS = 4000;

export async function loadFonts(look: Look): Promise<void> {
  await SETS[look].css();
  if (!document.fonts) return;
  const until = Date.now() + WAIT_MS;
  // The import comes back at once when the page is already fetching the same stylesheet, and until that is in, there is
  // no font to load: asking gives an empty list, and the picture would be drawn in the wrong one.
  for (const f of SETS[look].faces)
    while ((await document.fonts.load(f, SAMPLE)).length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
}
