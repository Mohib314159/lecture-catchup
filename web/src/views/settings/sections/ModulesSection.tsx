/**
 * Settings, Modules: which discovered Moodle courses become modules. Each course can be included or
 * excluded (prefs.discovery); the default rule is shown as the reason. Needs the extension.
 */
import { useMemo } from 'react';
import { prefsOf, type MoodleCourseSnapshot, type Preferences } from '@core';
import { isExtension, mutate, useAppState, useExtensionData } from '../../../state/store';
import { Section } from '../parts';

const MODULE_CODE = /\b[A-Z]{2}[0-9][0-9A-Z][0-9]\b/;

export interface DiscoveredCourse {
  course: MoodleCourseSnapshot;
  included: boolean;
  reason: string;
}

/** Same rule as automatic module creation. Isolated so it can be swapped for the core helper. */
export function discoveredCoursesLocal(discovery: Preferences['discovery'], courses: MoodleCourseSnapshot[]): DiscoveredCourse[] {
  const ex = new Set(discovery?.excludedCourseIds ?? []);
  const inc = new Set(discovery?.includedCourseIds ?? []);
  return courses.map((course) => {
    if (ex.has(course.id)) return { course, included: false, reason: 'Excluded by you' };
    if (inc.has(course.id)) return { course, included: true, reason: 'Included by you' };
    const code = MODULE_CODE.exec(`${course.fullname} ${course.shortname}`)?.[0];
    if (code) return { course, included: true, reason: `Module code ${code}` };
    if (course.echoLinks?.length) return { course, included: true, reason: 'Has Echo360 recordings' };
    return { course, included: false, reason: 'No module code or recordings, so it looks like a non-teaching page' };
  });
}

function setIncluded(id: number, on: boolean) {
  mutate((s) => {
    const p = prefsOf(s);
    const ex = new Set(p.discovery?.excludedCourseIds ?? []);
    const inc = new Set(p.discovery?.includedCourseIds ?? []);
    if (on) {
      ex.delete(id);
      inc.add(id);
    } else {
      inc.delete(id);
      ex.add(id);
    }
    return { ...s, prefs: { ...p, discovery: { ...p.discovery, excludedCourseIds: [...ex], includedCourseIds: [...inc] } } };
  });
}

export default function ModulesSection() {
  const ext = useExtensionData();
  const rawPrefs = useAppState((s) => s.prefs);
  const courses = ext?.moodle?.courses;
  const rows = useMemo(
    () => discoveredCoursesLocal(prefsOf({ prefs: rawPrefs }).discovery, courses ?? []),
    [rawPrefs, courses],
  );

  return (
    <Section title="Modules" hint="Moodle courses Catch-up found, and which of them become modules.">
      {!isExtension ? (
        <p className="text-sm text-ink-3">Courses are discovered by the Catch-up extension. They appear here once it has read your Moodle.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-3">No Moodle courses found yet. They show up here as soon as the first sync finishes.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map(({ course, included, reason }) => (
            <li key={course.id} className="flex items-center gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className={`truncate text-sm ${included ? 'text-ink' : 'text-ink-3'}`}>{course.fullname}</div>
                <div className="mt-0.5 truncate text-xs text-ink-3">{reason}</div>
              </div>
              <input
                type="checkbox"
                role="switch"
                aria-label={`Include ${course.fullname} as a module`}
                checked={included}
                onChange={(e) => setIncluded(course.id, e.target.checked)}
                className="h-4 w-4 shrink-0 accent-[#8B7CF6]"
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
