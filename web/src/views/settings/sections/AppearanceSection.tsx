/**
 * Settings > Appearance: the look and the colour palette (saved in prefs.appearance, so they follow you between
 * the website and the extension) and, on the original look with Night, the night-sky backdrop (this device only).
 */
import { useState } from 'react';
import { Check } from 'lucide-react';
import { prefsOf } from '@core';
import { mutate, useAppState } from '../../../state/store';
import { Segmented } from '../../../components/ui';
import { paletteOf, setBackdrop, setLookLocal, setPaletteLocal, storedBackdrop, useLook, type Backdrop, type Look, type Palette } from '../../../components/shell/appearance';
import { Row, Section } from '../parts';

/** Swatch colours are literal on purpose: each card previews its own palette whatever is active. */
const OPTIONS: { id: Palette; name: string; blurb: string; bg: string; surface: string; line: string; ink: string; muted: string; accent: string; dots: string[] }[] = [
  {
    id: 'night',
    name: 'Night',
    blurb: 'Deep blue-black with a violet accent.',
    bg: '#0B0D14', surface: '#12151F', line: '#262B39', ink: '#ECEEF5', muted: '#8C94A9', accent: '#9488F5',
    dots: ['#8B9CF7', '#5FC4B4', '#E5B25D'],
  },
  {
    id: 'stone',
    name: 'Stone',
    blurb: 'Warm graphite with a soft teal accent.',
    bg: '#161513', surface: '#1D1C1A', line: '#302E2A', ink: '#EEEBE5', muted: '#999389', accent: '#72C1B2',
    dots: ['#97A6F2', '#6CC3B5', '#E2B467'],
  },
  {
    id: 'paper',
    name: 'Paper',
    blurb: 'Off-white and ink, with a blue accent.',
    bg: '#F5F3EE', surface: '#FBFAF7', line: '#E3DFD6', ink: '#1C1A17', muted: '#69645B', accent: '#2F5DBF',
    dots: ['#4A5FD0', '#17806F', '#9A6410'],
  },
];

/** What each palette becomes in the newer looks (topnav.css): no teal, off-white instead of an accent colour. */
const NEW_LOOK: Record<Palette, Partial<(typeof OPTIONS)[number]>> = {
  night: { blurb: 'Near-black and off-white.', bg: '#141517', surface: '#1B1C1F', line: '#2D2F33', ink: '#F2F2F0', muted: '#A2A4A8', accent: '#F2F2F0', dots: ['#8B9CF7', '#FF754A', '#E5B25D'] },
  stone: { blurb: 'Warm graphite and off-white.', accent: '#EEEBE5', dots: ['#97A6F2', '#F37952', '#E2B467'] },
  paper: { dots: ['#4A5FD0', '#BF4213', '#9A6410'] },
};

const LOOKS: { id: Look; name: string; blurb: string }[] = [
  { id: 'band', name: 'Band', blurb: "The next task in its module's colour. Menu along the top." },
  { id: 'classic', name: 'Original', blurb: 'One calm column. Menu down the side.' },
];

function chooseLook(l: Look) {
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
  return (
    <span className="flex h-full flex-col">
      <span className="flex gap-1.5 px-3 py-2">{[14, 10, 12, 10, 12].map((w, i) => <span key={i} className="block h-[3px]" style={{ width: w, background: i ? dim : ink }} />)}</span>
      <span className="flex h-[42px] flex-col justify-center gap-1.5 px-3" style={{ background: '#ff754a' }}>
        {bar('52%', 11, '#1c0905')}
        {bar('18%', 7, '#1c0905')}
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

function choose(p: Palette) {
  setPaletteLocal(p);
  mutate((s) => {
    const prefs = prefsOf(s);
    if (prefs.appearance?.palette === p) return s;
    return { ...s, prefs: { ...prefs, appearance: { ...prefs.appearance, palette: p } } };
  });
}

function Swatch({ o, selected, onPick }: { o: (typeof OPTIONS)[number]; selected: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onPick}
      className={`group flex min-w-0 flex-col gap-3 rounded-lg p-2 text-left transition-colors duration-150 ${selected ? 'bg-raised' : 'hover:bg-raised/60'}`}
    >
      {/* A tiny Today: sidebar, a title, a primary button and two rows. */}
      <div
        aria-hidden
        className="relative flex h-[92px] w-full overflow-hidden rounded-md"
        style={{ background: o.bg, boxShadow: selected ? `0 0 0 2px ${o.accent}` : `0 0 0 1px ${o.line}` }}
      >
        <div className="h-full w-[22%]" style={{ background: o.surface, borderRight: `1px solid ${o.line}` }} />
        <div className="flex flex-1 flex-col gap-1.5 p-2.5">
          <div className="h-1.5 w-12 rounded-full" style={{ background: o.muted, opacity: 0.7 }} />
          <div className="h-2.5 w-20 rounded-full" style={{ background: o.ink }} />
          <div className="mt-1 h-3.5 w-14 rounded" style={{ background: o.accent }} />
          <div className="mt-auto flex flex-col gap-1">
            {o.dots.slice(0, 2).map((d) => (
              <div key={d} className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: d }} />
                <span className="h-1 flex-1 rounded-full" style={{ background: o.muted, opacity: 0.45 }} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-start justify-between gap-2 px-1 pb-1">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{o.name}</div>
          <div className="mt-0.5 text-xs text-ink-3">{o.blurb}</div>
        </div>
        {selected && (
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink">
            <Check size={12} strokeWidth={2.5} />
          </span>
        )}
      </div>
    </button>
  );
}

export default function AppearanceSection() {
  const look = useLook();
  const palette = useAppState(paletteOf);
  const [backdrop, setB] = useState<Backdrop>(storedBackdrop);

  return (
    <Section title="Appearance" hint="How the whole app looks. Saved with your settings.">
      <div role="radiogroup" aria-label="Look" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {LOOKS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={look === l.id}
            onClick={() => chooseLook(l.id)}
            className={`flex min-w-0 flex-col gap-3 rounded-lg p-2 text-left transition-colors duration-150 ${look === l.id ? 'bg-raised' : 'hover:bg-raised/60'}`}
          >
            <span
              aria-hidden
              className="block h-[104px] w-full overflow-hidden rounded-md bg-canvas"
              style={{ boxShadow: look === l.id ? '0 0 0 2px rgb(var(--c-accent))' : '0 0 0 1px rgb(var(--c-line))' }}
            >
              <LookPreview id={l.id} />
            </span>
            <span className="px-1 pb-1">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                {l.name}
                {look === l.id && <Check size={14} strokeWidth={2.5} className="ml-auto text-accent" aria-hidden />}
              </span>
              <span className="mt-0.5 block text-xs text-ink-3">{l.blurb}</span>
            </span>
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Palette" className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (look === 'classic' ? o : { ...o, ...NEW_LOOK[o.id] })).map((o) => (
          <Swatch key={o.id} o={o} selected={palette === o.id} onPick={() => choose(o.id)} />
        ))}
      </div>
      {look === 'classic' && palette === 'night' && (
        <Row label="Night sky backdrop" help="A starry backdrop behind translucent panels. On this device only.">
          <Segmented
            size="sm"
            options={[
              { value: 'sky', label: 'Sky' },
              { value: 'plain', label: 'Plain' },
            ]}
            value={backdrop}
            onChange={(v) => {
              const b = v as Backdrop;
              setB(b);
              setBackdrop(b);
            }}
          />
        </Row>
      )}
    </Section>
  );
}
