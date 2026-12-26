/** One drawing on a canvas, handed back as a PNG file. */
import { SIZES, type Ctx, type Size, type SizeId } from './draw';

export function toPng(size: SizeId, draw: (c: Ctx, size: Size) => void): Promise<Blob> {
  const s = SIZES[size];
  const canvas = document.createElement('canvas');
  canvas.width = s.w;
  canvas.height = s.h;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('No canvas');
  draw(c, s);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/png'));
}
