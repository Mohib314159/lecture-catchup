/** Runtime message helpers for the extension. The message contract itself lives in core/src/messages.ts. */
import { MSG_TAB_URL, type RuntimeMsg } from '../../../core/src/messages';
export * from '../../../core/src/messages';

/** Promise wrapper around chrome.runtime.sendMessage that never throws (resolves undefined on error). */
export function send<T = unknown>(msg: RuntimeMsg): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res: T | undefined) => {
        void chrome.runtime.lastError;
        resolve(res);
      });
    } catch {
      resolve(undefined);
    }
  });
}

/** Ask the service worker for the URL of the top-level tab (used from iframes). */
export function getTabUrl(): Promise<string | undefined> {
  return send<{ url?: string }>({ type: MSG_TAB_URL }).then((r) => r?.url);
}
