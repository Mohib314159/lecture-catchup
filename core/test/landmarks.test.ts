import { describe, expect, it } from 'vitest';
import { landmarkOf, landmarksOf } from '../src/landmarks';

const cues = (...lines: [number, string][]) => lines.map(([start, text], i) => ({ start, end: lines[i + 1]?.[0] ?? start + 5, text }));

describe('where a lecturer states a definition or a theorem, or starts a proof or an example', () => {
  it('knows the wording that introduces one', () => {
    const said: [string, string][] = [
      ['So we have the following definition.', 'definition'],
      ['We say f is continuous at c if for every epsilon there is a delta.', 'definition'],
      ['Let me define a function g from a, b to R.', 'definition'],
      ['Definition: a set is open if it contains a ball around each of its points.', 'definition'],
      ['A map like this is called an isometry.', 'definition'],
      ['So let me state the following theorem.', 'theorem'],
      ['Theorem three.', 'theorem'],
      ['Our next lemma is short.', 'theorem'],
      ['I want to prove the next theorem on this board.', 'theorem'],
      ["So let's prove this.", 'proof'],
      ["And what's the proof?", 'proof'],
      ['Proof. Take any epsilon.', 'proof'],
      ["Let's do another example.", 'example'],
      ['First example.', 'example'],
      ['Here is a non-example.', 'example'],
    ];
    for (const [text, kind] of said) expect([text, landmarkOf(text)]).toEqual([text, kind]);
  });

  it('leaves alone what only mentions one', () => {
    for (const text of [
      'That was the previous theorem.',
      'Last time we proved the following theorem.',
      "I'm not going to prove this theorem.",
      'That is the end of the proof.',
      'By the mean value theorem, this is zero.',
      'So for example, one, one, one is a perfectly good sequence.',
      'I leave the proof to you as an exercise.',
      "Next time we'll prove the main theorem.",
      'Why is this theorem important?',
      'So this is how we define our order.',
      'The room is warm today.',
    ])
      expect([text, landmarkOf(text)]).toEqual([text, undefined]);
  });

  it('gives the time the sentence starts and what was said next when it says little itself', () => {
    const found = landmarksOf(
      cues([10, 'Good morning. So here is the first'], [14, 'definition. A set is compact if every open cover'], [19, 'has a finite subcover.'], [400, "So let's prove this. Take an open cover of K."], [430, "Let's prove it for the simple case first."], [600, "Now let's prove the other direction."]),
    );
    expect(found.map((m) => [m.kind, m.sec])).toEqual([['definition', 10], ['proof', 400], ['proof', 600]]);
    expect(found[0].text).toBe('So here is the first definition. A set is compact if every open cover has a finite subcover.');
    expect(found[1].text).toContain('Take an open cover of K.');
  });

  it('copes with captions that have no full stops, and with none at all', () => {
    expect(landmarksOf([])).toEqual([]);
    const found = landmarksOf(cues([0, 'right so welcome back'], [60, "so let's do an example"], [65, 'take the open interval from zero to one']));
    expect(found).toEqual([{ kind: 'example', sec: 60, text: "so let's do an example take the open interval from zero to one" }]);
  });
});
