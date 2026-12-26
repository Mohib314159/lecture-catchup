/** Choosing how Catch-up looks: a small drawing of each look with one line about it. Used by Settings and the welcome. */
import { Check } from 'lucide-react';
import { prefsOf } from '@core';
import { mutate } from '../../state/store';
import { onArrows } from '../ui/arrows';
import { setLookLocal, useLook, type Look } from './appearance';

const CARDS: { id: Look; name: string; blurb: string }[] = [
  { id: 'band', name: 'Band', blurb: 'One thing to do next, big and purple.' },
  { id: 'pad', name: 'Tear-off pad', blurb: 'Finish a task, rip off the page.' },
  { id: 'proof', name: 'LaTeX', blurb: 'Set out like a printed paper, in black on white.' },
  { id: 'classic', name: 'Original', blurb: 'Quiet and simple, with the menu down the side.' },
];

export function chooseLook(l: Look) {
  setLookLocal(l);
  mutate((s) => {
    const prefs = prefsOf(s);
    if (prefs.appearance?.look === l) return s;
    return { ...s, prefs: { ...prefs, appearance: { ...prefs.appearance, look: l } } };
  });
}

/** A tiny Today in each look, drawn with the colours in use. */
function LookPreview({ id }: { id: Look }) {
  const bar = (w: string, h: number, c: string) => <span style={{ display: 'block', width: w, height: h, background: c }} />;
  const ink = 'rgb(var(--c-ink))';
  const dim = 'rgb(var(--c-ink-3) / 0.55)';
  if (id === 'classic') {
    return (
      <span className="flex h-full">
        <span className="h-full w-[24%] border-r border-line bg-surface" />
        <span className="flex flex-1 flex-col gap-1.5 p-3">
          {bar('46%', 9, ink)}
          <span className="my-1 block h-3.5 w-14 rounded-sm bg-accent" />
          {bar('100%', 4, dim)}
          {bar('100%', 4, dim)}
          {bar('100%', 4, dim)}
        </span>
      </span>
    );
  }
  if (id === 'pad') {
    const strip = (c: string, h: number, inset: number) => <span style={{ display: 'block', height: h, margin: `1px ${inset}px 0`, background: c }} />;
    return (
      <span className="flex h-full flex-col p-2.5" style={{ background: '#f5f3ee' }}>
        <span style={{ display: 'block', height: 9, background: '#1c1a17' }} />
        <span className="relative flex flex-1 flex-col justify-end gap-1.5 p-2" style={{ background: '#ffb52e' }}>
          {bar('66%', 12, '#1c1a17')}
          {bar('24%', 9, '#1c1a17')}
          <span className="absolute bottom-0 right-0" style={{ width: 20, height: 20, background: 'linear-gradient(135deg, #fff 50%, #6a94f7 50%)' }} />
        </span>
        {strip('#6a94f7', 8, 4)}
        {strip('#ff7f6b', 6, 8)}
        {strip('#bb91ff', 11, 12)}
      </span>
    );
  }
  if (id === 'proof') {
    const serif = "'CMU Serif', 'Latin Modern Roman', Cambria, Georgia, serif";
    const line = (n: string, w: number) => (
      <span className="flex items-end gap-1" style={{ fontSize: 8, lineHeight: '10px' }}>
        {n}
        <span style={{ width: w, height: 3, marginBottom: 2, background: '#777' }} />
        <span style={{ flex: 1, borderBottom: '1.5px dotted #111' }} />
        <span style={{ width: 6, height: 6, border: '1px solid #111', marginBottom: 1 }} />
      </span>
    );
    return (
      <span className="flex h-full flex-col gap-[3px] px-[16%] py-2" style={{ background: '#fff', color: '#111', fontFamily: serif }}>
        <span className="text-center" style={{ fontSize: 14, lineHeight: '15px' }}>Today</span>
        <span className="mx-auto block h-[2px] w-[70%]" style={{ background: '#999' }} />
        <span style={{ fontSize: 10, lineHeight: '12px', fontWeight: 700 }}>1&ensp;Carry on</span>
        <span className="flex items-center justify-between">
          <span style={{ width: '46%', height: 11, background: '#111' }} />
          <span style={{ width: 9, height: 9, border: '1.5px solid #111' }} />
        </span>
        <span style={{ fontSize: 10, lineHeight: '12px', fontWeight: 700 }}>2&ensp;Lectures</span>
        {line('2.1', 40)}
        {line('2.2', 28)}
      </span>
    );
  }
  return (
    <span className="flex h-full flex-col">
      <span className="flex gap-1.5 px-3 py-2">{[14, 10, 12, 10, 12].map((w, i) => <span key={i} className="block h-[3px]" style={{ width: w, background: i ? dim : ink }} />)}</span>
      <span className="flex h-[42px] flex-col justify-center gap-1.5 px-3" style={{ background: '#bb91ff' }}>
        {bar('52%', 11, '#120c1c')}
        {bar('18%', 7, '#120c1c')}
      </span>
      <span className="flex flex-1 items-center gap-4 px-3">
        <span className="flex flex-1 flex-col gap-1.5">
          {bar('100%', 4, dim)}
          {bar('100%', 4, dim)}
        </span>
        {bar('24%', 11, ink)}
      </span>
    </span>
  );
}

export function LookPicker({ large }: { large?: boolean }) {
  const look = useLook();
  return (
    <div role="radiogroup" aria-label="Look" onKeyDown={onArrows} className={`grid ${large ? '-mx-2 grid-cols-2 gap-3 lg:grid-cols-4' : 'grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4'}`}>
      {CARDS.map((l) => {
        const on = look === l.id;
        return (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => chooseLook(l.id)}
            className={`flex min-w-0 flex-col gap-3 rounded-lg p-2 text-left transition-colors duration-150 ${on ? 'bg-raised' : 'hover:bg-raised/60'}`}
          >
            <span
              aria-hidden
              className={`block w-full overflow-hidden rounded-md bg-canvas ${large ? 'h-[132px]' : 'h-[104px]'}`}
              style={{ boxShadow: on ? '0 0 0 2px rgb(var(--c-accent))' : '0 0 0 1px rgb(var(--c-line))' }}
            >
              <LookPreview id={l.id} />
            </span>
            <span className="px-1 pb-1">
              <span className={`flex items-center gap-2 text-ink ${large ? 'text-base font-semibold' : 'text-sm font-medium'}`}>
                {l.name}
                {on && <Check size={large ? 17 : 14} strokeWidth={2.5} className="ml-auto text-accent" aria-hidden />}
              </span>
              <span className={`mt-0.5 block text-ink-3 ${large ? 'text-sm' : 'text-xs'}`}>{l.blurb}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
