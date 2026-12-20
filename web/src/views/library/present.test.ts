import { describe, expect, it } from 'vitest';
import type { Module } from '@core';
import type { LibraryItem } from '@core/library';
import { EMPTY_FILTERS, formatBytes, formatLabel, groupLibrary, matchesFilters, newIds, pageParam, relativeDay, sectionTitle, weekOptions } from './present';

const NOW = Date.parse('2026-10-20T12:00:00.000Z');
const mods: Module[] = [
  { id: 'm1', name: 'Analysis 3', code: 'MA270', color: '#111', priority: 2, playbackSpeed: 2, overhead: 0.3, moodleCourseId: 1 },
  { id: 'm2', name: 'Algebra 3', color: '#222', priority: 2, playbackSpeed: 2, overhead: 0.3 },
];

function item(p: Partial<LibraryItem> & { id: string; title: string }): LibraryItem {
  return {
    courseId: 1,
    kind: 'other',
    modType: 'resource',
    url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=1',
    firstSeenAt: '2026-10-01T10:00:00.000Z',
    lastSeenAt: '2026-10-20T10:00:00.000Z',
    original: { title: p.title, kind: p.kind ?? 'other' },
    ...p,
  };
}

describe('library presentation', () => {
  it('labels formats and sizes', () => {
    expect(formatLabel(item({ id: 'a', title: 'x', mimeType: 'application/pdf' }))).toBe('PDF');
    expect(formatLabel(item({ id: 'a', title: 'x', modType: 'url' }))).toBe('Link');
    expect(formatLabel(item({ id: 'a', title: 'x', fileName: 'w3.pptx' }))).toBe('Slides file');
    expect(formatBytes(512)).toBe('1 KB');
    expect(formatBytes(3.5 * 1048576)).toBe('3.5 MB');
    expect(formatBytes(250 * 1048576)).toBe('250 MB');
  });

  it('formats relative days and pages', () => {
    expect(relativeDay('2026-10-20T08:00:00.000Z', NOW)).toBe('today');
    expect(relativeDay('2026-10-19T08:00:00.000Z', NOW)).toBe('yesterday');
    expect(relativeDay('2026-10-16T08:00:00.000Z', NOW)).toBe('4 days ago');
    expect(relativeDay('2026-10-02T08:00:00.000Z', NOW)).toBe('2 Oct');
    expect(pageParam('7')).toBe(7);
    expect(pageParam('0')).toBeUndefined();
    expect(pageParam(null)).toBeUndefined();
  });

  it('filters by search, module, kind, week, offline state, hidden and solutions', () => {
    const sheet = item({ id: 's', title: 'Problem Sheet 3', kind: 'sheet', moduleId: 'm1', week: 3, section: 'Week 3' });
    const sol = item({ id: 'z', title: 'Sheet 3 solutions', kind: 'solutions', moduleId: 'm1', week: 3 });
    const cached = item({ id: 'c', title: 'Notes', kind: 'notes', moduleId: 'm2', cached: { hash: 'h', size: 10, mimeType: 'application/pdf', cachedAt: '2026-10-02T00:00:00.000Z' } });
    const hidden = item({ id: 'h', title: 'Old notes', hidden: true });
    const opts = { hideSolutions: true };
    const pass = (f: Partial<typeof EMPTY_FILTERS>, r: LibraryItem, o: { hideSolutions: boolean; moduleName?: string } = opts) => matchesFilters(r, { ...EMPTY_FILTERS, ...f }, o);

    expect(pass({}, sheet)).toBe(true);
    expect(pass({}, sol)).toBe(false);
    expect(pass({ showSolutions: true }, sol)).toBe(true);
    expect(pass({ kind: 'solutions' }, sol)).toBe(true);
    expect(pass({}, sol, { hideSolutions: false })).toBe(true);
    expect(pass({}, hidden)).toBe(false);
    expect(pass({ showHidden: true }, hidden)).toBe(true);
    expect(pass({ q: 'sheet 3' }, sheet)).toBe(true);
    expect(pass({ q: 'ma270' }, sheet, { hideSolutions: true, moduleName: 'MA270 Analysis 3' })).toBe(true);
    expect(pass({ q: 'sheet 4' }, sheet)).toBe(false);
    expect(pass({ moduleId: 'm2' }, sheet)).toBe(false);
    expect(pass({ moduleId: '__none' }, hidden)).toBe(false); // hidden wins
    expect(pass({ moduleId: '__none', showHidden: true }, hidden)).toBe(true);
    expect(pass({ week: '3' }, sheet)).toBe(true);
    expect(pass({ week: '4' }, sheet)).toBe(false);
    expect(pass({ offline: 'available' }, cached)).toBe(true);
    expect(pass({ offline: 'not-cached' }, cached)).toBe(false);
  });

  it('groups by module (plan order), then by section in incoming order; unlinked courses and imports last', () => {
    const items = [
      item({ id: 'a', title: 'Notes 1', moduleId: 'm1', section: 'Week 1', sectionNumber: 1 }),
      item({ id: 'b', title: 'Sheet 1', moduleId: 'm1', section: 'Week 1', sectionNumber: 1, cached: { hash: 'h', size: 100, mimeType: 'application/pdf', cachedAt: 'x' } }),
      item({ id: 'c', title: 'Sheet 2', moduleId: 'm1', section: 'Week 2', sectionNumber: 2 }),
      item({ id: 'd', title: 'Other course file', courseId: 9 }),
      item({ id: 'local:abc', title: 'My scan', courseId: 0, modType: 'local' }),
      item({ id: 'e', title: 'Algebra notes', moduleId: 'm2', courseId: 2 }),
    ];
    const g = groupLibrary(items, mods, [{ id: 9, fullname: 'Some course', shortname: 'XX101', url: '' }]);
    expect(g.map((x) => x.title)).toEqual(['MA270 Analysis 3', 'Algebra 3', 'Some course', 'Imported PDFs']);
    expect(g[0].sections.map((s) => [s.title, s.items.map((i) => i.id)])).toEqual([
      ['Week 1', ['a', 'b']],
      ['Week 2', ['c']],
    ]);
    expect(g[0]).toMatchObject({ count: 3, offline: 1, bytes: 100, moduleId: 'm1' });
    expect(g[2].subtitle).toBe('Not linked to a module');
    expect(sectionTitle(items[4])).toBe('Imported from your computer');
    expect(sectionTitle(item({ id: 'w', title: 'x', week: 5 }))).toBe('Week 5');
  });

  it('marks resources new only when they arrived after the first sync of their course', () => {
    const items = [
      item({ id: 'old', title: 'a', firstSeenAt: '2026-10-15T10:00:00.000Z' }),
      item({ id: 'first-sync', title: 'b', firstSeenAt: '2026-10-15T10:00:30.000Z' }),
      item({ id: 'new', title: 'c', firstSeenAt: '2026-10-19T10:00:00.000Z' }),
      item({ id: 'gone', title: 'd', firstSeenAt: '2026-10-19T10:00:00.000Z', removed: true }),
    ];
    expect([...newIds(items, NOW)]).toEqual(['new']);
    expect(weekOptions([item({ id: 'x', title: 'x', week: 3 }), item({ id: 'y', title: 'y', week: 1 }), item({ id: 'z', title: 'z', week: 3 })])).toEqual([1, 3]);
  });
});
