/** The slice of toast, on the page and on the picture: one outline and seven settings, from bread to charcoal. */
import type { Level } from './model';

/** In a 200 by 200 box. */
export const SLICE = 'M36 192Q20 192 20 176L20 94C2 85 0 61 9 45C21 22 54 10 100 10C146 10 179 22 191 45C200 61 198 85 180 94L180 176Q180 192 164 192Z';
export const CRUST_WIDTH = 11;

/** `mark` is burnt into the light ones and scraped out of the dark ones. */
export const SHADES: Record<Level, { crumb: string; crust: string; mark: string }> = {
  0: { crumb: '#f7ead0', crust: '#d9b27a', mark: '#c79a5e' },
  1: { crumb: '#f2d9a6', crust: '#c89350', mark: '#a86f30' },
  2: { crumb: '#e6b971', crust: '#a96f31', mark: '#7a4719' },
  3: { crumb: '#cf8f43', crust: '#864e1d', mark: '#54290c' },
  4: { crumb: '#a0602a', crust: '#5d3113', mark: '#351705' },
  5: { crumb: '#643618', crust: '#35190a', mark: '#d9ab74' },
  6: { crumb: '#2b1d18', crust: '#120b0a', mark: '#b9a699' },
};
