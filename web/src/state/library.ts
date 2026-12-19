/**
 * Library state API (Moodle resources + cached PDFs).
 * OWNER: library agent. Other features (sheet workspace, search, inbox) use only these exports.
 */
import type { LibraryResource } from '@core';

/** All known resources with user edits applied (title/kind/module/hidden). */
export function useLibrary(): LibraryResource[] {
  return [];
}

/** Bytes of a cached resource, or null if not cached. */
export async function getResourceBlob(_resourceId: string): Promise<Blob | null> {
  return null;
}

/** Download (authorised fetch) and cache a resource. Resolves to the blob, or throws a readable Error. */
export async function cacheResource(_resourceId: string): Promise<Blob> {
  throw new Error('Library not available yet');
}

/** Startup work (background Moodle library sync). Returns a cleanup function. */
export function startLibraryEffects(): (() => void) | void {
  return undefined;
}
