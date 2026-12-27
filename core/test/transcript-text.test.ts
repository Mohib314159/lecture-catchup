import { describe, expect, it } from 'vitest';
import {
  findInText,
  paragraphsOf,
  passageOf,
  stampOf,
  transcriptFileName,
  transcriptMarkdown,
  transcriptText,
  transcriptTxt,
  type TranscriptCue,
} from '../src/transcripts';

const cue = (start: number, text: string, end = start + 4): TranscriptCue => ({ start, end, text });
/** A line every 4 seconds; every third one ends a sentence. */
const talk = (n: number, stops = true) => Array.from({ length: n }, (_, i) => cue(i * 4, `words ${i}${stops && i % 3 === 2 ? '.' : ''}`));

describe('paragraphsOf', () => {
  it('breaks about every minute, after a full stop', () => {
    const p = paragraphsOf(talk(90));
    expect(p.length).toBeGreaterThan(4);
    for (const x of p.slice(0, -1)) {
      expect(x.text.endsWith('.')).toBe(true);
      const last = x.at[x.at.length - 1][1];
      expect(last - x.start).toBeGreaterThanOrEqual(52);
      expect(last - x.start).toBeLessThan(80);
    }
    expect(p.map((x) => x.text).join(' ')).toBe(talk(90).map((c) => c.text).join(' '));
  });

  it('breaks at a long pause, and not in the middle of a sentence at a short one', () => {
    expect(paragraphsOf([cue(0, 'One.'), cue(60, 'Two.')])).toHaveLength(2);
    expect(paragraphsOf([cue(0, 'so the limit'), cue(9, 'is zero.')])).toHaveLength(1);
    expect(paragraphsOf([cue(0, 'First.'), cue(16, 'Second.'), cue(23, 'Third.')]).map((x) => x.start)).toEqual([0, 16]);
  });

  it('still breaks captions that have no full stops', () => {
    const p = paragraphsOf(talk(90, false));
    expect(p.length).toBeGreaterThanOrEqual(3);
    for (const x of p) expect(x.at[x.at.length - 1][1] - x.start).toBeLessThanOrEqual(120);
  });

  it('handles a three hour transcript of 20,000 lines quickly', () => {
    const cues = Array.from({ length: 20_000 }, (_, i) => cue(i * 0.54, `word ${i}${i % 9 === 8 ? '.' : ''}`, i * 0.54 + 0.5));
    const t = performance.now();
    const p = paragraphsOf(cues);
    expect(performance.now() - t).toBeLessThan(500);
    expect(p.length).toBeLessThan(600);
  });
});

describe('copy and download', () => {
  const paras = paragraphsOf([cue(5, 'Hello there.'), cue(3723, '# 1 is *not* a heading.')]);
  const h = { title: 'Lecture 3: limits', module: 'Analysis' };

  it('writes times only when asked', () => {
    expect(stampOf(5)).toBe('0:05');
    expect(stampOf(3723)).toBe('1:02:03');
    expect(transcriptText(paras, false)).toBe('Hello there.\n\n# 1 is *not* a heading.');
    expect(transcriptText(paras, true)).toBe('[0:05] Hello there.\n[1:02:03] # 1 is *not* a heading.');
  });

  it('builds the TXT and Markdown files', () => {
    expect(transcriptTxt(h, paras, true)).toBe('Lecture 3: limits\nAnalysis\n\n[0:05] Hello there.\n[1:02:03] # 1 is *not* a heading.\n');
    expect(transcriptMarkdown(h, paras, false)).toBe('# Lecture 3: limits\n\nAnalysis\n\nHello there.\n\n\\# 1 is \\*not\\* a heading.\n');
    expect(transcriptMarkdown(h, paras, true)).toContain('**0:05** Hello there.');
  });

  it('names files Windows accepts', () => {
    expect(transcriptFileName('MA270: "Limits" <part 1/2>?*|', 'txt')).toBe('MA270 Limits part 1 2 - transcript.txt');
    expect(transcriptFileName('  ...  ', 'md')).toBe('Lecture - transcript.md');
    expect(transcriptFileName('CON', 'txt')).toBe('_CON - transcript.txt');
    expect(transcriptFileName('a\u0000\nb.', 'md')).toBe('a b - transcript.md');
    expect(transcriptFileName('x'.repeat(400), 'md').length).toBeLessThan(120);
    expect(transcriptFileName('Συνέχεια 𝑓', 'txt')).toBe('Συνέχεια 𝑓 - transcript.txt');
  });

  it('times part of a paragraph by the line it starts in', () => {
    const p = paragraphsOf([cue(0, 'alpha beta'), cue(4, 'gamma delta.')]);
    expect(passageOf(p, [{ paragraph: 0, from: 6, to: 16 }])).toEqual([{ start: 0, text: 'beta gamma' }]);
    expect(passageOf(p, [{ paragraph: 0, from: 10, to: 99 }])).toEqual([{ start: 4, text: 'gamma delta.' }]);
    expect(passageOf(p, [{ paragraph: 0, from: 2, to: 2 }])).toEqual([]);
  });

  it('finds what was typed, as written', () => {
    expect(findInText('The Limit of a limit', 'limit')).toEqual([[4, 9], [15, 20]]);
    expect(findInText('abc', '  ')).toEqual([]);
  });
});
