import { describe, expect, it } from 'vitest';
import { isProblemSheet, sheetsHeading } from './sheetWord';

describe('what a piece of work is called', () => {
  const typed = {};
  const moodle = { moodleCourseId: 4 };
  it('does not call an essay a problem sheet', () => {
    expect(isProblemSheet('Essay 1: who writes history', typed)).toBe(false);
    expect(isProblemSheet('Worksheet 3', typed)).toBe(true);
    expect(isProblemSheet('Problem Sheet 3', typed)).toBe(true);
    expect(isProblemSheet('Week 3', moodle)).toBe(true);
  });
  it('names a list by what is in it', () => {
    expect(sheetsHeading([{ title: 'Essay 1', module: typed }])).toBe('Essays and other work');
    expect(sheetsHeading([{ title: 'Essay 1', module: typed }, { title: 'Week 3', module: moodle }])).toBe('Problem sheets');
    expect(sheetsHeading([])).toBe('Problem sheets');
  });
});
