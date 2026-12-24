/**
 * The app's typefaces on Echo360 pages. They are handed over as bytes, so nothing is fetched, no file is opened up to
 * the page, and the page's own rules about where fonts may come from do not matter.
 */
import jakarta from '../fonts/plus-jakarta-sans.woff2';
import besley from '../fonts/besley-black.woff2';
import modern from '../fonts/computer-modern.woff2';
import modernItalic from '../fonts/computer-modern-italic.woff2';

const NAME = 'Catch-up Jakarta';
/** Falls back to the Windows typeface until (or unless) ours is there. */
export const FONT = `"${NAME}", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif`;
/** The big numbers of the tear-off pad look. */
export const PAD_FONT = '"Catch-up Besley", Rockwell, Georgia, serif';
/** The LaTeX look: Computer Modern, from KaTeX. */
export const PROOF_FONT = '"Catch-up Modern", "Latin Modern Roman", Georgia, serif';

const asked = new Set<unknown>();

function use(name: string, file: Uint8Array | string, descriptors: FontFaceDescriptors): void {
  if (asked.has(file) || typeof FontFace === 'undefined') return;
  asked.add(file);
  try {
    const face = new FontFace(name, typeof file === 'string' ? `url(${file})` : (file as BufferSource), descriptors);
    document.fonts.add(face);
    void face.load().catch(() => undefined);
  } catch {
    /* the fallback reads fine */
  }
}

export function useAppFont(look?: string): void {
  use(NAME, jakarta, { weight: '200 800' });
  if (look === 'pad') use('Catch-up Besley', besley, { weight: '900' });
  if (look === 'proof') {
    use('Catch-up Modern', modern, {});
    use('Catch-up Modern', modernItalic, { style: 'italic' });
  }
}
