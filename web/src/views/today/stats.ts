/** Numbers for the Today tiles and the recent-activity list. Pure, real data only. */
import { addDays, toISODate, weekday, type AppState, type ExtensionData, type ISODate, type ModuleId, type Plan, type TaskKind } from '@core';
import { extraADay } from '../../lib/moreTime';

/** Monday of the week containing `d` (UK weeks). */
export function mondayOf(d: ISODate): ISODate {
  return addDays(d, -((weekday(d) + 6) % 7));
}

const localDate = (iso?: string): ISODate | undefined => {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : toISODate(d);
};

export interface TodayStats {
  leftMin: number;
  lecturesLeft: number;
  sheetsLeft: number;
  finishDate: ISODate | null;
  targetDate: ISODate;
  feasible: boolean;
  /** Days before (+) or after (-) the target. */
  marginDays: number | null;
  extraMinPerDay: number;
  weekStudyMin: number;
  /** Echo360 active watching this week, when the extension reports it. */
  weekVideoMin: number | null;
  weekLectures: number;
  weekWatched: number;
  weekMarked: number;
}

export function todayStats(state: AppState, plan: Plan, today: ISODate, ext: ExtensionData | null): TodayStats {
  const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  const mon = mondayOf(today);
  const inWeek = (d?: ISODate) => !!d && d >= mon && d <= today;

  let weekStudyMin = 0;
  for (const s of state.sessions) if (inWeek(s.date) && s.minutes > 0) weekStudyMin += s.minutes;

  let weekVideoMin: number | null = null;
  if (ext?.watch && Object.keys(ext.watch).length) {
    let sec = 0;
    for (const r of Object.values(ext.watch)) for (const [d, v] of Object.entries(r?.activeByDate ?? {})) if (inWeek(d)) sec += v;
    weekVideoMin = Math.round(sec / 60);
  }

  let weekWatched = 0;
  let weekMarked = 0;
  for (const l of state.lectures) {
    if (!l.done || !inWeek(localDate(l.doneAt))) continue;
    const src = l.completion?.source ?? 'app';
    if (src === 'bulk' || src === 'import') continue;
    if (src === 'coverage') weekWatched++;
    else weekMarked++;
  }

  const finish = plan.finishDate;
  const dayMs = 86_400_000;
  const marginDays = finish ? Math.round((Date.parse(plan.targetDate) - Date.parse(finish)) / dayMs) : null;

  return {
    leftMin: plan.totals.remainingMin,
    lecturesLeft: state.lectures.filter((l) => active.has(l.moduleId) && !l.done).length,
    sheetsLeft: state.sheets.filter((s) => active.has(s.moduleId) && !s.done).length,
    finishDate: finish,
    targetDate: plan.targetDate,
    feasible: plan.feasible,
    marginDays,
    extraMinPerDay: extraADay(plan),
    weekStudyMin,
    weekVideoMin,
    weekLectures: weekWatched + weekMarked,
    weekWatched,
    weekMarked,
  };
}

export interface ActivityItem {
  key: string;
  /** ms since epoch; null when only the date is known. */
  at: number | null;
  date: ISODate;
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  title: string;
  minutes: number | null;
  completed: boolean;
  source?: string;
}

/** Latest study sessions and completions, newest first. A completion with a session that day is folded into it. */
export function recentActivity(state: AppState, limit = 5): ActivityItem[] {
  const titles = new Map<string, { title: string; moduleId: ModuleId }>();
  for (const l of state.lectures) titles.set(`lecture:${l.id}`, { title: l.title, moduleId: l.moduleId });
  for (const s of state.sheets) titles.set(`sheet:${s.id}`, { title: s.title, moduleId: s.moduleId });

  const items: ActivityItem[] = [];
  const sessionKey = new Map<string, ActivityItem>();
  for (const s of state.sessions) {
    if (!(s.minutes > 0)) continue;
    const ref = `${s.kind}:${s.refId}`;
    const t = titles.get(ref);
    const at = s.endedAt ? Date.parse(s.endedAt) : s.startedAt ? Date.parse(s.startedAt) + s.minutes * 60_000 : NaN;
    const item: ActivityItem = {
      key: `s:${s.id}`,
      at: Number.isFinite(at) ? at : null,
      date: s.date,
      kind: s.kind,
      refId: s.refId,
      moduleId: s.moduleId || t?.moduleId || '',
      title: t?.title ?? (s.kind === 'lecture' ? 'Lecture' : 'Problem sheet'),
      minutes: s.minutes,
      completed: false,
      source: s.source,
    };
    items.push(item);
    const k = `${ref}|${s.date}`;
    const prev = sessionKey.get(k);
    if (!prev || (item.at ?? 0) > (prev.at ?? 0)) sessionKey.set(k, item);
  }
  const completion = (kind: TaskKind, refId: string, moduleId: ModuleId, title: string, doneAt?: string) => {
    const date = localDate(doneAt);
    if (!date) return;
    const s = sessionKey.get(`${kind}:${refId}|${date}`);
    if (s) {
      s.completed = true;
      return;
    }
    items.push({ key: `c:${kind}:${refId}`, at: Date.parse(doneAt!), date, kind, refId, moduleId, title, minutes: null, completed: true });
  };
  for (const l of state.lectures) {
    const src = l.completion?.source;
    if (l.done && src !== 'bulk' && src !== 'import') completion('lecture', l.id, l.moduleId, l.title, l.doneAt);
  }
  for (const s of state.sheets) if (s.done) completion('sheet', s.id, s.moduleId, s.title, s.doneAt);

  const sortKey = (x: ActivityItem) => x.at ?? Date.parse(`${x.date}T12:00:00`);
  return items.sort((a, b) => sortKey(b) - sortKey(a)).slice(0, limit);
}

/** 'just now', '12 min ago', '3 hours ago', 'yesterday', else a short date. */
export function timeAgo(item: Pick<ActivityItem, 'at' | 'date'>, now: Date, today: ISODate, shortDate: (d: ISODate) => string): string {
  if (item.at != null) {
    const min = Math.round((now.getTime() - item.at) / 60_000);
    if (min < 2) return 'just now';
    if (min < 60) return `${min} min ago`;
    if (min < 12 * 60 && item.date === today) {
      const h = Math.round(min / 60);
      return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
    }
  }
  if (item.date === today) return 'today';
  if (item.date === addDays(today, -1)) return 'yesterday';
  return shortDate(item.date);
}
