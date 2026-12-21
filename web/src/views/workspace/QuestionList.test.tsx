import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProblemSheet } from '@core';

const openAssistant = vi.fn();
vi.mock('../../state/assistant', () => ({ openAssistant: (o: unknown) => openAssistant(o) }));

import { QuestionList } from './QuestionList';

const sheet = {
  id: 's1',
  title: 'Sheet 1',
  questions: [
    { id: 'q1', label: '1', status: 'attempting', activeSec: 0 },
    { id: 'q2', label: '2', status: 'not-started', activeSec: 0 },
  ],
} as unknown as ProblemSheet;

Element.prototype.scrollIntoView = vi.fn();

afterEach(() => {
  cleanup();
  openAssistant.mockClear();
});

describe('QuestionList Hint button', () => {
  it('opens the assistant for that question without revisiting or touching the timer', () => {
    const onRevisit = vi.fn();
    render(<QuestionList sheet={sheet} currentId="q1" running liveSec={() => 0} onRevisit={onRevisit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hint for question 2' }));
    expect(openAssistant).toHaveBeenCalledWith({ action: 'hint', questionId: 'q2', viaHint: true });
    expect(onRevisit).not.toHaveBeenCalled();
  });
});
