import type { AppState, Lecture, Module, ProblemSheet } from './types';
import { addDays, today as todayFn } from './dates';

/** Module colours tuned for a dark UI. Muted, distinct hues; no neon. */
export const MODULE_COLORS = ['#8B9CF7', '#5FC4B4', '#E5B25D', '#E98A9B', '#B79AF2', '#7DB8E8', '#C7D36F'];

interface SampleSpec {
  name: string;
  total: number;
  done: number;
  durationMin: number;
  sheetEvery: number;
  sheetMin: number;
  speed: number;
  overhead: number;
  priority: 1 | 2 | 3;
}

const SPECS: SampleSpec[] = [
  { name: 'Analysis 3', total: 30, done: 13, durationMin: 50, sheetEvery: 3, sheetMin: 180, speed: 1.75, overhead: 0.5, priority: 3 },
  { name: 'Algebra 3', total: 30, done: 18, durationMin: 50, sheetEvery: 3, sheetMin: 150, speed: 2, overhead: 0.4, priority: 2 },
  { name: 'Modelling 3', total: 20, done: 10, durationMin: 50, sheetEvery: 2, sheetMin: 150, speed: 2, overhead: 0.3, priority: 2 },
  { name: 'Combinatorics', total: 20, done: 10, durationMin: 50, sheetEvery: 2, sheetMin: 120, speed: 2, overhead: 0.35, priority: 2 },
  { name: 'Geometry', total: 20, done: 12, durationMin: 50, sheetEvery: 2, sheetMin: 120, speed: 2.25, overhead: 0.3, priority: 1 },
];

/** Illustrative backlog so the dashboard is never empty on first open. Not the user's real data. */
export function sampleState(today = todayFn()): AppState {
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];

  SPECS.forEach((s, mi) => {
    const id = `m${mi + 1}`;
    modules.push({
      id,
      name: s.name,
      color: MODULE_COLORS[mi % MODULE_COLORS.length],
      priority: s.priority,
      playbackSpeed: s.speed,
      overhead: s.overhead,
    });
    for (let i = 1; i <= s.total; i++) {
      const done = i <= s.done;
      lectures.push({
        id: `${id}-l${i}`,
        moduleId: id,
        index: i,
        title: `Lecture ${i}`,
        durationMin: s.durationMin,
        watchedFraction: done ? 1 : 0,
        done,
        source: 'manual',
      });
    }
    const nSheets = Math.floor(s.total / s.sheetEvery);
    for (let k = 1; k <= nSheets; k++) {
      const after = k * s.sheetEvery;
      const done = after <= s.done - s.sheetEvery; // sheets lag behind lectures
      sheets.push({
        id: `${id}-s${k}`,
        moduleId: id,
        title: `Sheet ${k}`,
        estMin: s.sheetMin,
        afterLecture: after,
        progress: done ? 1 : 0,
        done,
        source: 'manual',
      });
    }
  });

  return {
    version: 1,
    modules,
    lectures,
    sheets,
    availability: {
      // Sun..Sat minutes
      weekly: [360, 540, 540, 540, 540, 540, 420],
      overrides: {},
    },
    settings: {
      startDate: today,
      targetWeeks: 3,
      lectureBand: [240, 300],
      sheetBand: [180, 240],
      minChunkMin: 30,
      bufferDays: 1,
    },
    sessions: [],
    isSample: true,
  };
}

/** Same as sampleState, with two weeks of fake past sessions so analytics screens have something to show. */
export function sampleStateWithHistory(today = todayFn()): AppState {
  const s = sampleState(today);
  let n = 0;
  for (let d = 14; d >= 1; d--) {
    const date = addDays(today, -d);
    if (d % 6 === 0) continue; // a couple of missed days
    s.modules.forEach((m, i) => {
      if ((d + i) % 3 === 0) return;
      s.sessions.push({
        id: `seed-${n++}`,
        date,
        kind: (d + i) % 2 ? 'lecture' : 'sheet',
        refId: `${m.id}-l1`,
        moduleId: m.id,
        minutes: 35 + ((d * 17 + i * 23) % 70),
        source: 'manual',
      });
    });
  }
  return s;
}
