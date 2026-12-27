import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import pdfjsAssets from './src/components/pdf/pdfjs-assets-plugin.mjs';

// base './' so the same build works on Render and inside the extension (chrome-extension://.../app/index.html)
export default defineConfig({
  base: './',
  plugins: [react(), pdfjsAssets()],
  // The website shows this one; the extension reads its own manifest.
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).version),
    // The copy for the browser stores: core/src/edition.ts.
    ...(process.env.LC_STORE === '1' ? { __LC_STORE__: 'true' } : {}),
  },
  resolve: {
    alias: { '@core': fileURLToPath(new URL('../core/src', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'jsdom' },
} as any);
