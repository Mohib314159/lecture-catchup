/**
 * What rests on a lecture. In the band look it is a dot with a face: the ring is how much is watched, and it makes
 * another face for a moment when something happens. The pad look rests a small sheet that peels as you watch, the
 * LaTeX look a box that fills up. The minutes left are on it only if the student asks for them. Built with createElementNS because some pages refuse markup
 * strings (Trusted Types).
 */
import { FONT, PAD_FONT, PROOF_FONT } from '../../lib/font';

export type Mood = 'awake' | 'waiting' | 'note' | 'wink' | 'confused' | 'nearly' | 'happy';

/** Which of the app's looks to match; every other look gets the dot. */
export type RestLook = 'dot' | 'pad' | 'proof';
export const restLook = (look: string | undefined): RestLook => (look === 'pad' || look === 'proof' ? look : 'dot');

type Shape = [tag: 'ellipse' | 'circle' | 'path' | 'g' | 'rect' | 'svg', attrs: Record<string, string | number>, children?: Shape[]];

const INK = '#120C1C';
const SKIN = '#BB91FF';
const LID = '#9468DB';
const WHITE = '#FFFFFF';
const RING = 2 * Math.PI * 41.5;
const EYES = [29, 59] as const;

const line = (d: string, w = 3): Shape => ['path', { d, fill: 'none', stroke: INK, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }];
const eye = (cx: number, cy: number, rx: number, ry: number, shine: [number, number, number]): Shape[] => [
  ['ellipse', { cx, cy, rx, ry, fill: INK }],
  ['circle', { cx: shine[0], cy: shine[1], r: shine[2], fill: WHITE }],
];
const BLUSH: Shape[] = [26, 62].map((cx) => ['ellipse', { cx, cy: 58, rx: 4.4, ry: 2.8, fill: '#FF9EC4' }]);
const BIG_EYES: Shape[] = [...eye(33, 45, 5.6, 7.8, [31.4, 42.2, 2.2]), ...eye(54, 45, 5.6, 7.8, [52.4, 42.2, 2.2])];
const SMILE = line('M39 66q5 4 10 0');

const FACES: Record<Mood | 'asleep', Shape[]> = {
  awake: [...BIG_EYES, ...[33, 54].map((cx): Shape => ['ellipse', { cx, cy: 45, rx: 7, ry: 9.4, fill: SKIN, class: 'blink' }]), line('M39 61q5 4 10 0')],
  asleep: [33, 54].map((cx): Shape => line(`M${cx - 6} 45q6 5 12 0`)).concat([line('M40 61q4 3 8 0')]),
  waiting: [...BIG_EYES, line('M39 61q5 4 10 0')],
  confused: [
    ['g', { transform: 'rotate(-9 44 48)' }, [
      ...eye(33, 46, 6.4, 8, [31.2, 43.2, 2]),
      ...eye(54, 48, 3.6, 4.8, [53, 46.4, 1.3]),
      line('M27 33q6-4 12-1'),
      line('M36 61q3-3.4 6 0t6 0 5-1'),
    ]],
  ],
  note: [
    ...eye(31, 49, 3.6, 4.8, [30.2, 50.2, 1.3]),
    ...eye(53, 49, 3.6, 4.8, [52.2, 50.2, 1.3]),
    ...[32, 55].map((cx): Shape => ['circle', { cx, cy: 47, r: 9.4, fill: 'none', stroke: INK, 'stroke-width': 2.6 }]),
    line('M41.4 46q2-1.6 4.2 0', 2.6),
    line('M41 63h6'),
  ],
  wink: [...eye(33, 46, 4.6, 6.6, [31.6, 43.8, 1.7]), line('M48 48q5-5 10 0'), line('M37 57q6 6 13-1'), ...BLUSH],
  nearly: [...BIG_EYES, ['path', { d: 'M38 57h11q-1 7-5.5 7t-5.5-7z', fill: INK }], ...BLUSH],
  happy: [
    line('M27 48q5.5-7 11 0', 3.4),
    line('M50 48q5.5-7 11 0', 3.4),
    ['path', { d: 'M35 56h18q-1 11-9 11t-9-11z', fill: INK }],
    ['path', { d: 'M39.5 64.5q4.5-3.5 9 0-1.8 2.5-4.5 2.5t-4.5-2.5z', fill: '#FF7FA8' }],
    ...BLUSH,
  ],
};

function build([tag, attrs, children = []]: Shape): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children.map(build));
  return el;
}

/** What the two eyes read: "12" is 1 and 2, "7" is 0 and 7, two hours is 2 and h. Null when there is nothing to count. */
export function eyeDigits(leftSec: number | null | undefined): [string, string] | null {
  if (leftSec === null || leftSec === undefined || !Number.isFinite(leftSec) || leftSec < 60) return null;
  const min = Math.floor(leftSec / 60);
  if (min > 99) return [String(Math.min(9, Math.round(min / 60))), 'h'];
  return [String(Math.floor(min / 10)), String(min % 10)];
}

/** The same for the looks that write it as one number. */
function minutes(s: FaceState): string {
  if (s.digits === undefined) return '';
  if (s.digits) return s.digits.join('').replace(/^0/, '');
  return s.mood === 'nearly' ? '<1' : '';
}

export interface FaceState {
  look: RestLook;
  /** The pad and the box in the app's dark colours. */
  dark?: boolean;
  /** The module's colour: the pad's sheet. */
  color: string;
  mood: Mood;
  /** The minutes left, null once there are none, left out when they are not to be shown. */
  digits?: [string, string] | null;
  /** Half-closed eyes. */
  paused: boolean;
  /** 0 to 1. */
  watched: number;
}

const text = (value: string, attrs: Record<string, string | number>): SVGElement => {
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  for (const [k, v] of Object.entries(attrs)) t.setAttribute(k, String(v));
  t.textContent = value;
  return t;
};

const PAD = { top: '#F5F3EE', ink: '#1C1A17', fold: WHITE };
const PAD_DARK = { top: '#55453F', ink: '#EFE6DB', fold: '#D9CDBE' };
const BOX = { ground: '#000000', edge: WHITE, fill: '#B80000' };
const BOX_DARK = { ground: '#0D0D0D', edge: '#E5E1D8', fill: '#9C433F' };

/** A sheet on its pad; the corner peels further as you watch and the sheet is ticked when the lecture is done. */
function drawPad(s: FaceState): SVGElement[] {
  const c = s.dark ? PAD_DARK : PAD;
  const done = s.mood === 'happy';
  const curl = Math.round(9 + 15 * share(s));
  const left = minutes(s);
  return [
    build(['path', { d: 'M0 3a3 3 0 0 1 3-3h44a3 3 0 0 1 3 3v7H0z', fill: c.top }]),
    build(['path', { d: 'M0 10h50', stroke: c.ink, 'stroke-width': 2, 'stroke-dasharray': '2 2' }]),
    build(['rect', { y: 11, width: 50, height: 47, fill: s.color }]),
    ...(done
      ? [build(['path', { d: 'M14 35l8 8 15-17', fill: 'none', stroke: c.ink, 'stroke-width': 5 }])]
      : [
          ...(s.digits === undefined ? [build(['path', { d: 'M8 22h27M8 31h22M8 40h12', stroke: c.ink, 'stroke-width': 3 }])] : []),
          text(left, { x: 5, y: left === '<1' ? 33 : 37, 'font-family': PAD_FONT, 'font-weight': 900, 'font-size': left === '<1' ? 21 : 26, 'letter-spacing': '-0.04em', fill: c.ink }),
          build(['svg', { x: 50 - curl, y: 58 - curl, width: curl, height: curl, viewBox: '0 0 176 176' }, [
            ['path', { d: 'M176 0V176H0z', fill: '#000000' }],
            ['path', { d: 'M176 0L0 176C16 120 26 70 22 22C70 26 120 16 176 0z', fill: c.fold }],
          ]]),
        ]),
  ];
}

/** The box at the end of a proof, filling up. */
function drawProof(s: FaceState): SVGElement[] {
  const c = s.dark ? BOX_DARK : BOX;
  const full = Math.round(42 * (s.mood === 'happy' ? 1 : share(s)));
  return [
    build(['rect', { x: 1, y: 1, width: 44, height: 44, fill: c.ground, stroke: c.edge, 'stroke-width': 2 }]),
    build(['rect', { x: 2, y: 44 - full, width: 42, height: full, fill: c.fill }]),
    text(s.mood === 'happy' ? '' : minutes(s), { x: 23, y: 31, 'text-anchor': 'middle', 'font-family': PROOF_FONT, 'font-size': 24, fill: c.edge }),
  ];
}

const share = (s: FaceState) => Math.min(1, Math.max(0, s.watched));

/** `set` only touches what changed, so it can be called on every tick. */
export class Face {
  readonly svg: SVGSVGElement;
  private readonly dot: SVGElement[];
  private readonly ring: SVGElement;
  private readonly inner: SVGElement;
  private drawn = '';

  constructor() {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    const circle = (attrs: Record<string, string | number>) => build(['circle', { cx: 44, cy: 44, ...attrs }]);
    this.ring = circle({ r: 41.5, fill: 'none', stroke: WHITE, 'stroke-width': 4, 'stroke-linecap': 'round', transform: 'rotate(-90 44 44)' });
    this.inner = build(['g', {}]);
    this.dot = [circle({ r: 41.5, fill: '#000000', stroke: '#4B3D63', 'stroke-width': 4 }), this.ring, circle({ r: 36.5, fill: SKIN }), this.inner];
  }

  set(s: FaceState): void {
    const mood = s.mood === 'awake' && s.paused ? 'asleep' : s.mood;
    const numbers = s.digits && (mood === 'awake' || mood === 'asleep') ? s.digits : undefined;
    this.svg.setAttribute('data-mood', mood);
    if (s.look === 'dot') {
      this.ring.setAttribute('stroke-dasharray', `${(share(s) * RING).toFixed(1)} ${RING.toFixed(1)}`);
      this.ring.setAttribute('stroke-opacity', share(s) > 0 ? '1' : '0'); // a round cap draws a speck at nothing
    }
    const key = [s.look, ...(s.look === 'dot' ? [mood, numbers?.join('')] : [!!s.dark, s.color, s.digits === undefined, minutes(s), mood === 'happy', share(s).toFixed(2)])].join();
    if (key === this.drawn) return;
    this.drawn = key;
    if (s.look === 'dot') {
      if (this.svg.firstChild !== this.dot[0]) this.svg.replaceChildren(...this.dot);
      this.inner.replaceChildren(...(numbers ? this.numbers(numbers, s.paused) : FACES[mood].map(build)));
    } else this.svg.replaceChildren(...(s.look === 'pad' ? drawPad(s) : drawProof(s)));
    this.svg.setAttribute('viewBox', { dot: '0 0 88 88', pad: '0 0 50 58', proof: '0 0 46 46' }[s.look]);
  }

  private numbers(digits: [string, string], paused: boolean): SVGElement[] {
    const out: SVGElement[] = [];
    EYES.forEach((cx, i) => {
      out.push(build(['ellipse', { cx, cy: 42, rx: 14, ry: 16, fill: WHITE }]));
      out.push(text(digits[i], { x: cx, y: 51.6, 'text-anchor': 'middle', 'font-family': FONT, 'font-size': 26, 'font-weight': 800, fill: INK }));
      if (paused) out.push(build(['path', { d: `M${cx - 14.7} 34.5a14.7 17 0 0 1 29.4 0z`, fill: LID }]));
      else out.push(build(['ellipse', { cx, cy: 42, rx: 15, ry: 17, fill: SKIN, class: 'blink' }]));
    });
    out.push(build(SMILE));
    return out;
  }
}
