/** Pure helpers for the LaTeX look: how a task is named at the top, and how the list is numbered. */
import { sheetsHeading } from '../../../lib/sheetWord';
import type { Row } from '../model';

export interface Statement {
  /** 'Algebra 18', 'Problem Sheet 4' */
  head: string;
  /** What goes in brackets after it: the lecture's title, or the sheet's after its colon. */
  name?: string;
}

/** A lecture is its module and number with the title in brackets; a sheet uses its own name. */
export function statementOf(row: Pick<Row, 'kind' | 'title' | 'moduleName' | 'lecture'>): Statement {
  if (row.kind === 'lecture' && row.lecture) {
    const head = `${row.moduleName} ${row.lecture.index}`;
    return row.title === head || row.title === `Lecture ${row.lecture.index}` ? { head } : { head, name: row.title };
  }
  const m = /^([^:]+):\s+(.+)$/.exec(row.title);
  return m ? { head: m[1], name: m[2] } : { head: row.title };
}

export interface Numbered {
  row: Row;
  /** Its place in the whole list, for the keyboard. */
  index: number;
  number: string;
}

export interface Part {
  kind: Row['kind'];
  title: string;
  number: number;
  rows: Numbered[];
}

/** Section 1 is the task you are on; lectures and problem sheets follow, numbered in list order. */
export function sections(rows: Row[]): Part[] {
  const out: Part[] = [];
  for (const [kind, title] of [['lecture', 'Lectures'], ['sheet', 'Problem sheets']] as const) {
    const mine = rows.map((row, index) => ({ row, index })).filter((x) => x.row.kind === kind);
    if (!mine.length) continue;
    const number = out.length + 2;
    out.push({ kind, title: kind === 'sheet' ? sheetsHeading(mine.map((x) => x.row)) : title, number, rows: mine.map((x, i) => ({ ...x, number: `${number}.${i + 1}` })) });
  }
  return out;
}
