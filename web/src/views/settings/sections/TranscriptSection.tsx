/** Settings, Transcripts: the opt-in switch, and downloading or deleting what is saved on this device. */
import { useState } from 'react';
import { transcriptKeyOf } from '@core';
import { isExtension, useAppState } from '../../../state/store';
import { deleteAllTranscripts, deleteTranscripts, setSaveTranscripts, useSaveTranscripts, useTranscripts, useTranscriptTimes } from '../../../state/transcripts';
import { Modal, ModuleDot } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import { downloadTranscripts } from '../../transcript/moduleZip';
import { Row, Section } from '../parts';

export default function TranscriptSection() {
  const on = useSaveTranscripts();
  const records = useTranscripts();
  const modules = useAppState((s) => s.modules);
  const lectures = useAppState((s) => s.lectures);
  const times = useTranscriptTimes();
  const [confirm, setConfirm] = useState(false);

  const saved = [...records.values()].filter((r) => r.status === 'ok');
  const groups = modules
    .map((m) => {
      const keys = lectures.filter((l) => l.moduleId === m.id).map(transcriptKeyOf);
      // "No transcript" answers are deleted along with the rest, but not counted.
      const ids = keys.filter((k): k is string => !!k && records.has(k));
      return { module: m, ids, count: ids.filter((k) => records.get(k)!.status === 'ok').length };
    })
    .filter((g) => g.count > 0);
  const other = saved.length - groups.reduce((n, g) => n + g.count, 0);
  const remove = (p: Promise<void>) => void p.catch(() => toast('Could not delete the saved transcripts'));

  return (
    <Section title="Transcripts" hint="Search what your lecturers said and jump to the moment. Kept on this device, never uploaded or backed up.">
      <Row
        label="Save lecture transcripts on this device"
        help={
          isExtension
            ? 'Saved when you open a lecture that has one. Check that your university allows you to keep a personal copy.'
            : 'Needs the Catch-up extension, which reads them from your signed-in Echo360.'
        }
      >
        <input
          type="checkbox"
          role="switch"
          aria-label="Save lecture transcripts on this device"
          checked={on}
          onChange={(e) => setSaveTranscripts(e.target.checked)}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      {groups.map((g) => (
        <div key={g.module.id} className="flex items-center gap-2.5 text-sm">
          <ModuleDot color={g.module.color} />
          <span className="min-w-0 flex-1 truncate text-ink">{g.module.name}</span>
          <span className="num shrink-0 text-ink-3">
            {g.count} {g.count === 1 ? 'lecture' : 'lectures'}
          </span>
          <button type="button" className="btn-ghost" aria-label={`Download transcripts for ${g.module.name}`} onClick={() => downloadTranscripts(g.module, lectures, records, 'txt', times)}>
            Download
          </button>
          <button type="button" className="btn-ghost" aria-label={`Delete transcripts for ${g.module.name}`} onClick={() => remove(deleteTranscripts(g.ids))}>
            Delete
          </button>
        </div>
      ))}
      {other > 0 && <p className="text-xs text-ink-3">{other} saved for lectures no longer in your list.</p>}
      {records.size > 0 && (
        <button type="button" className="btn text-bad" onClick={() => setConfirm(true)}>
          Delete all transcripts
        </button>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Delete all transcripts?">
        <p className="text-sm text-ink-2">
          Removes every saved transcript from this device. {on ? 'They can be fetched again when you open a lecture.' : ''}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn" onClick={() => setConfirm(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn text-bad"
            onClick={() => {
              setConfirm(false);
              remove(deleteAllTranscripts());
            }}
          >
            Delete all
          </button>
        </div>
      </Modal>
    </Section>
  );
}
