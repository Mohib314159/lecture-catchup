// @vitest-environment jsdom
/** Store boot and the sample: a normal install never shows demo data, and real data replaces it. */
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, type ExtensionData } from '@core';
import { actions, getState, mutate } from './store';

const ANALYSIS = {
  id: 101,
  fullname: 'MA258-15 Mathematical Analysis III (2026/27)',
  shortname: 'MA258-15',
  url: 'https://moodle.warwick.ac.uk/course/view.php?id=101',
  echoLinks: [],
  items: [],
};

const ANALYSIS_MODULE = { id: 'other-tab', name: 'Other tab', code: 'MA1', colour: '#000' } as never;

/** What the extension's bridge content script posts to the website. */
function extensionSends(ext: ExtensionData) {
  window.dispatchEvent(new MessageEvent('message', { data: { source: 'lc-ext', type: 'data', ext, state: null }, source: window, origin: location.origin }));
}

describe('store boot and sample handling', () => {
  it('a fresh install starts empty and real (no sample)', () => {
    const s = getState();
    expect(s.version).toBe(SCHEMA_VERSION);
    expect(s.modules).toEqual([]);
    expect(s.lectures).toEqual([]);
    expect(s.sheets).toEqual([]);
    expect(s.sessions).toEqual([]);
    expect(s.isSample).toBe(false);
    expect(s.prefs?.playback.defaultSpeed).toBe(2);
  });

  it('editing the sample keeps it the sample', () => {
    actions.resetToSample();
    expect(getState().isSample).toBe(true);
    const lec = getState().lectures.find((l) => !l.done)!;
    actions.setLectureDone(lec.id, true);
    actions.setWeekly([60, 60, 60, 60, 60, 60, 60]);
    expect(getState().isSample).toBe(true);
    // Removing every sample module leaves real (empty) data: no longer the sample.
    mutate((s) => ({ ...s, modules: [], lectures: [], sheets: [], sessions: [] }));
    expect(getState().isSample).toBe(false);
  });

  it('real extension data drops the sample and discovers the real modules', () => {
    actions.resetToSample();
    actions.setWeekly([90, 90, 90, 90, 90, 90, 90]);
    extensionSends({ echoSections: {}, watch: {}, moodle: { host: 'moodle.warwick.ac.uk', scrapedAt: '2026-12-18T00:00:00Z', courses: [ANALYSIS], events: [] } });
    const s = getState();
    expect(s.isSample).toBe(false);
    expect(s.lectures.some((l) => l.sample)).toBe(false);
    expect(s.sessions).toEqual([]);
    expect(s.modules.map((m) => [m.name, m.code, m.origin])).toEqual([['Mathematical Analysis III', 'MA258', 'moodle']]);
    expect(s.availability.weekly).toEqual([90, 90, 90, 90, 90, 90, 90]);
  });

  it('removing a discovered module keeps it gone; clearing everything re-discovers', () => {
    const id = getState().modules[0].id;
    actions.removeModule(id);
    expect(getState().modules[0]).toMatchObject({ id, archived: true });
    expect(getState().prefs?.discovery?.excludedCourseIds).toEqual([101]);
    actions.clearAll();
    expect(getState().isSample).toBe(false);
    expect(getState().modules.map((m) => m.moodleCourseId)).toEqual([101]);
    expect(getState().modules[0].archived).toBeUndefined();
  });
});

describe('another website tab', () => {
  it('adopts newer state saved by another tab, and ignores older', () => {
    const newer = { ...getState(), updatedAt: '2099-01-01T00:00:00.000Z', isSample: false, modules: [ANALYSIS_MODULE] };
    const send = (s: unknown) => window.dispatchEvent(new StorageEvent('storage', { key: 'lc:state', newValue: JSON.stringify(s) }));
    send(newer);
    expect(getState().modules.map((m) => m.id)).toEqual(['other-tab']);
    send({ ...newer, updatedAt: '2000-01-01T00:00:00.000Z', modules: [] });
    expect(getState().modules).toHaveLength(1);
  });
});
