/** The dark tear-off pad's papers: used by Today and by the small pad that rests on a lecture. */
import { MODULE_COLORS } from './sample';

/**
 * One deep paper per core module colour, for light ink: midnight, oxblood, burnt ochre, dusty rose, plum, slate
 * and umber. Dark and middling papers take turns, so two next to each other never look the same.
 */
export const DARK_PAPERS = ['#364b7e', '#81282f', '#8d5b1c', '#944f63', '#673477', '#506580', '#694b36'];

const CORE = MODULE_COLORS.map((c) => c.toLowerCase());

/** Which paper a module gets: by its stored colour when that is one of the core seven, else by its place in the list. */
export function paperSlot(color: string | undefined, place: number): number {
  const i = CORE.indexOf((color ?? '').toLowerCase());
  return (i >= 0 ? i : Math.max(0, place)) % CORE.length;
}
