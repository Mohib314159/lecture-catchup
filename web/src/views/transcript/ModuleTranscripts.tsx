/** A module's page: how many lectures have a saved transcript, downloading those together, and fetching the rest. */
import { useState } from 'react';
import { Download } from 'lucide-react';
import { transcriptKeyOf, type Lecture, type Module, type TranscriptRecord } from '@core';
import { isExtension, useAppState } from '../../state/store';
import { canHaveTranscript, setSaveTranscripts, useSaveTranscripts, useTranscripts, useTranscriptsLoaded, useTranscriptTimes } from '../../state/transcripts';
import { startTranscriptRun, stopTranscriptRun, toFetch, useTranscriptRun, type TranscriptRun } from '../../state/transcriptRun';
import { Menu, Modal, ProgressBar } from '../../components/ui';
import { downloadTranscripts } from './moduleZip';

/** Saved, "Echo360 has none" and not asked yet are different things. */
export function transcriptCounts(lectures: readonly Lecture[], records: ReadonlyMap<string, TranscriptRecord>, moduleId: string) {
  let total = 0;
  let saved = 0;
  let none = 0;
  for (const l of lectures) {
    if (l.moduleId !== moduleId || !canHaveTranscript(l)) continue;
    total++;
    const status = records.get(transcriptKeyOf(l) ?? '')?.status;
    if (status === 'ok') saved++;
    else if (status === 'none') none++;
  }
  return { total, saved, none, unchecked: total - saved - none };
}

const WHY: Record<NonNullable<TranscriptRun['stopped']>, string> = {
  user: 'Stopped.',
  'signed-out': 'Stopped: you are signed out of Echo360. Sign in, then carry on.',
  errors: 'Stopped after three failures in a row.',
  'no-media': 'Stopped: Echo360 only gives these once a lecture has been opened. Each one is saved when you open it.',
  off: 'Stopped: saving transcripts was switched off.',
};

const summary = (r: TranscriptRun) =>
  [`${r.saved} saved`, r.none ? `${r.none} ${r.none === 1 ? 'has' : 'have'} none` : '', r.failed ? `${r.failed} could not be fetched` : ''].filter(Boolean).join(', ');

export default function ModuleTranscripts({ module: m }: { module: Module }) {
  const lectures = useAppState((s) => s.lectures);
  const records = useTranscripts();
  const loaded = useTranscriptsLoaded();
  const on = useSaveTranscripts();
  const run = useTranscriptRun();
  const times = useTranscriptTimes();
  const [confirm, setConfirm] = useState(false);
  const c = transcriptCounts(lectures, records, m.id);
  if (!loaded || c.total === 0) return null;

  const mine = run?.moduleId === m.id ? run : undefined;
  const waiting = toFetch(lectures, records, m.id).length;
  const start = () => (on ? void startTranscriptRun(m.id) : setConfirm(true));

  return (
    <section aria-label="Transcripts" className="card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="num min-w-0 flex-1 text-sm text-ink-2">
          <span className="text-ink">
            {c.saved} of {c.total} transcripts
          </span>
          {c.none > 0 && ` · ${c.none} ${c.none === 1 ? 'has' : 'have'} none`}
          {c.unchecked > 0 && (c.saved > 0 || c.none > 0) && ` · ${c.unchecked} not checked`}
        </p>
        {c.saved > 0 && (
          <Menu
            label="Download transcripts"
            trigger={
              <>
                <Download size={16} strokeWidth={1.75} /> Download {c.saved === 1 ? 'it' : `all ${c.saved}`}
              </>
            }
            items={[
              { label: 'ZIP of text files (.txt)', onSelect: () => downloadTranscripts(m, lectures, records, 'txt', times) },
              { label: 'ZIP of Markdown files (.md)', onSelect: () => downloadTranscripts(m, lectures, records, 'md', times) },
            ]}
          />
        )}
        {mine?.running ? (
          <button type="button" className="btn" onClick={stopTranscriptRun}>
            Stop
          </button>
        ) : (
          isExtension &&
          (mine?.stopped && mine.rest.length ? (
            <button type="button" className="btn" onClick={() => void startTranscriptRun(m.id, { only: mine.rest })}>
              Carry on
            </button>
          ) : (
            waiting > 0 && (
              <button type="button" className="btn" disabled={!!run?.running} title={run?.running ? 'Another module is being fetched' : undefined} onClick={start}>
                Fetch all transcripts
              </button>
            )
          ))
        )}
      </div>
      <div role="status">
        {mine?.running && (
          <>
            <p className="num mt-1 text-xs text-ink-3">
              {mine.total ? `Fetching ${Math.min(mine.tried + 1, mine.total)} of ${mine.total}` : 'Starting…'} · closing Catch-up stops it
            </p>
            <ProgressBar value={mine.total ? mine.tried / mine.total : 0} height={3} className="mt-2" />
          </>
        )}
        {mine && !mine.running && (
          <p className="num mt-1 text-xs text-ink-3">
            {mine.stopped ? WHY[mine.stopped] : 'Finished.'} {summary(mine)}.
          </p>
        )}
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Switch on saving transcripts?">
        <p className="text-sm leading-6 text-ink-2">
          They are kept on this device, never uploaded or backed up. Check that your university allows you to keep a personal copy.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn" onClick={() => setConfirm(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setConfirm(false);
              setSaveTranscripts(true);
              void startTranscriptRun(m.id);
            }}
          >
            Switch on and fetch {waiting}
          </button>
        </div>
      </Modal>
    </section>
  );
}
