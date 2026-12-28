/** The definitions, theorems, proofs and examples the lecturer's words point to, and your own marks, next to the transcript. */
import type { Landmark, LandmarkKind } from '@core/landmarks';
import { stampOf } from '@core';

type Kind = LandmarkKind | 'bookmark' | 'confusing';
export const KIND: Record<Kind, string> = { definition: 'Definition', theorem: 'Theorem', proof: 'Proof', example: 'Example', bookmark: 'Your bookmark', confusing: 'You were confused' };
/** Under the time in the text, where there is less room. */
export const SHORT: Record<Kind, string> = { ...KIND, bookmark: 'Bookmark', confusing: 'Confused' };
const TONE: Partial<Record<Kind, string>> = { bookmark: 'text-accent', confusing: 'text-warn' };

export interface Placed extends Omit<Landmark, 'kind'> {
  kind: Kind;
  /** The paragraph of the transcript it is said in. */
  paragraph: number;
}

export default function Landmarks({ marks, onGo, onPlay }: { marks: Placed[]; onGo: (m: Placed) => void; onPlay?: (sec: number) => void }) {
  const heard = marks.some((m) => !TONE[m.kind]);
  return (
    <nav aria-label="In this lecture" className="order-first mt-4 max-h-64 overflow-y-auto pb-2 xl:sticky xl:top-36 xl:order-none xl:max-h-[calc(100dvh-10rem)]">
      <h2 className="text-sm font-semibold text-ink">In this lecture</h2>
      {heard && <p className="mt-0.5 text-xs text-ink-3">Found from the lecturer's words, so some can be missing.</p>}
      <ol className="mt-2">
        {marks.map((m) => (
          <li key={m.sec + m.kind} className="border-t border-line pb-2">
            <div className="flex items-baseline justify-between gap-3 pt-2">
              <span className={`text-sm font-medium ${TONE[m.kind] ?? 'text-ink'}`}>{KIND[m.kind]}</span>
              <button type="button" disabled={!onPlay} className="num rounded px-1 text-xs text-ink-3 enabled:hover:text-accent" title={onPlay ? 'Play the lecture from here' : undefined} aria-label={`Play from ${stampOf(m.sec)}`} onClick={() => onPlay?.(m.sec)}>
                {stampOf(m.sec)}
              </button>
            </div>
            <button type="button" className="line-clamp-2 w-full text-left text-sm leading-5 text-ink-2 hover:text-ink" title={m.text} onClick={() => onGo(m)}>
              {m.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
