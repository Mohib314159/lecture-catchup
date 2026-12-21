/**
 * Open/closed state of the assistant panel, plus the small push API other screens can call
 * (e.g. the sheet workspace): openAssistant({ action: 'hint' }) or setQuestionText(questionId, text).
 * The panel is closed on every launch and never does anything until the user sends a message.
 */
import { useSyncExternalStore } from 'react';
import type { AssistantAction } from '@core/tutor';

interface PanelState {
  open: boolean;
  /** An action another screen asked for; the composer picks it up once. */
  requested?: AssistantAction;
  /** Opened from a question's Hint button: that press counts as choosing to include its page. */
  viaHint?: boolean;
  /** Question the panel was opened for (does not touch the lap timer or the selected question). */
  questionId?: string;
  /** Bumped by requests so the composer can focus. */
  seq: number;
}

let state: PanelState = { open: false, seq: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function openAssistant(opts: { action?: AssistantAction; questionId?: string; viaHint?: boolean } = {}): void {
  state = { open: true, requested: opts.action ?? state.requested, viaHint: opts.viaHint, questionId: opts.questionId, seq: state.seq + 1 };
  emit();
}

export function closeAssistant(): void {
  state = { ...state, open: false };
  emit();
}

export function toggleAssistant(): void {
  if (state.open) closeAssistant();
  else openAssistant();
}

/** The composer took the requested action. */
export function takeRequestedAction(): { action: AssistantAction; includePage: boolean } | undefined {
  const a = state.requested;
  if (!a) return undefined;
  const includePage = !!state.viaHint;
  state = { ...state, requested: undefined, viaHint: undefined };
  return { action: a, includePage };
}

export function useAssistantPanel(): PanelState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/* ---- question text pushed by the workspace (e.g. what the user selected in the PDF) ---- */

let texts: Record<string, string> = {};
const textListeners = new Set<() => void>();

/** Tell the assistant the statement of a question (selected PDF text). Kept in memory only. */
export function setQuestionText(questionId: string, text: string): void {
  const t = text.trim();
  if (!questionId || texts[questionId] === t) return;
  texts = { ...texts, [questionId]: t };
  textListeners.forEach((l) => l());
}

export function useQuestionTextOverride(questionId: string | undefined): string | undefined {
  return useSyncExternalStore(
    (l) => {
      textListeners.add(l);
      return () => textListeners.delete(l);
    },
    () => (questionId ? texts[questionId] : undefined),
    () => undefined,
  );
}
