/**
 * Settings > Desktop: the Catch-up window, start with Windows (opt-in launcher file), opening when
 * the browser starts, background Moodle/Echo360, and the lecture study window (prefs.desktop).
 */
import { useState } from 'react';
import { MSG_ECHO_REFRESH, MSG_OPEN_APP, MSG_PREPARE_SITES, prefsOf, STORE_EDITION, type Preferences, type WorkspaceReply } from '@core';
import { isExtension, mutate, useAppState } from '../../../state/store';
import { sendToWorker, toggleFullscreen } from '../../../state/workspace';
import { downloadLauncher, isExtensionId, shortcutTarget, type LauncherKind } from '../../../components/status/launcher';
import { Segmented } from '../../../components/ui';
import { browser } from '../../../lib/browser';
import { Row, Section } from '../parts';

type Desktop = Preferences['desktop'];

function setDesktop(patch: Partial<Desktop>) {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, desktop: { ...p.desktop, ...patch } } };
  });
}

const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

/** Countdown choices, always including the current value so it stays visible. */
const RETURN_SECS = (cur: number) => ([5, 10, 20, 30].includes(cur) || !(cur > 0) ? [5, 10, 20, 30] : [5, 10, 20, 30, cur].sort((a, b) => a - b));

function OnOff({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span aria-label={label}>
      <Segmented size="sm" options={ON_OFF} value={value ? 'on' : 'off'} onChange={(v) => onChange(v === 'on')} />
    </span>
  );
}

function StartWithWindows() {
  const { name } = browser();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const id = isExtension ? chrome.runtime?.id : undefined;
  if (!isExtensionId(id)) {
    return (
      <Row label="Start with Windows" help="Available in the extension (it needs the extension's id).">
        <span className="text-sm text-ink-3">Extension only</span>
      </Row>
    );
  }
  const get = (kind: LauncherKind) => {
    downloadLauncher(kind, id);
    setShown(true);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shortcutTarget(id));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard refused: the text is shown below */
    }
  };
  return (
    <>
      <Row
        label="Start with Windows"
        help={`Opt-in. Downloads a small launcher file that opens Catch-up in ${name} when you sign in to Windows. Nothing is installed and you can delete it at any time.`}
      >
        <button type="button" className="btn-primary" onClick={() => get('cmd')}>
          Set up start with Windows
        </button>
      </Row>
      {shown && (
        <div className="tile space-y-3 p-4 text-sm text-ink-2">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              {name} may ask whether to keep <span className="font-mono text-ink">Catch-up.cmd</span>. Choose Keep.
            </li>
            <li>
              Press <span className="kbd">Win</span> + <span className="kbd">R</span>, type <span className="font-mono text-ink">shell:startup</span> and press Enter. A folder opens.
            </li>
            <li>Move the downloaded file into that folder. Catch-up now opens each time you sign in to Windows.</li>
          </ol>
          <p className="text-ink-3">
            To stop it, open <span className="font-mono">shell:startup</span> the same way and delete the file. If you ever load the extension from a different folder its id changes, so set this up again.
          </p>
          <p className="text-ink-3">
            A command window flashes for a moment when it runs.{' '}
            <button type="button" className="font-medium text-accent hover:underline" onClick={() => get('vbs')}>
              Get the silent version (.vbs)
            </button>{' '}
            instead if that bothers you.
          </p>
          <div className="space-y-1.5">
            <p className="text-ink-3">
              Want a desktop or taskbar icon too? Right-click the desktop, choose New, then Shortcut, and paste this as the location. Then right-click the shortcut to pin it to the taskbar.
            </p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-sm border border-line bg-canvas/60 px-2 py-1 font-mono text-xs text-ink-2" title={shortcutTarget(id)}>
                {shortcutTarget(id)}
              </code>
              <button type="button" className="btn shrink-0" onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          <p className="text-2xs text-ink-4">Not yet tested on a real Windows PC. If nothing opens at sign-in, open Catch-up from the toolbar and tell us.</p>
        </div>
      )}
    </>
  );
}

export default function DesktopSection() {
  const { name } = browser();
  const prefs = useAppState((s) => s.prefs);
  const d = prefsOf({ prefs }).desktop;
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<WorkspaceReply | undefined>, done: (r: WorkspaceReply | undefined) => string) => {
    setBusy(label);
    setNote(null);
    try {
      setNote(done(await fn()));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Desktop" hint={STORE_EDITION ? 'Catch-up as its own window, with lectures in one study window.' : 'Catch-up as its own window: lectures in one study window, Moodle and Echo360 kept ready in the background.'}>
      {isExtension && (
        <Row label="Catch-up window" help={`Its own maximised window, separate from your browser tabs. Alt+Shift+C opens it from anywhere in ${name}.`}>
          <button type="button" className="btn" onClick={() => void sendToWorker({ type: MSG_OPEN_APP, reason: 'manual' })}>
            Open window
          </button>
          <button type="button" className="btn" onClick={() => void toggleFullscreen()}>
            Full screen
          </button>
        </Row>
      )}

      {/* The store copy hands out no script files: "Open when Edge starts" does this job there. */}
      {!STORE_EDITION && <StartWithWindows />}

      {isExtension && (
        <Row
          label={`Open when ${name} starts`}
          help={
            name === 'Edge'
              ? "Opens the Catch-up window whenever Edge starts. With Edge's Startup boost on, Edge may already be running in the background, so this can fire at sign-in or only when you first open Edge."
              : 'Opens the Catch-up window whenever Chrome starts. Chrome may already be running in the background, so this can fire at sign-in or only when you first open Chrome.'
          }
        >
          <OnOff label={`Open when ${name} starts`} value={d.openOnBrowserStart} onChange={(v) => setDesktop({ openOnBrowserStart: v })} />
        </Row>
      )}

      {!STORE_EDITION && <Row
        label="Prepare Moodle and Echo360 on launch"
        help="Keeps you signed in: reuses Moodle/Echo360 tabs you already have, otherwise opens them in one minimised window. Then checks every Echo360 course for new recordings. Your own tabs are never moved or closed."
      >
        <OnOff label="Prepare Moodle and Echo360 on launch" value={d.prepareSitesOnLaunch} onChange={(v) => setDesktop({ prepareSitesOnLaunch: v })} />
      </Row>}

      {isExtension && !STORE_EDITION && (
        <Row label="Check now" help="Runs the sign-in check and the Echo360 course refresh straight away.">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() =>
              void run(
                'sites',
                () => sendToWorker<WorkspaceReply>({ type: MSG_PREPARE_SITES, force: true }),
                (r) => (r?.ok ? 'Sign-in checked. See the status in the sidebar.' : 'Could not check. Reload the extension and try again.'),
              )
            }
          >
            {busy === 'sites' ? 'Checking…' : 'Check sign-in'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() =>
              void run(
                'echo',
                () => sendToWorker<WorkspaceReply & { total?: number }>({ type: MSG_ECHO_REFRESH, force: true }),
                (r) => (!r ? 'Could not start. Reload the extension and try again.' : r.skipped ? 'No Echo360 courses known yet. Sync Moodle or open a course once.' : 'Refreshing Echo360 courses in the background.'),
              )
            }
          >
            {busy === 'echo' ? 'Starting…' : 'Refresh Echo360'}
          </button>
        </Row>
      )}
      {note && <p className="text-xs text-ink-3">{note}</p>}

      <Row label="Lectures open full screen" help="Off: the study window opens maximised. Press F11 to switch at any time.">
        <OnOff label="Lectures open full screen" value={d.studyFullscreen} onChange={(v) => setDesktop({ studyFullscreen: v })} />
      </Row>

      <Row label="Return to Catch-up after a lecture" help="When a lecture is completed, come back to the dashboard after a short countdown you can cancel.">
        <OnOff label="Return to Catch-up after a lecture" value={d.autoReturn} onChange={(v) => setDesktop({ autoReturn: v })} />
        <Segmented
          size="sm"
          options={RETURN_SECS(d.autoReturnSec).map((v) => ({ value: String(v), label: `${v}s` }))}
          value={String(d.autoReturnSec)}
          onChange={(v) => setDesktop({ autoReturnSec: Number(v) })}
          className={d.autoReturn ? '' : 'pointer-events-none opacity-45'}
        />
      </Row>
    </Section>
  );
}
