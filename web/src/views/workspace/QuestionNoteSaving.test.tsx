// @vitest-environment jsdom
/** A question's note: a box left open elsewhere must never undo it, and closing the page straight after typing keeps it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuestionDetail } from './QuestionDetail';
import { actions, getState } from '../../state/store';
import { questionActions } from '../../state/questions';
import { useAppState } from '../../state/store';

let sheetId = '';
const question = () => getState().sheets.find((s) => s.id === sheetId)!.questions![0];
function Live() {
  const sheet = useAppState((s) => s.sheets.find((x) => x.id === sheetId)!);
  return <QuestionDetail sheet={sheet} question={sheet.questions![0]} index={0} total={1} totalSec={0} />;
}
const box = () => screen.getByRole('textbox', { name: /note/i }) as HTMLTextAreaElement;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem('lc:ws:details', '1');
  actions.resetToSample();
  sheetId = getState().sheets.find((s) => !s.done)!.id;
  questionActions.quickSetup(sheetId, 1);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the note on a question', () => {
  it('shows what was written elsewhere and does not wipe it on blur or when closed', () => {
    const view = render(<Live />);
    act(() => questionActions.update(sheetId, question().id, { note: 'from the other window' }));
    expect(box().value).toBe('from the other window');
    fireEvent.focus(box());
    fireEvent.blur(box());
    view.unmount();
    expect(question().note).toBe('from the other window');
  });

  it('is saved when the page goes away before the pause in typing', () => {
    render(<Live />);
    fireEvent.change(box(), { target: { value: 'quick thought' } });
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(question().note).toBe('quick thought');
  });
});
