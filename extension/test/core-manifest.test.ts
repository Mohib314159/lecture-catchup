// @ts-nocheck (no @types/node installed in this package)
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

function referencedFiles(m: any): string[] {
  const files: string[] = [];
  files.push(m.background?.service_worker);
  files.push(m.action?.default_popup);
  for (const v of Object.values(m.action?.default_icon ?? {})) files.push(v as string);
  for (const v of Object.values(m.icons ?? {})) files.push(v as string);
  for (const cs of m.content_scripts ?? []) files.push(...(cs.js ?? []), ...(cs.css ?? []));
  for (const w of m.web_accessible_resources ?? []) files.push(...w.resources);
  return files.filter(Boolean);
}

describe('extension manifest', () => {
  beforeAll(() => {
    execFileSync('node', ['build.mjs'], { cwd: root, stdio: 'pipe' });
  }, 60_000);

  it('is valid MV3 JSON and references only files that exist in dist', () => {
    const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    expect(m.manifest_version).toBe(3);
    expect(m.name).toBe('Catch-up for Echo360');
    expect(m.permissions).toEqual(['storage', 'unlimitedStorage', 'tabs', 'activeTab']);
    for (const f of referencedFiles(m)) expect(existsSync(join(dist, f)), f).toBe(true);
  });

  it('asks for Tabula only when it is connected', () => {
    const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    expect(m.optional_host_permissions).toEqual(['https://tabula.warwick.ac.uk/*']);
    expect(m.host_permissions.filter((h: string) => h.includes('tabula'))).toEqual([]);
  });

  it('runs the speed script at document_start in all frames and exposes the injector', () => {
    const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    const speed = m.content_scripts.find((c: any) => c.js.includes('speed/content.js'));
    expect(speed.run_at).toBe('document_start');
    expect(speed.all_frames).toBe(true);
    expect(m.web_accessible_resources[0].resources).toContain('speed/injector.js');
  });

  it('carries the licence of every part of PDF.js that has its own', () => {
    const pdfjs = join(root, '../web/node_modules/pdfjs-dist');
    const text = (...at: string[]) => readFileSync(join(...at), 'utf8').replace(/\r\n/g, '\n'); // on Windows git checks ours out with CRLF
    const ours = readdirSync(join(dist, 'LICENSES')).map((f) => text(dist, 'LICENSES', f)).join('\n');
    const wasm = readdirSync(join(pdfjs, 'wasm')).filter((f) => /^LICENSE_(?!.*QUICKJS)/.test(f)).map((f) => join('wasm', f)); // QuickJS is left out of the build
    expect(wasm.length).toBeGreaterThan(3);
    for (const f of [...wasm, 'iccs/LICENSE', 'LICENSE']) expect(ours.includes(text(pdfjs, f).trim()), f).toBe(true);
  });

  it('includes the licence and no promo links in built speed code', () => {
    expect(existsSync(join(dist, 'LICENSES/echo360-speed-control.txt'))).toBe(true);
    for (const f of ['speed/injector.js', 'speed/content.js', 'popup/popup.js']) {
      const code = readFileSync(join(dist, f), 'utf8');
      expect(code).not.toMatch(/ko-fi|linkedin/i);
    }
  });
});
