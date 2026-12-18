// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import html from './fixtures/moodle-course.html?raw';
import eventsRaw from './fixtures/moodle-events.json?raw';
import { parseSesskey, parseCourseActivities, parseEchoLinks, mapEvents } from '../src/moodle/parse';

const events = JSON.parse(eventsRaw);
const mk = () => new DOMParser().parseFromString(html, 'text/html');

describe('moodle parsers', () => {
  it('finds sesskey', () => {
    expect(parseSesskey(mk())).toBe('AbC123xyz9');
    const d = new DOMParser().parseFromString('<a href="/login/logout.php?sesskey=Zz9">x</a>', 'text/html');
    expect(parseSesskey(d)).toBe('Zz9');
    expect(parseSesskey(new DOMParser().parseFromString('<p/>', 'text/html'))).toBeNull();
  });
  it('classifies activities and strips hidden text', () => {
    const items = parseCourseActivities(mk(), 42);
    expect(items.map((i) => [i.id, i.kind, i.title])).toEqual([
      ['101', 'sheet', 'Problem Sheet 3'],
      ['102', 'assignment', 'Assignment 2 submission'],
      ['103', 'quiz', 'Week 4 quiz'],
      ['104', 'resource', 'Lecture notes week 1'],
    ]);
    expect(items[2].url).toContain('/mod/quiz/view.php?id=103');
  });
  it('finds echo links only', () => {
    const l = parseEchoLinks(mk());
    expect(l).toContain('https://echo360.org.uk/section/11111111-2222-3333-4444-555555555555/home');
    expect(l).toContain('https://moodle.warwick.ac.uk/mod/lti/view.php?id=9001');
    expect(l).toHaveLength(2);
  });
  it('maps events', () => {
    const e = mapEvents(events);
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ id: 501, courseId: 42, modulename: 'assign', dueISO: new Date(1797000000 * 1000).toISOString() });
  });
});
