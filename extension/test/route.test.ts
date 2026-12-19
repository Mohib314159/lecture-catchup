import { describe, expect, it } from 'vitest';
import { parseEchoRoute } from '../src/echo/route';

const SEC = '11111111-2222-3333-4444-555555555555';

describe('parseEchoRoute', () => {
  it('parses section routes', () => {
    expect(parseEchoRoute(`https://echo360.org.uk/section/${SEC}/home`)).toEqual({ kind: 'section', sectionId: SEC });
    expect(parseEchoRoute(`https://echo360.org.uk/section/${SEC.toUpperCase()}?x=1`)).toEqual({ kind: 'section', sectionId: SEC });
  });
  it('parses lesson routes and decodes the id', () => {
    expect(parseEchoRoute('https://echo360.org.uk/lesson/G_abc_2026-10-06T10%3A00/classroom'))
      .toEqual({ kind: 'lesson', lessonId: 'G_abc_2026-10-06T10:00' });
    expect(parseEchoRoute('https://echo360.org/lesson/abc#frag')).toEqual({ kind: 'lesson', lessonId: 'abc' });
  });
  it('returns other for everything else', () => {
    expect(parseEchoRoute('https://echo360.org.uk/home')).toEqual({ kind: 'other' });
    expect(parseEchoRoute('https://echo360.org.uk/')).toEqual({ kind: 'other' });
    expect(parseEchoRoute('not a url')).toEqual({ kind: 'other' });
    expect(parseEchoRoute(undefined)).toEqual({ kind: 'other' });
  });
});
