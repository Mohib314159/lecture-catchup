import { describe, expect, it } from 'vitest';
import { DEMO_LECTURE_ID, DEMO_RESOURCES, DEMO_SHEET_ID, demoState } from '../src/demo';
import { migrateState } from '../src/migrate';
import { buildPlan } from '../src/scheduler';

const TODAY = '2026-11-09';

describe('demo data', () => {
  it('is the size the demo says it is, with unique ids and nothing pointing nowhere', () => {
    const s = demoState(TODAY);
    expect([s.modules.length, s.lectures.length, s.sheets.length]).toEqual([5, 150, 45]);
    const ids = [...s.modules, ...s.lectures, ...s.sheets, ...s.sessions].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const refs = new Set([...s.lectures, ...s.sheets].map((x) => x.id));
    expect(s.sessions.every((x) => refs.has(x.refId))).toBe(true);
    expect(refs.has(DEMO_SHEET_ID) && refs.has(DEMO_LECTURE_ID)).toBe(true);
    expect(DEMO_RESOURCES.every((r) => s.modules.some((m) => m.id === r.moduleId))).toBe(true);
  });

  it('opens on a day that shows both a lecture and the demo sheet', () => {
    const s = migrateState(demoState(TODAY));
    const today = buildPlan(s, TODAY).days.find((d) => d.date === TODAY);
    const kinds = new Set(today?.tasks.map((t) => t.kind));
    expect(kinds).toEqual(new Set(['lecture', 'sheet']));
    expect(today?.tasks.some((t) => t.refId === DEMO_SHEET_ID)).toBe(true);
  });

  it('uses no real course codes and no links unless a script asks for them', () => {
    const s = demoState(TODAY);
    expect(s.modules.every((m) => !m.code && !m.moodleCourseId && !m.echoSectionId)).toBe(true);
    expect(s.lectures.every((l) => !l.url && !l.echoLessonId)).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/warwick|echo360|moodle/i);
  });
});
