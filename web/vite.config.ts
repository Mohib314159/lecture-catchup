import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import pdfjsAssets from './src/components/pdf/pdfjs-assets-plugin.mjs';

// base './' so the same build works on Render and inside the extension (chrome-extension://.../app/index.html)
export default defineConfig({
  base: './',
  plugins: [react(), pdfjsAssets()],
  resolve: {
    alias: { '@core': fileURLToPath(new URL('../core/src', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'jsdom' },
} as any);
