import { useMemo, useSyncExternalStore } from 'react';
import { buildQueue, type QueueItem, type TodayQueue } from '@core/queue';
import { prefsOf, today as todayFn } from '@core';
import { useAssistantPanel } from '../../state/assistant/panel';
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

/* How much room the session bar takes at the bottom of the window, so screens can keep clear of it. */
let barSpace = 0;
const barListeners = new Set<() => void>();
export function setSessionBarSpace(px: number) {
  if (px === barSpace) return;
  barSpace = px;
  barListeners.forEach((l) => l());
}
const onBarSpace = (l: () => void) => {
  barListeners.add(l);
  return () => void barListeners.delete(l);
};
/** 0 without a session bar, else its height plus a small gap, in pixels. */
export const useSessionBarSpace = (): number => useSyncExternalStore(onBarSpace, () => barSpace, () => 0);

/* The ChatGPT panel: a 440px column from 1024px up, below that an overlay at most 460px wide. */
const onResize = (l: () => void) => {
  window.addEventListener('resize', l);
  return () => window.removeEventListener('resize', l);
};
const vw = () => window.innerWidth;

/**
 * Where the session bar can go beside the open ChatGPT panel: `right` px in from the window's edge,
 * `compact` (the two-row phone layout) when little is left, `hidden` when the panel takes it all.
 */
export function useBarRoom(): { right: number; compact: boolean; hidden: boolean } {
  const { open } = useAssistantPanel();
  const enabled = useAppState((s) => prefsOf(s).tutor.enabled);
  const width = useSyncExternalStore(onResize, vw, () => 1440);
  if (!open || !enabled) return { right: 0, compact: false, hidden: false };
  const right = width >= 1024 ? 440 : Math.min(460, width);
  const room = width - right;
  return { right, compact: room < 700, hidden: room < 380 };
}
