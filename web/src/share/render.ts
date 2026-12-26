/** Draws a picture and hands back the PNG. The preview shows this very file, so what is seen is what is saved. */
import * as band from './cards/band';
import * as classic from './cards/classic';
import * as pad from './cards/pad';
import * as proof from './cards/proof';
import { SIZES, type Ctx, type Size, type SizeId } from './draw';
import { loadFonts } from './fonts';
import type { DamageFacts, Look } from './types';

export interface Pictures {
  damage: DamageFacts;
}
export type PictureKind = keyof Pictures;

type Draw = (c: Ctx, size: Size, facts: never) => void;
const CARDS: Record<Look, Record<PictureKind, Draw>> = { band, pad, proof, classic };

export async function renderPicture<K extends PictureKind>(kind: K, look: Look, size: SizeId, facts: Pictures[K]): Promise<Blob> {
  await loadFonts(look);
  const s = SIZES[size];
  const canvas = document.createElement('canvas');
  canvas.width = s.w;
  canvas.height = s.h;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('No canvas');
  CARDS[look][kind](c, s, facts as never);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/png'));
}
