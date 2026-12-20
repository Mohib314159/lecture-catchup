/**
 * How a lecture came to be complete, in words the user can read at a glance. Pure; shared by the
 * Echo360 overlay and the dashboard so both always say the same thing.
 */
import type { Completion } from './types';

export type CompletionKind = 'auto' | 'manual' | 'import';
export interface CompletionLabel {
  kind: CompletionKind;
  text: string;
}

/** `watchedFraction` (0..1) adds the percentage to coverage completions: "Auto-completed · watched 92%". */
export function completionLabel(completion: Pick<Completion, 'source' | 'origin'> | undefined, watchedFraction?: number): CompletionLabel | null {
  if (!completion) return null;
  switch (completion.source) {
    case 'final-window':
      return { kind: 'auto', text: 'Auto-completed · reached the end' };
    case 'coverage': {
      const pct = typeof watchedFraction === 'number' && Number.isFinite(watchedFraction) ? Math.round(Math.max(0, Math.min(1, watchedFraction)) * 100) : undefined;
      return { kind: 'auto', text: pct !== undefined ? `Auto-completed · watched ${pct}%` : 'Auto-completed · watched most of it' };
    }
    case 'overlay':
    case 'app':
      return { kind: 'manual', text: 'Ticked by you' };
    case 'bulk':
      return { kind: 'manual', text: 'Marked in bulk' };
    case 'import':
      if (completion.origin === 'echo-history') return { kind: 'import', text: 'Marked from Echo360 history' };
      return { kind: 'import', text: 'Imported' };
    default:
      return null;
  }
}
