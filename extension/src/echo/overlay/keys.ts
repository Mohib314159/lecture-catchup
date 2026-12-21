/**
 * Overlay keyboard shortcuts. All use Alt+Shift+<letter> (by physical key, so keyboard layouts
 * don't matter), which neither Echo360's player (space, arrows, J/K/L/M/F) nor the speed
 * control (Shift+< Shift+> Shift+R) nor Edge's own Alt+Shift shortcuts (B, I, T, A) use.
 * Keys are ignored while typing in any input, textarea, select or editable element.
 * Alt+Shift+W (Ask ChatGPT about this frame) is also the manifest command "ask-frame"; when the browser
 * has it assigned, the command wins and the service worker forwards it to the overlay instead.
 */
export type OverlayCommand = 'bookmark' | 'bookmark-tag' | 'note' | 'confusion' | 'toggle-complete' | 'minimise' | 'ask';

export const SHORTCUTS: { code: string; key: string; command: OverlayCommand; label: string }[] = [
  { code: 'KeyK', key: 'K', command: 'bookmark', label: 'Bookmark this moment' },
  { code: 'KeyG', key: 'G', command: 'bookmark-tag', label: 'Bookmark with a tag' },
  { code: 'KeyN', key: 'N', command: 'note', label: 'Quick note' },
  { code: 'KeyQ', key: 'Q', command: 'confusion', label: 'Flag as confusing' },
  { code: 'KeyD', key: 'D', command: 'toggle-complete', label: 'Mark complete / Undo' },
  { code: 'KeyH', key: 'H', command: 'minimise', label: 'Minimise / expand' },
  { code: 'KeyW', key: 'W', command: 'ask', label: 'Ask ChatGPT about this frame' },
];

export interface KeyLike {
  code?: string;
  key?: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
}

export function commandForKey(e: KeyLike): OverlayCommand | null {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return null;
  const hit = SHORTCUTS.find((s) => s.code === e.code || (!e.code && e.key?.toUpperCase() === s.key));
  return hit ? hit.command : null;
}

/** True when the key event comes from somewhere the user is typing (page or our shadow DOM). */
export function isTypingTarget(e: Event): boolean {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  const el = (path[0] ?? e.target) as HTMLElement | null;
  if (!el || typeof el !== 'object') return false;
  if ((el as HTMLElement).isContentEditable) return true;
  const tag = (el as HTMLElement).tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const nonText = ['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image', 'hidden'];
    return !nonText.includes((el as HTMLInputElement).type);
  }
  return false;
}
