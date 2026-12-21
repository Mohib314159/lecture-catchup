// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextSteps } from './NextSteps';
import { actions, getState } from '../../state/store';

beforeEach(() => {
  localStorage.clear();
  actions.resetToSample();
});
afterEach(cleanup);

describe('NextSteps', () => {
  it('offers the next open sheet in the same module', () => {
    const st = getState();
    const a = st.sheets[0];
    const others = st.sheets.filter((s) => s.id !== a.id);
    for (const s of st.sheets) actions.updateSheet(s.id, { sample: undefined, done: s.id === a.id ? false : true, moduleId: a.moduleId });
    actions.updateSheet(others[0].id, { done: false, title: 'Assignment 9', afterLecture: 4 });
    actions.updateSheet(others[1].id, { done: false, title: 'Assignment 3', afterLecture: 4 });
    render(<NextSteps sheet={getState().sheets.find((s) => s.id === a.id)!} />);
    expect(screen.getByRole('button', { name: /Next sheet in .*: Assignment 3/ })).toBeTruthy();
  });
});
