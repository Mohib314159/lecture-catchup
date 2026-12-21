/**
 * Messages private to the lecture overlay's "Ask ChatGPT about this frame", between the Echo360 content
 * script and the service worker. Neither carries page content anywhere else:
 *  - MSG_ASK_FRAME: worker -> tab, the keyboard command (ASK_COMMAND) was pressed on this tab;
 *  - MSG_CAPTURE_TAB: overlay -> worker, "screenshot the tab I'm in" (fallback when the page can't read
 *    the video's pixels). The PNG goes back to that tab only and is never stored.
 * Kept out of core/src/messages.ts (like MSG_SECTION_SEEN) because only the extension uses them.
 */
export const ASK_COMMAND = 'ask-frame';
export const MSG_ASK_FRAME = 'lc/ask-frame';
export const MSG_CAPTURE_TAB = 'lc/capture-tab';

export interface CaptureTabReply {
  ok: boolean;
  /** data:image/png;base64,... of the visible tab. */
  dataUrl?: string;
  reason?: 'no-permission' | 'not-active' | 'busy' | 'error';
  /** With 'no-permission': the shortcut assigned to ASK_COMMAND, if any (pressing it grants activeTab). */
  shortcut?: string;
}
