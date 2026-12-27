/** What goes on a share picture. Everything here is already in words the picture prints as they are. */
import type { Look } from '../components/shell/appearance';

/** The one address on the pictures: the public demo the README links to. */
export const ADDRESS = 'mohib314159.github.io/lecture-catchup';

/** Only what the student switched on. Empty by default, and never saved. */
export interface Details {
  name?: string;
  university?: string;
  /** 'Psychology 13': the module's name or code, and its lectures left. */
  modules?: { label: string; left: number }[];
  /** '30 December': the day only, never what is due */
  deadlines?: string[];
}

export interface DamageFacts {
  lectures: number;
  sheets: number;
  /** Study minutes left, the planner's own figure. */
  studyMin: number;
  /** Recording minutes left at normal speed. */
  recordingMin: number;
  /** '12 January', or null when the plan has no end. */
  caughtUp: string | null;
  details: Details;
}

export interface ComebackFacts {
  /** '3 November', and how many lectures were left that evening. */
  then: { day: string; left: number };
  now: number;
  /** Lectures finished since then. More than the fall when new ones came out. */
  watched: number;
  /** Recorded days only, oldest first, ending today. `x` is days since the first. */
  points: { x: number; day: string; left: number }[];
  details: Details;
}

export type { Look };
