// @ts-nocheck (no @types/node installed in this package)
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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

  it('includes the licence and no promo links in built speed code', () => {
    expect(existsSync(join(dist, 'LICENSES/echo360-speed-control.txt'))).toBe(true);
    for (const f of ['speed/injector.js', 'speed/content.js', 'popup/popup.js']) {
      const code = readFileSync(join(dist, f), 'utf8');
      expect(code).not.toMatch(/ko-fi|linkedin/i);
    }
  });
});
