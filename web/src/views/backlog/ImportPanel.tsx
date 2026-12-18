import { Link2 } from 'lucide-react';
import { actions, isExtension, useAppState, useExtensionData } from '../../state/store';
import { formatDate } from '../../lib/format';

const sel = 'bg-raised border border-line rounded h-8 text-sm text-ink px-2 hover:border-line-strong min-w-[150px]';

export default function ImportPanel() {
  const ext = useExtensionData();
  const modules = useAppState((s) => s.modules).filter((m) => !m.archived);

  if (!isExtension || !ext) {
    return (
      <section className="card p-4">
        <div className="label mb-1">From your extension</div>
        <p className="text-sm text-ink-2">
          Install the Catch-up extension and it imports your Echo360 lecture lists, how much you've watched, and Moodle sheets and deadlines
          automatically. Nothing to type in.
        </p>
        <a className="btn mt-3 inline-flex" href="#/settings">
          <Link2 size={14} strokeWidth={1.75} /> How to install
        </a>
      </section>
    );
  }

  const sections = Object.values(ext.echoSections);
  const courses = ext.moodle?.courses ?? [];
  const events = ext.moodle?.events ?? [];

  return (
    <section className="card">
      <header className="px-4 h-11 flex items-center border-b border-line text-sm text-ink">From your extension</header>
      <div className="p-4 space-y-5">
        <div>
          <div className="label mb-2">Echo360 courses</div>
          {sections.length === 0 ? (
            <p className="text-sm text-ink-3">None found yet. Open a course page on echo360.org.uk with the extension on.</p>
          ) : (
            <ul className="divide-y divide-line">
              {sections.map((s) => {
                const linked = modules.find((m) => m.echoSectionId === s.sectionId);
                const n = s.lessons.filter((l) => !l.future).length;
                return (
                  <li key={s.sectionId} className="py-2 flex flex-wrap items-center gap-2">
                    <div className="mr-auto min-w-0">
                      <div className="text-sm text-ink truncate">{s.name}</div>
                      <div className="text-xs text-ink-3 num">{n} recordings</div>
                    </div>
                    {linked && <span className="text-xs text-ink-2">Linked to {linked.name}</span>}
                    <select
                      className={sel}
                      value={linked?.id ?? ''}
                      aria-label={`Link ${s.name} to a module`}
                      onChange={(e) => {
                        if (linked) actions.updateModule(linked.id, { echoSectionId: undefined });
                        if (e.target.value) actions.updateModule(e.target.value, { echoSectionId: s.sectionId });
                      }}
                    >
                      <option value="">{linked ? 'Unlink' : 'Link to module…'}</option>
                      {modules.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <div className="label mb-2">Moodle courses</div>
          {courses.length === 0 ? (
            <p className="text-sm text-ink-3">None found yet. Open Moodle with the extension on.</p>
          ) : (
            <ul className="divide-y divide-line">
              {courses.map((c) => {
                const linked = modules.find((m) => m.moodleCourseId === c.id);
                const items = c.items.filter((i) => i.kind === 'sheet' || i.kind === 'assignment');
                const dl = events.filter((e) => e.courseId === c.id).length;
                return (
                  <li key={c.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="mr-auto min-w-0">
                        <div className="text-sm text-ink truncate">{c.fullname}</div>
                        <div className="text-xs text-ink-3 num">
                          {items.length} sheets found · {dl} deadlines
                        </div>
                      </div>
                      {linked && <span className="text-xs text-ink-2">Linked to {linked.name}</span>}
                      <select
                        className={sel}
                        value={linked?.id ?? ''}
                        aria-label={`Link ${c.fullname} to a module`}
                        onChange={(e) => {
                          if (linked) actions.updateModule(linked.id, { moodleCourseId: undefined });
                          if (e.target.value) actions.updateModule(e.target.value, { moodleCourseId: c.id });
                        }}
                      >
                        <option value="">{linked ? 'Unlink' : 'Link to module…'}</option>
                        {modules.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {items.length > 0 && (
                      <ul className="mt-1.5 pl-3 border-l border-line space-y-0.5">
                        {items.slice(0, 6).map((i) => (
                          <li key={i.id} className="flex gap-2 text-xs text-ink-2">
                            <span className="truncate">{i.title}</span>
                            <span className="ml-auto text-ink-3 num shrink-0">{i.dueISO ? `due ${formatDate(i.dueISO.slice(0, 10), 'short')}` : 'no date'}</span>
                          </li>
                        ))}
                        {items.length > 6 && <li className="text-xs text-ink-3">+{items.length - 6} more</li>}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
