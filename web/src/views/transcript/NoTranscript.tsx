/** A lecture with nothing saved: fetch it, or say why that cannot be done. */
import { useState } from 'react';
import type { Lecture } from '@core';
import { formatDate } from '../../lib/format';
import { isExtension } from '../../state/store';
import { canHaveTranscript, fetchTranscript, setSaveTranscripts, useSaveTranscripts } from '../../state/transcripts';

const WHY: Record<string, string> = {
  none: 'Echo360 has no transcript for this lecture.',
  'no-media': 'Echo360 only gives this one once the lecture has been opened. Open the lecture and its transcript is saved while it is there.',
  'signed-out': 'You are signed out of Echo360. Sign in, then try again.',
  error: 'The transcript could not be fetched. Open the lecture and try again.',
  off: 'Saving transcripts is turned off.',
};

export default function NoTranscript({ lecture: l, none }: { lecture: Lecture; /** When Echo360 last said it had none. */ none?: string }) {
  const on = useSaveTranscripts();
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string>();
  const possible = canHaveTranscript(l);

  async function fetch() {
    setBusy(true);
    setWhy(undefined);
    if (!on) setSaveTranscripts(true);
    const status = await fetchTranscript(l.id);
    setBusy(false);
    if (status && status !== 'ok') setWhy(WHY[status]);
  }

  return (
    <div className="card mt-5 space-y-3 px-5 py-5">
      <h2 className="text-base font-medium text-ink !font-sans">{none ? 'No transcript for this lecture' : 'No transcript saved yet'}</h2>
      <p className="max-w-[60ch] text-sm leading-6 text-ink-2" role="status">
        {why ??
          (!possible
            ? 'This lecture has no Echo360 recording link, so there is nothing to fetch.'
            : !isExtension
              ? 'Fetching needs the Catch-up extension, which reads it from your signed-in Echo360.'
              : none
                ? `Echo360 had none when asked on ${formatDate(none, 'short')}. Captions are sometimes added later.`
                : on
                  ? 'Fetch it now. It stays on this device.'
                  : 'Saving transcripts is off. Fetching switches it on, and the transcript stays on this device. Check that your university allows you to keep a personal copy.')}
      </p>
      {possible && isExtension && (
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void fetch()}>
          {busy ? 'Fetching…' : !on ? 'Switch on saving and fetch' : none ? 'Ask again' : 'Fetch transcript'}
        </button>
      )}
    </div>
  );
}
