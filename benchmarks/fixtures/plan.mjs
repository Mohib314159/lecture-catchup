// Seeded synthetic backlog for the scheduler benchmarks and the app timings. No real course data.
import { rng } from '../lib/common.mjs';

export const PLAN_CASES = {
  '5-modules': { modules: 5, lectures: 153, sheets: 50, targetWeeks: 6, seed: 1501 },
  '20-modules': { modules: 20, lectures: 612, sheets: 200, targetWeeks: 16, seed: 2001 },
};

const DAY = 86_400_000;
export const addIsoDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const split = (total, parts) => Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));
const COLOURS = ['#7C8CF8', '#4FC3A1', '#E8A35C', '#E5707E', '#5BB6E8', '#B58CE8', '#9FC46A', '#D99BC1'];
const TOPICS = ['Compactness', 'Normal subgroups', 'Eigenvalues', 'Uniform convergence', 'Markov chains', 'Contour integrals', 'Quotient rings', 'Fourier series', 'Metric spaces', 'Green functions'];

/** A version 3 AppState with partial progress, deadlines, prerequisites, a learned pace and a busy calendar. */
export function planState(caseName, today) {
  const c = PLAN_CASES[caseName];
  const r = rng(c.seed);
  const modules = [];
  const lectures = [];
  const sheets = [];
  const sessions = [];
  const lecturesPer = split(c.lectures, c.modules);
  const sheetsPer = split(c.sheets, c.modules);
  const study = (id, date, kind, refId, moduleId, minutes) =>
    sessions.push({ id, date, kind, refId, moduleId, minutes, source: kind === 'lecture' ? 'extension' : 'workspace' });

  for (let m = 0; m < c.modules; m++) {
    const moduleId = `m${m + 1}`;
    const speed = r.pick([1.5, 2, 2, 3]);
    modules.push({ id: moduleId, code: `MA${200 + m}`, name: `Module ${m + 1}`, color: COLOURS[m % COLOURS.length], priority: r.int(1, 3), playbackSpeed: speed, overhead: r.pick([0.25, 0.35, 0.5]), origin: 'manual' });
    const n = lecturesPer[m];
    const doneUpTo = Math.round(n * (0.1 + r() * 0.3));
    for (let i = 1; i <= n; i++) {
      const durationMin = r.int(48, 58);
      const done = i <= doneUpTo || r() < 0.02; // a few watched out of order
      const l = { id: `${moduleId}-l${i}`, moduleId, index: i, title: `Lecture ${i}: ${r.pick(TOPICS)}`, durationMin, watchedFraction: done ? 1 : 0, done, source: 'manual' };
      if (done) {
        const date = addIsoDays(today, -r.int(1, 40));
        l.doneAt = `${date}T15:00:00.000Z`;
        l.actualMin = Math.round((durationMin / speed) * 1.35 * (0.8 + r() * 0.7));
        study(`ses-${l.id}`, date, 'lecture', l.id, moduleId, l.actualMin);
      } else if (i === doneUpTo + 1 || r() < 0.04) {
        l.watchedFraction = Math.round((0.1 + r() * 0.6) * 100) / 100;
      }
      lectures.push(l);
    }
    const k = sheetsPer[m];
    for (let s = 1; s <= k; s++) {
      const after = Math.min(n, Math.round((s * n) / k));
      const estMin = r.pick([60, 90, 120, 150, 180]);
      const done = after <= doneUpTo && r() < 0.6;
      const sh = { id: `${moduleId}-s${s}`, moduleId, title: `Problem sheet ${s}`, estMin, afterLecture: after, progress: done ? 1 : r() < 0.12 ? 0.5 : 0, done, source: 'manual' };
      if (done) {
        const date = addIsoDays(today, -r.int(1, 30));
        sh.doneAt = `${date}T16:00:00.000Z`;
        sh.actualMin = Math.round(estMin * (0.7 + r() * 0.9));
        study(`ses-${sh.id}`, date, 'sheet', sh.id, moduleId, sh.actualMin);
      }
      // About one sheet in three has a deadline; the earliest ones are already overdue.
      if (r() < 0.35) sh.dueDate = addIsoDays(today, Math.round((s / k) * c.targetWeeks * 7) - r.int(3, 12));
      sheets.push(sh);
    }
  }

  // Imported calendar: lectures and classes take time out of most weekdays.
  const busy = {};
  for (let i = 0; i < 200; i++) {
    const date = addIsoDays(today, i);
    const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6 && r() < 0.75) busy[date] = r.pick([60, 120, 120, 180, 240]);
  }
  const overrides = { [addIsoDays(today, 2)]: 0, [addIsoDays(today, 9)]: 180, [addIsoDays(today, 16)]: 600 };

  return {
    version: 3,
    modules,
    lectures,
    sheets,
    availability: { weekly: [360, 480, 480, 480, 480, 420, 360], overrides, busy },
    settings: { startDate: addIsoDays(today, -14), targetWeeks: c.targetWeeks, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions,
    isSample: false,
    updatedAt: `${today}T08:00:00.000Z`,
  };
}
