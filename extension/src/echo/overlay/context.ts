/**
 * What the overlay knows about the lesson from Catch-up's own state (lc:state, read-only here):
 * module colour/name, lecture title, speed to apply, estimates and what comes next. Pure.
 * Relative core imports (not @core) so vitest resolves them; esbuild bundles them either way.
 */
import { migrateState, prefsOf, DEFAULT_PREFS } from '../../../../core/src/migrate';
import { lectureEstimateMin, lectureForLesson, nextLectureInModule, nextPlannedTask, sheetForLecture, speedForModule, studyFactor } from '../../../../core/src/next';
import { DARK_PAPERS, paperSlot } from '../../../../core/src/looks';
import type { AppState, Lecture, Module, Preferences } from '../../../../core/src/types';

export interface OverlayContext {
  linked: boolean;
  lecture?: Lecture;
  module?: Module;
  /** Header text: "MA270 · Compactness" or the page's own title when not linked. */
  title: string;
  color: string;
  /** Speed to apply on load (module speed or global fallback) when prefs.playback.applyModuleSpeed. */
  speed?: number;
  /** Planned study minutes for this lecture (duration / speed × (1 + overhead) × learned pace). */
  estimateMin?: number;
  /** (1 + overhead) × learned pace; 1 when unknown. */
  studyFactor: number;
  prefs: Preferences;
  next: {
    lecture?: { id: string; title: string; url?: string };
    task?: { kind: 'lecture' | 'sheet'; refId: string; title: string; url?: string };
    /** The open problem sheet this lecture unlocks. */
    sheet?: { id: string; title: string };
  };
}

export const NEUTRAL_COLOR = '#A2A4A8';

/** The module's colour as the app shows it: stored teal is drawn coral in every look but the original. */
export function shownColor(color: string | undefined, look: string | undefined): string {
  if (!color || !/^#[0-9a-f]{3,8}$/i.test(color)) return NEUTRAL_COLOR;
  return look !== 'classic' && color.toLowerCase() === '#5fc4b4' ? '#FF754A' : color;
}

/** The app's dark pad or dark LaTeX is on (the other looks have palettes, which the dot does not follow). */
export const darkLook = (a: Preferences['appearance']): boolean => a?.shade === 'dark' && (a.look === 'pad' || a.look === 'proof');

/** The dark pad has papers of its own, the same as on Today; a lecture of no known module gets a plain one. */
function restColor(module: Module | undefined, prefs: Preferences, modules: Module[]): string {
  if (prefs.appearance?.look !== 'pad' || !darkLook(prefs.appearance)) return shownColor(module?.color, prefs.appearance?.look);
  return module ? DARK_PAPERS[paperSlot(module.color, modules.filter((m) => !m.archived).indexOf(module))] : '#5B4F49';
}

/** Parse stored lc:state; undefined if missing or unreadable (never throws). */
export function readState(raw: unknown): AppState | undefined {
  if (!raw) return undefined;
  try {
    return migrateState(raw);
  } catch {
    return undefined;
  }
}

export function buildContext(state: AppState | undefined, lessonId: string, today: string, pageTitle?: string): OverlayContext {
  const prefs = state ? prefsOf(state) : DEFAULT_PREFS;
  const fallback: OverlayContext = {
    linked: false,
    title: pageTitle || 'Echo360 lecture',
    color: restColor(undefined, prefs, []),
    studyFactor: 1,
    prefs,
    next: {},
  };
  if (!state) return fallback;
  const lecture = lectureForLesson(state, lessonId);
  if (!lecture) return fallback;
  const module = state.modules.find((m) => m.id === lecture.moduleId);
  const label = module ? module.code || module.name : undefined;
  const ctx: OverlayContext = {
    linked: true,
    lecture,
    module,
    title: label ? `${label} · ${lecture.title}` : lecture.title,
    color: restColor(module, prefs, state.modules),
    studyFactor: 1,
    prefs,
    next: {},
  };
  try {
    ctx.studyFactor = studyFactor(state, lecture.moduleId);
    ctx.estimateMin = lectureEstimateMin(state, lecture);
  } catch {
    /* estimates are optional */
  }
  if (prefs.playback.applyModuleSpeed) ctx.speed = speedForModule(state, lecture.moduleId);
  const nl = nextLectureInModule(state, lecture.id);
  if (nl) ctx.next.lecture = { id: nl.id, title: nl.title, ...(nl.url ? { url: nl.url } : {}) };
  const sh = sheetForLecture(state, lecture);
  if (sh) ctx.next.sheet = { id: sh.id, title: sh.title };
  try {
    const t = nextPlannedTask(state, today, lecture.id);
    if (t) ctx.next.task = { kind: t.kind, refId: t.refId, title: t.title, ...(t.url ? { url: t.url } : {}) };
  } catch {
    /* the plan can fail on odd data; the button just stays hidden */
  }
  return ctx;
}
