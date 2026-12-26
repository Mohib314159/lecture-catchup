import { describe, expect, it } from 'vitest';
import {
  APP_VERSION,
  MAX_BACKUPS,
  addBackup,
  applyProgressImport,
  buildCsvTables,
  buildExport,
  crc32,
  csvCell,
  diffStates,
  hashString,
  makeBackupEntry,
  mergeStates,
  parseCsv,
  parseImport,
  parseProgressFile,
  previewProgressImport,
  replaceState,
  sanitizeBackupList,
  stateHash,
  stripSecretParams,
  toCsv,
  zipStore,
  type BackupEntry,
} from '../src/backup';
import { MigrationError, SCHEMA_VERSION, migrateState, sampleState, sampleStateWithHistory, type AppState } from '../src';
import { manualBacklog } from './helpers/sync-fixtures';

const D = '2026-12-01';
const base = () => migrateState(sampleStateWithHistory(D));
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

describe('hash', () => {
  it('is stable, order independent and ignores updatedAt', () => {
    const a = base();
    const b = { ...clone(a), updatedAt: 'later' };
    expect(stateHash(a)).toBe(stateHash(b));
    expect(hashString('a')).not.toBe(hashString('b'));
    expect(stateHash({ ...a, lectures: a.lectures.slice(1) })).not.toBe(stateHash(a));
  });
});

describe('rolling backups', () => {
  const entryAt = (s: AppState, reason: string, min: number) => makeBackupEntry(s, reason, new Date(Date.UTC(2026, 11, 1, 10, min)));

  it('records metadata and a utf8 byte size', () => {
    const e = makeBackupEntry(base(), 'start', new Date('2026-12-01T10:00:00Z'));
    expect(e).toMatchObject({ reason: 'start', schema: SCHEMA_VERSION, appVersion: APP_VERSION, at: '2026-12-01T10:00:00.000Z' });
    expect(e.bytes).toBe(new TextEncoder().encode(JSON.stringify(e.state)).length);
    const accent = { ...base(), notes: [{ id: 'n', target: { kind: 'general' as const }, body: 'é€😀', createdAt: 'a', updatedAt: 'a' }] };
    expect(makeBackupEntry(accent, 'x').bytes).toBe(new TextEncoder().encode(JSON.stringify(accent)).length);
  });

  it('skips a backup when content is unchanged, even with a newer updatedAt', () => {
    const s = base();
    const r1 = addBackup([], entryAt(s, 'start', 0));
    expect(r1.added).toBe(true);
    const r2 = addBackup(r1.list, entryAt({ ...s, updatedAt: 'x' }, 'interval', 5));
    expect(r2.added).toBe(false);
    expect(r2.list).toHaveLength(1);
  });

  it('keeps the last 10, newest first', () => {
    let list: BackupEntry[] = [];
    for (let i = 0; i < 14; i++) {
      const s = { ...base(), settings: { ...base().settings, targetWeeks: i + 1 } };
      list = addBackup(list, entryAt(s, 'interval', i)).list;
    }
    expect(list).toHaveLength(MAX_BACKUPS);
    expect(list[0].state.settings.targetWeeks).toBe(14);
    expect(list[9].state.settings.targetWeeks).toBe(5);
    expect(list.map((b) => b.at)).toEqual([...list.map((b) => b.at)].sort().reverse());
  });

  it('drops routine backups before the ones taken around destructive actions', () => {
    let list: BackupEntry[] = [];
    const mk = (i: number) => ({ ...base(), settings: { ...base().settings, targetWeeks: i + 1 } });
    list = addBackup(list, entryAt(mk(0), 'before-clear', 0)).list;
    for (let i = 1; i < 14; i++) list = addBackup(list, entryAt(mk(i), 'interval', i)).list;
    expect(list).toHaveLength(MAX_BACKUPS);
    expect(list.some((b) => b.reason === 'before-clear')).toBe(true);
  });

  it('stays within the byte budget by dropping the oldest, but never drops the new entry', () => {
    const s = base();
    const one = entryAt(s, 'interval', 0).bytes;
    let list: BackupEntry[] = [];
    for (let i = 0; i < 6; i++) list = addBackup(list, entryAt({ ...s, settings: { ...s.settings, targetWeeks: i + 1 } }, 'interval', i), { maxBytes: one * 3 + 100 }).list;
    expect(list.length).toBe(3);
    expect(list[0].state.settings.targetWeeks).toBe(6);
    const tiny = addBackup([], entryAt(s, 'manual', 0), { maxBytes: 10 });
    expect(tiny.list).toHaveLength(1);
  });

  it('never drops the copy made before the last destructive action to fit a routine one', () => {
    const mk = (i: number) => ({ ...base(), settings: { ...base().settings, targetWeeks: i + 1 } });
    const one = entryAt(base(), 'start', 0).bytes;
    const budget = { maxBytes: Math.round(one * 1.5) };
    let list = addBackup([], entryAt(mk(0), 'before-clear', 0), budget).list;
    const r = addBackup(list, entryAt(mk(1), 'start', 1), budget);
    expect(r).toMatchObject({ added: false, evicted: [] });
    expect(r.list.map((b) => b.reason)).toEqual(['before-clear']);
    // A newer copy of that kind, or two weeks, makes room again.
    list = addBackup(list, entryAt(mk(2), 'before-import', 2), budget).list;
    expect(list.map((b) => b.reason)).toEqual(['before-import']);
    expect(addBackup(list, entryAt(mk(3), 'start', 15 * 24 * 60), budget).list.map((b) => b.reason)).toEqual(['start']);
  });

  it('keeps ten backups of a large state in the extension', () => {
    const big = { ...base(), notes: [{ id: 'n', target: { kind: 'general' as const }, body: 'x'.repeat(2_000_000), createdAt: D, updatedAt: D }] };
    let list: BackupEntry[] = [];
    for (let i = 0; i < 12; i++) list = addBackup(list, entryAt({ ...big, settings: { ...big.settings, targetWeeks: i + 1 } }, 'interval', i)).list;
    expect(list).toHaveLength(MAX_BACKUPS);
  });

  it('sanitizeBackupList drops damaged entries', () => {
    const good = entryAt(base(), 'start', 0);
    expect(sanitizeBackupList([{ ...good, state: { version: 3 } }])).toEqual([]);
    expect(sanitizeBackupList([good, null, 5, { id: 'x' }, { id: 'a', at: 'b', state: 5 }])).toHaveLength(1);
    expect(sanitizeBackupList('nope')).toEqual([]);
  });

  it('restoring a backup into a fresh install gives an identical state', () => {
    const real = migrateState({ ...sampleStateWithHistory(D), lectures: sampleState(D).lectures.map((l, i) => (i % 3 ? l : { ...l, done: true, watchedFraction: 0.7, completionChangedAt: '2026-11-30T10:00:00Z' })) });
    const entry = makeBackupEntry(real, 'manual');
    const stored = JSON.parse(JSON.stringify([entry]));
    const restored = migrateState(sanitizeBackupList(stored)[0].state);
    expect(restored).toEqual(real);
    // ...into an empty or sample install, via Replace
    expect(replaceState(restored)).toEqual(real);
    const fresh = migrateState(sampleState(D));
    expect(replaceState(sanitizeBackupList(stored)[0].state)).toEqual(real);
    // ...and Merge into a fresh sample install keeps every real item
    const merged = mergeStates(fresh, real);
    expect(merged.lectures.filter((l) => l.done).length).toBeGreaterThanOrEqual(real.lectures.filter((l) => l.done).length);
    expect(merged.sessions.length).toBe(real.sessions.length);
  });
});

describe('export file', () => {
  it('is written even when a saved link holds a stray %', () => {
    expect(stripSecretParams('https://x.test/a?100%=1&token=S&b=2')).toBe('https://x.test/a?100%=1&b=2');
  });

  const lib = { resources: { 'moodle:1:2': { id: 'moodle:1:2', courseId: 1, title: 'Sheet 1', kind: 'sheet' as const, modType: 'resource', url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=2&sesskey=SECRET', fileUrl: 'https://moodle.warwick.ac.uk/pluginfile.php/1/a.pdf?token=SECRET&forcedownload=1', firstSeenAt: 'a', lastSeenAt: 'b' } } };

  it('has the versioned header and the state', () => {
    const s = base();
    const f = buildExport(s, { now: new Date('2026-12-19T10:00:00Z') });
    expect(f).toMatchObject({ format: 'catch-up-backup', schema: SCHEMA_VERSION, appVersion: '0.2.0', exportedAt: '2026-12-19T10:00:00.000Z' });
    expect(f.state).toEqual(s);
    expect(f.library).toBeUndefined();
  });

  it('strips secrets from library links and calendar feed URLs', () => {
    const s = { ...base(), calendars: [{ id: 'c', name: 'Uni', url: 'https://cal.example/private/abcd.ics', importedAt: 'x', eventCount: 3 }] };
    const f = buildExport(s, { library: lib });
    const text = JSON.stringify(f);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('abcd.ics');
    expect(f.library?.resources['moodle:1:2'].fileUrl).toBe('https://moodle.warwick.ac.uk/pluginfile.php/1/a.pdf?forcedownload=1');
    expect(f.redacted).toContain('calendar feed URLs');
    expect(f.state.calendars?.[0].name).toBe('Uni');
    expect(stripSecretParams('https://x/y?a=1&sesskey=z#h')).toBe('https://x/y?a=1#h');
    expect(stripSecretParams('https://x/y')).toBe('https://x/y');
  });

  it('round trips through text', () => {
    const s = base();
    const p = parseImport(JSON.stringify(buildExport(s, { library: lib }), null, 2));
    expect(p.kind).toBe('backup');
    expect(p.state).toEqual(s);
    expect(p.library?.resources['moodle:1:2']).toBeDefined();
    expect(p.appVersion).toBe('0.2.0');
  });

  it('accepts a legacy plain AppState (0.1.0 export)', () => {
    // A 0.1.0 export of the user's own backlog (not the sample).
    const v1 = { ...clone(manualBacklog(D)), version: 1 } as Record<string, unknown>;
    delete v1.isSample;
    const p = parseImport(JSON.stringify(v1));
    expect(p.kind).toBe('legacy');
    expect(p.fromSchema).toBe(1);
    expect(p.state.version).toBe(SCHEMA_VERSION);
    expect(p.state.lectures.length).toBe((v1.lectures as unknown[]).length);
  });

  it('gives readable errors', () => {
    expect(() => parseImport('{nope')).toThrow(/damaged or was cut off/);
    expect(() => parseImport('[1]')).toThrow(MigrationError);
    expect(() => parseImport('{"format":"other"}')).toThrow(/Not a Catch-up backup/);
    expect(() => parseImport(JSON.stringify({ format: 'catch-up-backup', schema: 99, state: base() }))).toThrow(/newer version/);
    expect(() => parseImport(JSON.stringify({ format: 'catch-up-backup', schema: 2, state: { x: 1 } }))).toThrow(MigrationError);
    expect(() => parseImport('\uFEFF' + JSON.stringify(buildExport(base())))).not.toThrow();
  });
});

describe('diff', () => {
  it('reports added, changed, removed and same per collection', () => {
    const a = base();
    const b = clone(a);
    b.lectures = b.lectures.slice(2); // 2 only in local
    b.lectures[0].done = !b.lectures[0].done; // changed
    b.lectures.push({ ...b.lectures[0], id: 'new-1', title: 'New one' }); // added
    const d = diffStates(a, b);
    const l = d.collections.find((c) => c.collection === 'lectures')!;
    expect(l).toMatchObject({ added: 1, changed: 1, removed: 2 });
    expect(l.same).toBe(a.lectures.length - 3);
    expect(l.examples).toHaveLength(1);
    expect(d.identical).toBe(false);
    expect(diffStates(a, clone(a)).identical).toBe(true);
    expect(diffStates(a, { ...clone(a), settings: { ...a.settings, targetWeeks: 9 } }).settingsDiffer).toBe(true);
  });
});

describe('merge', () => {
  const T1 = '2026-12-05T10:00:00.000Z';
  const T2 = '2026-12-10T10:00:00.000Z';
  const T3 = '2026-12-15T10:00:00.000Z';

  it('dedupes by id and never loses items from either side', () => {
    const a = base();
    const b = clone(a);
    b.lectures.push({ ...b.lectures[0], id: 'only-in-file', title: 'From file' });
    a.lectures.push({ ...a.lectures[0], id: 'only-local', title: 'Local only' });
    a.notes!.push({ id: 'n1', target: { kind: 'general' }, body: 'mine', createdAt: T1, updatedAt: T1 });
    const m = mergeStates(a, b);
    expect(new Set(m.lectures.map((l) => l.id)).size).toBe(m.lectures.length);
    expect(m.lectures.map((l) => l.id)).toEqual(expect.arrayContaining(['only-in-file', 'only-local']));
    expect(m.lectures.length).toBe(a.lectures.length + 1);
    expect(m.notes).toHaveLength(1);
    expect(m.modules).toHaveLength(a.modules.length);
  });

  it('newer completion timestamp wins, in both directions', () => {
    const a = base();
    const b = clone(a);
    const id = a.lectures[0].id;
    const set = (s: AppState, patch: object) => (s.lectures = s.lectures.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    // file is newer: marks done
    set(a, { done: false, completion: undefined, doneAt: undefined, completionChangedAt: T1 });
    set(b, { done: true, completion: { source: 'overlay', at: T2 }, doneAt: T2, completionChangedAt: T2 });
    const m1 = mergeStates(a, b).lectures.find((l) => l.id === id)!;
    expect(m1.done).toBe(true);
    expect(m1.completion?.source).toBe('overlay');
    expect(m1.completionChangedAt).toBe(T2);
    // local is newer: a manual undo survives the file
    set(a, { done: false, completion: undefined, doneAt: undefined, completionChangedAt: T3 });
    const m2 = mergeStates(a, b).lectures.find((l) => l.id === id)!;
    expect(m2.done).toBe(false);
    expect(m2.completionChangedAt).toBe(T3);
  });

  it('local manual edit without a timestamp beats a file value that has none either', () => {
    const a = base();
    const b = clone(a);
    const id = a.lectures[0].id;
    a.lectures = a.lectures.map((l) => (l.id === id ? { ...l, done: false, watchedFraction: 0, title: 'My title' } : l));
    b.lectures = b.lectures.map((l) => (l.id === id ? { ...l, done: true, title: 'Their title' } : l));
    const m = mergeStates(a, b).lectures.find((l) => l.id === id)!;
    expect(m.done).toBe(false);
    expect(m.title).toBe('My title');
  });

  it('keeps the maximum measured coverage whichever side wins completion', () => {
    const a = base();
    const b = clone(a);
    const id = a.lectures[0].id;
    a.lectures = a.lectures.map((l) => (l.id === id ? { ...l, done: false, watchedFraction: 0.8, completionChangedAt: T1 } : l));
    b.lectures = b.lectures.map((l) => (l.id === id ? { ...l, done: true, watchedFraction: 0.3, completionChangedAt: T3, doneAt: T3 } : l));
    const m = mergeStates(a, b).lectures.find((l) => l.id === id)!;
    expect(m.done).toBe(true);
    expect(m.watchedFraction).toBe(0.8);
    const m2 = mergeStates(b, a).lectures.find((l) => l.id === id)!;
    expect(m2.watchedFraction).toBe(0.8);
  });

  it('keeps verified durations and the larger active minutes', () => {
    const a = base();
    const b = clone(a);
    const id = a.lectures[0].id;
    a.lectures = a.lectures.map((l) => (l.id === id ? { ...l, durationMin: 50, actualMin: 10 } : l));
    b.lectures = b.lectures.map((l) => (l.id === id ? { ...l, durationMin: 47, durationVerified: true, actualMin: 30 } : l));
    const m = mergeStates(a, b).lectures.find((l) => l.id === id)!;
    expect(m.durationMin).toBe(47);
    expect(m.durationVerified).toBe(true);
    expect(m.actualMin).toBe(30);
  });

  it('merges sheet questions by updatedAt and keeps done and manual progress', () => {
    const a = base();
    const b = clone(a);
    const sid = a.sheets[0].id;
    const q = (status: 'solved' | 'stuck', updatedAt: string, activeSec: number) => ({ id: 'q1', label: '1', status, activeSec, updatedAt });
    a.sheets = a.sheets.map((s) => (s.id === sid ? { ...s, questions: [q('stuck', T3, 60)], progress: 0.2, done: false } : s));
    b.sheets = b.sheets.map((s) => (s.id === sid ? { ...s, questions: [q('solved', T1, 600), { ...q('solved', T1, 5), id: 'q2', label: '2' }], progress: 0.9, done: true, doneAt: T2 } : s));
    const m = mergeStates(a, b).sheets.find((s) => s.id === sid)!;
    expect(m.questions).toHaveLength(2);
    expect(m.questions!.find((x) => x.id === 'q1')).toMatchObject({ status: 'stuck', activeSec: 600 });
    expect(m.done).toBe(true);
    expect(m.progress).toBe(0.9);
    const manual = mergeStates({ ...a, sheets: a.sheets.map((s) => (s.id === sid ? { ...s, progressOverride: true, progress: 0.4 } : s)) }, b).sheets.find((s) => s.id === sid)!;
    expect(manual.progress).toBe(0.4);
  });

  it('notes: newer updatedAt wins; sessions and bookmarks union', () => {
    const a = base();
    const b = clone(a);
    a.notes = [{ id: 'n', target: { kind: 'general' }, body: 'old', createdAt: T1, updatedAt: T1 }];
    b.notes = [{ id: 'n', target: { kind: 'general' }, body: 'new', createdAt: T1, updatedAt: T2 }];
    a.bookmarks = [{ id: 'b1', lectureId: 'x', sec: 5, createdAt: T1 }];
    b.bookmarks = [{ id: 'b2', lectureId: 'x', sec: 9, createdAt: T1 }];
    const m = mergeStates(a, b);
    expect(m.notes![0].body).toBe('new');
    expect(m.bookmarks).toHaveLength(2);
    expect(mergeStates(b, a).notes![0].body).toBe('new');
  });

  it('keeps your settings, availability and preferences, and adds new overrides', () => {
    const a = base();
    const b = clone(a);
    a.settings.targetWeeks = 7;
    b.settings.targetWeeks = 2;
    a.availability.overrides = { '2026-12-25': 0 };
    b.availability.overrides = { '2026-12-25': 120, '2026-12-26': 60 };
    const m = mergeStates(a, b);
    expect(m.settings.targetWeeks).toBe(7);
    expect(m.availability.overrides).toEqual({ '2026-12-25': 0, '2026-12-26': 60 });
  });

  it('is idempotent and merging yourself changes nothing', () => {
    const a = base();
    const b = clone(a);
    b.lectures[3] = { ...b.lectures[3], done: true, completionChangedAt: T2, doneAt: T2, watchedFraction: 0.95 };
    b.sheets.push({ ...b.sheets[0], id: 'extra' });
    const m1 = mergeStates(a, b, new Date(T3));
    const m2 = mergeStates(m1, b, new Date(T3));
    expect(m2).toEqual(m1);
    expect(mergeStates(a, a, new Date(T3)).lectures).toEqual(a.lectures);
  });

  it('keeps unknown fields from both sides', () => {
    const a = base() as AppState & Record<string, unknown>;
    const b = clone(a) as AppState & Record<string, unknown>;
    b.fromFile = 1;
    a.fromLocal = 2;
    (b.lectures[0] as unknown as Record<string, unknown>).weird = 'w';
    const m = mergeStates(a, b) as unknown as Record<string, unknown>;
    expect(m.fromFile).toBe(1);
    expect(m.fromLocal).toBe(2);
    expect((m.lectures as Record<string, unknown>[])[0].weird).toBe('w');
  });

  it('does not mutate its inputs', () => {
    const a = base();
    const b = clone(a);
    b.lectures[0].done = true;
    const ac = clone(a);
    const bc = clone(b);
    mergeStates(a, b);
    expect(a).toEqual(ac);
    expect(b).toEqual(bc);
  });
});

describe('csv', () => {
  it('escapes quotes, commas, newlines and spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(true)).toBe('true');
  });
  it('starts with a BOM and uses CRLF', () => {
    const t = toCsv(['a', 'b'], [[1, 'x,y']]);
    expect(t.charCodeAt(0)).toBe(0xfeff);
    expect(t).toBe('\uFEFFa,b\r\n1,"x,y"\r\n');
    expect(toCsv(['a'], [], false)).toBe('a\r\n');
  });
  it('parseCsv reads what toCsv writes', () => {
    const rows = [['Ana "lysis"', 'a,b', 'multi\nline', 'é€'], ['', '2', '3', '']];
    expect(parseCsv(toCsv(['w', 'x', 'y', 'z'], rows)).slice(1)).toEqual(rows);
    expect(parseCsv('a,b\n\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('builds all tables with matching column counts', () => {
    const s = base();
    s.bookmarks = [{ id: 'b', lectureId: s.lectures[0].id, sec: 125, label: 'Key, lemma', tag: 'theorem', createdAt: 'x' }];
    s.notes = [{ id: 'n', target: { kind: 'lecture', id: s.lectures[0].id, sec: 61 }, body: '=1+1\nline', weak: true, createdAt: 'x', updatedAt: 'y' }];
    s.sheets[0] = { ...s.sheets[0], questions: [{ id: 'q', label: '1a', status: 'solved', activeSec: 90, difficulty: 3, hints: [{ level: 1, at: 'z' }] }] };
    const tables = buildCsvTables(s);
    expect(tables.map((t) => t.name)).toEqual(['lectures', 'sheets', 'sessions', 'questions', 'bookmarks-notes']);
    for (const t of tables) for (const r of t.rows) expect(r.length).toBe(t.header.length);
    expect(tables[0].rows).toHaveLength(s.lectures.length);
    expect(tables[3].rows).toEqual([[s.modules.find((m) => m.id === s.sheets[0].moduleId)!.name, s.sheets[0].title, '1a', 'solved', 3, undefined, 1.5, 1, undefined, undefined]]);
    const nb = toCsv(tables[4].header, tables[4].rows);
    expect(nb).toContain("'=1+1");
    const back = parseCsv(nb);
    expect(back).toHaveLength(3);
    expect(back[1][2]).toBe('Key, lemma');
  });
});

describe('prior progress import', () => {
  const mkState = () => {
    const s = migrateState(sampleState(D));
    s.modules[0].code = 'MA3A6';
    return s;
  };

  it('parses CSV with flexible headers and values', () => {
    const rows = parseProgressFile('Module,Lecture,Done,Watched %\nMA3A6,1,yes,100%\nAlgebra 3,Lecture 2,x,75\nGeometry,3,no,0.5\n');
    expect(rows).toMatchObject([
      { module: 'MA3A6', lecture: '1', done: true, watched: 1 },
      { module: 'Algebra 3', lecture: 'Lecture 2', done: true, watched: 0.75 },
      { module: 'Geometry', lecture: '3', done: false, watched: 0.5 },
    ]);
  });

  it('parses JSON (array or wrapped)', () => {
    expect(parseProgressFile('[{"module":"Geometry","lecture":4,"done":true}]')[0]).toMatchObject({ module: 'Geometry', lecture: '4', done: true });
    expect(parseProgressFile('{"rows":[{"module":"Geometry","lecture":"4","watched":0.6}]}')[0].watched).toBe(0.6);
  });

  it('rejects files with no usable columns', () => {
    expect(() => parseProgressFile('')).toThrow(MigrationError);
    expect(() => parseProgressFile('foo,bar\n1,2\n')).toThrow(/module and lecture/);
    expect(() => parseProgressFile('[not json')).toThrow(MigrationError);
  });

  it('matches by module code or name and lecture index or title; reports unknown rows', () => {
    const s = mkState();
    const rows = parseProgressFile(
      'module,lecture,done\nMA3A6,20,yes\nalgebra 3,Lecture 25,yes\nGeometry,Lecture 2,yes\nNope,1,yes\nCombinatorics,99,yes\nModelling,15,yes\n',
    );
    const p = previewProgressImport(s, rows);
    expect(p.matches.map((m) => m.outcome)).toEqual(['apply', 'apply', 'same', 'unknown-module', 'unknown-lecture', 'apply']);
    expect(p.counts).toMatchObject({ apply: 3, same: 1, 'unknown-module': 1, 'unknown-lecture': 1 });
  });

  it('applies with source import and leaves the rest untouched', () => {
    const s = mkState();
    const rows = parseProgressFile('module,lecture,done,watched\nMA3A6,20,yes,100%\nMA3A6,21,,40%\n');
    const out = applyProgressImport(s, previewProgressImport(s, rows), new Date('2026-12-19T12:00:00Z'));
    const l20 = out.lectures.find((l) => l.moduleId === 'sample-m1' && l.index === 20)!;
    expect(l20).toMatchObject({ done: true, watchedFraction: 1, completion: { source: 'import', at: '2026-12-19T12:00:00.000Z' }, completionChangedAt: '2026-12-19T12:00:00.000Z' });
    const l21 = out.lectures.find((l) => l.moduleId === 'sample-m1' && l.index === 21)!;
    expect(l21).toMatchObject({ done: false, watchedFraction: 0.4 });
    expect(l21.completion).toBeUndefined();
    expect(out.lectures.filter((l) => l.completion?.source === 'import')).toHaveLength(1);
    expect(out.modules).toEqual(s.modules);
    expect(out.sheets).toEqual(s.sheets);
  });

  it('never lowers coverage and never un-completes', () => {
    const s = mkState();
    s.lectures = s.lectures.map((l) => (l.moduleId === 'sample-m1' && l.index === 20 ? { ...l, watchedFraction: 0.95 } : l));
    const rows = parseProgressFile('module,lecture,done,watched\nMA3A6,20,,30%\nMA3A6,5,no,\nMA3A6,6,no,10%\n');
    const p = previewProgressImport(s, rows);
    expect(p.matches[0].outcome).toBe('same');
    expect(p.matches[1].outcome).toBe('conflict');
    expect(p.matches[2].outcome).toBe('conflict'); // l6 is done locally at 100%
    const out = applyProgressImport(s, p);
    expect(out.lectures.find((l) => l.moduleId === 'sample-m1' && l.index === 20)!.watchedFraction).toBe(0.95);
    expect(out.lectures.find((l) => l.moduleId === 'sample-m1' && l.index === 5)!.done).toBe(true);
  });

  it('respects a later manual edit: completionChangedAt newer than the file is skipped', () => {
    const s = mkState();
    s.lectures = s.lectures.map((l) => (l.moduleId === 'sample-m1' && l.index === 20 ? { ...l, done: false, completionChangedAt: '2026-12-10T00:00:00.000Z' } : l));
    const rows = parseProgressFile('module,lecture,done\nMA3A6,20,yes\n');
    // file saved before the edit: skip
    let p = previewProgressImport(s, rows, { asOf: '2026-12-01T00:00:00.000Z' });
    expect(p.matches[0].outcome).toBe('skip-manual');
    expect(applyProgressImport(s, p).lectures.find((l) => l.moduleId === 'sample-m1' && l.index === 20)!.done).toBe(false);
    // file saved after the edit: apply
    p = previewProgressImport(s, rows, { asOf: '2026-12-15T00:00:00.000Z' });
    expect(p.matches[0].outcome).toBe('apply');
    // file with no date at all: be careful and skip
    p = previewProgressImport(s, rows);
    expect(p.matches[0].outcome).toBe('skip-manual');
    // a row date beats asOf
    const dated = parseProgressFile('module,lecture,done,date\nMA3A6,20,yes,2026-12-12\n');
    expect(previewProgressImport(s, dated, { asOf: '2026-12-01' }).matches[0].outcome).toBe('apply');
  });

  it('a lecture never touched by hand is completed even without a file date', () => {
    const s = mkState();
    const p = previewProgressImport(s, parseProgressFile('module,lecture,done\nMA3A6,20,yes\n'));
    expect(p.matches[0].outcome).toBe('apply');
  });

  it('uses the later of two rows for the same lecture', () => {
    const s = mkState();
    const p = previewProgressImport(s, parseProgressFile('module,lecture,done\nMA3A6,20,yes\nMA3A6,20,yes\n'));
    expect(p.counts.apply).toBe(1);
  });

  it('flags ambiguous module names', () => {
    const s = mkState();
    s.modules.push({ ...s.modules[0], id: 'm9', name: 'Analysis 4', code: undefined });
    const p = previewProgressImport(s, parseProgressFile('module,lecture,done\nAnalysis,1,yes\n'));
    expect(p.matches[0].outcome).toBe('ambiguous');
  });
});

describe('zip', () => {
  it('crc32 matches known values', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it('writes a valid store-only archive', () => {
    const files = [
      { name: 'a.txt', data: new TextEncoder().encode('hello'), date: new Date(2026, 11, 19, 10, 30, 12) },
      { name: 'dir/é.pdf', data: new Uint8Array([1, 2, 3, 4, 5, 0, 255]) },
      { name: 'a.txt', data: new TextEncoder().encode('dup') },
    ];
    const z = zipStore(files);
    const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const eocd = z.length - 22;
    expect(v.getUint32(eocd, true)).toBe(0x06054b50);
    expect(v.getUint16(eocd + 10, true)).toBe(3);
    const cenSize = v.getUint32(eocd + 12, true);
    const cenOff = v.getUint32(eocd + 16, true);
    expect(cenOff + cenSize).toBe(eocd);
    // walk the central directory and check every entry against its local header and data
    let p = cenOff;
    const names: string[] = [];
    const dec = new TextDecoder();
    for (let i = 0; i < 3; i++) {
      expect(v.getUint32(p, true)).toBe(0x02014b50);
      const crc = v.getUint32(p + 16, true);
      const size = v.getUint32(p + 20, true);
      const nl = v.getUint16(p + 28, true);
      const off = v.getUint32(p + 42, true);
      names.push(dec.decode(z.subarray(p + 46, p + 46 + nl)));
      expect(v.getUint32(off, true)).toBe(0x04034b50);
      const lnl = v.getUint16(off + 26, true);
      const data = z.subarray(off + 30 + lnl, off + 30 + lnl + size);
      expect(crc32(data)).toBe(crc);
      expect(Array.from(data)).toEqual(Array.from(files[i].data));
      p += 46 + nl;
    }
    expect(names).toEqual(['a.txt', 'dir/é.pdf', 'a (2).txt']);
    // DOS time of the first entry: 10:30:12 -> (10<<11)|(30<<5)|6
    expect(v.getUint16(10, true)).toBe((10 << 11) | (30 << 5) | 6);
  });
  it('handles an empty archive', () => {
    const z = zipStore([]);
    expect(z.length).toBe(22);
  });
});
