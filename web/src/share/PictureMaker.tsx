/**
 * Makes a picture on this computer: a preview, a size, a few switches that all start off, Save and Copy.
 * The preview is the finished PNG itself. Nothing is uploaded, posted or remembered.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { SizeId } from './draw';
import { renderPicture, type PictureKind, type Pictures } from './render';
import type { Details, Look } from './types';
import './picture.css';

/** What there is to switch on, besides the student's name and university, which are typed in. */
export interface Extras {
  modules?: { name: string; code?: string; left: number }[];
  deadlines?: string[];
}

type FactsOf<K extends PictureKind> = Omit<Pictures[K], 'details'>;

interface Props<K extends PictureKind> {
  kind: K;
  look: Look;
  facts: FactsOf<K>;
  /** The picture in words, for anyone who cannot see it. */
  alt: string;
  /** Without '.png'. */
  fileName: string;
  extras?: Extras;
}

const SIZE_NAMES: { id: SizeId; label: string; title: string }[] = [
  { id: 'chat', label: 'For a chat', title: '1080 by 1350' },
  { id: 'story', label: 'For a story', title: '1080 by 1920' },
];

type SwitchId = 'modules' | 'codes' | 'deadlines' | 'name' | 'university';

/** The details that are switched on and have something to say. */
export function detailsFrom(on: Partial<Record<SwitchId, boolean>>, typed: { name: string; university: string }, extras: Extras = {}): Details {
  const out: Details = {};
  if (on.name && typed.name.trim()) out.name = typed.name.trim();
  if (on.university && typed.university.trim()) out.university = typed.university.trim();
  if ((on.modules || on.codes) && extras.modules?.length) {
    const label = (m: { name: string; code?: string }) => [on.codes && m.code, on.modules && m.name].filter(Boolean).join(' ');
    const shown = extras.modules.map((m) => ({ label: label(m), left: m.left })).filter((m) => m.label);
    if (shown.length) out.modules = shown;
  }
  if (on.deadlines && extras.deadlines?.length) out.deadlines = extras.deadlines;
  return out;
}

/** The PNG of what is chosen now, and a link to show it. The old one stays up until the new one is ready. */
export function usePicture<K extends PictureKind>(kind: K, look: Look, size: SizeId, facts: Pictures[K]) {
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify([kind, look, size, facts]);
  useEffect(() => {
    let live = true;
    renderPicture(kind, look, size, facts).then(
      (blob) => live && (setFailed(false), setPicture({ blob, url: URL.createObjectURL(blob) })),
      () => live && setFailed(true),
    );
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture.url)), [picture]);
  return { picture, failed };
}

export function PictureMaker<K extends PictureKind>({ kind, look, facts, alt, fileName, extras = {} }: Props<K>) {
  const [size, setSize] = useState<SizeId>('chat');
  const [on, setOn] = useState<Partial<Record<SwitchId, boolean>>>({});
  const [typed, setTyped] = useState({ name: '', university: '' });
  const [said, setSaid] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const id = useId();
  const details = useMemo(() => detailsFrom(on, typed, extras), [on, typed, extras]);
  const { picture, failed } = usePicture(kind, look, size, { ...facts, details } as Pictures[K]);

  const say = (text: string) => {
    setSaid(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(''), 5000);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const save = () => {
    if (!picture) return;
    const a = document.createElement('a');
    a.href = picture.url;
    a.download = `${fileName}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    say('Saved to your downloads.');
  };
  const copy = async () => {
    if (!picture) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture.blob })]);
      say('Copied. Paste it wherever you like.');
    } catch {
      say('This browser won\u2019t copy pictures. Save it instead.');
    }
  };

  const flip = (k: SwitchId, v: boolean) => setOn((o) => ({ ...o, [k]: v }));
  const has = (extras.modules ?? []).length > 0;
  const switches: { id: SwitchId; label: string }[] = [
    ...(has ? [{ id: 'modules' as const, label: 'Module names' }] : []),
    ...(has && extras.modules!.some((m) => m.code) ? [{ id: 'codes' as const, label: 'Module codes' }] : []),
    ...(extras.deadlines?.length ? [{ id: 'deadlines' as const, label: 'Next due dates' }] : []),
    { id: 'name', label: 'My name' },
    { id: 'university', label: 'My university' },
  ];

  return (
    <div className="pm">
      <div className="pm-frame" data-size={size}>
        {picture && <img src={picture.url} alt={alt} />}
        {failed && !picture && <p>The picture couldn&rsquo;t be drawn in this browser.</p>}
      </div>
      <div className="pm-side">
        <div className="pm-sizes" role="radiogroup" aria-label="Size">
          {SIZE_NAMES.map((s) => (
            <label key={s.id} title={s.title}>
              <input type="radio" name={`${id}-size`} checked={size === s.id} onChange={() => setSize(s.id)} />
              {s.label}
            </label>
          ))}
        </div>
        <fieldset className="pm-switches">
          <legend>Also on the picture</legend>
          {switches.map((s) => (
            <div key={s.id}>
              <label>
                <input type="checkbox" checked={!!on[s.id]} onChange={(e) => flip(s.id, e.target.checked)} />
                {s.label}
              </label>
              {(s.id === 'name' || s.id === 'university') && on[s.id] && (
                <input
                  type="text"
                  autoFocus
                  maxLength={40}
                  aria-label={s.label}
                  value={typed[s.id]}
                  onChange={(e) => setTyped((t) => ({ ...t, [s.id as 'name']: e.target.value }))}
                />
              )}
            </div>
          ))}
        </fieldset>
        <div className="pm-acts">
          <button type="button" className="pm-go" onClick={save} disabled={!picture}>
            Save picture
          </button>
          <button type="button" className="pm-link" onClick={() => void copy()} disabled={!picture}>
            Copy picture
          </button>
        </div>
        <p className="pm-said" role="status">
          {said || 'Drawn on this computer. It goes nowhere unless you send it.'}
        </p>
      </div>
    </div>
  );
}
