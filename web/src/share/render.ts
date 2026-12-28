/** Draws a picture and hands back the PNG. The preview shows this very file, so what is seen is what is saved. */
import * as band from './cards/band';
import * as classic from './cards/classic';
import * as pad from './cards/pad';
import * as proof from './cards/proof';
import type { Ctx, Size, SizeId } from './draw';
import { loadFonts } from './fonts';
import { toPng } from './png';
import type { ComebackFacts, DamageFacts, Look, RecapFacts } from './types';

export interface Pictures {
  damage: DamageFacts;
  comeback: ComebackFacts;
  recap: RecapFacts;
}
export type PictureKind = keyof Pictures;

type Draw = (c: Ctx, size: Size, facts: never) => void;
const CARDS: Record<Look, Record<PictureKind, Draw>> = { band, pad, proof, classic };

export async function renderPicture<K extends PictureKind>(kind: K, look: Look, size: SizeId, facts: Pictures[K]): Promise<Blob> {
  await loadFonts(look);
  return toPng(size, (c, s) => CARDS[look][kind](c, s, facts as never));
}
