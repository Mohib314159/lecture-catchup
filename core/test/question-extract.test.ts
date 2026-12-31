import { describe, expect, it } from 'vitest';
import { detectQuestions, questionSpots, type PageLines } from '../src/question-extract';

/** Build pages from plain text; lines starting with spaces are indented (x = 72 + 12 * spaces/2 style). */
function pages(...texts: string[]): PageLines[] {
  return texts.map((t, i) => ({
    page: i + 1,
    lines: t
      .split('\n')
      .filter((l) => l.trim())
      .map((l, j) => ({ text: l.trim(), x: 72 + (l.length - l.trimStart().length) * 6, y: 800 - j * 16 })),
  }));
}
const labels = (p: PageLines[]) => detectQuestions(p).map((q) => q.label);

describe('detectQuestions: top-level numbering', () => {
  it('finds typed LaTeX questions with subquestions', () => {
    const p = pages(`MA270 Problem Sheet 3
Warwick Mathematics Institute 2026/27
1. Let f: R -> R be continuous. Show that f is bounded
on every closed interval.
(a) Show that f attains its supremum.
(b) Give a counterexample if [a,b] is replaced by (0,1).
2. Let (a_n) be a sequence. Prove the following.
(a) If a_n -> 0 then (a_n) is bounded.
(b) The converse is false.
(c) Hence deduce Theorem 3 from the lectures.
3. Compute the integral of x^2 over [0,1].`);
    const r = detectQuestions(p);
    expect(r.map((q) => q.label)).toEqual(['1', '1(a)', '1(b)', '2', '2(a)', '2(b)', '2(c)', '3']);
    expect(r[1].parentLabel).toBe('1');
    expect(r[0].parentLabel).toBeUndefined();
    expect(r[0].text).toMatch(/^Let f: R -> R be continuous/);
    expect(r[1].text).toBe('Show that f attains its supremum.');
    expect(r.every((q) => q.page === 1)).toBe(true);
  });

  it('supports Question N, Q N, Exercise N and Problem N', () => {
    expect(labels(pages('Question 1\nShow that A is open.\nQuestion 2 (5 marks)\nProve B is closed.'))).toEqual(['1', '2']);
    expect(labels(pages('Q1. Foo bar\nQ2. Baz qux\nQ3 Last one'))).toEqual(['1', '2', '3']);
    expect(labels(pages('Exercise 1. Find the kernel.\nExercise 2. Find the image.'))).toEqual(['1', '2']);
    expect(labels(pages('Problem 1: Show that\nProblem 2: Show that'))).toEqual(['1', '2']);
  });

  it('strips mark allocations and uses the next line when the marker line is empty', () => {
    const r = detectQuestions(pages('Question 1 (5 marks)\nShow that every finite group of prime order is cyclic.\nQuestion 2 [10 marks]\nDefine a ring.'));
    expect(r[0].text).toBe('Show that every finite group of prime order is cyclic.');
    expect(r[1].text).toBe('Define a ring.');
  });

  it('supports 1) and bold numbers', () => {
    expect(labels(pages('1) Show that x\n2) Show that y\n3) Show z'))).toEqual(['1', '2', '3']);
    expect(labels(pages('**1.** Show that x\n**2.** Show that y'))).toEqual(['1', '2']);
  });

  it('supports bare "1 Text" numbering when consistent', () => {
    expect(labels(pages('1 Let G be a group.\n2 Let H be a subgroup.\n3 Show that H is normal.'))).toEqual(['1', '2', '3']);
  });

  it('supports Exercise 1.1, 1.2 numbering', () => {
    const r = detectQuestions(pages('Exercise 1.1 Show that x.\n(a) first\n(b) second\nExercise 1.2 Show that y.\nExercise 2.1 Show that z.'));
    expect(r.map((q) => q.label)).toEqual(['1.1', '1.1(a)', '1.1(b)', '1.2', '2.1']);
    expect(labels(pages('1.1 Foo bar\n1.2 Foo baz\n2.1 Next'))).toEqual(['1.1', '1.2', '2.1']);
  });

  it('records the page of questions spanning pages', () => {
    const r = detectQuestions(
      pages(
        '1. Let G be a group.\n(a) Show a\n(b) Show b',
        '(c) Show c\n2. Let H be a ring.\n(a) Show d\n(b) Show e',
        '3. Final question here.',
      ),
    );
    expect(r.map((q) => [q.label, q.page])).toEqual([
      ['1', 1], ['1(a)', 1], ['1(b)', 1], ['1(c)', 2], ['2', 2], ['2(a)', 2], ['2(b)', 2], ['3', 3],
    ]);
  });

  it('works for solutions-style sheets', () => {
    expect(labels(pages('Solutions to Sheet 3\n1. Let x in R. We have x^2 >= 0.\n(a) By the triangle inequality...\n(b) Hence done.\n2. Apply the previous part.'))).toEqual(['1', '1(a)', '1(b)', '2']);
    expect(labels(pages('Solution 1. Let x be given.\nSolution 2. Let y be given.'))).toEqual(['1', '2']);
  });

  it('returns [] for scanned or empty sheets', () => {
    expect(detectQuestions([])).toEqual([]);
    expect(detectQuestions([{ page: 1, lines: [] }, { page: 2, lines: [] }])).toEqual([]);
    expect(detectQuestions(pages('   '))).toEqual([]);
  });
});

describe('detectQuestions: false positives', () => {
  it('ignores headers, footers, page numbers, dates and module codes', () => {
    const p: PageLines[] = [
      { page: 1, lines: [
        { text: 'MA270 Analysis Problem Sheet 3', x: 72, y: 800 },
        { text: '12 October 2026', x: 72, y: 780 },
        { text: '1. Let f be continuous.', x: 72, y: 700 },
        { text: '2. Let g be bounded.', x: 72, y: 600 },
        { text: 'Page 1 of 2', x: 280, y: 40 },
      ] },
      { page: 2, lines: [
        { text: 'MA270 Analysis Problem Sheet 3', x: 72, y: 800 },
        { text: '3. Let h be monotone.', x: 72, y: 700 },
        { text: '2', x: 300, y: 40 },
        { text: 'Page 2 of 2', x: 280, y: 30 },
      ] },
    ];
    expect(labels(p)).toEqual(['1', '2', '3']);
  });

  it('ignores equation numbers, pairs, intervals and mid-sentence numbers', () => {
    const r = detectQuestions(pages(`1. Let f be as in (1.2) below.
(1.2) f(x) = x^2
(a, b) is an open interval.
(0,1) is bounded.
By Theorem 3 we get the result.
Question 2 of the exam used this.
2. Show that f is smooth.
3.14 is an approximation of pi.
2026 was a good year.`));
    expect(r.map((q) => q.label)).toEqual(['1', '2']);
  });

  it('ignores a date that looks like a bare numbered line', () => {
    expect(labels(pages('3 October 2026\n1. Show that A\n2. Show that B'))).toEqual(['1', '2']);
  });

  it('ignores indented lists inside a proof (different margin)', () => {
    const r = detectQuestions(pages(`1. Prove the following.
2. Second real question.
     1. first step of the proof
     2. second step of the proof
3. Third question.`));
    expect(r.map((q) => q.label)).toEqual(['1', '2', '3']);
    expect(r[1].text).toMatch(/^Second real question\./);
  });

  it('drops stray numbers that break the sequence', () => {
    expect(labels(pages('1. First\n2. Second\n7. Stray\n3. Third'))).toEqual(['1', '2', '3']);
    expect(labels(pages('2. Not a start\n3. Neither'))).toEqual([]);
  });

  it('does not take a lone bare number as a question', () => {
    expect(labels(pages('1 Introduction to groups.'))).toEqual([]);
    expect(labels(pages('Problem Sheet 3\nHand in by Friday.'))).toEqual([]);
  });

  it('prefers the longest consistent numbering over a stray keyword', () => {
    expect(labels(pages('Question 1 is hard\n1. A\n2. B\n3. C'))).toEqual(['1', '2', '3']);
  });
});

describe('detectQuestions: what must not hide a question', () => {
  it('keeps questions at the top of two pages that differ only in their number', () => {
    const p = pages('1. Show that f is continuous.\n2. State the theorem.\nDiscuss.', '3. Show that f is continuous.\n4. Give an example.\nDiscuss.');
    expect(labels(p)).toEqual(['1', '2', '3', '4']);
  });

  it('still drops a real running header, numbered or not', () => {
    const p = pages('1 Algebra Sheet\n1. Aaa\n2. Bbb\nx\nPage 1 of 2', '2 Algebra Sheet\n3. Ccc\n4. Ddd\ny\nPage 2 of 2');
    expect(labels(p)).toEqual(['1', '2', '3', '4']);
    expect(labels(pages('Exercise 5\n1. Aaa\n2. Bbb\nx\ny', 'Exercise 5\n3. Ccc\n4. Ddd\nx\ny'))).toEqual(['1', '2', '3', '4']);
  });

  it('a longer list indented inside one question is not the numbering', () => {
    const r = detectQuestions(pages('1. First.\n2. Check each axiom:\n    1. closure\n    2. identity\n    3. inverses\n    4. associativity\n3. Third.'));
    expect(r.map((q) => [q.label, q.text])).toEqual([['1', 'First.'], ['2', expect.stringContaining('Check each axiom')], ['3', 'Third.']]);
  });

  it('reads a starred number as its question', () => {
    expect(labels(pages('1. A\n2*. B\n*3. C\n4. D'))).toEqual(['1', '2', '3', '4']);
    expect(labels(pages('**1.** A\n**2.** B'))).toEqual(['1', '2']);
  });
});

describe('detectQuestions: subquestions', () => {
  it('handles a) style and roman numerals under a question', () => {
    const r = detectQuestions(pages('1. Do the following.\na) First\nb) Second\n2. More.\n(i) Show this\n(ii) Show that\n(iii) Done'));
    expect(r.map((q) => q.label)).toEqual(['1', '1(a)', '1(b)', '2', '2(i)', '2(ii)', '2(iii)']);
    expect(r.find((q) => q.label === '2(ii)')?.parentLabel).toBe('2');
  });

  it('nests romans under a letter only when consistent', () => {
    const r = detectQuestions(pages('1. Do this.\n(a) Show that\n(i) first part\n(ii) second part\n(b) Next'));
    expect(r.map((q) => q.label)).toEqual(['1', '1(a)', '1(a)(i)', '1(a)(ii)', '1(b)']);
    expect(r[3].parentLabel).toBe('1(a)');
    // A lone (i) is not nesting evidence.
    expect(labels(pages('1. Do this.\n(a) Show that\n(i) only one\n(b) Next'))).toEqual(['1', '1(a)', '1(b)']);
  });

  it('treats (i) as a letter after (h)', () => {
    const q = '1. Many parts.\n' + 'abcdefghij'.split('').map((c) => `(${c}) part ${c}`).join('\n');
    expect(labels(pages(q))).toEqual(['1', ...'abcdefghij'.split('').map((c) => `1(${c})`)]);
  });

  it('restarts letters per question and ignores a lone (a)', () => {
    expect(labels(pages('1. A\n(a) x\n(b) y\n2. B\n(a) x\n3. C\n(a) z\n(b) w'))).toEqual(['1', '1(a)', '1(b)', '2', '3', '3(a)', '3(b)']);
  });

  it('finds a sub-marker on the same line as the question number', () => {
    expect(labels(pages('1. (a) Show that x\n(b) Show that y\n2. Next'))).toEqual(['1', '1(a)', '1(b)', '2']);
  });

  it('keeps subquestion text to 120 characters', () => {
    const long = 'word '.repeat(60);
    const r = detectQuestions(pages(`1. ${long}\n2. B`));
    expect(r[0].text!.length).toBeLessThanOrEqual(120);
  });
});

describe('questionSpots', () => {
  /** A4 pages with 10 pt letters, 16 pt apart: line n of a page runs from 32 + 16n to 45 + 16n from the top. */
  const sheet = (...texts: string[]): PageLines[] => pages(...texts).map((p) => ({ ...p, corner: { x: 0, y: 842 }, lines: p.lines.map((l) => ({ ...l, size: 10 })) }));
  const at = (p: PageLines[], ...want: string[]) => Object.fromEntries(questionSpots(p, want));

  it('gives each question the lines up to the next one', () => {
    const r = at(sheet('Sheet 1\n1. First\nmore of it\n2. Second\n3. Third'), '1', '2', '3');
    expect(r['1'].spans).toEqual([{ page: 1, top: 48, bottom: 77 }]);
    expect(r['2'].spans).toEqual([{ page: 1, top: 80, bottom: 93 }]);
    expect(r['3'].spans).toEqual([{ page: 1, top: 96, bottom: 109 }]);
    expect(r['1'].stem).toEqual([]);
  });

  it('gives a part the opening words of its question', () => {
    const r = at(sheet('1. Let f be continuous\non [0,1].\n(a) Show it is bounded\n(b) Deduce more\n2. Next'), '1(a)', '1(b)', '2');
    const opening = [{ page: 1, top: 32, bottom: 61 }];
    expect(r['1(a)']).toEqual({ spans: [{ page: 1, top: 64, bottom: 77 }], stem: opening });
    expect(r['1(b)']).toEqual({ spans: [{ page: 1, top: 80, bottom: 93 }], stem: opening });
  });

  it('gives a question with its parts when they are not listed separately', () => {
    const r = at(sheet('1. Do both\n(a) one\n(b) two\n2. Next'), '1', '2');
    expect(r['1'].spans).toEqual([{ page: 1, top: 32, bottom: 77 }]);
  });

  it('follows a question over the page', () => {
    const r = at(sheet('1. A\n2. Starts here', 'and ends here\n3. C'), '2');
    expect(r['2'].spans.map((s) => s.page)).toEqual([1, 2]);
  });

  it('does not take in raised letters of the next question', () => {
    const p = sheet('1. A\n2. x + y');
    p[0].lines.splice(1, 0, { text: '2', x: 90, y: 790, size: 7 }); // the 2 of an x squared in question 2 (y 784)
    expect(at(p, '1')['1'].spans).toEqual([{ page: 1, top: 32, bottom: 45 }]);
  });

  it('leaves out what it cannot find or place', () => {
    expect(at(sheet('1. A\n2. B'), '7', 'Extra')).toEqual({});
    expect(at(pages('1. A\n2. B'), '1')).toEqual({}); // a page on its side
    expect(at([], '1')).toEqual({});
  });
});

describe('a letter and a numeral on one line', () => {
  const page = (texts: string[]) => [{ page: 1, lines: texts.map((text, i) => ({ text, x: 72, y: 700 - i * 20 })) }];

  it('lists (a)(i) and (a)(ii) under (a), and keeps (b)', () => {
    const found = detectQuestions(page(['1. Warm up.', '2. Diagonalise the matrix.', '(a)(i) Find the eigenvalues.', '(a)(ii) Normalise the vectors.', '(b) Write down P.', '3. Done.']));
    expect(found.map((q) => q.label)).toEqual(['1', '2', '2(a)', '2(a)(i)', '2(a)(ii)', '2(b)', '3']);
    expect(found.find((q) => q.label === '2(a)(i)')?.text).toBe('Find the eigenvalues.');
  });

  it('works when the first pair sits on the question line', () => {
    const found = detectQuestions(page(['1. (a) (i) State it.', '(ii) Prove it.', '(b) Use it.']));
    expect(found.map((q) => q.label)).toEqual(['1', '1(a)', '1(a)(i)', '1(a)(ii)', '1(b)']);
  });
});
