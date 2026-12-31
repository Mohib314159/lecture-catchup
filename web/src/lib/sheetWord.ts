import type { Module } from '@core';

/** Essays and reading share a list with problem sheets. A module somebody typed in says "problem sheet" only when the title does. */
export function isProblemSheet(title: string, m?: Pick<Module, 'moodleCourseId'>): boolean {
  return !m || m.moodleCourseId !== undefined || /\b(work)?(sheets?|problems?|exercises?)\b/i.test(title);
}

/** The heading over a list of them. */
export const sheetsHeading = (rows: { title: string; module?: Pick<Module, 'moodleCourseId'> }[]) =>
  rows.length > 0 && !rows.some((r) => isProblemSheet(r.title, r.module)) ? 'Essays and other work' : 'Problem sheets';
