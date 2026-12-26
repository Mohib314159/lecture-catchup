import { describe, expect, it } from 'vitest';
import { bestUse, hasChoice, lectureMatcher, lectureWorth, marksOf, readPaper, type StudyItem } from '../src/exam';
import type { PageLines } from '../src/question-extract';

const page = (n: number, ...lines: (string | [number, string])[]): PageLines => ({ page: n, lines: lines.map((l, i) => (typeof l === 'string' ? { text: l, x: 72, y: 800 - i * 20 } : { x: l[0], text: l[1], y: 800 - i * 20 })) });

describe('marksOf', () => {
  it('reads the figure by the number, or adds up the parts', () => {
    expect(marksOf(['(10 pts.) Suppose A is singular.', '(a) (4 pts) Find it.', '(b) (6 pts) Prove it.'])).toBe(10);
    expect(marksOf(['(4+7=11 pts.) Suppose A is 3 by 4'])).toBe(11);
    expect(marksOf(['(7+7 pts)', 'Find R.'])).toBe(14);
    expect(marksOf(['(a) (3 p oints) The nullspace', '(b) (5 points) The rank'])).toBe(8);
    expect(marksOf(['Let G be a group.', '(a) Define a normal subgroup. [2]', '(b) Prove Lagrange. [6 marks]', 'So [G:H] = 2 here.'])).toBe(8);
    expect(marksOf(['Show that every point (3) lies on the line.'])).toBeUndefined();
  });
});

describe('readPaper', () => {
  it('is not fooled by a numbered list on the front page, or by numbers that look like page headers', () => {
    const paper = [
      page(1, 'Final Exam', '1) M2 2-131 A. Smith', '2) M3 2-131 B. Jones', '3) T10 2-132 C. Brown', '4) T11 2-132 D. Green'),
      page(2, '1 (12 pts.)', 'Find the eigenvalues of A.'),
      page(3, '2 (8 pts.)', 'Find the determinant.'),
      page(4, '3 (20 pts.)', 'Fit a line by least squares.'),
    ];
    expect(readPaper(paper).map((q) => [q.label, q.marks])).toEqual([['1', 12], ['2', 8], ['3', 20]]);
  });

  it('reads one question a page with a title in the middle', () => {
    const paper = [page(1, 'Final'), page(2, [250, '1. Outer limits'], 'What are the eigenvalues?'), page(3, [280, '2. Solve'], 'Find a basis.'), page(4, [264, '3. Flip'], 'Is it diagonalisable?')];
    expect(readPaper(paper).map((q) => q.label)).toEqual(['1', '2', '3']);
    expect(readPaper(paper)[2].text).toContain('diagonalisable');
  });

  it('gives nothing for a scan', () => {
    expect(readPaper([page(1), page(2)])).toEqual([]);
  });
});

describe('lectureMatcher', () => {
  const lectures = [
    { id: 'a', title: 'Eigenvalues and eigenvectors', text: 'the characteristic polynomial and its roots' },
    { id: 'b', title: 'Lecture 12', text: 'we fit a straight line by least squares, projecting onto the column space' },
    { id: 'c', title: 'Determinants', text: 'cofactors and the big formula' },
  ];
  const match = lectureMatcher(lectures);

  it('uses the title, and what was said when the title says nothing', () => {
    expect(match('Find the eigenvalues of this matrix.')).toEqual({ a: 1 });
    expect(match('Find the best straight line through these points.')).toEqual({ b: 1 });
  });

  it('matches each part of a question', () => {
    expect(match('Let A be a matrix. (a) Find its determinant by cofactors. (b) Find the eigenvalues and eigenvectors.')).toEqual(expect.objectContaining({ c: expect.any(Number), a: expect.any(Number) }));
  });

  it('does not send everything to the one lecture that has a transcript', () => {
    const one = lectureMatcher([{ id: 'x', title: 'Groups and subgroups', text: 'we use this to show that no group of this order is simple' }, { id: 'y', title: 'Sylow theorems', text: '' }, { id: 'z', title: 'Rings', text: '' }]);
    expect(one('Use the Sylow theorems to show that no group of order 40 is simple.')).toEqual({ y: 1 });
  });

  it('says nothing when nothing fits', () => {
    expect(match('Prove Lagrange.')).toEqual({});
    expect(lectureMatcher([])('Anything')).toEqual({});
  });
});

describe('lectureWorth', () => {
  it('counts every paper the same, whatever it is marked out of', () => {
    const w = lectureWorth([
      { id: '1', name: '2024', questions: [{ label: '1', marks: 30, text: '', lectures: { a: 1 } }, { label: '2', marks: 10, text: '', lectures: { b: 1 } }] },
      { id: '2', name: '2025', questions: [{ label: '1', text: '', lectures: { b: 0.5, a: 0.5 } }] },
      { id: '3', name: 'a scan', questions: [] },
    ]);
    expect(w.get('a')).toEqual({ share: 0.625, papers: 2 });
    expect(w.get('b')).toEqual({ share: 0.375, papers: 2 });
  });
});

describe('bestUse', () => {
  it('never runs over, and is as good as trying every combination', () => {
    let s = 5;
    const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (let round = 0; round < 60; round++) {
      const items: StudyItem[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i), gain: Math.round(next() * 20), minutes: 5 * Math.ceil(next() * 15) }));
      const time = Math.round(next() * 300);
      const got = items.filter((i) => bestUse(items, time).has(i.id));
      let best = 0;
      for (let set = 0; set < 1024; set++) {
        const pick = items.filter((_, i) => (set >> i) & 1);
        if (pick.reduce((a, i) => a + i.minutes, 0) <= time) best = Math.max(best, pick.reduce((a, i) => a + i.gain, 0));
      }
      expect(got.reduce((a, i) => a + i.minutes, 0)).toBeLessThanOrEqual(time);
      expect(got.reduce((a, i) => a + i.gain, 0)).toBe(best);
    }
  });

  it('takes what costs nothing and leaves what gains nothing', () => {
    expect([...bestUse([{ id: 'free', gain: 1, minutes: 0 }, { id: 'none', gain: 0, minutes: 0 }], 0)]).toEqual(['free']);
  });
});

describe('essay papers', () => {
  const economics = [page(1, 'EC106 Economics', 'Section A', '1. Define elasticity. [5]', '2. Define opportunity cost. [5]', '3. Define a public good. [5]', 'Section B', 'Answer ONE question.', '1. Discuss the effects of a minimum wage. [35]', '2. Are monopolies always bad? Discuss. [35]')];

  it('keeps the sections apart when each starts again at 1', () => {
    const got = readPaper(economics);
    expect(got.map((q) => [q.label, q.marks])).toEqual([['A1', 5], ['A2', 5], ['A3', 5], ['B1', 35], ['B2', 35]]);
    expect(got[2].text).not.toContain('Answer');
  });
  it('keeps a heading and its instructions out of the question above, when numbers carry on', () => {
    const got = readPaper([page(1, '1. Describe working memory. (20 marks)', '2. What is conditioning? (10 marks)', 'Section B', 'Answer ONE question from this section.', '3. Discuss why we sleep. (50 marks)')]);
    expect(got.map((q) => q.label)).toEqual(['1', '2', '3']);
    expect(got[1].text).not.toContain('Section');
  });
  it('keeps "Part A" inside the question it is a part of, with its marks', () => {
    const got = readPaper([page(1, '1. Let G be a finite group.', 'Part A: state the theorem of Lagrange. [4]', 'Part B: use it to find the orders. [6]', '2. Let H be a subgroup of G. [10]')]);
    expect(got.map((q) => [q.label, q.marks])).toEqual([['1', 10], ['2', 10]]);
  });

  it('notices when a paper lets you choose', () => {
    expect(hasChoice(economics)).toBe(true);
    expect(hasChoice([page(1, 'Answer TWO questions. All questions carry equal marks.')])).toBe(true);
    expect(hasChoice([page(1, 'Answer ALL questions.', 'Answer each question in the booklet.')])).toBe(false);
  });
});
