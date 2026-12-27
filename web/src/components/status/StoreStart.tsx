/**
 * Store copy: what the empty first screens say. Nothing is read until a site is connected, and adding modules by hand
 * is just as good a way in, because most universities are not supported.
 */
import { Suspense, lazy, useState } from 'react';
import { useExtensionData } from '../../state/store';
import { useSiteAccess } from '../../state/siteAccess';
import { signIn } from './signin';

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

/** What to do on Echo360 once it is allowed. */
export const ECHO_NEXT = 'Open a class on Echo360 and press the Catch-up button on that page.';

export function StoreStart() {
  const site = useSiteAccess();
  const ext = useExtensionData();
  const found = Object.keys(ext?.echoSections ?? {}).length > 0;
  return (
    <div className="lc-find card mx-auto max-w-xl px-6 py-10 text-center">
      <h2 className="text-base font-medium text-ink">Add your modules</h2>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-3">Type them in, or connect a site and Catch-up fills them in for you.</p>
      <div className="lc-find-ways mt-6 flex flex-wrap justify-center gap-2">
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
      <p className="mt-4 min-h-[20px] text-sm text-ink-3" role="status">
        {site.moodle ? 'Reading Moodle. This can take a few minutes the first time.' : site.echo && !found ? ECHO_NEXT : ''}
      </p>
    </div>
  );
}
