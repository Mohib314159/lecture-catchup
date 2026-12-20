import type { AppState, EchoLessonSnapshot, EchoSectionSnapshot, EchoWatchRecord, ExtensionData, MoodleSnapshot, WatchEvent } from '../../src/types';
import { mkLecture, mkModule, mkState } from './fixtures';
import { sampleState } from '../../src/sample';

/**
 * The sample backlog as if the user had typed it in by hand (the pre-discovery workflow): same
 * modules (m1..m5), lectures (m<k>-l<i>, the first ones ticked done without provenance) and sheets,
 * but NOT flagged as sample. Placeholders a real recording may take over.
 */
export function manualBacklog(today = '2026-12-18'): AppState {
  const s = JSON.parse(JSON.stringify(sampleState(today)).replace(/"sample-/g, '"')) as AppState;
  for (const m of s.modules) m.origin = 'manual';
  for (const l of s.lectures) delete l.sample;
  for (const x of s.sheets) delete x.sample;
  s.isSample = false;
  return s;
}

export function lesson(n: number, over: Partial<EchoLessonSnapshot> = {}): EchoLessonSnapshot {
  const d = String(n).padStart(2, '0');
  return { lessonId: `L${n}`, sectionId: 'S1', title: `Echo title ${n}`, startISO: `2026-10-${d}T10:00:00.000`, endISO: `2026-10-${d}T11:00:00.000`, scheduledMin: 60, future: false, url: `https://echo360.org.uk/lesson/L${n}/classroom`, ...over };
}
export function section(lessons: EchoLessonSnapshot[], name = 'Analysis 3'): EchoSectionSnapshot {
  return { sectionId: 'S1', host: 'echo360.org.uk', name, url: 'https://x', lessons, scrapedAt: '2026-12-18T00:00:00Z' };
}
export function rec(lessonId: string, over: Partial<EchoWatchRecord> = {}): EchoWatchRecord {
  return { lessonId, url: 'u', coveredSec: 0, maxPositionSec: 0, activeSec: 0, intervals: [], lastSpeed: 1, completed: false, activeByDate: {}, firstSeenAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', ...over };
}
export function ev(id: string, type: 'complete' | 'uncomplete', at: string, source: WatchEvent['source'] = 'coverage'): WatchEvent {
  return { id, type, source, at };
}
export function ext(sec: EchoLessonSnapshot[] | null, watch: EchoWatchRecord[] = [], moodle?: MoodleSnapshot): ExtensionData {
  return { echoSections: sec ? { S1: section(sec) } : {}, watch: Object.fromEntries(watch.map((w) => [w.lessonId, w])), moodle };
}
/** Module m1 already linked to section S1, three lectures linked to L1..L3. */
export function linkedState(): AppState {
  return mkState({
    modules: [mkModule('m1', { name: 'Analysis 3', code: 'MA270', echoSectionId: 'S1', moodleCourseId: 77 })],
    lectures: [1, 2, 3].map((i) => mkLecture('m1', i, { echoLessonId: `L${i}`, source: 'echo360', durationMin: 60, recordedAt: `2026-10-0${i}T10:00:00.000`, url: `https://echo360.org.uk/lesson/L${i}/classroom` })),
  });
}
export const LESSONS = [1, 2, 3].map((n) => lesson(n, { startISO: `2026-10-0${n}T10:00:00.000` }));
export const lec = (s: AppState, id: string) => s.lectures.find((l) => l.echoLessonId === id)!;

export function moodle(over: Partial<MoodleSnapshot['courses'][0]> = {}): MoodleSnapshot {
  return {
    host: 'moodle.warwick.ac.uk',
    scrapedAt: '2026-12-18T00:00:00Z',
    courses: [{ id: 77, fullname: 'MA270 Analysis 3', shortname: 'MA270', url: 'https://m/c/77', echoLinks: [], items: [
      { id: '1', courseId: 77, kind: 'sheet', title: 'Problem Sheet 1', url: 'https://m/1', dueISO: '2026-12-30T09:00:00' },
      { id: '2', courseId: 77, kind: 'sheet', title: 'Problem Sheet 2', url: 'https://m/2' },
    ], ...over }],
    events: [],
  };
}
