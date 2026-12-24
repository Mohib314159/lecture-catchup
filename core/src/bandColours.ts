/**
 * Colours for the big module band. Every module gets a band of the same perceived lightness (OKLCH), so no
 * module shouts louder than another and one near-black ink reads on all of them. Yellows and olives sit a
 * little lighter, because at the shared lightness they turn into the dark yellow people like least.
 */
export interface BandColours {
  band: string;
  /** Text and the main button. At least 7:1 on the band. */
  ink: string;
  /** The unwatched part of the progress line. */
  track: string;
}

type V3 = [number, number, number];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function parse(hex: string): V3 | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const hex = (rgb: V3) => `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

export function toOklch(color: string): V3 | null {
  const p = parse(color);
  if (!p) return null;
  const [r, g, b] = p.map(lin) as V3;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function linearRgb(L: number, C: number, H: number): V3 {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** The colour as hex, with chroma lowered until a screen can show it. */
export function fromOklch(L: number, C: number, H: number): string {
  let c = C;
  let rgb = linearRgb(L, c, H);
  while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) {
    c = Math.max(0, c - 0.002);
    rgb = linearRgb(L, c, H);
  }
  return hex(rgb.map((v) => gam(Math.max(0, v))) as V3);
}

/** WCAG contrast of two hex colours. */
export function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = (parse(h) ?? [0, 0, 0]).map(lin);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The second module colour is stored as teal, which looked wrong this large: its band is coral, picked by eye. */
const DRAWN: Record<string, BandColours> = { '#5fc4b4': { band: '#ff754a', ink: '#1c0905', track: '#c33c00' } };

/** How far a hue sits from the middle of yellow-green (0 at the middle, 1 or more outside it). */
const fromYellow = (H: number) => Math.abs(H - 97) / 42;

/** Band, ink and track for a module colour, or null when the colour is not a plain hex (use the neutral band). */
export function bandColours(color: string | undefined): BandColours | null {
  if (!color) return null;
  const drawn = DRAWN[color.toLowerCase()];
  if (drawn) return drawn;
  const lch = toOklch(color);
  if (!lch) return null;
  const [, C, H] = lch;
  const lift = Math.max(0, 1 - fromYellow(H)) * 0.12;
  const L = 0.77 + lift;
  // Greys stay grey; anything with a hue gets a full, even strength.
  const chroma = C < 0.03 ? C : Math.min(0.15, Math.max(0.1, C * 1.12));
  return { band: fromOklch(L, chroma, H), ink: fromOklch(0.22, Math.min(chroma, 0.034), H), track: fromOklch(L - 0.15, chroma * 0.9, H) };
}
