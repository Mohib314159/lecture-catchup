import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import pdfjsAssets from './src/components/pdf/pdfjs-assets-plugin.mjs';

/** The copy for the browser stores (core/src/edition.ts), said so that what it never uses is left out of it. */
const store = process.env.LC_STORE === '1';
const storeEdition = {
  name: 'store-edition',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!/\/core\/src\/edition\.ts$/.test(id)) return;
    const out = code.replace(/export const STORE_EDITION\b.*/, 'export const STORE_EDITION = true;');
    if (out === code) throw new Error('core/src/edition.ts has no STORE_EDITION line');
    return out;
  },
};

// base './' so the same build works on Render and inside the extension (chrome-extension://.../app/index.html)
export default defineConfig({
  base: './',
  plugins: [react(), pdfjsAssets(), ...(store ? [storeEdition] : [])],
  // The website shows this one; the extension reads its own manifest.
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).version),
  },
  // Readable in the store copy, for its reviewers.
  ...(store ? { esbuild: { minifyIdentifiers: false, minifyWhitespace: false, minifySyntax: true } } : {}),
  resolve: {
    alias: { '@core': fileURLToPath(new URL('../core/src', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'jsdom' },
} as any);
