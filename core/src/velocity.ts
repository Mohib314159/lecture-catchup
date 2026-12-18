import type { AppState, ModuleId, Velocity } from './types';
// Implemented by the scheduler work (Opus). Stub keeps imports compiling.
export function computeVelocity(state: AppState): Record<ModuleId, Velocity> {
  const out: Record<ModuleId, Velocity> = {};
  for (const m of state.modules) out[m.id] = { lecture: 1, sheet: 1, samples: 0 };
  return out;
}
