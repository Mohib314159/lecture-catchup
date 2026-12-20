import { describe, expect, it } from 'vitest';
import type { Module } from '@core';
import modern from './fixtures/course-modern.html?raw';
import legacy from './fixtures/course-legacy.html?raw';
import folder from './fixtures/folder.html?raw';
import { AJAX_LOGIN_REQUIRED, COURSE_ONE_SECTION_HTML, COURSES_JSON, DASHBOARD_HTML, EVENTS_JSON, LOGIN_HTML, sectionPage } from './fixtures/pages';
import { fakeFetch, fakeResponse, html, json, on, ORIGIN, type Route } from './fixtures/fake';
import { MoodleClient, MoodleError, safePath, type RequestLog } from './client';
import { fileTitle, moodleItemKind, syncMoodle } from './sync';

const noSleep = async () => undefined;
const NOW = new Date('2026-10-10T10:00:00.000Z');
const LATER = new Date('2026-10-11T10:00:00.000Z');
const modules: Module[] = [{ id: 'm1', name: 'Analysis 3', code: 'MA270', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.3, moodleCourseId: 4101 }];

function routes(overrides: Partial<Record<'my' | 'courses' | 'events' | 'c4101' | 'c4102' | 'folder', () => Response>> = {}): Route[] {
  return [
    on('/my/', () => (overrides.my ?? (() => html(DASHBOARD_HTML)))()),
    on('/lib/ajax/service.php', () => (overrides.courses ?? (() => json(COURSES_JSON)))(), (q) => q.get('info') === 'core_course_get_enrolled_courses_by_timeline_classification'),
    on('/lib/ajax/service.php', () => (overrides.events ?? (() => json(EVENTS_JSON)))(), (q) => q.get('info') === 'core_calendar_get_action_events_by_timesort'),
    on('/course/view.php', () => (overrides.c4101 ?? (() => html(modern)))(), (q) => q.get('id') === '4101'),
    on('/course/view.php', () => (overrides.c4102 ?? (() => html(legacy)))(), (q) => q.get('id') === '4102'),
    on('/mod/folder/view.php', () => (overrides.folder ?? (() => html(folder)))(), (q) => q.get('id') === '208'),
  ];
}

function client(fetchFn: typeof fetch, extra: Partial<ConstructorParameters<typeof MoodleClient>[0]> = {}, log?: RequestLog[]) {
  return new MoodleClient({ origin: ORIGIN, fetchFn, isOnline: () => true, sleepFn: noSleep, retries: 1, log: log ? (e) => log.push(e) : undefined, ...extra });
}

describe('syncMoodle', () => {
  it('builds the MoodleSnapshot (same shape as before) and the library from the dashboard and course pages', async () => {
    const f = fakeFetch(routes(), { delayMs: 2 });
    const log: RequestLog[] = [];
    const progress: [number, number][] = [];
    const r = await syncMoodle({ client: client(f.fetch, {}, log), modules, now: () => NOW, pacingMs: 0, sleepFn: noSleep, onProgress: (d, t) => progress.push([d, t]) });

    // Moodle snapshot: what core/src/sync.ts imports sheets and deadlines from.
    expect(r.moodle.host).toBe('moodle.warwick.ac.uk');
    expect(r.moodle.courses.map((c) => c.id)).toEqual([4101, 4102]);
    const ma270 = r.moodle.courses[0];
    expect(ma270.echoLinks).toEqual(['https://echo360.org.uk/section/0f6c7b2e-1111-4a2b-9c3d-55aa66bb77cc/public']);
    const kinds = Object.fromEntries(ma270.items.map((i) => [i.id, i.kind]));
    expect(kinds).toMatchObject({ '201': 'resource', '203': 'sheet', '204': 'resource', '205': 'assignment', '206': 'quiz', '208': 'resource' });
    expect(ma270.items.find((i) => i.id === '205')?.dueISO).toBe(new Date(1792148400 * 1000).toISOString());
    expect(ma270.items.find((i) => i.id === '203')?.url).toBe(`${ORIGIN}/mod/resource/view.php?id=203`);
    expect(r.moodle.events).toHaveLength(2);
    expect(r.moodle.courses[1].echoLinks.length).toBe(2);

    // Library resources: stable ids, module, sections, weeks, folder files, label and summary files.
    const res = r.library.resources;
    expect(Object.keys(res).sort()).toEqual(
      [
        'moodle:4101:201', 'moodle:4101:202:ps1.pdf', 'moodle:4101:203', 'moodle:4101:204', 'moodle:4101:206', 'moodle:4101:207',
        'moodle:4101:208:MA270_PS3.pdf', 'moodle:4101:208:MA270_PS4.pdf', 'moodle:4101:208:Older/MA270_PS3.pdf', 'moodle:4101:209',
        'moodle:4101:210:Sheet1.pdf', 'moodle:4101:210:Sheet2.pdf', 'moodle:4101:212', 'moodle:4101:s4:formula_sheet.pdf', 'moodle:4101:s4:past_paper_2025.pdf',
        'moodle:4102:300', 'moodle:4102:301', 'moodle:4102:302',
      ].sort(),
    );
    expect(res['moodle:4101:203']).toMatchObject({ kind: 'sheet', modType: 'resource', moduleId: 'm1', section: 'Week 2', week: 2, sectionNumber: 2, completion: 'incomplete', mimeType: 'application/pdf', firstSeenAt: NOW.toISOString() });
    expect(res['moodle:4101:204'].kind).toBe('solutions');
    expect(res['moodle:4101:209'].kind).toBe('slides');
    expect(res['moodle:4101:210:Sheet1.pdf']).toMatchObject({ kind: 'solutions', modType: 'folder', fileName: 'Sheet1.pdf', fileUrl: `${ORIGIN}/pluginfile.php/88210/mod_folder/content/2/Sheet1.pdf` });
    expect(res['moodle:4101:208:MA270_PS3.pdf']).toMatchObject({ title: 'MA270 PS3', kind: 'sheet', section: 'Problem sheets' });
    expect(res['moodle:4101:202:ps1.pdf']).toMatchObject({ title: 'Problem Sheet 1', modType: 'file', kind: 'sheet', week: 1 });
    expect(res['moodle:4101:s4:formula_sheet.pdf']).toMatchObject({ title: 'Formula sheet', kind: 'handout' });
    expect(res['moodle:4101:s4:past_paper_2025.pdf'].title).toBe('past paper 2025');
    expect(res['moodle:4102:301']).toMatchObject({ week: 1, completion: 'complete' });
    expect(res['moodle:4102:301'].moduleId).toBeUndefined();
    expect(r.library.courses?.map((c) => c.shortname)).toEqual(['MA270-26', 'MA268-26']);

    // Polite: at most two requests at once, progress reported, no sesskey in the request log.
    expect(f.maxInFlight()).toBeLessThanOrEqual(2);
    expect(progress.at(-1)).toEqual([2, 2]);
    expect(JSON.stringify(log)).not.toContain('Fx81kQ2pLm');
    expect(f.calls.every((c) => c.init?.credentials === 'include')).toBe(true);
    expect(f.calls.some((c) => c.url.includes('/mod/folder/view.php?id=208'))).toBe(true);
    expect(f.calls.some((c) => c.url.includes('/mod/folder/view.php?id=210'))).toBe(false); // shown inline
    expect(f.calls.some((c) => /\/mod\/assign\//.test(c.url))).toBe(false); // never opens hand-in pages
    expect(Object.values(res).some((x) => x.modType === 'assign')).toBe(false); // nor lists them in the Library
    expect(r.moodle.courses[0].items.some((i) => i.kind === 'assignment')).toBe(true); // but their due dates still reach the plan
    expect(r.diagnostics.courses[0]).toMatchObject({ ok: true, folders: 2, folderFiles: 5, echoLinks: 1 });
  });

  it('keeps ids and firstSeenAt across syncs, marks vanished resources removed, and leaves failed courses alone', async () => {
    const first = await syncMoodle({ client: client(fakeFetch(routes()).fetch), modules, now: () => NOW, pacingMs: 0, sleepFn: noSleep });
    const without203 = modern.replace(/<li class="activity activity-wrapper resource modtype_resource hasinfo" id="module-203"[\s\S]*?<\/li>/, '');
    expect(without203).not.toContain('module-203');
    const f2 = fakeFetch(routes({ c4101: () => html(without203), c4102: () => fakeResponse('oops', { status: 500 }) }));
    const second = await syncMoodle({ client: client(f2.fetch), modules, prevLibrary: first.library, prevMoodle: first.moodle, now: () => LATER, pacingMs: 0, sleepFn: noSleep });
    const r = second.library.resources;
    expect(r['moodle:4101:203'].removed).toBe(true);
    expect(r['moodle:4101:201']).toMatchObject({ firstSeenAt: NOW.toISOString(), lastSeenAt: LATER.toISOString() });
    expect(r['moodle:4102:301'].removed).toBeUndefined(); // course page failed: untouched
    expect(second.failedCourseIds).toEqual([4102]);
    expect(second.moodle.courses.find((c) => c.id === 4102)).toEqual(first.moodle.courses.find((c) => c.id === 4102));
    expect(second.diagnostics.courses[1]).toMatchObject({ ok: false });
  });

  it('never marks a whole course removed when the parser finds nothing on a page that had resources', async () => {
    const first = await syncMoodle({ client: client(fakeFetch(routes()).fetch), modules, now: () => NOW, pacingMs: 0, sleepFn: noSleep });
    const f2 = fakeFetch(routes({ c4101: () => html('<html><body id="page-course-view-weird"><div>Redesigned theme</div></body></html>') }));
    const second = await syncMoodle({ client: client(f2.fetch), modules, prevLibrary: first.library, now: () => LATER, pacingMs: 0, sleepFn: noSleep });
    expect(Object.values(second.library.resources).filter((x) => x.courseId === 4101 && x.removed)).toEqual([]);
  });

  it('reads each section page when the course shows one section per page', async () => {
    const courses = JSON.stringify([{ error: false, data: { courses: [{ id: 4103, fullname: 'MA241 Combinatorics', shortname: 'MA241' }] } }]);
    const f = fakeFetch([
      ...routes({ courses: () => json(courses) }),
      on('/course/view.php', (u) => html(u.searchParams.get('section') ? sectionPage(+u.searchParams.get('section')!) : COURSE_ONE_SECTION_HTML), (q) => q.get('id') === '4103'),
    ]);
    const r = await syncMoodle({ client: client(f.fetch), modules: [], now: () => NOW, pacingMs: 0, sleepFn: noSleep });
    expect(Object.keys(r.library.resources).sort()).toEqual(['moodle:4103:401', 'moodle:4103:402']);
    expect(r.library.resources['moodle:4103:402']).toMatchObject({ title: 'Example Sheet 2', week: 2, kind: 'sheet' });
  });

  it('keeps the previous deadlines when only the events call fails', async () => {
    const first = await syncMoodle({ client: client(fakeFetch(routes()).fetch), modules, now: () => NOW, pacingMs: 0, sleepFn: noSleep });
    const f = fakeFetch(routes({ events: () => json(JSON.stringify([{ error: true, exception: { message: 'boom', errorcode: 'x' } }])) }));
    const r = await syncMoodle({ client: client(f.fetch), modules, prevMoodle: first.moodle, now: () => LATER, pacingMs: 0, sleepFn: noSleep });
    expect(r.moodle.events).toEqual(first.moodle.events);
  });
});

describe('signed-out and offline detection', () => {
  const kindOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(MoodleError);
      return (e as MoodleError).kind;
    }
    throw new Error('expected failure');
  };

  it('Moodle login page -> signed-out', async () => {
    const f = fakeFetch(routes({ my: () => html(LOGIN_HTML, { url: `${ORIGIN}/login/index.php` }) }));
    expect(await kindOf(syncMoodle({ client: client(f.fetch), modules, sleepFn: noSleep }))).toBe('signed-out');
  });

  it('final URL on the sign-on host -> signed-out', async () => {
    const f = fakeFetch(routes({ my: () => html('<form><input name="username"><input type="password"></form>', { url: 'https://websignon.warwick.ac.uk/origin/slogin' }) }));
    expect(await kindOf(syncMoodle({ client: client(f.fetch), modules, sleepFn: noSleep }))).toBe('signed-out');
  });

  it('blocked cross-origin redirect (fetch fails, manual probe sees a redirect) -> signed-out', async () => {
    const fetchFn = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === 'manual') return fakeResponse(null, { status: 200, type: 'opaqueredirect' });
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await kindOf(syncMoodle({ client: client(fetchFn), modules, sleepFn: noSleep }))).toBe('signed-out');
  });

  it('ajax "require login" -> signed-out', async () => {
    const f = fakeFetch(routes({ courses: () => json(AJAX_LOGIN_REQUIRED) }));
    expect(await kindOf(syncMoodle({ client: client(f.fetch), modules, sleepFn: noSleep }))).toBe('signed-out');
  });

  it('offline browser -> offline without any request; flaky network retries then offline', async () => {
    const f = fakeFetch(routes());
    expect(await kindOf(syncMoodle({ client: client(f.fetch, { isOnline: () => false }), modules, sleepFn: noSleep }))).toBe('offline');
    expect(f.calls).toHaveLength(0);
    let n = 0;
    const down = (async () => {
      n++;
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await kindOf(syncMoodle({ client: client(down, { retries: 2 }), modules, sleepFn: noSleep }))).toBe('offline');
    expect(n).toBe(6); // 3 attempts, each with one manual-redirect probe
  });

  it('retries a 503 and then succeeds', async () => {
    let first = true;
    const f = fakeFetch([
      on('/my/', () => {
        if (first) {
          first = false;
          return fakeResponse('busy', { status: 503 });
        }
        return html(DASHBOARD_HTML);
      }),
      ...routes(),
    ]);
    const r = await syncMoodle({ client: client(f.fetch), modules, now: () => NOW, pacingMs: 0, sleepFn: noSleep });
    expect(r.moodle.courses).toHaveLength(2);
  });

  it('can be cancelled', async () => {
    const ctrl = new AbortController();
    const f = fakeFetch(routes());
    ctrl.abort();
    expect(await kindOf(syncMoodle({ client: client(f.fetch, { signal: ctrl.signal }), modules, sleepFn: noSleep, signal: ctrl.signal }))).toBe('aborted');
  });

  it('refuses to fetch outside the Moodle origin', () => {
    expect(() => client(fakeFetch([]).fetch).url('https://evil.example.com/')).toThrow(MoodleError);
  });
});

describe('helpers', () => {
  it('keeps sesskeys out of logged paths', () => {
    expect(safePath(`${ORIGIN}/lib/ajax/service.php?sesskey=Fx81kQ2pLm&info=core_x`)).toBe('/lib/ajax/service.php?info=core_x');
    expect(safePath(`${ORIGIN}/course/view.php?id=4101`)).toBe('/course/view.php?id=4101');
  });
  it('classifies MoodleSnapshot items like the old importer, minus solutions and number-less folders', () => {
    expect(moodleItemKind('resource', 'Problem Sheet 3')).toBe('sheet');
    expect(moodleItemKind('resource', 'Problem Sheet 3 solutions')).toBe('resource');
    expect(moodleItemKind('folder', 'Problem sheets')).toBe('resource');
    expect(moodleItemKind('folder', 'Problem Sheet 4')).toBe('sheet');
    expect(moodleItemKind('resource', 'PS5')).toBe('sheet');
    expect(moodleItemKind('assign', 'Assignment 2 submission')).toBe('assignment');
    expect(moodleItemKind('resource', 'Lecture notes week 1')).toBe('resource');
    expect(fileTitle('MA270_PS3.pdf')).toBe('MA270 PS3');
  });
});

describe('academic-year scope', () => {
  const MIXED = JSON.stringify([
    {
      error: false,
      data: {
        courses: [
          { id: 4101, fullname: 'MA270 Analysis 3 (2026/27)', shortname: 'MA270-26', viewurl: 'https://moodle.warwick.ac.uk/course/view.php?id=4101' },
          { id: 3901, fullname: 'MA141 Analysis 1', shortname: 'MA141-25', idnumber: 'MA141-15', startdate: 1759104000, viewurl: 'https://moodle.warwick.ac.uk/course/view.php?id=3901' },
        ],
      },
    },
  ]);

  it('never reads other-year course pages, keeps them listed without items, and drops their unsaved Library entries', async () => {
    const f = fakeFetch([...routes({ courses: () => json(MIXED) }), on('/course/view.php', () => html(modern), (q) => q.get('id') === '3901')]);
    const prevLibrary = {
      resources: {
        'moodle:3901:1': { id: 'moodle:3901:1', courseId: 3901, title: 'Old notes', kind: 'notes' as const, modType: 'resource', url: `${ORIGIN}/mod/resource/view.php?id=1`, firstSeenAt: '2025-10-01T00:00:00Z', lastSeenAt: '2025-10-01T00:00:00Z' },
        'moodle:3901:2': { id: 'moodle:3901:2', courseId: 3901, title: 'Saved sheet', kind: 'sheet' as const, modType: 'resource', url: `${ORIGIN}/mod/resource/view.php?id=2`, firstSeenAt: '2025-10-01T00:00:00Z', lastSeenAt: '2025-10-01T00:00:00Z', cached: { hash: 'h', size: 10, mimeType: 'application/pdf', cachedAt: '2025-10-02T00:00:00Z' } },
      },
      courses: [{ id: 3901, fullname: 'MA141 Analysis 1', shortname: 'MA141-25', url: `${ORIGIN}/course/view.php?id=3901` }],
    };
    const r = await syncMoodle({
      client: client(f.fetch), modules, now: () => new Date('2026-12-20T10:00:00Z'), pacingMs: 0, sleepFn: noSleep, prevLibrary,
      courseScope: (c) => (c.startdate && c.startdate < 1785542400 ? 'other-year' : 'fetch'),
    });
    expect(f.calls.some((c) => /course\/view\.php\?id=3901/.test(c.url))).toBe(false);
    const old = r.moodle.courses.find((c) => c.id === 3901)!;
    expect(old).toMatchObject({ unfetched: 'other-year', items: [], echoLinks: [], startdate: 1759104000, idnumber: 'MA141-15' });
    expect(r.library.resources['moodle:3901:1']).toBeUndefined(); // never saved: dropped
    expect(r.library.resources['moodle:3901:2']).toBeDefined(); // saved offline: kept (hidden by scope)
    expect(r.library.outOfScopeCourseIds).toEqual([3901]);
    expect((r.library.courses ?? []).some((c) => c.id === 3901)).toBe(false);
  });
});
