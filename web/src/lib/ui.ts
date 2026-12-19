/** Shell UI state (palette, shortcuts sheet, sidebar rail, full-width pages) shared between the sidebar, header and keyboard handler. */
import { useSyncExternalStore } from 'react';

type Panel = 'palette' | 'shortcuts' | 'progress' | null;
let open: Panel = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function setOpen(p: Panel) {
  open = p;
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/* ---- persisted layout prefs (localStorage; safe when storage is unavailable) ---- */
const SIDEBAR_KEY = 'catchup.sidebarCollapsed';
const WIDE_KEY = 'catchup.fullWidth';

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/** Never chosen: start as a rail on narrow windows (half-screen snap), expanded otherwise. */
function initialCollapsed(): boolean {
  const saved = readStore(SIDEBAR_KEY);
  if (saved === '1') return true;
  if (saved === '0') return false;
  return typeof window !== 'undefined' && window.innerWidth < 1100;
}
let collapsed = initialCollapsed();

function readWide(): Record<string, boolean> {
  try {
    const v = JSON.parse(readStore(WIDE_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
let wide: Record<string, boolean> = readWide();

export const ui = {
  openPalette: () => setOpen('palette'),
  openShortcuts: () => setOpen('shortcuts'),
  openProgress: () => setOpen('progress'),
  close: () => setOpen(null),
  togglePalette: () => setOpen(open === 'palette' ? null : 'palette'),
  get open() {
    return open;
  },
  /** Icon-rail sidebar. */
  get sidebarCollapsed() {
    return collapsed;
  },
  setSidebarCollapsed(v: boolean) {
    collapsed = v;
    writeStore(SIDEBAR_KEY, v ? '1' : '0');
    emit();
  },
  toggleSidebar() {
    ui.setSidebarCollapsed(!collapsed);
  },
  /** Per-page "use the full window width" switch (Backlog, Plan). */
  isFullWidth: (route: string) => !!wide[route],
  toggleFullWidth(route: string) {
    wide = { ...wide, [route]: !wide[route] };
    writeStore(WIDE_KEY, JSON.stringify(wide));
    emit();
  },
};

export function useOpenPanel(): Panel {
  return useSyncExternalStore(subscribe, () => open, () => open);
}

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, () => collapsed, () => collapsed);
}

export function useFullWidth(route: string): boolean {
  return useSyncExternalStore(subscribe, () => !!wide[route], () => false);
}
