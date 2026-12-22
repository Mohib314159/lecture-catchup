/** Questions left attempted, skipped or to revise: what is due now and what comes back later. */
import { useMemo } from 'react';
import { addDays, REVISIT_DISMISSED, today as todayFn, unfinishedQuestions, type ISODate, type Module, type UnfinishedQuestion } from '@core';
import { EmptyState, ModuleDot } from '../../components/ui';
import { formatDate, formatMin } from '../../lib/format';
import { navigate } from '../../router';
import { questionActions } from '../../state/questions';
import { useRevisitSettings } from '../../state/revisit';
import { useAppState } from '../../state/store';

export default function RevisitView() {
  const state = useAppState((s) => s);
  const { enabled, afterDays } = useRevisitSettings();
  const today = todayFn();
  const items = useMemo(() => unfinishedQuestions(state, today, { afterDays }), [state, today, afterDays]);
  const modules = new Map(state.modules.map((m) => [m.id, m]));
  const due = items.filter((i) => i.due);
  // "Later" reads as a timeline, so soonest first.
  const later = items.filter((i) => !i.due).sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pb-20 pt-8 md:px-8">
      <header className="pb-6">
        <h1 className="text-xl text-ink">Revisit</h1>
      </header>
      {!enabled ? (
        <EmptyState
          title="Revisit is off"
          body="Turn it on in Settings to bring hard questions back after a few days."
          action={
            <button type="button" className="btn" onClick={() => navigate('settings')}>
              Open Settings
            </button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing to revisit" body="Questions you mark attempted, skipped or needs revision show up here." />
      ) : (
        <div className="space-y-10">
          <Group title="Due" items={due} empty="Nothing due today." modules={modules} today={today} />
          {later.length > 0 && <Group title="Later" items={later} modules={modules} today={today} />}
        </div>
      )}
    </div>
  );
}

function Group(props: { title: string; items: UnfinishedQuestion[]; empty?: string; modules: Map<string, Module>; today: ISODate }) {
  return (
    <section aria-label={props.title}>
      <div className="flex items-baseline gap-2 border-b border-line pb-2">
        <h2 className="text-sm font-medium text-ink">{props.title}</h2>
        <span className="num text-sm text-ink-3">{props.items.length}</span>
      </div>
      {props.items.length === 0 ? (
        <p className="pt-3 text-sm text-ink-3">{props.empty}</p>
      ) : (
        <ul className="divide-y divide-line/70">
          {props.items.map((i) => (
            <Item key={`${i.sheetId}:${i.questionId}`} item={i} module={props.modules.get(i.moduleId)} today={props.today} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Item({ item, module, today }: { item: UnfinishedQuestion; module?: Module; today: ISODate }) {
  const set = (revisitAt: ISODate) => questionActions.update(item.sheetId, item.questionId, { revisitAt });
  const meta = [
    item.difficulty ? `Difficulty ${item.difficulty}/5` : undefined,
    item.sec >= 60 ? formatMin(Math.round(item.sec / 60)) : undefined,
    item.lastAttempt ? `Last tried ${formatDate(item.lastAttempt)}` : undefined,
    item.due ? undefined : `Due ${formatDate(item.dueDate)}`,
  ].filter(Boolean);

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <ModuleDot color={module?.color ?? ''} />
          <span className="num shrink-0 font-medium text-ink">{item.label}</span>
          <span className="truncate text-ink-2" title={module?.name}>
            {item.sheetTitle}
          </span>
        </div>
        <div className="num mt-0.5 pl-4 text-xs text-ink-3">{meta.join(' · ')}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" className="btn h-8" onClick={() => navigate('sheet', item.sheetId, { q: item.questionId })}>
          Try again
        </button>
        <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => set(addDays(item.due ? today : item.dueDate, 3))}>
          Snooze 3 days
        </button>
        <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => set(REVISIT_DISMISSED)}>
          Dismiss
        </button>
      </div>
    </li>
  );
}
