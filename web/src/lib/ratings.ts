/** How cooked: the names the public page (web/cooked) and the app's own page give to the same planner answer. */
import type { Plan } from '@core';

export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const RATINGS: Record<Level, { name: string; line: string }> = {
  0: { name: 'Still bread', line: 'You are fine. You may have come for the toast.' },
  1: { name: 'Slightly warm', line: 'A few quiet evenings and this never happened.' },
  2: { name: 'Lightly toasted', line: 'It fits, with room for some bad days.' },
  3: { name: 'Golden brown', line: 'It fits. Not much else does.' },
  4: { name: 'Crispy', line: 'So nearly. One of the ways out below does it.' },
  5: { name: 'Well done', line: 'This is not praise. There are ways out below.' },
  6: { name: 'Charcoal', line: 'Trying harder won\u2019t fit this in. The date is the problem, not you.' },
};

/** How much of the time there is this would take. Up to 3 it fits, from 4 it does not: the planner decides which. */
export function levelOf(plan: Plan): Level {
  const load = plan.loadFactor;
  if (plan.feasible) return load <= 0.2 ? 0 : load <= 0.45 ? 1 : load <= 0.75 ? 2 : 3;
  return load <= 1.25 ? 4 : load <= 2 ? 5 : 6;
}
