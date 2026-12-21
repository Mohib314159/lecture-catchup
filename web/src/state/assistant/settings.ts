/**
 * Assistant-only settings, kept in localStorage on this device (like the shell's layout prefs).
 * The shared help thresholds stay in prefs.tutor (enabled, unlockMin) so they are backed up.
 */
import { useSyncExternalStore } from 'react';

export interface AssistantSettings {
  /** Where prompts go: THE ChatGPT window beside Catch-up, or the ChatGPT desktop app (Alt+Space). */
  target: 'window' | 'desktop';
  /** 'side': the app makes room for the ChatGPT window; 'float': ChatGPT sits on top at the right. */
  dock: 'side' | 'float';
  /** Hints, checks and full solutions wait for active work on the question (prefs.tutor.unlockMin). */
  gate: boolean;
  /** Question conversations start in hint-only mode. */
  hintOnlyDefault: boolean;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = { target: 'window', dock: 'side', gate: true, hintOnlyDefault: true };
const KEY = 'catchup.assistant';

export function parseSettings(raw: unknown): AssistantSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<AssistantSettings>;
  return {
    target: r.target === 'desktop' ? 'desktop' : 'window',
    dock: r.dock === 'float' ? 'float' : 'side',
    gate: typeof r.gate === 'boolean' ? r.gate : true,
    hintOnlyDefault: typeof r.hintOnlyDefault === 'boolean' ? r.hintOnlyDefault : true,
  };
}

function read(): AssistantSettings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return { ...DEFAULT_ASSISTANT_SETTINGS };
  }
}

let current = read();
const listeners = new Set<() => void>();

export function getAssistantSettings(): AssistantSettings {
  return current;
}

export function setAssistantSettings(patch: Partial<AssistantSettings>): void {
  current = parseSettings({ ...current, ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode: keep in memory */
  }
  listeners.forEach((l) => l());
}

export function useAssistantSettings(): AssistantSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
