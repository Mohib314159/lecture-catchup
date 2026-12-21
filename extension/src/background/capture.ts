/**
 * Fallback for the lecture overlay's "Ask ChatGPT about this frame" when the page can't read the
 * video's pixels (tainted canvas): a screenshot of the visible tab, sent back to that tab only.
 *
 * chrome.tabs.captureVisibleTab needs "<all_urls>" or "activeTab" (developer.chrome.com, tabs API). We
 * only declare activeTab, which Chrome grants for the current page when the user invokes the extension:
 * our "ask-frame" keyboard command (Alt+Shift+W), the toolbar button or a context menu item; in-page
 * clicks don't count. So the fallback works after the student pressed the shortcut on that lecture;
 * otherwise Chrome refuses and the overlay names the shortcut. Nothing is stored here.
 */
import { ASK_COMMAND, MSG_ASK_FRAME, type CaptureTabReply } from '../echo/overlay/ask-protocol';
import { isEchoUrl, isMoodleUrl } from './validate';

export { MSG_CAPTURE_TAB } from '../echo/overlay/ask-protocol';

/** MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND is 2. */
const MIN_GAP_MS = 600;
let lastCapture = 0;

/** MSG_CAPTURE_TAB from our Echo360 content script (sender checked by the router). */
export async function onCaptureTab(_msg: unknown, sender: chrome.runtime.MessageSender): Promise<CaptureTabReply> {
  const tab = sender.tab;
  if (!tab || tab.windowId === undefined || !tab.active) return { ok: false, reason: 'not-active' };
  const now = Date.now();
  if (now - lastCapture < MIN_GAP_MS) return { ok: false, reason: 'busy' };
  lastCapture = now;
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    return { ok: true, dataUrl };
  } catch (e) {
    if (!/permission|activeTab|all_urls/i.test(String((e as Error)?.message ?? e))) return { ok: false, reason: 'error' };
    let shortcut: string | undefined;
    try {
      shortcut = (await chrome.commands.getAll()).find((c) => c.name === ASK_COMMAND)?.shortcut || undefined;
    } catch {
      /* no commands API */
    }
    return { ok: false, reason: 'no-permission', ...(shortcut ? { shortcut } : {}) };
  }
}

/** The keyboard command: Chrome has just granted activeTab for this page; ask its overlay to open the card. */
export function onAskCommand(command: string, tab?: chrome.tabs.Tab): void {
  if (command !== ASK_COMMAND || tab?.id === undefined || !(isEchoUrl(tab.url) || isMoodleUrl(tab.url))) return;
  void chrome.tabs.sendMessage(tab.id, { type: MSG_ASK_FRAME }).catch(() => undefined);
}

export function installCaptureCommand(): void {
  chrome.commands?.onCommand.addListener(onAskCommand);
}
