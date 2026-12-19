/**
 * Deadline risk forecasting. OWNER: planner agent.
 * CONTRACT: used by Today and the Inbox.
 */
import type { AppState, ISODate, ModuleId } from './types';

export interface DeadlineRisk {
  /** Stable id of the deadline: sheet id or `moodle-event:<id>`. */
  id: string;
  title: string;
  moduleId?: ModuleId;
  dueDate: ISODate;
  /** True when the date came from Moodle/user (not estimated). */
  confirmed: boolean;
  /** Minutes of work that must happen before the deadline (prerequisite lectures + the item itself). */
  requiredMin: number;
  /** Study minutes available from today up to the deadline. */
  availableMin: number;
  /** requiredMin - availableMin (>0 means it cannot fit as things stand). */
  shortfallMin: number;
  level: 'ok' | 'tight' | 'at-risk' | 'impossible' | 'overdue';
  /** Plain-English actions that would resolve the risk. */
  suggestions: string[];
}

export function deadlineRisks(_state: AppState, _today: ISODate): DeadlineRisk[] {
  return [];
}
