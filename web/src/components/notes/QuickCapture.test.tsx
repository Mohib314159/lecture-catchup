import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuickCapture } from './QuickCapture';
import { getState } from '../../state/store';

describe('QuickCapture', () => {
  afterEach(cleanup);
  it('Shift+N opens, is ignored while typing, and saves a note', () => {
    render(
      <>
        <input data-testid="i" />
        <QuickCapture />
      </>,
    );
    fireEvent.keyDown(screen.getByTestId('i'), { key: 'N', shiftKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(window, { key: 'N', shiftKey: true });
    expect(screen.getByRole('dialog')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Note text'), { target: { value: 'hello $x$' } });
    const before = getState().notes?.length ?? 0;
    fireEvent.click(screen.getByText('Save'));
    expect(getState().notes!.length).toBe(before + 1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('Shift+C opens the confusion form', () => {
    render(<QuickCapture />);
    fireEvent.keyDown(window, { key: 'C', shiftKey: true });
    expect(screen.getByText('What is unclear, and why')).not.toBeNull();
  });
});
