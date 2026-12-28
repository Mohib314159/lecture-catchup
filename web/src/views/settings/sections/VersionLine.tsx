/** Top of Settings: which one is running, whether it is the newest, and how it gets updated. */
import { STORE_EDITION } from '@core';
import { restartCatchUp, useRunning, type Running } from '../../../state/restart';
import { isExtension } from '../../../state/store';

function ago(at: number, now: number): string {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 2) return 'just now';
  if (min < 90) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
}

const STALE_MS = 3 * 86_400_000;

/** What to say about updates. Never "newest" unless GitHub was asked and answered lately. Pure. */
export function updateLine(r: Running, now: number): string {
  if (r.onDisk) return `Version ${r.onDisk} is in place and starts with a restart.`;
  if (STORE_EDITION || r.store) return 'Your browser updates this copy by itself.';
  const u = r.updater;
  if (!u) return 'Automatic updates are not set up here. In the Catch-up folder, open windows and double-click "Set up updates".';
  if (u.failed) return `Version ${u.failed.version} could not be installed: ${u.failed.message || 'no reason given'} Open Update Catch-up on your desktop to try again.`;
  if (u.ready) return u.asks ? `Version ${u.ready} asks for new access (${u.asks.join(', ')}). Open Update Catch-up on your desktop to decide.` : `Version ${u.ready} is ready. Open Update Catch-up on your desktop to put it in. Your windows and tabs stay open.`;
  if (u.checkedAt === undefined) return 'Automatic updates are on. GitHub has not been reached yet.';
  if (now - u.checkedAt > STALE_MS) return `Automatic updates have not reached GitHub since ${ago(u.checkedAt, now)}. Open Update Catch-up on your desktop to check now.`;
  return `This is the newest version. Checked ${ago(u.checkedAt, now)}.`;
}

export default function VersionLine() {
  const r = useRunning();
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="text-ink tnum">{`Catch-up ${r.version}`}</span>
      {isExtension && <span className="text-ink-2">{updateLine(r, Date.now())}</span>}
      {isExtension && (
        <button type="button" className="btn h-8 text-xs" onClick={() => void restartCatchUp()} title="Closes Catch-up and opens it again on this page. Nothing is lost.">
          Restart Catch-up
        </button>
      )}
    </div>
  );
}
