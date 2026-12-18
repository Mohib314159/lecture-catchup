import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// base './' so the same build works on Render and inside the extension (chrome-extension://.../app/index.html)
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: { '@core': fileURLToPath(new URL('../core/src', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'jsdom' },
} as any);
