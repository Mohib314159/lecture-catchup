import { useMemo, useState } from 'react';
import { isHistoryPending, MSG_ECHO_REFRESH, pendingHistory, STORE_EDITION, type Module } from '@core';
import { isExtension, useAppState, useExtensionData } from '../../state/store';
import { confirmEchoHistoryAll } from '../../state/completion';
import { sendToWorkerDetailed } from '../../state/workspace';
import { useSyncStatus } from '../../components/status/useSyncStatus';
import { toast } from '../../lib/toast';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ago = (iso?: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : Math.round(m / 1440) === 1 ? 'yesterday' : `${Math.round(m / 1440)} days ago`;
};

/** The store copy reads a class only when its page is open, so the line says when that was and how to do it again. */
export function storeLine(s: { read: number; viewed: number; unviewed: number; unknown: number }, when: string): string {
  const ticks = s.unknown > 0 && s.viewed + s.unviewed === 0 ? ' Echo360 did not say which lectures you have watched, so tick those yourself.' : '';
  return `${s.read > 0 ? `Lectures read from Echo360 ${when}.` : 'Nothing read from Echo360 yet.'} For new ones, open the class there.${ticks}`;
}

/**
 * Echo360 history: the suggestions (one click across modules) and, always, what the last read found,
 * so "no suggestions" is never silent: modules read, viewed / not viewed / unreadable markers,
 * suggestions held back because the lecture already has real progress, viewed recordings with no
 * matching lecture, and the sync state. "Sync Echo360 now" forces a re-read of every class list.
 */
export default function EchoHistorySummary({ modules, onOpen }: { modules: Module[]; onOpen: (id: string) => void }) {
  const lectures = useAppState((s) => s.lectures);
  const ext = useExtensionData();
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string>();

  const rows = useMemo(
    () => modules.map((m) => ({ m, p: pendingHistory(lectures, m.id) })).filter((x) => x.p.likelyDone.length + x.p.uncertain.length > 0),
    [modules, lectures],
  );
  const stats = useMemo(() => {
    const sections = ext?.echoSections ?? {};
    let linked = 0, read = 0, viewed = 0, unviewed = 0, unknown = 0, unmatched = 0, byIcon = 0, byLabel = 0, last: string | undefined;
    let evidence: string | undefined;
    for (const m of modules) {
      const s = m.echoSectionId ? sections[m.echoSectionId] : undefined;
      if (!m.echoSectionId) continue;
      linked++;
      if (!s) continue;
      if (!last || s.scrapedAt > last) last = s.scrapedAt;
      if (!s.markers) continue;
      read++;
      viewed += s.markers.viewed;
      unviewed += s.markers.unviewed;
      unknown += s.markers.unknown;
      byIcon += (s.markers.byIconClass ?? 0) + (s.markers.byColour ?? 0);
      byLabel += s.markers.byLabel ?? 0;
      evidence ??= s.markers.labelEvidence;
      const mine = new Set(lectures.filter((l) => l.moduleId === m.id && l.echoLessonId).map((l) => l.echoLessonId));
      unmatched += s.lessons.filter((x) => x.viewed === true && !mine.has(x.lessonId)).length;
    }
    const ids = new Set(modules.map((m) => m.id));
    const suppressed = lectures.filter((l) => ids.has(l.moduleId) && l.history && !l.history.confirmed && !isHistoryPending(l)).length;
    return { linked, read, viewed, unviewed, unknown, unmatched, suppressed, last, byIcon, byLabel, evidence };
  }, [ext, modules, lectures]);

  if (!isExtension || stats.linked === 0) return null;
  const likely = rows.reduce((n, x) => n + x.p.likelyDone.length, 0);
  const unsure = rows.reduce((n, x) => n + x.p.uncertain.length, 0);
  const echo = status.echo;

  const markAll = () => {
    const { count, undo } = confirmEchoHistoryAll(rows.map((x) => x.m.id));
    if (count > 0) toast(`Marked ${plural(count, 'lecture')} as watched`, { label: 'Undo', run: undo }, 12000);
  };
  const sync = async () => {
    setBusy(true);
    setReply(undefined);
    try {
      type R = { ok?: boolean; skipped?: boolean; queued?: boolean; reason?: string; total?: number };
      const { res, error } = await sendToWorkerDetailed<R>({ type: MSG_ECHO_REFRESH, force: true });
      setReply(error ? `Sync did not start: ${error}`
        : res?.ok === false ? `Sync did not start: ${res.reason ?? 'refused'}`
        : res?.skipped ? (res.reason === 'nothing-to-do' ? 'Nothing to read: no Echo360 pages found for your modules' : `Skipped: ${res.reason ?? 'unknown'}`)
        : res?.queued ? `Added to the running sync (${plural(res.total ?? 0, 'page')} in total)`
        : `Sync started: ${plural(res?.total ?? 0, 'page')} to read`);
    } finally { setBusy(false); }
  };

  const state = echo?.state === 'syncing' || busy
    ? `Reading Echo360${echo?.progress ? ` ${echo.progress.done} of ${echo.progress.total}` : ''}…`
    : echo?.state === 'signed-out' ? 'Echo360 needs you to sign in'
    : echo?.unreachable ? "Can't reach Echo360 from this laptop. It's the connection, not your sign-in. Trying again by itself"
    : echo?.state === 'error' ? "Echo360 didn't sync last time"
    : stats.read === 0 ? 'Not read with this version yet'
    : `Read ${stats.read} of ${plural(stats.linked, 'module')} ${ago(stats.last)}`;
  const parts = stats.read > 0 ? [
    `${stats.viewed} viewed`, `${stats.unviewed} not viewed`,
    ...(stats.unknown ? [`${stats.unknown} unreadable`] : []),
    ...(stats.suppressed ? [`${stats.suppressed} already tracked`] : []),
    ...(stats.unmatched ? [`${stats.unmatched} viewed with no matching lecture`] : []),
    `${stats.byIcon} read from icons`,
    ...(stats.byLabel ? [`${stats.byLabel} from labels${stats.evidence ? ` (${stats.evidence})` : ''}`] : []),
  ] : [];

  return (
    <div className="card mb-4 px-4 py-3 text-sm">
      {rows.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="min-w-0 flex-1 text-ink-2">Echo360 shows {plural(likely + unsure, 'earlier lecture')} as viewed in {plural(rows.length, 'module')}</span>
          {rows.length > 1 && (
            <span className="flex flex-wrap gap-x-3 text-ink-3">
              {rows.map(({ m }) => (
                <button key={m.id} type="button" className="underline-offset-2 hover:text-ink hover:underline" onClick={() => onOpen(m.id)}>{m.code ?? m.name}</button>
              ))}
            </span>
          )}
          {likely > 0 && <button type="button" className="btn-primary" onClick={markAll}>Mark {plural(likely, 'lecture')} as watched</button>}
        </div>
      )}
      {STORE_EDITION ? (
        <p className="text-xs text-ink-3">{storeLine(stats, ago(stats.last))}</p>
      ) : (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
        <span>Echo360 history · {state}</span>
        {parts.length > 0 && <span>{parts.join(' · ')}</span>}
        {rows.length === 0 && stats.read > 0 && <span>· no suggestions</span>}
        {reply && <span className="text-ink-2">· {reply}</span>}
        <button type="button" className="ml-auto text-ink-2 underline-offset-2 hover:text-ink hover:underline disabled:opacity-50" disabled={busy || echo?.state === 'syncing'} onClick={() => void sync()}>
          Sync Echo360 now
        </button>
      </div>
      )}
    </div>
  );
}
