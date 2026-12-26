import { describe, expect, it } from 'vitest';
import type { Row } from '../model';
import { sections, statementOf } from './proofModel';

const row = (o: Partial<Row>) => o as Row;
const lecture = (title: string, index = 18) => row({ kind: 'lecture', title, moduleName: 'Algebra', lecture: { index } as Row['lecture'] });

describe('naming the task at the top', () => {
  it('gives a lecture its module and number, with the title in brackets', () => {
    expect(statementOf(lecture('Sylow theorems II'))).toEqual({ head: 'Algebra 18', name: 'Sylow theorems II' });
    expect(statementOf(lecture('Lecture 18'))).toEqual({ head: 'Algebra 18' });
  });
  it('gives a sheet its own name', () => {
    expect(statementOf(row({ kind: 'sheet', title: 'Problem Sheet 4: Completeness' }))).toEqual({ head: 'Problem Sheet 4', name: 'Completeness' });
    expect(statementOf(row({ kind: 'sheet', title: 'Assignment 2' }))).toEqual({ head: 'Assignment 2' });
  });
});

describe('numbering the list', () => {
  it('starts at section 2 and keeps each row’s place for the keyboard', () => {
    const s = sections([row({ kind: 'lecture' }), row({ kind: 'lecture' }), row({ kind: 'sheet' })]);
    expect(s.map((p) => [p.title, p.number])).toEqual([['Lectures', 2], ['Problem sheets', 3]]);
    expect(s[1].rows[0]).toMatchObject({ number: '3.1', index: 2 });
  });
  it('numbers sheets 2 when there are no lectures', () => {
    expect(sections([row({ kind: 'sheet' })])[0].rows[0].number).toBe('2.1');
    expect(sections([])).toEqual([]);
  });
});
