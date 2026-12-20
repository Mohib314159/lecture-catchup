import { describe, expect, it } from 'vitest';
import { completionLabel } from '../src/completion-label';

describe('completionLabel', () => {
  it('names every source', () => {
    const at = '2026-12-18T10:00:00.000Z';
    expect(completionLabel({ source: 'final-window' })).toEqual({ kind: 'auto', text: 'Auto-completed · reached the end' });
    expect(completionLabel({ source: 'coverage' }, 0.924)).toEqual({ kind: 'auto', text: 'Auto-completed · watched 92%' });
    expect(completionLabel({ source: 'coverage' })?.text).toBe('Auto-completed · watched most of it');
    expect(completionLabel({ source: 'overlay' })).toEqual({ kind: 'manual', text: 'Ticked by you' });
    expect(completionLabel({ source: 'app' })?.kind).toBe('manual');
    expect(completionLabel({ source: 'bulk' })).toEqual({ kind: 'manual', text: 'Marked in bulk' });
    expect(completionLabel({ source: 'import' })).toEqual({ kind: 'import', text: 'Imported' });
    void at;
  });
  it('is null without a completion and clamps the percentage', () => {
    expect(completionLabel(undefined)).toBeNull();
    expect(completionLabel({ source: 'coverage' }, 1.4)?.text).toBe('Auto-completed · watched 100%');
  });
});
