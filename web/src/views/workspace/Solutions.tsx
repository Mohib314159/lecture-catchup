import { useMemo, useState } from 'react';
import { BookOpenCheck, Search } from 'lucide-react';
import type { LibraryResource, ProblemSheet } from '@core';
import type { SolutionMatch } from '@core/library';
import { useLibrary } from '../../state/library';
import { chooseSolution } from '../../state/questions';

interface Props {
  sheet: ProblemSheet;
  match: SolutionMatch;
  /**
   * 'offer': the work has been attempted, so revealing is suggested (calm but visible).
   * 'quiet': still working; only a small "show anyway" link.
   */
  mode: 'offer' | 'quiet';
  /** Open these solutions in the PDF pane (records the reveal). */
  onReveal: (resourceId: string) => void;
}

/**
 * Solutions stay hidden while working. After an attempt they are offered; a guess is labelled as a
 * guess, and a "Not these" picker remembers the user's correction.
 */
export function SolutionsOffer({ sheet, match, mode, onReveal }: Props) {
  const [picking, setPicking] = useState(false);
  const item = match.item;
  const pick = (id: string) => {
    chooseSolution(sheet.id, id);
    setPicking(false);
    onReveal(id);
  };

  if (picking) return <SolutionPicker sheet={sheet} match={match} onPick={pick} onCancel={() => setPicking(false)} />;

  if (!item) {
    if (mode === 'quiet') return null;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
        <span>No solutions released for this sheet yet.</span>
        <button type="button" className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => setPicking(true)}>
          Link solutions
        </button>
      </div>
    );
  }

  const guess = match.confidence !== 'high';
  const warning = 'The page may show answers to other questions too.';
  if (mode === 'quiet') {
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <button type="button" className="min-h-9 text-sm text-ink-3 underline-offset-2 hover:text-ink-2 hover:underline" onClick={() => onReveal(item.id)}>
          Show solutions anyway
        </button>
        <span className="text-xs text-ink-3">{warning}</span>
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-canvas/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <BookOpenCheck size={18} strokeWidth={1.75} className="shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1 text-sm">
          {guess ? (
            <>
              <span className="text-ink-3">Possibly the solutions: </span>
              <span className="text-ink">{item.title}</span>
            </>
          ) : (
            <span className="text-ink-2">Solutions are released for this sheet.</span>
          )}
        </div>
        <button type="button" className="btn h-9" onClick={() => onReveal(item.id)}>
          {guess ? 'Use these' : 'Reveal solutions'}
        </button>
        <button type="button" className="text-sm text-ink-3 hover:text-ink-2" onClick={() => setPicking(true)}>
          Not these
        </button>
      </div>
      <p className="mt-2 text-xs text-ink-3">{warning}</p>
    </div>
  );
}

function SolutionPicker({ sheet, match, onPick, onCancel }: { sheet: ProblemSheet; match: SolutionMatch; onPick: (id: string) => void; onCancel: () => void }) {
  const resources = useLibrary();
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const seen = new Set<string>();
    const out: LibraryResource[] = [];
    const add = (r: LibraryResource) => {
      if (seen.has(r.id) || r.removed || r.id === sheet.resourceId) return;
      if (s && !r.title.toLowerCase().includes(s)) return;
      seen.add(r.id);
      out.push(r);
    };
    match.candidates.forEach(add);
    resources.filter((r) => r.moduleId === sheet.moduleId && r.kind === 'solutions').forEach(add);
    resources.filter((r) => r.moduleId === sheet.moduleId && /pdf/i.test(r.mimeType ?? r.fileUrl ?? r.title)).forEach(add);
    return out.slice(0, 30);
  }, [q, resources, match.candidates, sheet.moduleId, sheet.resourceId]);

  return (
    <div className="rounded-lg border border-line bg-canvas/40 p-3">
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input autoFocus className="input h-8 w-full pl-8" placeholder="Which file has the solutions?" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button type="button" className="btn-ghost h-8" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {items.length ? (
        <ul className="max-h-56 space-y-px overflow-y-auto">
          {items.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-ink-2 hover:bg-raised hover:text-ink">
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                {r.kind === 'solutions' && <span className="shrink-0 text-xs text-ink-3">solutions</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-1 py-2 text-sm text-ink-3">No matching files from this module in the library.</p>
      )}
    </div>
  );
}
