/**
 * Delayed ChatGPT help for one question. OWNER: search+tutor agent.
 * CONTRACT (the sheet workspace mounts this in its right-hand panel):
 */
import type { ProblemSheet, SheetQuestion } from '@core';

export interface TutorPanelProps {
  sheet: ProblemSheet;
  question: SheetQuestion;
  /** Active seconds on this question so far (pauses/idle excluded), drives unlocks. */
  activeSec: number;
  /** Text the user selected in the PDF, if any (the question statement). */
  selectedText?: string;
}

export default function TutorPanel(_props: TutorPanelProps) {
  return null;
}
