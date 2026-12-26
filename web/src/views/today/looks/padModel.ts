/** Pure helpers for the tear-off pad: the paper colour of a module and how thick each strip under the sheet is. */
import { DARK_PAPERS, paperSlot } from '@core/looks';

/**
 * One paper colour per core module colour, bright enough for dark ink. The teal slot comes out coral and the
 * olive one clay: there is no green or teal on the pad.
 */
export const PAPERS = ['#6A94F7', '#FF7F6B', '#FFB52E', '#F58FBB', '#BB91FF', '#6EC1F2', '#DDB397'];
export const PAD_INK = '#1c1a17';
/** The plain sheet of a finished or empty day. */
export const BLANK = '#ffffff';
export const DARK_BLANK = '#38302c';

/** By the stored colour when it is one of the core seven, else by the module's place in the list. */
export function paperOf(color: string | undefined, place: number, dark = false): string {
  return (dark ? DARK_PAPERS : PAPERS)[paperSlot(color, place)];
}

/** Pixels per minute when there is room. */
const PER_MIN = 0.76;

export interface Stack {
  /** A height for each strip that is shown. */
  heights: number[];
  /** Strips folded into "and N more". */
  folded: number;
}

/**
 * Strips are as thick as their minutes, never under `min`. Too much for `budget`: all thin down together, and
 * when even the thinnest do not fit, the last ones are folded away.
 */
export function stripStack(minutes: number[], budget: number, min = 26): Stack {
  const room = Math.floor(budget / min);
  // Keep at least five on show, and never fold a single strip (the "and 1 more" strip would take its room).
  const shown = minutes.length <= Math.max(room, 6) ? minutes.length : Math.max(5, room - 1);
  const list = minutes.slice(0, shown);
  const at = (k: number) => list.map((m) => Math.max(min, Math.round(m * k)));
  const total = (hs: number[]) => hs.reduce((a, h) => a + h, 0);
  let k = PER_MIN;
  let heights = at(k);
  while (total(heights) > budget && heights.some((h) => h > min)) heights = at((k *= 0.92));
  return { heights, folded: minutes.length - shown };
}
