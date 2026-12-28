import { describe, it, expect } from 'vitest';
import {
  applyAutoLinks,
  autoCacheCandidates,
  updateCheckIds,
  autoCacheModuleIds,
  classifyResource,
  compareResources,
  diffLibrary,
  effectiveResources,
  findDuplicates,
  labelNumber,
  matchSheetResources,
  mergeLibrary,
  numberInfo,
  offlineStatus,
  solutionsForSheet,
  matchSolution,
  withSolutionChoice,
  suggestResourcesForSheet,
  weekFromSection,
  type ObservedResource,
} from '../src/library';
import { DEFAULT_PREFS } from '../src/migrate';
import type { AppState, LibraryResource, LibrarySnapshot, Module, ProblemSheet } from '../src/types';

const NOW = '2026-12-19T10:00:00.000Z';
const LATER = '2026-12-20T10:00:00.000Z';

function mod(id: string, courseId?: number): Module {
  return { id, name: id, color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.3, moodleCourseId: courseId };
}
function sheet(id: string, moduleId: string, title: string, extra: Partial<ProblemSheet> = {}): ProblemSheet {
  return { id, moduleId, title, estMin: 120, progress: 0, done: false, source: 'manual', ...extra };
}
function res(id: string, courseId: number, title: string, extra: Partial<LibraryResource> = {}): LibraryResource {
  return {
    id,
    courseId,
    title,
    kind: classifyResource(title, extra.modType ?? 'resource', extra.fileName),
    modType: 'resource',
    url: `https://moodle.warwick.ac.uk/mod/resource/view.php?id=${id.split(':')[2] ?? '1'}`,
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    ...extra,
  };
}
function state(modules: Module[], sheets: ProblemSheet[], extra: Partial<AppState> = {}): AppState {
  return {
    version: 2,
    modules,
    lectures: [],
    sheets,
    availability: { weekly: [0, 0, 0, 0, 0, 0, 0], overrides: {} },
    settings: { startDate: '2026-12-01', targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
    resourceEdits: {},
    ...extra,
  };
}

describe('classifyResource', () => {
  it.each([
    ['Problem Sheet 3', 'resource', undefined, 'sheet'],
    ['Exercise Sheet 3', 'resource', undefined, 'sheet'],
    ['Example Sheet 3', 'resource', undefined, 'sheet'],
    ['PS3', 'resource', undefined, 'sheet'],
    ['Problems 3', 'resource', undefined, 'sheet'],
    ['Week 3 exercises', 'resource', undefined, 'sheet'],
    ['Problem Sheet 3 Solutions', 'resource', undefined, 'solutions'],
    ['Sheet 2', 'folder', 'ps2_sol.pdf', 'solutions'],
    ['Model answers to assignment 1', 'resource', undefined, 'solutions'],
    ['Lecture notes week 1', 'resource', undefined, 'notes'],
    ['Chapter 4', 'resource', undefined, 'notes'],
    ['Lecture 3 slides', 'resource', undefined, 'slides'],
    ['Week 2', 'folder', 'week2.pptx', 'slides'],
    ['Formula sheet', 'resource', undefined, 'handout'],
    ['Module information', 'page', undefined, 'handout'],
    ['Assignment 2 submission', 'assign', undefined, 'sheet'],
    ['Week 4 quiz', 'quiz', undefined, 'other'],
    ['EchoVideo Lecture capture', 'lti', undefined, 'other'],
    ['Announcements', 'forum', undefined, 'other'],
  ])('%s (%s, %s) -> %s', (title, modType, fileName, kind) => {
    expect(classifyResource(title, modType, fileName)).toBe(kind);
  });
});

describe('label numbers', () => {
  it('reads the number that labels a sheet, not years, codes or dates', () => {
    expect(numberInfo('Problem Sheet 3')).toEqual({ n: 3, strength: 'sheet' });
    expect(numberInfo('MA270 PS03 (2026/27).pdf')).toEqual({ n: 3, strength: 'sheet' });
    expect(numberInfo('Exercise sheet no. 7')).toEqual({ n: 7, strength: 'sheet' });
    expect(numberInfo('Sheet IV')).toEqual({ n: 4, strength: 'sheet' });
    expect(numberInfo('Lecture 12 notes, 6 October 2026')).toEqual({ n: 12, strength: 'lecture' });
    expect(numberInfo('Week 3 exercises')).toEqual({ n: 3, strength: 'week' });
    expect(numberInfo('3. Groups')).toEqual({ n: 3, strength: 'other' });
    expect(numberInfo('Module handbook 2026')).toBeUndefined();
    expect(labelNumber('sheet10.pdf')).toBe(10);
  });
  it('reads week numbers from section names', () => {
    expect(weekFromSection('Week 3')).toBe(3);
    expect(weekFromSection('Wk 10: Galois theory')).toBe(10);
    expect(weekFromSection('General')).toBeUndefined();
  });
  it('orders by section, kind, then number (10 after 9)', () => {
    const list = [
      res('moodle:1:10', 1, 'Sheet 10', { sectionNumber: 2 }),
      res('moodle:1:9', 1, 'Sheet 9', { sectionNumber: 2 }),
      res('moodle:1:8', 1, 'Lecture notes', { sectionNumber: 1 }),
      res('moodle:1:7', 1, 'Sheet 9 solutions', { sectionNumber: 2 }),
    ].sort(compareResources);
    expect(list.map((r) => r.title)).toEqual(['Lecture notes', 'Sheet 9', 'Sheet 10', 'Sheet 9 solutions']);
  });
});

describe('mergeLibrary', () => {
  const obs = (id: string, courseId: number, title: string, extra: Partial<ObservedResource> = {}): ObservedResource => ({
    id,
    courseId,
    title,
    kind: classifyResource(title, 'resource'),
    modType: 'resource',
    url: `https://moodle.warwick.ac.uk/mod/resource/view.php?id=${id}`,
    ...extra,
  });

  it('keeps ids, firstSeenAt and cached copies; marks vanished resources removed only for synced courses', () => {
    const first = mergeLibrary(undefined, [obs('moodle:1:10', 1, 'Sheet 1'), obs('moodle:1:11', 1, 'Sheet 2'), obs('moodle:2:20', 2, 'Notes')], {
      now: NOW,
      syncedCourseIds: [1, 2],
    });
    first.resources['moodle:1:10'].cached = { hash: 'aa', size: 10, mimeType: 'application/pdf', cachedAt: NOW };
    first.resources['local:ff'] = res('local:ff', 0, 'Imported', { modType: 'local' });

    // Second sync: course 1 lost Sheet 2, course 2 failed to load (not synced).
    const second = mergeLibrary(first, [obs('moodle:1:10', 1, 'Sheet 1 (updated)')], { now: LATER, syncedCourseIds: [1] });
    const s1 = second.resources['moodle:1:10'];
    expect(s1.firstSeenAt).toBe(NOW);
    expect(s1.lastSeenAt).toBe(LATER);
    expect(s1.title).toBe('Sheet 1 (updated)');
    expect(s1.cached?.hash).toBe('aa');
    expect(second.resources['moodle:1:11'].removed).toBe(true);
    expect(second.resources['moodle:1:11'].lastSeenAt).toBe(NOW);
    expect(second.resources['moodle:2:20'].removed).toBeUndefined();
    expect(second.resources['local:ff']).toEqual(first.resources['local:ff']);

    // It comes back: removed flag cleared.
    const third = mergeLibrary(second, [obs('moodle:1:10', 1, 'Sheet 1'), obs('moodle:1:11', 1, 'Sheet 2')], { now: LATER, syncedCourseIds: [1] });
    expect(third.resources['moodle:1:11'].removed).toBeUndefined();
    expect(third.resources['moodle:1:11'].firstSeenAt).toBe(NOW);
  });

  it('marks a cached copy stale when Moodle bumps the file revision in the pluginfile path', () => {
    const f1 = 'https://moodle.warwick.ac.uk/pluginfile.php/55/mod_folder/content/1/Sheet1.pdf?forcedownload=1';
    const f2 = 'https://moodle.warwick.ac.uk/pluginfile.php/55/mod_folder/content/2/Sheet1.pdf?forcedownload=1';
    const a = mergeLibrary(undefined, [obs('moodle:1:5:Sheet1.pdf', 1, 'Sheet1.pdf', { modType: 'folder', fileUrl: f1 })], { now: NOW, syncedCourseIds: [1] });
    a.resources['moodle:1:5:Sheet1.pdf'].cached = {
      hash: 'h1', size: 1, mimeType: 'application/pdf', cachedAt: NOW, sourceUrl: 'https://moodle.warwick.ac.uk/pluginfile.php/55/mod_folder/content/1/Sheet1.pdf',
    };
    const same = mergeLibrary(a, [obs('moodle:1:5:Sheet1.pdf', 1, 'Sheet1.pdf', { modType: 'folder', fileUrl: f1 })], { now: LATER, syncedCourseIds: [1] });
    expect(offlineStatus(same.resources['moodle:1:5:Sheet1.pdf'])).toBe('available');
    const bumped = mergeLibrary(a, [obs('moodle:1:5:Sheet1.pdf', 1, 'Sheet1.pdf', { modType: 'folder', fileUrl: f2 })], { now: LATER, syncedCourseIds: [1] });
    expect(offlineStatus(bumped.resources['moodle:1:5:Sheet1.pdf'])).toBe('stale');
    expect(diffLibrary(a, bumped).changed[0].fields).toContain('stale');
  });

  it('marks an older copy that does not say where it came from, but not a link that is only written differently', () => {
    const at = (rev: number, name: string) => `https://moodle.warwick.ac.uk/pluginfile.php/55/mod_folder/content/${rev}/${name}`;
    const sync = (prev: LibrarySnapshot | undefined, fileUrl: string) => mergeLibrary(prev, [obs('f', 1, 'Sheet 1.pdf', { modType: 'folder', fileUrl })], { now: NOW, syncedCourseIds: [1] });
    const a = sync(undefined, at(1, 'Sheet%201.pdf'));
    a.resources.f.cached = { hash: 'h1', size: 1, mimeType: 'application/pdf', cachedAt: NOW };
    expect(offlineStatus(sync(a, at(1, 'Sheet%201.pdf')).resources.f)).toBe('available');
    expect(offlineStatus(sync(a, at(1, 'Sheet 1.pdf')).resources.f)).toBe('available');
    expect(offlineStatus(sync(a, at(2, 'Sheet%201.pdf')).resources.f)).toBe('stale');
  });

  it('diffs new, changed and removed resources', () => {
    const a: LibrarySnapshot = { resources: { x: res('moodle:1:1', 1, 'Sheet 1'), y: res('moodle:1:2', 1, 'Sheet 2') } };
    a.resources = { 'moodle:1:1': a.resources.x, 'moodle:1:2': a.resources.y };
    const b: LibrarySnapshot = {
      resources: {
        'moodle:1:1': { ...a.resources['moodle:1:1'], title: 'Sheet 1 v2' },
        'moodle:1:2': { ...a.resources['moodle:1:2'], removed: true },
        'moodle:1:3': res('moodle:1:3', 1, 'Sheet 3'),
      },
    };
    const d = diffLibrary(a, b);
    expect(d.added.map((r) => r.id)).toEqual(['moodle:1:3']);
    expect(d.removed.map((r) => r.id)).toEqual(['moodle:1:2']);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].fields).toEqual(['title']);
    expect(diffLibrary(b, b)).toEqual({ added: [], changed: [], removed: [] });
  });

  it('finds duplicate files by hash', () => {
    const c = { size: 1, mimeType: 'application/pdf', cachedAt: NOW };
    const groups = findDuplicates([
      res('moodle:1:1', 1, 'A', { cached: { hash: 'h', ...c } }),
      res('moodle:1:2', 1, 'B', { cached: { hash: 'h', ...c } }),
      res('moodle:1:3', 1, 'C', { cached: { hash: 'k', ...c } }),
    ]);
    expect(groups).toEqual([['moodle:1:1', 'moodle:1:2']]);
  });
});

describe('effective resources and auto-cache', () => {
  const modules = [mod('m1', 1), mod('m2', 2)];
  const snap: LibrarySnapshot = {
    resources: {
      'moodle:1:1': res('moodle:1:1', 1, 'Problem Sheet 1'),
      'moodle:1:2': res('moodle:1:2', 1, 'Problem Sheet 1 solutions'),
      'moodle:1:3': res('moodle:1:3', 1, 'Some link', { modType: 'url' }),
      'moodle:2:4': res('moodle:2:4', 2, 'Notes', { cached: { hash: 'h', size: 1, mimeType: 'application/pdf', cachedAt: NOW } }),
      'moodle:2:5': res('moodle:2:5', 2, 'Handout', { mimeType: 'application/msword' }),
      'moodle:9:6': res('moodle:9:6', 9, 'Unlinked course file'),
    },
  };

  it('applies edits without touching observed data', () => {
    const items = effectiveResources(snap, { 'moodle:1:1': { title: 'PS1', kind: 'notes', moduleId: 'm2' }, 'moodle:1:3': { hidden: true } }, modules);
    const a = items.find((r) => r.id === 'moodle:1:1')!;
    expect(a).toMatchObject({ title: 'PS1', kind: 'notes', moduleId: 'm2', edited: true, original: { title: 'Problem Sheet 1', kind: 'sheet' } });
    expect(items.find((r) => r.id === 'moodle:1:3')!.hidden).toBe(true);
    expect(items.find((r) => r.id === 'moodle:9:6')!.moduleId).toBeUndefined();
    expect(snap.resources['moodle:1:1'].title).toBe('Problem Sheet 1');
  });

  it('auto-caches every linked module by default, solutions included; skips links, non-PDFs, cached and opted-out', () => {
    const items = effectiveResources(snap, {}, modules);
    const ids = (p: typeof DEFAULT_PREFS.library) => autoCacheCandidates(items, p, modules).map((r) => r.id);
    expect(ids(DEFAULT_PREFS.library)).toEqual(['moodle:1:1', 'moodle:1:2']);
    expect(ids({ ...DEFAULT_PREFS.library, autoCacheExcluded: ['m1'] })).toEqual([]);
    expect([...autoCacheModuleIds({ ...DEFAULT_PREFS.library, autoCacheAll: false, autoCacheModules: ['m2'] }, modules)]).toEqual(['m2']);
    expect(ids({ ...DEFAULT_PREFS.library, autoCacheAll: false, autoCacheModules: [] })).toEqual([]);
  });

  it('asks about sheets still to do daily and the rest every three days, and every file gets its turn', () => {
    const now = Date.parse(NOW);
    const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const saved = (n: number, h: number) => res(`moodle:1:${n}`, 1, `File ${n}`, { cached: { hash: `h${n}`, size: 1, mimeType: 'application/pdf', cachedAt: ago(500), checkedAt: ago(h) } });
    const list = (...r: LibraryResource[]) => effectiveResources({ resources: Object.fromEntries(r.map((x) => [x.id, x])) }, {}, modules);
    const m1 = new Set(['m1']);

    const items = list(saved(1, 80), saved(2, 100), saved(3, 24), saved(4, 24), saved(5, 24), saved(6, 5));
    const sheets = [
      { done: false, resourceId: 'moodle:1:3' },
      { done: true, resourceId: 'moodle:1:4' },
      { done: false, resourceId: 'moodle:1:6' },
    ];
    expect(updateCheckIds(items, m1, sheets, now)).toEqual(['moodle:1:3', 'moodle:1:2', 'moodle:1:1']);
    expect(updateCheckIds(items, m1, sheets, now, { limit: 1 })).toEqual(['moodle:1:3']);
    expect(updateCheckIds(items, m1, sheets, now, { skip: new Set(['moodle:1:3']) })).toEqual(['moodle:1:2', 'moodle:1:1']);
    expect(updateCheckIds(items, new Set(['m2']), sheets, now)).toEqual([]);

    // A big library, 30 a day: nothing waits for ever, wherever it is in the list.
    const at = new Map(Array.from({ length: 200 }, (_, i) => [i + 1, 80]));
    const seen = new Set<string>();
    for (let day = 0; day < 7; day++) {
      const ids = updateCheckIds(list(...[...at].map(([n, h]) => saved(n, h))), m1, [], now);
      for (const [n, h] of at) at.set(n, ids.includes(`moodle:1:${n}`) ? 24 : h + 24);
      ids.forEach((id) => seen.add(id));
    }
    expect(seen.size).toBe(200);
  });
});

describe('matchSheetResources', () => {
  const modules = [mod('m1', 1), mod('m2', 2)];

  it('links a sheet to the PDF with the same module and number, never to solutions or another module', () => {
    const s = state(modules, [sheet('s3', 'm1', 'Sheet 3'), sheet('s4', 'm1', 'Problem Sheet 4'), sheet('t3', 'm2', 'Sheet 3')]);
    const resources = [
      res('moodle:1:30', 1, 'Problem Sheet 3'),
      res('moodle:1:31', 1, 'Problem Sheet 3 solutions'),
      res('moodle:1:40', 1, 'PS4', { modType: 'folder', fileName: 'PS4.pdf', fileUrl: 'https://x/pluginfile.php/1/mod_folder/content/0/PS4.pdf' }),
      res('moodle:2:50', 2, 'Exercise Sheet 3'),
    ];
    const r = matchSheetResources(s, resources);
    expect(r.links.map((l) => [l.sheetId, l.resourceId])).toEqual([
      ['s3', 'moodle:1:30'],
      ['s4', 'moodle:1:40'],
      ['t3', 'moodle:2:50'],
    ]);
  });

  it('never overwrites a manual (or existing auto) link and only adds links', () => {
    const s = state(modules, [
      sheet('s3', 'm1', 'Sheet 3', { resourceId: 'moodle:1:99', resourceLink: 'manual' }),
      sheet('s5', 'm1', 'Sheet 5', { resourceId: 'moodle:1:98', resourceLink: 'auto' }),
    ]);
    const r = matchSheetResources(s, [res('moodle:1:30', 1, 'Problem Sheet 3'), res('moodle:1:50', 1, 'Problem Sheet 5')]);
    expect(r.links).toEqual([]);
    const forced = applyAutoLinks(s, [{ sheetId: 's3', resourceId: 'moodle:1:30', score: 1, reason: '' }]);
    expect(forced).toBe(s);
    const s2 = state(modules, [sheet('s3', 'm1', 'Sheet 3')]);
    const linked = applyAutoLinks(s2, [{ sheetId: 's3', resourceId: 'moodle:1:30', score: 1, reason: '' }]);
    expect(linked.sheets[0]).toMatchObject({ resourceId: 'moodle:1:30', resourceLink: 'auto' });
  });

  it('suggests instead of linking when it is ambiguous or the series differs', () => {
    const s = state(modules, [sheet('a3', 'm1', 'Assignment 3'), sheet('s2', 'm1', 'Sheet 2')]);
    const r = matchSheetResources(s, [
      res('moodle:1:30', 1, 'Problem Sheet 3'),
      res('moodle:1:20', 1, 'Problem Sheet 2'),
      res('moodle:1:21', 1, 'Problem Sheet 2 (printable)'),
    ]);
    expect(r.links).toEqual([]);
    expect(r.suggestions.a3.map((m) => m.resourceId)).toEqual(['moodle:1:30']);
    expect(r.suggestions.s2.map((m) => m.resourceId).sort()).toEqual(['moodle:1:20', 'moodle:1:21']);
  });

  it('prefers the PDF over the hand-in page of the same assignment', () => {
    const url = 'https://moodle.warwick.ac.uk/mod/assign/view.php?id=77';
    const s = state(modules, [sheet('a3', 'm1', 'Assignment 3', { source: 'moodle', url })]);
    const r = matchSheetResources(s, [
      res('moodle:1:77', 1, 'Assignment 3', { modType: 'assign', url }),
      res('moodle:1:78', 1, 'Assignment 3 questions'),
    ]);
    expect(r.links.map((l) => l.resourceId)).toEqual(['moodle:1:78']);
  });

  it('a week-numbered file is only a suggestion for a numbered sheet', () => {
    const s = state(modules, [sheet('s3', 'm1', 'Sheet 3')]);
    const r = matchSheetResources(s, [res('moodle:1:33', 1, 'Week 3 exercises')]);
    expect(r.links).toEqual([]);
    expect(r.suggestions.s3?.[0].resourceId).toBe('moodle:1:33');
  });

  it('ignores hidden and removed resources and respects user kind edits', () => {
    const s = state(modules, [sheet('s3', 'm1', 'Sheet 3'), sheet('s4', 'm1', 'Sheet 4')], {
      resourceEdits: { 'moodle:1:30': { hidden: true }, 'moodle:1:41': { kind: 'sheet' } },
    });
    const r = matchSheetResources(s, [
      res('moodle:1:30', 1, 'Problem Sheet 3'),
      res('moodle:1:31', 1, 'Problem Sheet 3 copy', { removed: true }),
      res('moodle:1:41', 1, 'PS4', { kind: 'other' }),
    ]);
    expect(r.links.map((l) => [l.sheetId, l.resourceId])).toEqual([['s4', 'moodle:1:41']]);
    const unedited = matchSheetResources({ ...s, resourceEdits: {} }, [res('moodle:1:41', 1, 'PS4', { kind: 'other' })]);
    expect(unedited.links).toEqual([]);
  });

  it('offers ranked suggestions and solutions for the workspace', () => {
    const s = state(modules, [sheet('s3', 'm1', 'Sheet 3')]);
    const resources = [res('moodle:1:30', 1, 'Problem Sheet 3'), res('moodle:1:10', 1, 'Problem Sheet 1'), res('moodle:1:31', 1, 'Sheet 3 solutions'), res('moodle:2:30', 2, 'Sheet 3')];
    const sug = suggestResourcesForSheet(s, resources, 's3');
    expect(sug.map((m) => m.resourceId)).toEqual(['moodle:1:30', 'moodle:1:10']);
    expect(solutionsForSheet(s, resources, 's3').map((r) => r.id)).toEqual(['moodle:1:31']);
  });
});

describe('matchSolution', () => {
  const modules = [mod('m1', 1), mod('m2', 2)];
  const base = (sheets: ProblemSheet[]) => state(modules, sheets);

  it('matches by sheet number across naming styles with high confidence', () => {
    const cases: Array<[string, string]> = [
      ['Sheet 3', 'Sheet 3 solutions'],
      ['Problem Sheet 3', 'Solutions to problem sheet 3'],
      ['Assignment 3', 'Assignment 3 - solutions'],
      ['Exercises 3', 'Exercises 3 sols'],
      ['Week 3 exercises', 'Week 3 answers'],
      ['PS3', 'PS03_sol.pdf'],
    ];
    for (const [sheetTitle, solTitle] of cases) {
      const m = matchSolution(base([sheet('s', 'm1', sheetTitle)]), [res('moodle:1:1', 1, solTitle), res('moodle:1:2', 1, 'Sheet 4 solutions')], 's');
      expect(m.confidence, `${sheetTitle} / ${solTitle}`).toBe('high');
      expect(m.item?.id).toBe('moodle:1:1');
    }
  });

  it('honours a manual choice, even when the title disagrees', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3', { solutionResourceId: 'moodle:1:9', solutionLink: 'manual' })]);
    const m = matchSolution(s, [res('moodle:1:1', 1, 'Sheet 3 solutions'), res('moodle:1:9', 1, 'Misc solutions')], 's');
    expect(m).toMatchObject({ confidence: 'high', item: { id: 'moodle:1:9' } });
    // An auto link is not authoritative.
    const auto = base([sheet('s', 'm1', 'Sheet 3', { solutionResourceId: 'moodle:1:9', solutionLink: 'auto' })]);
    expect(matchSolution(auto, [res('moodle:1:1', 1, 'Sheet 3 solutions'), res('moodle:1:9', 1, 'Misc solutions')], 's').item?.id).toBe('moodle:1:1');
  });

  it('never crosses modules and ignores hidden/removed resources', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3')]);
    expect(matchSolution(s, [res('moodle:2:1', 2, 'Sheet 3 solutions')], 's').confidence).toBe('none');
    expect(matchSolution(s, [res('moodle:1:1', 1, 'Sheet 3 solutions', { removed: true })], 's').confidence).toBe('none');
    const hidden = { ...s, resourceEdits: { 'moodle:1:1': { hidden: true } } };
    expect(matchSolution(hidden, [res('moodle:1:1', 1, 'Sheet 3 solutions')], 's').confidence).toBe('none');
  });

  it('is none when the only solutions have a different number', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3')]);
    const m = matchSolution(s, [res('moodle:1:1', 1, 'Sheet 1 solutions'), res('moodle:1:2', 1, 'Sheet 2 solutions')], 's');
    expect(m.confidence).toBe('none');
    expect(m.item).toBeUndefined();
    expect(solutionsForSheet(s, [res('moodle:1:1', 1, 'Sheet 1 solutions')], 's')).toEqual([]);
  });

  it('is low for a single un-numbered candidate, none for several', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3')]);
    expect(matchSolution(s, [res('moodle:1:1', 1, 'Model solutions')], 's')).toMatchObject({ confidence: 'low', item: { id: 'moodle:1:1' } });
    const many = matchSolution(s, [res('moodle:1:1', 1, 'Model solutions'), res('moodle:1:2', 1, 'Worked answers')], 's');
    expect(many.confidence).toBe('none');
    expect(many.candidates).toHaveLength(2);
  });

  it('is low when duplicates or a different series share the number', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3')]);
    const dup = matchSolution(s, [res('moodle:1:1', 1, 'Sheet 3 solutions'), res('moodle:1:2', 1, 'Sheet 3 solutions v2')], 's');
    expect(dup.confidence).toBe('low');
    expect(dup.candidates).toHaveLength(2);
    const fam = matchSolution(base([sheet('s', 'm1', 'Assignment 3')]), [res('moodle:1:1', 1, 'Problem Sheet 3 solutions')], 's');
    expect(fam.confidence).toBe('low');
  });

  it('uses the linked PDF and series to disambiguate', () => {
    const s = base([sheet('s', 'm1', 'Assignment 3')]);
    const m = matchSolution(s, [res('moodle:1:1', 1, 'Sheet 3 solutions'), res('moodle:1:2', 1, 'Assignment 3 solutions')], 's');
    expect(m).toMatchObject({ confidence: 'high', item: { id: 'moodle:1:2' } });
    // Number only on the linked resource.
    const linked = base([sheet('s', 'm1', 'Hand-in', { resourceId: 'moodle:1:30' })]);
    const m2 = matchSolution(linked, [res('moodle:1:30', 1, 'Problem Sheet 3'), res('moodle:1:31', 1, 'Sheet 3 solutions')], 's');
    expect(m2).toMatchObject({ confidence: 'high', item: { id: 'moodle:1:31' } });
  });

  it('keeps solutionsForSheet consistent (best first)', () => {
    const s = base([sheet('s', 'm1', 'Sheet 3')]);
    const r = [res('moodle:1:1', 1, 'Sheet 3 solutions'), res('moodle:1:2', 1, 'Sheet 3 solutions v2')];
    expect(solutionsForSheet(s, r, 's').map((x) => x.id)).toEqual(matchSolution(s, r, 's').candidates.map((x) => x.id));
  });
});

describe('withSolutionChoice', () => {
  it('sets a manual choice and clears it', () => {
    const s = sheet('s', 'm1', 'Sheet 3', { solutionResourceId: 'a', solutionLink: 'auto', solutionRevealedAt: NOW });
    const set = withSolutionChoice(s, 'b');
    expect(set).toMatchObject({ solutionResourceId: 'b', solutionLink: 'manual', solutionRevealedAt: NOW });
    expect(withSolutionChoice(set, 'b')).toBe(set);
    const cleared = withSolutionChoice(set, undefined);
    expect('solutionResourceId' in cleared).toBe(false);
    expect('solutionLink' in cleared).toBe(false);
    expect(cleared.solutionRevealedAt).toBe(NOW);
    expect(s.solutionResourceId).toBe('a');
  });
});
