import { describe, expect, it } from 'vitest';
import type { Module } from '@core';
import modern from './fixtures/course-modern.html?raw';
import legacy from './fixtures/course-legacy.html?raw';
import folder from './fixtures/folder.html?raw';
import { COURSES_JSON, DASHBOARD_HTML, EVENTS_JSON } from './fixtures/pages';
import { fakeFetch, html, json, on, ORIGIN } from './fixtures/fake';
import { MoodleClient, type RequestLog } from './client';
import { syncMoodle } from './sync';
import { libraryDiagnostics, libraryDiagnosticsJSON } from './diagnostics';

const modules: Module[] = [{ id: 'm1', name: 'Analysis 3', code: 'MA270', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.3, moodleCourseId: 4101 }];

describe('library diagnostics export', () => {
  it('describes structure and counts without the sesskey, file links or resource titles', async () => {
    const f = fakeFetch([
      on('/my/', () => html(DASHBOARD_HTML)),
      on('/lib/ajax/service.php', () => json(COURSES_JSON), (q) => q.get('info') === 'core_course_get_enrolled_courses_by_timeline_classification'),
      on('/lib/ajax/service.php', () => json(EVENTS_JSON), (q) => q.get('info') === 'core_calendar_get_action_events_by_timesort'),
      on('/course/view.php', () => html(modern), (q) => q.get('id') === '4101'),
      on('/course/view.php', () => html(legacy), (q) => q.get('id') === '4102'),
      on('/mod/folder/view.php', () => html(folder), (q) => q.get('id') === '208'),
    ]);
    const log: RequestLog[] = [];
    const client = new MoodleClient({ origin: ORIGIN, fetchFn: f.fetch, isOnline: () => true, sleepFn: async () => undefined, retries: 0, log: (e) => log.push(e) });
    const r = await syncMoodle({ client, modules, now: () => new Date('2026-10-10T10:00:00.000Z'), pacingMs: 0, sleepFn: async () => undefined });
    r.diagnostics.requests = log;
    const lib = { ...r.library, resources: { ...r.library.resources } };
    const first = Object.keys(lib.resources)[0];
    lib.resources[first] = { ...lib.resources[first], cached: { hash: 'abc', size: 2048, mimeType: 'application/pdf', cachedAt: '2026-10-10T10:00:00.000Z' } };

    const text = libraryDiagnosticsJSON({
      generatedAt: '2026-10-10T11:00:00.000Z',
      isExtension: true,
      status: { moodle: { state: 'ok' } },
      lastSync: r.diagnostics,
      snapshot: lib,
      usage: { count: 1, bytes: 2048 },
      capMB: 500,
      failures: { x: { failure: 'not-pdf', at: '2026-10-10T10:00:00.000Z' } },
    });
    expect(text).not.toContain('Fx81kQ2pLm'); // sesskey in the dashboard fixture
    expect(text).not.toMatch(/sesskey=/i);
    expect(text).not.toContain('pluginfile.php'); // a selector-count key may say "pluginfile links"
    expect(text).not.toContain('Problem Sheet 2');
    expect(text).not.toContain('0f6c7b2e-1111');
    expect(text).not.toContain('moodle.warwick.ac.uk/mod/');

    const d = libraryDiagnostics({ generatedAt: 'x', isExtension: true, status: {}, snapshot: lib, lastSync: r.diagnostics }) as {
      library: { resources: number; cached: number; courses: { id: number; resources: number }[] };
      lastSync: { courses: { id: number; activities: number }[]; requests: { path: string }[] };
    };
    expect(d.library.resources).toBe(Object.keys(lib.resources).length);
    expect(d.library.cached).toBe(1);
    expect(d.library.courses.find((c) => c.id === 4101)?.resources).toBeGreaterThan(10);
    expect(d.lastSync.courses.find((c) => c.id === 4101)?.activities).toBeGreaterThan(5);
    expect(d.lastSync.requests.some((q) => q.path.startsWith('/course/view.php'))).toBe(true);
  });
});
