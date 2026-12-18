/** Runtime messages shared between content scripts and the service worker. */
export const MSG_TAB_URL = 'lc/tab-url';
export const MSG_OPEN_DASHBOARD = 'lc/open-dashboard';

/** Ask the service worker for the URL of the top-level tab (used from iframes). */
export function getTabUrl(): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: MSG_TAB_URL }, (res: { url?: string } | undefined) => {
        void chrome.runtime.lastError;
        resolve(res?.url);
      });
    } catch {
      resolve(undefined);
    }
  });
}
