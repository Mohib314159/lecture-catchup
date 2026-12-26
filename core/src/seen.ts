/**
 * Plans that were on screen today, so that taking something back gives back the very plan there was.
 *
 * Ticking a lecture, taking a day off or changing a speed can move other work. Undoing it leaves the planner with the
 * plan as it is now and no way to know how the day looked before. So each plan that was shown is remembered with what
 * it was made from; when a change brings those same facts back, the plan comes back with them, whichever page or key
 * the change came from. Pure: the dashboard keeps the list (web/src/state/store.ts), on this device and for one day.
 */
import type { AppState, ISODate, KeptPlan, Plan } from './types';
import { isoDateOf, partsDoneMin } from './scheduler';
import { keepPlan, keptPlanKey, sameKeptPlan } from './replan';
import { revisitMinutes } from './revisit';
import { computeVelocity, lectureDoneMin, lectureRemainingMin, sheetDoneMin, sheetRemainingMin } from './velocity';

export interface SeenPlans {
  day: ISODate;
  /** Newest last. */
  plans: [facts: string, kept: KeptPlan][];
}

const MAX = 24;

/** Everything buildPlan() works from apart from the kept plan, as one short key. */
export function planFacts(state: AppState, today: ISODate): string {
  const modules = new Map(state.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  const pace = computeVelocity(state);
  const min = (x: number) => Math.round(x * 100);
  const ahead = (days?: Record<ISODate, number>) => Object.entries(days ?? {}).filter(([d]) => d >= today).sort();
  const doneToday = (x: { done: boolean; doneAt?: string }) => isoDateOf(x.doneAt) === today;
  const facts: unknown[] = [today, keptPlanKey(state), ahead(state.availability.overrides), ahead(state.availability.busy), state.mvd?.date === today ? state.mvd : 0, partsDoneMin(state, today)];
  for (const l of state.lectures) {
    const m = modules.get(l.moduleId);
    if (!m) continue;
    // Finished work still counts: a lecture's number, and today the time it took.
    facts.push(l.done ? [l.id, l.index, doneToday(l) ? min(lectureDoneMin(l, m, pace[m.id]?.lecture) ?? -1) : 1] : [l.id, l.index, min(lectureRemainingMin(l, m, pace[m.id]?.lecture)), 0]);
  }
  for (const s of state.sheets) {
    if (!modules.has(s.moduleId)) continue;
    facts.push(s.done ? [s.id, doneToday(s) ? min(sheetDoneMin(s, pace[s.moduleId]?.sheet)) : 1] : [s.id, min(sheetRemainingMin(s, pace[s.moduleId]?.sheet)), s.afterLecture, s.dueDate, 0]);
  }
  const after = state.settings.countRevisit;
  if (after) facts.push(revisitMinutes(state, today, after, Array<number>(60).fill(1e6), (id) => pace[id]?.sheet ?? 1).map(min));
  return hash(JSON.stringify(facts));
}

/** Remember `state.kept` as the plan on screen for this state. */
export function rememberPlan(seen: SeenPlans | null, state: AppState, today: ISODate): SeenPlans {
  const facts = planFacts(state, today);
  const plans = seen?.day === today ? seen.plans.filter(([f]) => f !== facts) : [];
  return { day: today, plans: state.kept ? [...plans, [facts, state.kept] as SeenPlans['plans'][number]].slice(-MAX) : plans };
}

/**
 * A plan has just been shown: save it in the state and remember it. Gives back the same objects when it is the one
 * already remembered for this state, so a plan settles at once and one that came back is left exactly as it is.
 */
export function showPlan(seen: SeenPlans | null, state: AppState, plan: Plan): { state: AppState; seen: SeenPlans } {
  const facts = planFacts(state, plan.generatedFor);
  const known = seen?.day === plan.generatedFor ? seen.plans.find(([f]) => f === facts)?.[1] : undefined;
  if (known && (known === state.kept || JSON.stringify(known) === JSON.stringify(state.kept))) return { state, seen: seen! };
  const kept = keepPlan(state, plan);
  const next = sameKeptPlan(state.kept, kept) ? state : { ...state, kept };
  return { state: next, seen: rememberPlan(seen, next, plan.generatedFor) };
}

/** `after`, with the plan it had when these same facts were last on screen today. */
export function recallPlan(seen: SeenPlans | null, before: AppState, after: AppState, today: ISODate): AppState {
  if (seen?.day !== today || !seen.plans.length) return after;
  const same = (['modules', 'lectures', 'sheets', 'availability', 'settings', 'mvd', 'doneParts'] as const).every((k) => before[k] === after[k]);
  if (same) return after;
  const facts = planFacts(after, today);
  if (facts === planFacts(before, today)) return after;
  const kept = seen.plans.find(([f]) => f === facts)?.[1];
  return kept && kept !== after.kept ? { ...after, kept } : after;
}

/** cyrb53: 53 bits is plenty to tell two dozen plans apart. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
