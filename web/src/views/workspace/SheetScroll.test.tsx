// @vitest-environment jsdom
/** Following the current question in the list never pushes the timer or the summary off the screen. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ProblemSheet } from '@core';
import { makeQuestions } from '@core/questions';
import { QuestionList } from './QuestionList';

const sheet = { id: 's', moduleId: 'm', title: 'Sheet', questions: makeQuestions(9) } as ProblemSheet;
const ids = sheet.questions!.map((q) => q.id);
afterEach(cleanup);

function setup(current?: string) {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const view = (id?: string) => (
    <div data-sheet-panel="">
      <div data-lapcard="" />
      <QuestionList sheet={sheet} currentId={id} running liveSec={() => 0} onRevisit={() => {}} />
    </div>
  );
  const r = render(view(current));
  const panel = r.container.firstElementChild as HTMLElement;
  const card = panel.querySelector('[data-lapcard]') as HTMLElement;
  /** Where the card's lower edge is, the panel's top being 0. */
  const cardAt = (bottom: number) => (card.getBoundingClientRect = () => ({ bottom }) as DOMRect);
  scroll.mockClear();
  return { scroll, panel, cardAt, show: (id?: string) => r.rerender(view(id)) };
}

describe('the question list follows without taking the timer away', () => {
  it('stays put while the timer is on screen, and follows once it is not', () => {
    const s = setup(ids[0]);
    s.cardAt(300);
    s.show(ids[7]);
    expect(s.scroll).not.toHaveBeenCalled();
    s.cardAt(-40);
    s.show(ids[8]);
    expect(s.scroll).toHaveBeenCalled();
  });

  it('goes back to the top for the summary and for going back to a question', () => {
    const s = setup(ids[8]);
    s.panel.scrollTop = 400;
    s.show(undefined);
    expect(s.panel.scrollTop).toBe(0);
    s.panel.scrollTop = 400;
    s.show(ids[1]);
    expect(s.panel.scrollTop).toBe(0);
  });
});
