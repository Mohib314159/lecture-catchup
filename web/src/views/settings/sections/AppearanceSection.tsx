/**
 * Settings > Appearance: the look and the colour palette (saved in prefs.appearance, so they follow you between
 * the website and the extension) and, on the original look with Night, the night-sky backdrop (this device only).
 */
import { useState } from 'react';
import { Check } from 'lucide-react';
import { prefsOf } from '@core';
import { mutate, useAppState } from '../../../state/store';
import { onArrows } from '../../../components/ui/arrows';
import { Segmented } from '../../../components/ui';
import { paletteOf, setBackdrop, setPaletteLocal, storedBackdrop, LIGHT_LOOKS, useLook, type Backdrop, type Palette } from '../../../components/shell/appearance';
import { LookPicker } from '../../../components/shell/LookPicker';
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

/** What each palette becomes in the newer looks (topnav.css): one purple for everything, no teal. */
const NEW_LOOK: Record<Palette, Partial<(typeof OPTIONS)[number]>> = {
  night: { blurb: 'Near-black and purple.', bg: '#141517', surface: '#1B1C1F', line: '#2D2F33', ink: '#F2F2F0', muted: '#A2A4A8', accent: '#BB91FF', dots: ['#8B9CF7', '#FF754A', '#E5B25D'] },
  stone: { blurb: 'Warm graphite and purple.', accent: '#BB91FF', dots: ['#97A6F2', '#F37952', '#E2B467'] },
  paper: { blurb: 'Off-white and ink, with purple.', accent: '#6B3FC9', dots: ['#4A5FD0', '#BF4213', '#9A6410'] },
};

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
      tabIndex={selected ? 0 : -1}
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
      <LookPicker />
      {LIGHT_LOOKS.includes(look) ? (
        <p className="mt-4 text-sm text-ink-3">This look is light, so the app uses Paper. Your colour choice comes back with another look.</p>
      ) : (
      <div role="radiogroup" aria-label="Palette" onKeyDown={onArrows} className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (look === 'classic' ? o : { ...o, ...NEW_LOOK[o.id] })).map((o) => (
          <Swatch key={o.id} o={o} selected={palette === o.id} onPick={() => choose(o.id)} />
        ))}
      </div>
      )}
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
