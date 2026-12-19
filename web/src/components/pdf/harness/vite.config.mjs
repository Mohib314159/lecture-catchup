import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import pdfjsAssets from '../pdfjs-assets-plugin.mjs';

// Run from the web/ directory (tailwind.config.js + postcss config live there). Output dir via LC_PDF_OUT.
const web = fileURLToPath(new URL('../../../../', import.meta.url));
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [react(), pdfjsAssets()],
  resolve: { alias: { '@core': fileURLToPath(new URL('../../../../../core/src', import.meta.url)) } },
  css: { postcss: web },
  build: { outDir: process.env.LC_PDF_OUT || '/tmp/lc-pdf/harness', emptyOutDir: true },
  server: { fs: { allow: ['../../../../..'] } },
});
