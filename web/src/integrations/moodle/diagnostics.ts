/**
 * Library diagnostics for debugging real Moodle pages, safe to share: page STRUCTURE (selector counts,
 * activity types, a text-free markup sample), request paths and statuses, and counts. Never the sesskey,
 * cookies, signed/tokened URLs, resource titles or personal notes. Everything passes through
 * core/src/redact.ts as a final net.
 */
import type { LibrarySnapshot, SyncStatus } from '@core';
import { redactForExport } from '@core/redact';
import type { SyncDiagnostics } from './sync';

export interface LibraryDiagnosticsInput {
  generatedAt: string;
  isExtension: boolean;
  status: SyncStatus;
  lastSync?: SyncDiagnostics;
  snapshot: LibrarySnapshot;
  usage?: { count: number; bytes: number };
  capMB?: number;
  /** Resource id -> why automatic download skipped it. */
  failures?: Record<string, { failure: string; at: string }>;
}

function countBy<T>(xs: T[], key: (x: T) => string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) {
    const k = key(x) ?? 'unknown';
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function libraryDiagnostics(input: LibraryDiagnosticsInput): Record<string, unknown> {
  const list = Object.values(input.snapshot.resources ?? {});
  const courses = (input.snapshot.courses ?? []).map((c) => {
    const mine = list.filter((r) => r.courseId === c.id);
    return {
      id: c.id,
      shortname: c.shortname,
      resources: mine.length,
      byKind: countBy(mine, (r) => r.kind),
      byType: countBy(mine, (r) => r.modType),
      cached: mine.filter((r) => r.cached).length,
      removed: mine.filter((r) => r.removed).length,
      withWeek: mine.filter((r) => r.week !== undefined).length,
      withCompletion: mine.filter((r) => r.completion).length,
    };
  });
  const out = {
    kind: 'Catch-up library diagnostics',
    generatedAt: input.generatedAt,
    runningInExtension: input.isExtension,
    status: input.status,
    lastSync: input.lastSync,
    library: {
      syncedAt: input.snapshot.syncedAt,
      resources: list.length,
      local: list.filter((r) => r.id.startsWith('local:')).length,
      cached: list.filter((r) => r.cached).length,
      stale: list.filter((r) => r.cached?.stale).length,
      removed: list.filter((r) => r.removed).length,
      byKind: countBy(list, (r) => r.kind),
      byType: countBy(list, (r) => r.modType),
      courses,
    },
    storage: input.usage ? { files: input.usage.count, megabytes: Math.round((input.usage.bytes / 1048576) * 10) / 10, capMB: input.capMB } : undefined,
    skippedDownloads: input.failures ? countBy(Object.values(input.failures), (f) => f.failure) : undefined,
  };
  return redactForExport(out);
}

export function libraryDiagnosticsJSON(input: LibraryDiagnosticsInput): string {
  return JSON.stringify(libraryDiagnostics(input), null, 2);
}

export interface DownloadReportInput {
  generatedAt: string;
  downloaderVersion: number;
  failures: { failure: string; at: string; report?: { status?: number; finalHost?: string; finalPath?: string; contentType?: string; headHex?: string; via?: string } }[];
}

/**
 * Report for failed downloads, safe to paste: reason, HTTP status, final host and path (no query),
 * content type and the first bytes as hex. No titles, cookies, sesskeys or query strings; passes through redact.ts.
 */
export function downloadReportJSON(i: DownloadReportInput): string {
  const body = {
    generatedAt: i.generatedAt,
    downloaderVersion: i.downloaderVersion,
    failed: i.failures.length,
    byReason: countBy(i.failures, (f) => f.failure),
    items: i.failures.slice(0, 100).map((f) => ({
      failure: f.failure,
      at: f.at,
      status: f.report?.status,
      finalHost: f.report?.finalHost,
      finalPath: f.report?.finalPath ? f.report.finalPath.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '/[file]') : undefined,
      contentType: f.report?.contentType,
      headHex: f.report?.headHex,
      via: f.report?.via,
    })),
  };
  return JSON.stringify(redactForExport(body), null, 2);
}
