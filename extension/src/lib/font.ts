/**
 * The app's typeface on Echo360 pages. It is handed over as bytes, so nothing is fetched, no file is opened up to
 * the page, and the page's own rules about where fonts may come from do not matter.
 */
import jakarta from '../fonts/plus-jakarta-sans.woff2';

const NAME = 'Catch-up Jakarta';
/** Falls back to the Windows typeface until (or unless) ours is there. */
export const FONT = `"${NAME}", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif`;

let asked = false;

export function useAppFont(): void {
  if (asked || typeof FontFace === 'undefined') return;
  asked = true;
  try {
    const face = new FontFace(NAME, typeof jakarta === 'string' ? `url(${jakarta})` : jakarta, { weight: '200 800' });
    document.fonts.add(face);
    void face.load().catch(() => undefined);
  } catch {
    /* the fallback reads fine */
  }
}
