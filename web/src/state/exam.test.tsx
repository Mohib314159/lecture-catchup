// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, migrateState, withModuleRemoved, type AppState, type Lecture, type Module } from '@core';

const pdf = vi.hoisted(() => ({ lines: new Map<string, string[]>() }));
vi.mock('../integrations/pdf/detect-questions', () => ({
  readPdfLines: async (f: File) => {
    const lines = pdf.lines.get(f.name);
    return lines ? [{ page: 1, lines: lines.map((text, i) => ({ text, x: 72, y: 800 - i * 20 })) }] : null;
  },
}));

import { ToastHost } from '../components/shell/ToastHost';
import ExamView from '../views/exam/ExamView';
import { addPapers, chooseLecture, matchAgain, prepOf, setGrasp } from './exam';
import { actions, getState } from './store';

const module: Module = { id: 'la', name: 'Linear Algebra', color: 'blue', playbackSpeed: 1, overhead: 0, priority: 2 } as Module;
const lecture = (index: number, title: string, done = false): Lecture => ({ id: `l${index}`, moduleId: 'la', index, title, durationMin: 60, watchedFraction: done ? 1 : 0, done, source: 'manual' }) as Lecture;
const lectures = [lecture(1, 'Gaussian elimination'), lecture(2, 'Determinants'), lecture(3, 'Eigenvalues and eigenvectors'), lecture(4, 'Projections and least squares')];
const file = (name: string) => new File(['x'], name, { type: 'application/pdf' });

beforeEach(() => {
  pdf.lines = new Map([
    ['exam_2024.pdf', ['1. Find the eigenvalues and eigenvectors of A. [30 marks]', '2. Compute the determinant of B. [10 marks]']],
    ['exam_2025.pdf', ['1. Fit a line by least squares. [10 marks]', '2. Find the eigenvalues of C. [30 marks]']],
  ]);
  const s: AppState = { ...emptyState('2026-01-05'), modules: [module], lectures };
  actions.importJSON(JSON.stringify(s));
  location.hash = '#/exam/la';
});
afterEach(cleanup);

describe('past papers', () => {
  it('reads each paper, newest first, and says which ones had no questions', async () => {
    expect(await addPapers('la', [file('exam_2024.pdf'), file('exam_2025.pdf'), file('scan.pdf')])).toEqual([
      { name: 'exam 2024', questions: 2 },
      { name: 'exam 2025', questions: 2 },
      { name: 'scan', questions: 0 },
    ]);
    const { papers } = prepOf('la');
    expect(papers.map((p) => p.name)).toEqual(['exam 2025', 'exam 2024']);
    expect(papers[1].questions.map((q) => q.lectures)).toEqual([{ l3: 1 }, { l2: 1 }]);
    await addPapers('la', [file('exam_2024.pdf')]);
    expect(prepOf('la').papers).toHaveLength(2);
  });

  it('keeps the lecture a student chose when matching again, and all of it through a backup', async () => {
    await addPapers('la', [file('exam_2024.pdf')]);
    const { id } = prepOf('la').papers[0];
    chooseLecture('la', id, '1', 'l1');
    chooseLecture('la', id, '2', undefined);
    await matchAgain('la');
    expect(prepOf('la').papers[0].questions.map((q) => q.lectures)).toEqual([{ l1: 1 }, {}]);
    expect(migrateState(JSON.parse(JSON.stringify(getState()))).exams).toEqual(getState().exams);
  });

  it('goes when the module is deleted', async () => {
    await addPapers('la', [file('exam_2024.pdf')]);
    expect(withModuleRemoved(getState(), 'la').exams).toEqual({});
  });
});

describe('the page', () => {
  const first = () => within(screen.getByRole('region', { name: 'Study first' }));

  it('starts by asking for papers, then lists what to study first', async () => {
    render(<ExamView />);
    expect(screen.getByText('Start with past papers')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Past paper PDFs'), { target: { files: [file('exam_2024.pdf'), file('exam_2025.pdf'), file('scan.pdf')] } });
    await waitFor(() => screen.getByText(/No numbered questions found in scan/));
    fireEvent.change(screen.getByLabelText(/Time I have/), { target: { value: '1' } });
    expect(first().getByText('1 lecture covers 75% of the past marks you have left to gain')).toBeTruthy();
    expect(first().getByText('Eigenvalues and eigenvectors')).toBeTruthy();
    expect(first().getByText('Practise exam 2025 Q2, exam 2024 Q1')).toBeTruthy();
    expect(first().getByText(/in order from the first lecture you haven’t done would cover 0%/)).toBeTruthy();
  });

  it('moves on once a lecture is solid, and when a question is moved to another lecture', async () => {
    await addPapers('la', [file('exam_2024.pdf'), file('exam_2025.pdf')]);
    render(<ExamView />);
    fireEvent.change(screen.getByLabelText(/Time I have/), { target: { value: '1' } });
    act(() => setGrasp('la', 'l3', 'solid'));
    expect(first().queryByText('Eigenvalues and eigenvectors')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^exam 2024/ }));
    fireEvent.change(screen.getByLabelText('Lecture for question 1'), { target: { value: 'l1' } });
    expect(first().getByText('Gaussian elimination')).toBeTruthy();
  });

  it('puts a removed paper back with Undo', async () => {
    await addPapers('la', [file('exam_2024.pdf')]);
    render(
      <>
        <ExamView />
        <ToastHost />
      </>,
    );
    fireEvent.click(screen.getByLabelText('Remove exam 2024'));
    expect(prepOf('la').papers).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(prepOf('la').papers).toHaveLength(1);
  });

  it('says so when a paper is a scan, and claims no marks that were not printed', async () => {
    pdf.lines.set('pictures.pdf', ['']);
    pdf.lines.set('essays.pdf', ['Answer ONE question.', '1. Why are eigenvalues useful? Discuss.', '2. Discuss the determinant.']);
    render(<ExamView />);
    fireEvent.change(screen.getByLabelText('Past paper PDFs'), { target: { files: [file('pictures.pdf'), file('essays.pdf')] } });
    await waitFor(() => screen.getByText(/pictures is a scan/));
    const page = document.body.textContent!;
    expect(page).toContain('One paper is not much to go on');
    expect(page).toContain('No marks are printed');
    expect(page).toContain('only have to answer some');
    expect(page).not.toMatch(/\d% of marks|past marks/);
  });
});
