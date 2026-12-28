/**
 * Windows launcher files for "Start with Windows" (Settings > Desktop). The templates live in
 * windows/ at the repository root with an __EXTENSION_ID__ placeholder, written for Edge; this fills
 * in the real extension id, names the browser it runs in and converts to Windows line endings. Downloaded with Blob + <a download>, so the
 * extension needs no downloads permission.
 */
import cmdTemplate from '../../../../windows/catch-up-launcher.cmd?raw';
import vbsTemplate from '../../../../windows/catch-up-launcher.vbs?raw';
import { browser, type Browser } from '../../lib/browser';

export type LauncherKind = 'cmd' | 'vbs';

/** Chrome/Edge extension ids are 32 letters a-p. Anything else is refused (never embedded in a script). */
export const isExtensionId = (id: unknown): id is string => typeof id === 'string' && /^[a-p]{32}$/.test(id);

export function launcherFileName(kind: LauncherKind): string {
  return kind === 'cmd' ? 'Catch-up.cmd' : 'Catch-up.vbs';
}

export function buildLauncher(kind: LauncherKind, extensionId: string, b: Browser = browser()): string {
  if (!isExtensionId(extensionId)) throw new Error('Not a valid extension id.');
  const tpl = kind === 'cmd' ? cmdTemplate : vbsTemplate;
  return tpl
    .replace(/__EXTENSION_ID__/g, extensionId)
    .replace(/Microsoft Edge/g, b.full)
    .replace(/\bmsedge\b/g, b.exe)
    .replace(/\bedge:\/\//g, `${b.scheme}://`)
    .replace(/\bEdge\b/g, b.name)
    .replace(/\r?\n/g, '\r\n');
}

/** The URL the launcher opens (also usable as a desktop shortcut target after the browser's path). */
export function launchUrl(extensionId: string): string {
  if (!isExtensionId(extensionId)) throw new Error('Not a valid extension id.');
  return `chrome-extension://${extensionId}/app/index.html?launch=startup`;
}

/** Target line for a hand-made desktop/taskbar shortcut (the browser's default install path). */
export function shortcutTarget(extensionId: string, b: Browser = browser()): string {
  return `"${b.path}" "${launchUrl(extensionId)}"`;
}

export function downloadLauncher(kind: LauncherKind, extensionId: string): void {
  const text = buildLauncher(kind, extensionId);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = launcherFileName(kind);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
