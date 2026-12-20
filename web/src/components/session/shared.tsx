import { useMemo } from 'react';
import { buildQueue, type QueueItem, type TodayQueue } from '@core/queue';
import { today as todayFn } from '@core';
import { useAppState, usePlan } from '../../state/store';

/** Today's queue (plan + the user's adjustments). Recomputed when the state changes. */
export function useTodayQueue(): { queue: TodayQueue; date: string } {
  const state = useAppState((s) => s);
  const date = todayFn();
  const plan = usePlan(undefined, date);
  const queue = useMemo(() => buildQueue(state, date, plan), [state, date, plan]);
  return { queue, date };
}

/** module id -> colour and name. */
export function useModuleInfo(): (id: string) => { color: string; name: string } {
  const modules = useAppState((s) => s.modules);
  return useMemo(() => {
    const m = new Map(modules.map((x) => [x.id, x]));
    return (id: string) => ({ color: m.get(id)?.color ?? 'rgb(var(--c-ink-3))', name: m.get(id)?.code ?? m.get(id)?.name ?? '' });
  }, [modules]);
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
}

export const kindLabel = (i: Pick<QueueItem, 'kind'>) => (i.kind === 'lecture' ? 'Lecture' : 'Sheet');
