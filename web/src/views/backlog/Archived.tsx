import { prefsOf, withCourseDiscovery, type AppState, type Module } from '@core';
import { mutate, useAppState } from '../../state/store';
import { ModuleDot } from '../../components/ui';
import { Disclosure } from './shared';

/** Back into the plan. For a Moodle course that also stops the next sync from putting it away again. */
export function bringBack(m: Module) {
  mutate((s: AppState) => ({
    ...s,
    prefs: m.moodleCourseId !== undefined ? withCourseDiscovery(prefsOf(s), m.moodleCourseId, 'include') : s.prefs,
    modules: s.modules.map((x) => (x.id === m.id ? { ...x, archived: false } : x)),
  }));
}

/** Modules put away, by you or because they are from another year. A past Echo360 class would be put straight back, so it is not offered. */
export default function Archived({ onBack }: { onBack: (id: string) => void }) {
  const away = useAppState((s) => s.modules).filter((m) => m.archived && !(m.autoArchived && m.moodleCourseId === undefined));
  if (!away.length) return null;
  return (
    <Disclosure label="Archived" hint={`${away.length} out of your plan, with everything kept`}>
      <ul className="divide-y divide-line/70">
        {away.map((m) => (
          <li key={m.id} className="flex items-center gap-3 py-1.5">
            <ModuleDot color={m.color} />
            <span className="min-w-0 flex-1 truncate text-sm text-ink-2">{m.name}</span>
            <button
              type="button"
              className="btn-ghost"
              aria-label={`Bring back ${m.name}`}
              onClick={() => {
                bringBack(m);
                onBack(m.id);
              }}
            >
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
