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
  /** Show a quiet "suggested wait" before hints, checks and solutions (prefs.tutor.unlockMin). Never blocks. */
  suggestWait: boolean;
  /** Question conversations start in hint-only mode. */
  hintOnlyDefault: boolean;
  /** Start every question message with its page (as an image) ticked. Off: only the Hint button does. */
  alwaysIncludePage: boolean;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = { target: 'window', dock: 'side', suggestWait: false, hintOnlyDefault: true, alwaysIncludePage: false };
const KEY = 'catchup.assistant';

export function parseSettings(raw: unknown): AssistantSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<AssistantSettings>;
  return {
    target: r.target === 'desktop' ? 'desktop' : 'window',
    dock: r.dock === 'float' ? 'float' : 'side',
    // The old compulsory `gate` key is ignored on purpose: waiting is now optional and off unless turned on again.
    suggestWait: r.suggestWait === true,
    hintOnlyDefault: typeof r.hintOnlyDefault === 'boolean' ? r.hintOnlyDefault : true,
    alwaysIncludePage: r.alwaysIncludePage === true,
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
