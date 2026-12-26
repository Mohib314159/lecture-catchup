/**
 * First-run welcome: shown once, only to someone with no real data. Anyone who already has modules or
 * study sessions is marked as seen without ever being redirected.
 */
import { STORAGE_KEYS, type AppState } from '@core';
import { navigate } from '../router';
import { damageDue } from '../views/damage/seen';
import { getState, isExtension } from './store';
import { isSaveBlocked } from './upgradeSafety';

export const WELCOME_KEY = 'lc:welcomeSeen';
/** On the website, the extension's copy of the state arrives a moment after load. */
const BRIDGE_WAIT_MS = 1200;

/** The public demo has nothing to connect to, so its first screens leave that step out. */
let connect = true;
export const canConnect = (): boolean => connect;
export const withoutConnecting = (): void => void (connect = false);

export function hasRealData(s: Partial<AppState> | null | undefined): boolean {
  return !!s && !s.isSample && !!(s.modules?.length || s.sessions?.length);
}

export function markWelcomeSeen() {
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    /* ignore */
  }
}

async function storedHasData(): Promise<boolean> {
  if (!isExtension) {
    await new Promise((r) => setTimeout(r, BRIDGE_WAIT_MS));
    return false;
  }
  const got = await chrome.storage.local.get(STORAGE_KEYS.state);
  return hasRealData(got[STORAGE_KEYS.state]);
}

/** Only the plain start page is ever redirected; deep links are left alone. */
const atStart = () => /^(#\/?(today)?)?$/.test(location.hash);

export async function maybeShowWelcome(): Promise<void> {
  try {
    if (localStorage.getItem(WELCOME_KEY) || !atStart()) return;
    const real = hasRealData(getState()) || (await storedHasData()) || hasRealData(getState()) || isSaveBlocked();
    if (!real && !atStart()) return;
    markWelcomeSeen();
    if (!real) {
      damageDue();
      navigate('welcome');
    }
  } catch {
    /* no storage: never force the welcome */
  }
}

export function startOnboardingEffects(): () => void {
  void maybeShowWelcome();
  return () => undefined;
}
