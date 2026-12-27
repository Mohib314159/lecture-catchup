import { describe, expect, it } from 'vitest';
import { NotesIndex, placesForSheet, questionText, type NotesPage } from '../src/notes-places';
import type { PageLines } from '../src/question-extract';

const file = (resourceId: string, title: string, pages: string[]): NotesPage[] => pages.map((text, i) => ({ resourceId, title, page: i + 1, text }));

const micro = file('micro', 'Lecture notes, markets', [
  'Contents\nPrice ceilings\nMonopoly pricing\nConsumer surplus\nGame theory',
  'Consumer surplus\nThe area under the demand curve and above the price is the consumer surplus. It measures what buyers gain from trade.',
  'Price ceilings\nA price ceiling holds the price below equilibrium. Suppliers bring less to the market and a shortage appears. A price ceiling on rent is the usual case.',
  'Monopoly pricing\nA monopolist sets marginal revenue equal to marginal cost. The monopolist sells less than a competitive market would.',
  'Game theory\nIn the prisoners dilemma each player has a dominant strategy. A Nash equilibrium needs no player to gain by moving alone.',
]);
const analysis = file('an', 'Analysis notes', [
  'Definition 1.1 A sequence is Cauchy when its terms come arbitrarily close to each other. Every convergent sequence is Cauchy.',
  'Theorem 2.3 (Bolzano-Weierstrass) Every bounded sequence of real numbers has a convergent subsequence.',
  'Lemma 3.2 (H¨older inequality) For conjugate exponents the H¨older inequality bounds the integral of a product.',
  'The mean value theorem. A differentiable function on an interval has a point where the derivative is the average slope.',
]);

const line = (text: string, x: number, y: number) => ({ text, x, y, size: 11 });
const sheet: PageLines[] = [
  {
    page: 1,
    corner: { x: 0, y: 842 },
    lines: [
      line('Problem sheet 3', 72, 760),
      line('1. The city sets a price ceiling on rents.', 72, 700),
      line('(a) Explain why a shortage appears.', 90, 680),
      line('(b) Find the deadweight loss.', 90, 660),
      line('2. A monopolist faces a linear demand curve. Find marginal revenue.', 72, 620),
      line('3. Balance the equation for the combustion of propane.', 72, 580),
    ],
  },
];

describe('questionText', () => {
  it('reads one part and the opening it belongs to', () => {
    const q = questionText(sheet, '1(b)');
    expect(q?.text).toContain('deadweight loss');
    expect(q?.text).not.toContain('shortage');
    expect(q?.stem).toContain('price ceiling on rents');
    expect(questionText(sheet, '9')).toBeUndefined();
  });
});

describe('NotesIndex', () => {
  const ix = new NotesIndex([...micro, ...analysis]);

  it('finds the page a question is about, in any subject, and says which words they share', () => {
    const [rent] = ix.places({ text: 'Show the effect of a price ceiling on rent in a diagram.' });
    expect(rent).toMatchObject({ resourceId: 'micro', title: 'Lecture notes, markets', page: 3 });
    expect(rent.words[0]).toBe('price ceiling');
    expect(ix.places({ text: 'Prove that every bounded sequence in R has a convergent subsequence.' })[0]).toMatchObject({ resourceId: 'an', page: 2 });
  });

  it('says nothing when the notes are about something else', () => {
    expect(ix.places({ text: 'Balance the equation for the combustion of propane.' })).toEqual([]);
    expect(ix.places({ text: 'Exercise 4.1.11' })).toEqual([]);
    expect(ix.places({ text: 'Show that the following statement is true or give an example.' })).toEqual([]);
    expect(new NotesIndex([]).places({ text: 'Find the consumer surplus.' })).toEqual([]);
  });

  it('uses the opening when the part says little', () => {
    const [p] = ix.places({ text: 'Find it.', stem: 'A monopolist sets marginal revenue equal to marginal cost.' });
    expect(p).toMatchObject({ resourceId: 'micro', page: 4 });
  });

  it('prefers the page that deals with it to a list of contents', () => {
    expect(ix.places({ text: 'What is the consumer surplus?' })[0].page).toBe(2);
  });

  it('gives at most three places, and only in the chosen file when there is one', () => {
    const many = new NotesIndex([...file('a', 'A', Array.from({ length: 9 }, (_, i) => `Compact sets, part ${i}. A compact set is closed.`)), ...file('b', 'B', ['Compact sets\nA compact set is bounded.', 'Rings and ideals of a ring.'])]);
    const q = { text: 'Let K be a compact set.' };
    expect(many.places(q).length).toBeLessThanOrEqual(3);
    expect(many.places(q, 'b').every((p) => p.resourceId === 'b')).toBe(true);
  });

  it('reads accents that a PDF sets apart, and keeps the capital of a name only', () => {
    const [p] = ix.places({ text: 'State the Hölder inequality for conjugate exponents.' });
    expect(p).toMatchObject({ resourceId: 'an', page: 3 });
    expect(p.words.join(' ')).toContain('Hölder');
    expect(ix.places({ text: 'Monopolist pricing. Marginal revenue equals marginal cost.' })[0].words.join(' ')).not.toMatch(/M/);
  });

  it('leaves out headers, footers and web addresses that a sheet shares with the notes', () => {
    const foot = '\nQuantum Tunnelling Group, Somewhere Institute\nhttps://example.org/tunnelling';
    const withFeet = new NotesIndex(file('q', 'Notes', ['The harmonic oscillator', 'Angular momentum', 'The hydrogen atom', 'Spin', 'Scattering'].map((t) => `${t}\nSome words about it.${foot}`)));
    expect(withFeet.places({ text: `Do problem 5.${foot}` })).toEqual([]);
  });
});

describe('placesForSheet', () => {
  it('answers for every question that has a place, by label', () => {
    const r = placesForSheet({ sheet, labels: ['1(a)', '1(b)', '2', '3', '8'], notes: [...micro, ...analysis] });
    expect(r['1(a)'][0].page).toBe(3);
    expect(r['2'][0].page).toBe(4);
    expect(Object.keys(r)).not.toContain('3');
    expect(Object.keys(r)).not.toContain('8');
  });
});
