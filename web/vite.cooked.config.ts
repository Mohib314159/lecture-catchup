// "How cooked are you?": one public page, built to one HTML file with everything inside it, so it asks the network for
// nothing and works from anywhere, a memory stick included.
// Usage (from web/): npx vite build --config vite.cooked.config.ts        output: web/demo/dist/cooked
// Run it after the demo build, which empties web/demo/dist.
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Puts the script and the styles into the page, and lets it run that script and nothing else. */
function oneFile(): Plugin {
  return {
    name: 'lc-one-file',
    enforce: 'post',
    apply: 'build',
    generateBundle(_options, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') return this.error('index.html missing');
      let html = String(page.source).replace(/\s*<(script|link)\b[^>]*(?:\bsrc|\brel="(?:stylesheet|modulepreload)")[^>]*>(<\/script>)?/g, '');
      let js = '';
      let css = '';
      for (const [name, f] of Object.entries(bundle)) {
        if (name === 'index.html') continue;
        if (f.type === 'chunk') js += f.code;
        else if (name.endsWith('.css')) css += String(f.source);
        else return this.error(`${name} would be a second file`);
        delete bundle[name];
      }
      js = js.replace(/<\/script/gi, '<\\/script');
      const hash = createHash('sha256').update(js).digest('base64');
      const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
      html = html
        .replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
        .replace('</head>', () => `  <style>${css}</style>\n  </head>`)
        .replace('</body>', () => `  <script type="module">${js}</script>\n  </body>`);
      page.source = html;
      // Only for the preview a chat shows beside a link. The page never asks for it.
      this.emitFile({ type: 'asset', fileName: 'preview.png', source: readFileSync(path('cooked/preview.png')) });
    },
  };
}

export default defineConfig({
  root: path('cooked'),
  base: './',
  publicDir: false,
  css: { postcss: { plugins: [] } },
  plugins: [react(), oneFile()],
  resolve: { alias: { '@core': path('../core/src') } },
  server: { fs: { allow: [path('..')] } },
  build: {
    outDir: path('demo/dist/cooked'),
    emptyOutDir: true,
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
