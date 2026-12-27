/** Pieces shared by Settings > Data and its import window. */
import { useState } from 'react';
import { MigrationError } from '@core';
import { COLLECTION_LABEL, type StateDiff } from '@core/backup';
import { withBackup } from '../../../state/backup';

export const fmtBytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
export const errText = (e: unknown) =>
  e instanceof MigrationError ? e.message : e instanceof SyntaxError ? 'This file is damaged or was cut off, so it cannot be read. Nothing has changed.' : (e as Error)?.message || 'Something went wrong reading that file.';

export function DiffTable({ diff, mode }: { diff: StateDiff; mode: 'merge' | 'replace' }) {
  const rows = diff.collections.filter((c) => c.added || c.changed || c.removed || c.same);
  return (
    <div className="rounded-md border border-line overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left label bg-raised">
            <th className="px-3 py-1.5 font-semibold">Collection</th>
            <th className="px-2 py-1.5 text-right font-semibold">New</th>
            <th className="px-2 py-1.5 text-right font-semibold">Changed</th>
            <th className="px-2 py-1.5 text-right font-semibold">{mode === 'merge' ? 'Only here (kept)' : 'Only here (removed)'}</th>
            <th className="px-3 py-1.5 text-right font-semibold">Same</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.collection} className="border-t border-line">
              <td className="px-3 py-1.5 text-ink">{COLLECTION_LABEL[c.collection]}</td>
              <td className={`px-2 py-1.5 text-right num ${c.added ? 'text-good' : 'text-ink-3'}`}>{c.added}</td>
              <td className={`px-2 py-1.5 text-right num ${c.changed ? 'text-warn' : 'text-ink-3'}`}>{c.changed}</td>
              <td className={`px-2 py-1.5 text-right num ${c.removed ? (mode === 'replace' ? 'text-bad' : 'text-ink-2') : 'text-ink-3'}`}>{c.removed}</td>
              <td className="px-3 py-1.5 text-right num text-ink-3">{c.same}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {diff.settingsDiffer && <p className="px-3 py-1.5 border-t border-line text-xs text-ink-3">{mode === 'merge' ? 'Your plan settings, availability and preferences are kept.' : 'Plan settings, availability and preferences come from the file.'}</p>}
      {diff.other.length > 0 && <p className="px-3 py-1.5 border-t border-line text-xs text-ink-3">{mode === 'merge' ? 'Also combined' : 'Also from the file'}: {diff.other.join(', ')}.</p>}
    </div>
  );
}

/**
 * Runs something that replaces or removes data, once a backup of it is stored. With no room for that backup
 * nothing happens the first time; asking again goes on without one.
 */
export function useWithBackup() {
  const [noRoom, setNoRoom] = useState(false);
  const run = async (reason: string, fn: () => void): Promise<boolean> => {
    if (!noRoom) return withBackup(reason, fn, () => setNoRoom(true));
    fn();
    return true;
  };
  const warning = noRoom ? (
    <p className="text-sm text-warn mt-3">There is no room to save a backup of your data as it is now, so nothing has changed. Export a backup file first, or go on without one.</p>
  ) : null;
  return { run, warning, label: (usual: string) => (noRoom ? 'Go on without a backup' : usual), reset: () => setNoRoom(false) };
}
