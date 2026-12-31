/**
 * Settings, Modules: which discovered Moodle courses become modules. Each course can be included or
 * excluded (prefs.discovery); the default rule is shown as the reason. Needs the extension.
 */
import { useMemo } from 'react';
import { academicYearLabel, academicYearOf, discoveredCourses, prefsOf, withCourseDiscovery, type CourseDiscoveryReason } from '@core';
import { isExtension, mutate, useAppState, useExtensionData } from '../../../state/store';
import { useSiteAccess } from '../../../state/siteAccess';
import { Section } from '../parts';

const REASON: Record<CourseDiscoveryReason, string> = {
  excluded: 'Excluded by you',
  included: 'Included by you',
  'other-year': 'Another academic year',
  'module-code': 'Has a module code',
  echo360: 'Has Echo360 recordings',
  'not-a-module': 'No module code or recordings, so it looks like a non-teaching page',
};

/** Include or exclude a course. Including one also brings back its module if it was archived. */
function setIncluded(id: number, on: boolean) {
  mutate((s) => {
    const prefs = withCourseDiscovery(prefsOf(s), id, on ? 'include' : 'exclude');
    const modules = on ? s.modules.map((m) => (m.moodleCourseId === id && m.archived ? { ...m, archived: false } : m)) : s.modules;
    return { ...s, prefs, modules };
  });
}

export default function ModulesSection() {
  const ext = useExtensionData();
  const rawPrefs = useAppState((s) => s.prefs);
  const modules = useAppState((s) => s.modules);
  const moodle = ext?.moodle;
  const site = useSiteAccess();
  const rows = useMemo(() => discoveredCourses({ modules, prefs: prefsOf({ prefs: rawPrefs }) }, moodle), [rawPrefs, modules, moodle]);

  return (
    <Section title="Modules" hint="Moodle courses Catch-up found, and which of them become modules.">
      {!isExtension ? (
        <p className="text-sm text-ink-3">Courses are discovered by the Catch-up extension. They appear here once it has read your Moodle.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-3">{site.moodle ? 'No Moodle courses found yet. They show up here as soon as the first sync finishes.' : 'Moodle is not connected, so there is nothing to choose from. Add and change your modules on the Modules page.'}</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map(({ course, included, reason, code, year }) => (
            <li key={course.id} className="flex items-center gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className={`truncate text-sm ${included ? 'text-ink' : 'text-ink-3'}`}>{course.fullname}</div>
                <div className="mt-0.5 truncate text-xs text-ink-3">{reason === 'module-code' && code ? `Module code ${code}` : reason === 'other-year' && year ? `${year < academicYearOf(new Date()) ? 'Previous' : 'Next'} academic year (${academicYearLabel(year)}), so not imported` : REASON[reason]}</div>
              </div>
              <input
                type="checkbox"
                role="switch"
                aria-label={`Include ${course.fullname} as a module`}
                checked={included}
                onChange={(e) => setIncluded(course.id, e.target.checked)}
                className="h-4 w-4 shrink-0 accent-accent"
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
