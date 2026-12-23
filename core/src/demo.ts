import { addDays, today as todayFn } from './dates';
import { SCHEMA_VERSION, type AppState, type Lecture, type Module, type ProblemSheet, type SheetQuestion, type StudySession } from './types';

/**
 * Synthetic data for the public demo, the demo recording and browser tests.
 * Everything here is invented: no real course, student or university material. It is never loaded by a
 * normal install (the app's own "Try with sample data" is sample.ts); only demo builds and scripts import it.
 */
export const DEMO_ID_PREFIX = 'demo-';
export const DEMO_LABEL = 'Demo with made-up data';

/** The sheet that has a real (synthetic) PDF behind it: demo/fixtures/problem-sheet.pdf. */
export const DEMO_SHEET_ID = 'demo-m1-s5';
/** The lecture that demo/fixtures/lecture.webm stands in for. */
export const DEMO_LECTURE_ID = 'demo-m1-l15';

/** Library resources of the demo, in the order demo/fixtures ships them. */
export const DEMO_RESOURCES = [
  { id: 'demo:sheet-5', file: 'problem-sheet.pdf', title: 'Problem Sheet 5: Compactness', kind: 'sheet', moduleId: 'demo-m1', week: 5 },
  { id: 'demo:solutions-5', file: 'solutions.pdf', title: 'Solutions to Problem Sheet 5', kind: 'solutions', moduleId: 'demo-m1', week: 5 },
  { id: 'demo:notes-5', file: 'lecture-notes.pdf', title: 'Lecture Notes, Chapter 5: Compactness', kind: 'notes', moduleId: 'demo-m1', week: 5 },
] as const;

interface DemoSpec {
  name: string;
  color: string;
  topics: string[];
  total: number;
  done: number;
  sheets: number;
  sheetsDone: number;
  sheetMin: number;
  speed: number;
  overhead: number;
  priority: 1 | 2 | 3;
  /** Days from today each remaining sheet is due, in order. */
  due: number[];
}

const SPECS: DemoSpec[] = [
  {
    name: 'Analysis', color: '#8B9CF7', total: 30, done: 14, sheets: 10, sheetsDone: 4, sheetMin: 150, speed: 2, overhead: 0.4, priority: 3, due: [4, 11, 18],
    topics: ['Metric spaces', 'Open and closed sets', 'Convergence', 'Continuity', 'Completeness', 'Contraction mappings', 'Total boundedness', 'Compactness', 'Heine-Borel', 'Uniform convergence', 'Arzela-Ascoli', 'Connectedness', 'Differentiation', 'Inverse functions', 'Review'],
  },
  {
    name: 'Algebra', color: '#5FC4B4', total: 30, done: 17, sheets: 10, sheetsDone: 5, sheetMin: 140, speed: 2, overhead: 0.35, priority: 2, due: [6, 13, 20],
    topics: ['Groups', 'Subgroups', 'Cosets', 'Normal subgroups', 'Quotients', 'Homomorphisms', 'Group actions', 'Orbits', 'Sylow theorems', 'Rings', 'Ideals', 'Principal ideal domains', 'Polynomials', 'Fields', 'Review'],
  },
  {
    name: 'Geometry', color: '#B79AF2', total: 30, done: 18, sheets: 8, sheetsDone: 4, sheetMin: 110, speed: 2.25, overhead: 0.3, priority: 1, due: [9, 17],
    topics: ['Euclidean isometries', 'Reflections', 'Rotations', 'Symmetry groups', 'Affine maps', 'Projective line', 'Projective plane', 'Duality', 'Conics', 'Spherical geometry', 'Hyperbolic plane', 'Geodesics', 'Area', 'Curvature', 'Review'],
  },
  {
    name: 'Combinatorics', color: '#E98A9B', total: 30, done: 15, sheets: 9, sheetsDone: 4, sheetMin: 120, speed: 2, overhead: 0.35, priority: 2, due: [8, 15],
    topics: ['Counting', 'Binomials', 'Inclusion-exclusion', 'Generating functions', 'Recurrences', 'Graphs', 'Trees', 'Matchings', "Hall's theorem", 'Colourings', 'Planar graphs', 'Ramsey theory', 'Flows', 'Designs', 'Review'],
  },
  {
    name: 'Mathematical Modelling', color: '#E5B25D', total: 30, done: 12, sheets: 8, sheetsDone: 3, sheetMin: 130, speed: 1.75, overhead: 0.3, priority: 2, due: [7, 16],
    topics: ['Scaling', 'Dimensional analysis', 'First-order equations', 'Stability', 'Phase planes', 'Limit cycles', 'Bifurcations', 'Population models', 'Diffusion', 'Travelling waves', 'Traffic flow', 'Shocks', 'Perturbation', 'Boundary layers', 'Review'],
  },
];

const DEMO_QUESTIONS: Array<[string, SheetQuestion['status'], number, (1 | 2 | 3 | 4 | 5)?]> = [
  ['1', 'solved', 640, 2],
  ['2', 'solved', 910, 3],
  ['3', 'stuck', 1320, 5],
  ['4', 'solved', 780, 3],
  ['5', 'skipped', 60],
];

export interface DemoOptions {
  /** URL of a lecture's recording page; omit for lectures without a link. */
  lectureUrl?: (l: { id: string; moduleId: string; index: number }) => string | undefined;
  /** Echo360-style lesson id (only the recording script and browser tests need it). */
  lessonId?: (l: { id: string; moduleId: string; index: number }) => string | undefined;
}

/** A believable mid-term backlog: five modules, 150 lectures, 45 sheets, about half done. */
export function demoState(today = todayFn(), opts: DemoOptions = {}): AppState {
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];
  const sessions: StudySession[] = [];
  const at = (days: number, time = '10:00:00') => `${addDays(today, days)}T${time}.000Z`;

  SPECS.forEach((s, mi) => {
    const id = `${DEMO_ID_PREFIX}m${mi + 1}`;
    modules.push({ id, name: s.name, color: s.color, priority: s.priority, playbackSpeed: s.speed, overhead: s.overhead, origin: 'manual' });
    for (let i = 1; i <= s.total; i++) {
      const done = i <= s.done;
      const topic = s.topics[Math.floor((i - 1) / 2)];
      const ref = { id: `${id}-l${i}`, moduleId: id, index: i };
      const url = opts.lectureUrl?.(ref);
      const echoLessonId = opts.lessonId?.(ref);
      const half = mi === 1 && i === s.done + 1; // Algebra's next lecture was left part-way through
      lectures.push({
        ...ref,
        title: `${topic} ${i % 2 ? 'I' : 'II'}`,
        durationMin: 50,
        watchedFraction: done ? 0.97 : half ? 0.42 : 0,
        ...(half ? { positionSec: 21 * 60 } : {}),
        done,
        ...(done ? { doneAt: at(-Math.max(1, s.done - i + 1)), completion: { source: 'coverage' as const, at: at(-Math.max(1, s.done - i + 1)) } } : {}),
        source: 'manual',
        ...(url ? { url } : {}),
        ...(echoLessonId ? { echoLessonId } : {}),
      });
    }
    for (let k = 1; k <= s.sheets; k++) {
      const done = k <= s.sheetsDone;
      const due = s.due[k - s.sheetsDone - 1];
      sheets.push({
        id: `${id}-s${k}`,
        moduleId: id,
        title: `Problem Sheet ${k}`,
        estMin: s.sheetMin,
        afterLecture: Math.min(s.total, Math.round((k * s.total) / s.sheets)),
        progress: done ? 1 : 0,
        done,
        ...(done ? { doneAt: at(-3 * (s.sheetsDone - k + 1)) } : {}),
        ...(due !== undefined ? { dueDate: addDays(today, due) } : {}),
        source: 'manual',
      });
    }
  });

  // Sheet 5 is what the demo opens: its lectures are done and its PDF is demo/fixtures/problem-sheet.pdf.
  const live = sheets.find((s) => s.id === DEMO_SHEET_ID)!;
  Object.assign(live, { title: 'Problem Sheet 5: Compactness', afterLecture: 14 });

  // Last week's sheet still has two questions to come back to (the Revisit queue).
  const last = sheets.find((s) => s.id === 'demo-m1-s4')!;
  const day = addDays(today, -4);
  last.title = 'Problem Sheet 4: Completeness';
  last.done = false;
  delete last.doneAt;
  last.dueDate = addDays(today, -2);
  last.questions = DEMO_QUESTIONS.map(([label, status, sec, difficulty], i) => ({
    id: `${last.id}-q${i + 1}`,
    label,
    status,
    activeSec: sec,
    ...(difficulty ? { difficulty } : {}),
    origin: 'detected' as const,
    page: i < 3 ? 1 : 2,
    updatedAt: `${day}T1${i}:30:00.000Z`,
    laps: [{ startedAt: `${day}T1${i}:00:00.000Z`, endedAt: `${day}T1${i}:30:00.000Z`, sec, outcome: status === 'solved' ? 'solved' as const : status === 'skipped' ? 'skipped' as const : 'attempted' as const }],
  }));
  last.progress = 0.7;

  // Three weeks of study, so pace, streaks and Insights have something to work from.
  let n = 0;
  for (let d = 21; d >= 1; d--) {
    if (d % 7 === 0) continue;
    modules.forEach((m, i) => {
      if ((d + i) % 2 === 0) return;
      const kind = (d + i) % 3 === 0 ? 'sheet' : 'lecture';
      sessions.push({
        id: `${DEMO_ID_PREFIX}ss-${n++}`,
        date: addDays(today, -d),
        kind,
        refId: kind === 'sheet' ? `${m.id}-s1` : `${m.id}-l${Math.max(1, SPECS[i].done - Math.floor(d / 2))}`,
        moduleId: m.id,
        minutes: 32 + ((d * 13 + i * 19) % 48),
        source: 'manual',
      });
    });
  }

  return {
    version: SCHEMA_VERSION,
    modules,
    lectures,
    sheets,
    availability: { weekly: [300, 420, 420, 420, 420, 420, 360], overrides: {} },
    settings: { startDate: addDays(today, -21), targetWeeks: 7, lectureBand: [180, 240], sheetBand: [120, 200], minChunkMin: 30, bufferDays: 2 },
    sessions,
    bookmarks: [
      { id: 'demo-bm-1', lectureId: 'demo-m1-l14', sec: 1310, label: 'Every sequence has a convergent subsequence', tag: 'theorem', createdAt: at(-1) },
      { id: 'demo-bm-2', lectureId: 'demo-m2-l17', sec: 905, label: 'Counting Sylow subgroups', tag: 'proof', createdAt: at(-2) },
    ],
    notes: [
      { id: 'demo-note-1', target: { kind: 'lecture', id: 'demo-m1-l14', sec: 1310 }, body: 'Sequential compactness: every sequence in $K$ has a subsequence converging **in** $K$. Closed and bounded is not enough in general.', createdAt: at(-1), updatedAt: at(-1) },
    ],
    confusions: [
      { id: 'demo-conf-1', target: { kind: 'lecture', id: 'demo-m1-l14', sec: 1620 }, text: 'Why does total boundedness need finitely many balls for every radius?', confidence: 2, resolved: false, createdAt: at(-1) },
    ],
    isSample: false,
    updatedAt: `${today}T08:00:00.000Z`,
  };
}
