/** Shell UI state (palette, shortcuts sheet) shared between the sidebar, header and keyboard handler. */
import { useSyncExternalStore } from 'react';

type Panel = 'palette' | 'shortcuts' | 'progress' | null;
let open: Panel = null;
const listeners = new Set<() => void>();

function setOpen(p: Panel) {
  open = p;
  listeners.forEach((l) => l());
}

export const ui = {
  openPalette: () => setOpen('palette'),
  openShortcuts: () => setOpen('shortcuts'),
  openProgress: () => setOpen('progress'),
  close: () => setOpen(null),
  togglePalette: () => setOpen(open === 'palette' ? null : 'palette'),
  get open() {
    return open;
  },
};

export function useOpenPanel(): Panel {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => open,
  );
}
