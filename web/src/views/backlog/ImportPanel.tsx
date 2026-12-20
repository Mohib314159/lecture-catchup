/** Source links for one module (Echo360 course, Moodle course). Shown inside Module settings only. */
import { actions, isExtension, useExtensionData } from '../../state/store';
import type { Module } from '@core';

const sel = 'bg-raised border border-line rounded h-8 text-sm text-ink px-2 hover:border-line-strong w-full min-w-0';

export default function ModuleLinks({ module: m }: { module: Module }) {
  const ext = useExtensionData();
  if (!isExtension || !ext) return null;
  const sections = Object.values(ext.echoSections);
  const courses = ext.moodle?.courses ?? [];

  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
      <label className="block">
        <span className="label">Echo360 course</span>
        <select
          className={`${sel} mt-1.5`}
          value={m.echoSectionId ?? ''}
          onChange={(e) => actions.updateModule(m.id, { echoSectionId: e.target.value || undefined })}
        >
          <option value="">{sections.length ? 'Not linked' : 'None found yet'}</option>
          {sections.map((s) => (
            <option key={s.sectionId} value={s.sectionId}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Moodle course</span>
        <select
          className={`${sel} mt-1.5`}
          value={m.moodleCourseId ?? ''}
          onChange={(e) => actions.updateModule(m.id, { moodleCourseId: e.target.value ? +e.target.value : undefined })}
        >
          <option value="">{courses.length ? 'Not linked' : 'None found yet'}</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.fullname}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
