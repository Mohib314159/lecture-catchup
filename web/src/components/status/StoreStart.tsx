/**
 * Store copy: what the empty first screens say. Nothing is read until a site is connected, and adding modules by hand
 * is just as good a way in, because most universities are not supported.
 */
import { Suspense, lazy, useState } from 'react';
import type { Module } from '@core';
import { navigate } from '../../router';
import { actions, useAppState, useExtensionData } from '../../state/store';
import { useLibraryStatus } from '../../state/library';
import { useSiteAccess } from '../../state/siteAccess';
import { MAX_LECTURES, typed } from '../../views/backlog/AddWork';
import { ModuleDot } from '../ui';
import { findingState } from './connection';
import { retrySources } from './retry';
import { finishSignIn, signIn, useSigningIn } from './signin';
import { useOnline } from './useOnline';
import { useSyncStatus } from './useSyncStatus';

const AddModuleModal = lazy(() => import('../../views/backlog/AddModuleModal'));

export function AddByHand({ className = 'btn-primary', onAdded = () => undefined }: { className?: string; onAdded?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        Add a module
      </button>
      {open && (
        <Suspense fallback={null}>
          <AddModuleModal open onClose={() => setOpen(false)} onAdded={onAdded} />
        </Suspense>
      )}
    </>
  );
}

/** What to do on Echo360 once it is allowed. Many universities only link to it from their own course pages. */
export const ECHO_NEXT = 'Open a class on Echo360 the way you usually do. A button on that page adds its lectures here.';
/** Said before the browser asks, because its own words are blunter than what happens. */
export const BEFORE_ASKING = 'When you press Connect, your browser asks if Catch-up may "read and change" that site. It reads your lectures and deadlines there, and adds its own buttons to the pages.';

/** Modules without a single lecture or sheet: how many lectures there are is all the plan needs to start. */
function CountLectures({ modules }: { modules: Module[] }) {
  const [rows, setRows] = useState<Record<string, { n?: string; min?: string }>>({});
  const set = (id: string, patch: { n?: string; min?: string }) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const counts = modules.map((m) => ({ id: m.id, n: typed(rows[m.id]?.n ?? '', MAX_LECTURES), min: typed(rows[m.id]?.min ?? '60', 600) || 60 }));
  const any = counts.some((c) => c.n > 0);
  return (
    <form
      className="mt-6 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        counts.forEach((c) => c.n > 0 && actions.addLectures(c.id, c.n, c.min));
      }}
    >
      <ul className="max-w-2xl divide-y divide-line border-y border-line">
        {modules.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm text-ink-2">
            <ModuleDot color={m.color} />
            <span className="min-w-[140px] flex-1 truncate font-medium text-ink">{m.name}</span>
            <span className="flex items-center gap-2">
              <input className="input num w-20" type="number" min={0} max={MAX_LECTURES} placeholder="0" value={rows[m.id]?.n ?? ''} onChange={(e) => set(m.id, { n: e.target.value })} aria-label={`Lectures to watch in ${m.name}`} />
              lectures of
              <input className="input num w-20" type="number" min={1} max={600} value={rows[m.id]?.min ?? '60'} onChange={(e) => set(m.id, { min: e.target.value })} aria-label={`Minutes each in ${m.name}`} />
              min
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={!any}>
          Make my plan
        </button>
        <button type="button" className="btn-ghost" onClick={() => navigate('backlog')}>
          Add essays or sheets instead
        </button>
      </div>
    </form>
  );
}

/** Once Moodle is connected: what it is doing, or the one thing to press. */
function MoodleNow() {
  const online = useOnline();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const lib = useLibraryStatus();
  const ext = useExtensionData();
  if (signingIn.includes('moodle')) return <span>{finishSignIn(['moodle'])}</span>;
  const now = findingState(online, { moodle: status.moodle }, lib.syncing, ext?.moodle?.courses.length ?? 0);
  return (
    <>
      <span>{now.text}</span>
      {now.kind === 'signed-out' && (
        <button type="button" className="btn-primary" onClick={() => signIn('moodle')}>
          Sign in to Moodle
        </button>
      )}
      {now.kind === 'stopped' && (
        <button type="button" className="btn" onClick={() => retrySources(['moodle'])}>
          Try again
        </button>
      )}
      {now.kind === 'choose' && (
        <button type="button" className="btn" onClick={() => navigate('settings')}>
          Choose in Settings
        </button>
      )}
    </>
  );
}

export function StoreStart() {
  const site = useSiteAccess();
  const ext = useExtensionData();
  const all = useAppState((s) => s.modules);
  const modules = all.filter((m) => !m.archived);
  const found = Object.keys(ext?.echoSections ?? {}).length > 0;
  if (modules.length > 0) {
    return (
      <div className="lc-find card mx-auto max-w-xl px-6 py-10 text-center">
        <h2 className="text-base font-medium text-ink">Now your lectures</h2>
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-3">How many do you still have to watch? A rough count is fine, and you can change it in Modules.</p>
        <CountLectures modules={modules} />
        {site.echo && <p className="mt-4 text-sm text-ink-3">{ECHO_NEXT}</p>}
      </div>
    );
  }
  return (
    <div className="lc-find card mx-auto max-w-xl px-6 py-10 text-center">
      <h2 className="text-base font-medium text-ink">Add your modules</h2>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-3">Type them in, or connect a site and Catch-up fills them in for you.</p>
      <div className="lc-find-ways mt-6 flex flex-wrap items-center justify-center gap-2">
        <AddByHand />
        <button type="button" className="btn" onClick={() => signIn('echo')}>
          {site.echo ? 'Open Echo360' : 'Connect Echo360'}
        </button>
        {!site.moodle && (
          <button type="button" className="btn" onClick={() => signIn('moodle')}>
            Connect Moodle (Warwick)
          </button>
        )}
      </div>
      <div className="lc-find-now mt-4 flex min-h-[40px] flex-wrap items-center justify-center gap-2 text-sm text-ink-3" role="status">
        {site.moodle ? <MoodleNow /> : <span className="max-w-xl">{site.echo && !found ? ECHO_NEXT : BEFORE_ASKING}</span>}
      </div>
    </div>
  );
}
