/**
 * One line under the header when Catch-up needs restarting or an update needs you: the background part stopped
 * answering, new files are in place, a download is waiting for the browser to close, or an update failed.
 */
import { useState } from 'react';
import { restartCatchUp, useRunning, type Running } from '../../state/restart';
import { HAIRLINE } from '../shell/pane';

const BUTTON = 'shrink-0 rounded-md px-3 py-1.5 font-medium text-ink transition-colors duration-150 hover:bg-raised';
const HIDDEN_KEY = 'lc:updateNoticeHidden';

export interface Notice {
  text: string;
  restart: boolean;
  /** Can be put away, once per version: these also stand in Settings. */
  hide?: string;
}

/** The one thing worth saying now, or null. Pure. */
export function restartNotice(r: Running): Notice | null {
  if (r.stuck) return { text: 'The part of Catch-up that opens lectures and pages has stopped answering. A restart fixes it and nothing is lost.', restart: true };
  if (r.onDisk) return { text: `Version ${r.onDisk} is in place. Restart Catch-up to use it, then refresh any lecture you have open.`, restart: true };
  const u = r.updater;
  if (u?.failed) return { text: `Version ${u.failed.version} could not be installed, so you still have ${r.version}. To try again, open Update Catch-up on your desktop.`, restart: false, hide: `failed ${u.failed.version}` };
  if (u?.ready && u.asks) return { text: `Version ${u.ready} asks for access this one doesn't have. Open Update Catch-up on your desktop to see it and decide.`, restart: false, hide: `asks ${u.ready}` };
  if (u?.ready) return { text: `Version ${u.ready} is downloaded. It goes in when you close all your Edge windows. Ctrl+Shift+T brings your tabs back.`, restart: false, hide: `ready ${u.ready}` };
  return null;
}

const hidden = () => {
  try {
    return localStorage.getItem(HIDDEN_KEY);
  } catch {
    return null;
  }
};

export function RestartNotice() {
  const n = restartNotice(useRunning());
  const [away, setAway] = useState(hidden);
  if (!n || (n.hide && n.hide === away)) return null;
  return (
    <div className={`lc-notice flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm md:px-6 ${HAIRLINE}`} role="status">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="min-w-0 flex-1 text-ink-2">{n.text}</span>
      {n.restart && (
        <button type="button" className={BUTTON} onClick={() => void restartCatchUp()}>
          Restart Catch-up
        </button>
      )}
      {n.hide && (
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            setAway(n.hide!);
            try {
              localStorage.setItem(HIDDEN_KEY, n.hide!);
            } catch {
              /* storage blocked: hidden until the page is loaded again */
            }
          }}
        >
          Hide
        </button>
      )}
    </div>
  );
}
