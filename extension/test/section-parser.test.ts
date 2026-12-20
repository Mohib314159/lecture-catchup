// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseSection, sectionIdFromUrl } from '../src/echo/section-parser';

import modern from './fixtures/section-modern.html?raw';
import old from './fixtures/section-old.html?raw';
import empty from './fixtures/section-empty.html?raw';
import viewedHtml from './fixtures/section-viewed.html?raw';

const files: Record<string, string> = { 'section-modern.html': modern, 'section-old.html': old, 'section-empty.html': empty, 'section-viewed.html': viewedHtml };
const load = (n: string) => new DOMParser().parseFromString(files[n], 'text/html');
const URL_ = 'https://echo360.org.uk/section/abc-123/home';

describe('section parser', () => {
  it('reads section id and host', () => {
    expect(sectionIdFromUrl(URL_)).toBe('abc-123');
    const s = parseSection(load('section-modern.html'), URL_)!;
    expect(s.sectionId).toBe('abc-123');
    expect(s.host).toBe('echo360.org.uk');
    expect(s.name).toBe('Analysis II (MA131)');
  });
  it('sorts, dedupes, skips rows without id', () => {
    const s = parseSection(load('section-modern.html'), URL_)!;
    expect(s.lessons.map((l) => l.startISO!.slice(0, 10))).toEqual(['2026-10-06', '2026-10-07', '2026-10-13', '2026-10-14']);
  });
  it('times, scheduledMin, url', () => {
    const [a, b] = parseSection(load('section-modern.html'), URL_)!.lessons;
    expect(a.scheduledMin).toBe(90);
    expect(b.scheduledMin).toBe(60);
    expect(a.endISO).toBe('2026-10-06T11:30:00.000');
    expect(a.url).toBe(`https://echo360.org.uk/lesson/${a.lessonId}/classroom`);
  });
  it('future and live detection', () => {
    expect(parseSection(load('section-modern.html'), URL_)!.lessons.map((l) => l.future)).toEqual([false, false, true, true]);
  });
  it('titles: from markup, else generated chronologically', () => {
    const m = parseSection(load('section-modern.html'), URL_)!.lessons;
    expect(m[0].title).toBe('Sequences');
    expect(m[3].title).toMatch(/Live now|Lecture 4/);
    const o = parseSection(load('section-old.html'), URL_)!.lessons;
    expect(o[0].title).toMatch(/^Lecture 1 — Tue 6 Oct/);
    expect(o[1].title).toMatch(/^Lecture 2 — Tue 13 Oct/);
  });
  it('old UI: falls back to span.date text', () => {
    const s = parseSection(load('section-old.html'), URL_)!;
    expect(s.name).toBe('Linear Algebra');
    expect(s.lessons[0].startISO).toBe('2026-10-06T09:00:00.000');
    expect(s.lessons[0].scheduledMin).toBe(60);
    expect(s.lessons[1].startISO).toBe('2026-10-13T14:00:00.000');
  });
  it('empty page and bad url do not throw', () => {
    const s = parseSection(load('section-empty.html'), URL_)!;
    expect(s.lessons).toEqual([]);
    expect(s.name).toBe('Empty');
    expect(parseSection(load('section-empty.html'), 'https://echo360.org.uk/foo')).toBeNull();
  });
});

describe('section parser: Viewed / Not viewed markers', () => {
  const lessons = () => parseSection(load('section-viewed.html'), URL_)!.lessons;
  it('reads the Viewed / Not viewed indicator (text and aria-label)', () => {
    const l = lessons();
    expect(l.slice(0, 4).map((x) => x.viewed)).toEqual([true, true, false, true]);
    expect(l.slice(0, 4).every((x) => x.viewedPercent === undefined)).toBe(true);
  });
  it('reads a real percentage when exposed, and drops an out-of-range one', () => {
    const l = lessons();
    expect(l[4].viewedPercent).toBe(35);
    expect(l[4].viewed).toBe(true);
    expect(l[5].viewedPercent).toBeUndefined();
    expect(l[5].viewed).toBeUndefined();
  });
  it('a page with no marker leaves both fields absent (unknown, not "not viewed")', () => {
    for (const f of ['section-modern.html', 'section-old.html']) {
      for (const x of parseSection(load(f), URL_)!.lessons) {
        expect('viewed' in x).toBe(false);
        expect('viewedPercent' in x).toBe(false);
      }
    }
  });
});
