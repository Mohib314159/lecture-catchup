/**
 * Offline copies: turning validated bytes into a CachedFileInfo + an IndexedDB blob, and freeing blobs.
 * Pure apart from the injected FileStore, so it is tested with memoryFileStore().
 *
 * - Blobs are keyed by SHA-256, so the same file seen in two places is stored once.
 * - When a resource's content changes, the old hash moves to `previous` and its blob is KEPT
 *   (annotated or remembered versions are never thrown away silently).
 * - A blob is deleted only when no resource references it any more (current or previous).
 */
import type { CachedFileInfo, LibraryResource } from '@core';
import { classifyResource, fileSourcePath } from '@core/library';
import { sha256Hex, type FileStore } from '../../lib/idb';
import { cleanFileUrl, DownloadError, FAILURE_TEXT, hasPdfSignature } from './download';

export interface CacheDeps {
  files: FileStore;
  now: () => string;
  /** Total offline storage cap in bytes. */
  capBytes: number;
  origin: string;
}

export const MAX_PREVIOUS = 5;

async function putBytes(bytes: Uint8Array, mimeType: string, deps: CacheDeps, name?: string): Promise<{ hash: string; blob: Blob; existed: boolean }> {
  const hash = await sha256Hex(bytes);
  const existing = await deps.files.get(hash);
  if (existing) return { hash, blob: existing.blob, existed: true };
  const usage = await deps.files.usage();
  if (usage.bytes + bytes.length > deps.capBytes) throw new DownloadError('cache-full', FAILURE_TEXT['cache-full']);
  const blob = new Blob([bytes as unknown as ArrayBuffer], { type: mimeType });
  await deps.files.put({ hash, blob, mimeType, size: bytes.length, storedAt: deps.now(), ...(name ? { name } : {}) });
  return { hash, blob, existed: false };
}

export interface SavedVersion {
  resource: LibraryResource;
  blob: Blob;
  /** True when the bytes differ from the previous cached copy. */
  changed: boolean;
}

/** Record downloaded bytes as the resource's offline copy. */
export async function saveVersion(
  r: LibraryResource,
  bytes: Uint8Array,
  meta: { mimeType?: string; etag?: string; lastModified?: string; finalUrl?: string },
  deps: CacheDeps,
): Promise<SavedVersion> {
  const mimeType = meta.mimeType ?? 'application/pdf';
  const { hash, blob } = await putBytes(bytes, mimeType, deps, r.fileName);
  const old = r.cached;
  const changed = !!old && old.hash !== hash;
  const now = deps.now();
  const cached: CachedFileInfo = { hash, size: bytes.length, mimeType, cachedAt: old && !changed ? old.cachedAt : now, checkedAt: now };
  const etag = meta.etag ?? (changed ? undefined : old?.etag);
  const lastModified = meta.lastModified ?? (changed ? undefined : old?.lastModified);
  if (etag) cached.etag = etag;
  if (lastModified) cached.lastModified = lastModified;
  // The link on the course page first: that is what the next sync compares with.
  const src = fileSourcePath(cleanFileUrl(r.fileUrl, deps.origin)) ?? fileSourcePath(cleanFileUrl(meta.finalUrl, deps.origin)) ?? old?.sourceUrl;
  if (src) cached.sourceUrl = src;
  const previous = changed ? [old!.hash, ...(old!.previous ?? [])].filter((h, i, a) => h !== hash && a.indexOf(h) === i).slice(0, MAX_PREVIOUS) : old?.previous;
  if (previous?.length) cached.previous = previous;
  return { resource: { ...r, cached, mimeType }, blob, changed };
}

/** A conditional check said "not modified": stamp the check and clear a stale flag. */
export function markChecked(r: LibraryResource, meta: { etag?: string; lastModified?: string }, now: string): LibraryResource {
  if (!r.cached) return r;
  const cached: CachedFileInfo = { ...r.cached, checkedAt: now };
  if (meta.etag) cached.etag = meta.etag;
  if (meta.lastModified) cached.lastModified = meta.lastModified;
  // The same bytes under a new link: remember it, or every sync would call the copy out of date again.
  const src = fileSourcePath(r.fileUrl);
  if (src) cached.sourceUrl = src;
  delete cached.stale;
  return { ...r, cached };
}

/** Hashes referenced by any resource (current or previous versions). */
export function referencedHashes(resources: Iterable<LibraryResource>): Set<string> {
  const out = new Set<string>();
  for (const r of resources) {
    if (!r.cached) continue;
    out.add(r.cached.hash);
    for (const h of r.cached.previous ?? []) out.add(h);
  }
  return out;
}

/** Delete the given blobs unless something still references them. Returns the hashes deleted. */
export async function releaseHashes(hashes: Iterable<string>, stillUsed: Set<string>, files: FileStore): Promise<string[]> {
  const gone: string[] = [];
  for (const h of new Set(hashes)) {
    if (stillUsed.has(h)) continue;
    await files.delete(h);
    gone.push(h);
  }
  return gone;
}

/** The resource without its offline copy, plus the hashes that copy used (current + previous). */
export function withoutCopy(r: LibraryResource): { resource: LibraryResource; hashes: string[] } {
  if (!r.cached) return { resource: r, hashes: [] };
  const hashes = [r.cached.hash, ...(r.cached.previous ?? [])];
  const { cached: _c, ...rest } = r;
  void _c;
  return { resource: rest, hashes };
}

/** Blobs in the store that no resource references (left over from a crash or a cleared library). */
export async function orphanHashes(resources: Iterable<LibraryResource>, files: FileStore): Promise<string[]> {
  const used = referencedHashes(resources);
  return (await files.keys()).filter((k) => !used.has(k));
}

/** A user-imported PDF becomes `local:<hash>` (deduped: importing the same file twice returns the same id). */
export async function importPdfBytes(
  bytes: Uint8Array,
  name: string,
  opts: { moduleId?: string; title?: string },
  deps: CacheDeps,
  existing?: LibraryResource,
): Promise<{ resource: LibraryResource; blob: Blob; existed: boolean }> {
  if (bytes.length > deps.capBytes) throw new DownloadError('too-large', FAILURE_TEXT['too-large']);
  if (!hasPdfSignature(bytes)) throw new DownloadError('not-pdf', 'That file is not a PDF.');
  const { hash, blob } = await putBytes(bytes, 'application/pdf', deps, name);
  const id = `local:${hash}`;
  const now = deps.now();
  const cached: CachedFileInfo = { hash, size: bytes.length, mimeType: 'application/pdf', cachedAt: now, checkedAt: now };
  // Added before: it keeps its name and module, and gets its copy back if that was lost.
  if (existing && existing.id === id) return existing.cached ? { resource: existing, blob, existed: true } : { resource: { ...existing, cached }, blob, existed: false };
  const title = opts.title?.trim() || name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim() || 'Imported PDF';
  const resource: LibraryResource = {
    id,
    courseId: 0,
    title,
    kind: classifyResource(title, 'local', name),
    modType: 'local',
    url: '',
    fileName: name,
    mimeType: 'application/pdf',
    firstSeenAt: now,
    lastSeenAt: now,
    cached,
  };
  if (opts.moduleId) resource.moduleId = opts.moduleId;
  return { resource, blob, existed: false };
}
