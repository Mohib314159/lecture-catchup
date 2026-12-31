# Third-party notices

Catch-up bundles the open-source components below. Full licence texts are in `extension/LICENSES/` (and are copied into the built extension at `LICENSES/`).

Versions are those locked in `web/package-lock.json` at the time of writing. Only runtime dependencies are listed; build and test tools (vite, vitest, esbuild, TypeScript, Tailwind, and so on) are not shipped in the extension.

| Component | Version | Licence | Used for | Text |
|---|---|---|---|---|
| React, React DOM | 18.3.1 | MIT | Dashboard UI | react-MIT.txt, react-dom-MIT.txt |
| scheduler | 0.23.2 | MIT | React dependency | scheduler-MIT.txt |
| Lucide React | 0.460.0 | ISC (portions MIT, Feather) | Icons | lucide-react-ISC.txt |
| Inter | 5.3.2 (Fontsource) | SIL OFL 1.1 | UI font | font-inter-OFL-1.1.txt |
| JetBrains Mono | 5.3.1 (Fontsource) | SIL OFL 1.1 | Monospace font | font-jetbrains-mono-OFL-1.1.txt |
| Plus Jakarta Sans | 5.3.1 (Fontsource) | SIL OFL 1.1 | Heading font | font-plus-jakarta-sans-OFL-1.1.txt |
| Besley | 5.3.1 (Fontsource) | SIL OFL 1.1 | Titles in the tear-off pad look, and its number on a lecture | font-besley-OFL-1.1.txt |
| Mynerve | 5.3.1 (Fontsource) | SIL OFL 1.1 | Times written beside the ticks on a problem sheet | font-mynerve-OFL-1.1.txt |
| CMU Serif (Computer Modern Unicode) | 5.2.2 (Fontsource) | SIL OFL 1.1 | Text in the LaTeX look | font-cmu-serif-OFL-1.1.txt |
| Albert Sans | 5.3.1 (Fontsource) | SIL OFL 1.1 | Text in the tear-off pad look | font-albert-sans-OFL-1.1.txt |
| PDF.js (pdfjs-dist) | 6.5.438 | Apache-2.0 | PDF viewing and text extraction | pdfjs-dist-Apache-2.0.txt |
| PDF.js standard fonts | 6.5.438 | Foxit (BSD-style) and Liberation (SIL OFL 1.1) | PDF fallback fonts | pdfjs-standard-fonts-FOXIT.txt, pdfjs-standard-fonts-LIBERATION.txt |
| PDF.js CMaps | 6.5.438 | Adobe BSD-style | PDF character maps | pdfjs-cmaps-Adobe.txt |
| PDFium's JBIG2 decoder, in PDF.js | 6.5.438 | BSD-3-Clause and Apache-2.0 | Scanned pages in PDFs | pdfjs-wasm-jbig2.txt |
| OpenJPEG, in PDF.js | 6.5.438 | BSD-2-Clause | JPEG 2000 pictures in PDFs | pdfjs-wasm-openjpeg.txt |
| qcms, in PDF.js | 6.5.438 | MIT | Colours in PDFs | pdfjs-wasm-qcms.txt |
| CGATS001Compat colour profile, in PDF.js | 6.5.438 | CC0 1.0 | Print colours in PDFs | pdfjs-icc-CC0-1.0.txt |
| KaTeX | 0.19.1 | MIT | Maths rendering | katex-MIT.txt |
| KaTeX fonts | 0.19.1 | Distributed with KaTeX under its MIT licence; contain glyphs derived from AMS and Computer Modern fonts (SIL OFL / permissive) | Maths fonts, and the LaTeX look on a lecture | katex-MIT.txt |
| marked | 18.4.2 | MIT | Markdown rendering | marked-MIT.txt |
| DOMPurify | 3.5.1 | MPL-2.0 or Apache-2.0 (dual; either may be used) | Sanitising rendered Markdown | dompurify-Apache-2.0-and-MPL-2.0.txt |
| Echo360 Speed Control (WeiChongDevelops) | n/a | MIT | Speed-control code adapted in `extension/src/speed/` and `src/background/` | echo360-speed-control.txt |

## Notes

- The fonts and libraries are used unmodified. SIL OFL fonts are bundled, not sold on their own, and keep their original names.
- DOMPurify is used under its Apache-2.0 option; the MPL-2.0 text is included because the package ships both.
- `pdfjs-dist` lists `@napi-rs/canvas` (MIT) as an optional dependency for Node. It is only for server-side use, is not imported by the browser build and is not shipped in the extension.
- The extension's own code is bundled with esbuild. esbuild is a build tool; its output contains no esbuild code beyond tiny module helpers, so no esbuild notice is required.
- The Echo360 lecture-list approach is informed by soraxas/echo360 (MIT); no code from it is bundled.
- If you add a bundled dependency, add its licence text to `extension/LICENSES/` and a row above.
