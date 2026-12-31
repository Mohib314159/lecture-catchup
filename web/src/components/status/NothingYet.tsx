/**
 * What Today and Plan show while there is nothing to plan: still looking for modules, or modules typed in by hand that
 * have no lectures or sheets yet.
 */
import { STORE_EDITION, type AppState, type Module } from '@core';
import { navigate } from '../../router';
import { EmptyState } from '../ui';
import { FindingModules } from './FindingModules';

const typedIn = (m: Module) => !m.echoSectionId && m.moodleCourseId == null && m.origin !== 'moodle' && m.origin !== 'echo360';

/** Nothing to do and nothing done either, in the modules that count. */
export function nothingYet(state: AppState): boolean {
  const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  return ![...state.lectures, ...state.sheets].some((x) => active.has(x.moduleId));
}

export function NothingYet({ state }: { state: AppState }) {
  const active = state.modules.filter((m) => !m.archived);
  // A module that came from Moodle or Echo360 is still being read, so its lectures are on their way. The store copy asks
  // how many lectures there are right here (StoreStart).
  if (STORE_EDITION || !active.length || !active.every(typedIn)) return <FindingModules />;
  return (
    <EmptyState
      className="py-24"
      title="Nothing to plan yet"
      body={`Add lectures or a problem sheet to ${active.length === 1 ? active[0].name : 'your modules'}, and your plan starts here.`}
      action={
        <button type="button" className="btn-primary" onClick={() => navigate('backlog')}>
          Open Modules
        </button>
      }
    />
  );
}
