import { useSyncExternalStore } from 'react';
import type { NoteTarget } from '@core';

export type CaptureKind = 'note' | 'confusion';
export interface QuickCaptureState {
  open: boolean;
  kind: CaptureKind;
  /** Pre-selected target; when absent the modal works it out from the current route. */
  target?: NoteTarget;
}

let state: QuickCaptureState = { open: false, kind: 'note' };
const listeners = new Set<() => void>();
const set = (s: QuickCaptureState) => {
  state = s;
  listeners.forEach((l) => l());
};

export function openQuickCapture(kind: CaptureKind = 'note', target?: NoteTarget) {
  set({ open: true, kind, target });
}
export function closeQuickCapture() {
  if (state.open) set({ ...state, open: false });
}
export function setQuickCaptureKind(kind: CaptureKind) {
  set({ ...state, kind });
}

export function useQuickCapture() {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
  return { ...s, openCapture: openQuickCapture, close: closeQuickCapture, setKind: setQuickCaptureKind };
}
