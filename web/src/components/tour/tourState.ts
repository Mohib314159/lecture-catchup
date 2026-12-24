/** Whether the quick tour is showing. Started from the welcome, from Settings, or from the public demo's bar. */
import { useSyncExternalStore } from 'react';
import { navigate } from '../../router';

let open = false;
const listeners = new Set<() => void>();

function set(v: boolean) {
  open = v;
  listeners.forEach((f) => f());
}

export function startTour(): void {
  navigate('today');
  set(true);
}

export const endTour = (): void => set(false);

export const useTourOpen = (): boolean =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => open,
  );
