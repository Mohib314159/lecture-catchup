/**
 * Colour classification for Echo360's class-list media icons (a backup to the `highlight` class):
 * raspberry = not yet opened, black/dark grey = opened. Pure so it can be unit-tested.
 */
export type Rgba = { r: number; g: number; b: number; a: number };

export function parseCssColor(v: string | null | undefined): Rgba | undefined {
  if (typeof v !== 'string') return undefined;
  const m = v.trim().match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?\s*\)$/i);
  if (!m) return undefined;
  const a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  const c = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  return [c.r, c.g, c.b, c.a].every(Number.isFinite) ? c : undefined;
}

export function classifyColor(c: Rgba | undefined): 'unviewed' | 'viewed' | undefined {
  if (!c || c.a < 0.3) return undefined;
  const { r, g, b } = c;
  // Raspberry / pink: red well above green, some blue (Echo360's "not yet viewed" colour).
  if (r >= 150 && g <= 130 && b >= 40 && b <= 210 && r - g >= 80 && r - b >= 15) return 'unviewed';
  // Black or dark grey, unsaturated.
  if (Math.max(r, g, b) <= 110 && Math.max(r, g, b) - Math.min(r, g, b) <= 40) return 'viewed';
  return undefined;
}
