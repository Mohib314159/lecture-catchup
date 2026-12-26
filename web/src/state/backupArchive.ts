/**
 * A backup with the saved PDFs in it: a ZIP that holds the ordinary backup file first and then the PDFs, which the
 * student can also open without the app. It is put together from the stored files without copying them into memory,
 * and read back one PDF at a time, so a few hundred MB is fine and a file that was cut off still gives back
 * everything before the cut. Nothing leaves this computer.
 */
import { today, type LibrarySnapshot } from '@core';
import { BACKUP_FORMAT, crc32, exportFileName, readZipHeader, ZipWriter, type BackupFile, type BackupPdf } from '@core/backup';
import { effectiveResources } from '@core/library';
import { blobToBytes } from '../lib/idb';
import { backupFile } from './backup';
import { bringBackFiles, getVersionBlob, storeBackupFile, storedFileList, type FilesNotBack } from './library';
import { getState } from './store';

const BACKUP_NAME = 'catch-up-backup.json';
/** ZIP files stop at 4 GB; larger libraries are written as several files. */
export const MAX_PART_BYTES = 3_500_000_000;

export interface Progress {
  done: number;
  total: number;
}

const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** Every saved PDF once, older versions included, with a readable place in the archive. */
export function pdfsToExport(list: LibrarySnapshot): Omit<BackupPdf, 'size'>[] {
  const s = getState();
  const moduleName = new Map(s.modules.map((m) => [m.id, m.name]));
  const seen = new Set<string>();
  const names = new Set<string>();
  const free = (path: string) => {
    let p = `${path}.pdf`;
    for (let i = 2; names.has(p.toLowerCase()); i++) p = `${path} (${i}).pdf`;
    names.add(p.toLowerCase());
    return p;
  };
  const out: Omit<BackupPdf, 'size'>[] = [];
  for (const r of effectiveResources(list, s.resourceEdits, s.modules)) {
    if (!r.cached) continue;
    const folder = `PDFs/${clean(moduleName.get(r.moduleId ?? '') ?? '') || 'Other'}`;
    const title = clean(r.title.replace(/\.pdf$/i, '')) || 'Document';
    [r.cached.hash, ...(r.cached.previous ?? [])].forEach((hash, i) => {
      if (seen.has(hash)) return;
      seen.add(hash);
      out.push({ path: free(`${folder}/${title}${i ? ` (older version ${i})` : ''}`), hash, ...(r.fileName ? { name: r.fileName } : {}) });
    });
  }
  return out;
}

export interface Archive {
  name: string;
  blob: Blob;
}

/** The archive, in as few files as fit, and the titles of any PDFs whose saved copy could not be read. */
export async function buildArchive(onProgress: (p: Progress) => void = () => undefined, maxPart = MAX_PART_BYTES, date = today()): Promise<{ parts: Archive[]; pdfs: number; unread: string[] }> {
  const list = await storedFileList();
  const wanted = pdfsToExport(list);
  const base = await backupFile();
  const unread: string[] = [];
  const found: { pdf: BackupPdf; blob: Blob; crc: number }[] = [];
  onProgress({ done: 0, total: wanted.length });
  for (const [i, w] of wanted.entries()) {
    const blob = await getVersionBlob(w.hash);
    // Only one PDF is in memory at a time; the archive refers to the stored copy.
    const bytes = blob ? await blobToBytes(blob).catch(() => null) : null;
    if (blob && bytes) found.push({ pdf: { ...w, size: bytes.length }, blob, crc: crc32(bytes) });
    else unread.push(w.path.replace(/^.*\//, '').replace(/\.pdf$/, ''));
    onProgress({ done: i + 1, total: wanted.length });
    if (i % 8 === 7) await pause();
  }

  const groups: (typeof found)[] = [[]];
  let size = 0;
  for (const f of found) {
    if (size && size + f.pdf.size > maxPart) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1].push(f);
    size += f.pdf.size;
  }
  const parts = groups.map((group, i): Archive => {
    const zip = new ZipWriter();
    const file: BackupFile = { ...base, files: group.map((f) => f.pdf), ...(groups.length > 1 ? { part: { n: i + 1, of: groups.length } } : {}) };
    const json = new TextEncoder().encode(JSON.stringify(file, null, 2));
    const pieces: BlobPart[] = [zip.header(BACKUP_NAME, crc32(json), json.length) as BlobPart, json as BlobPart];
    for (const f of group) pieces.push(zip.header(f.pdf.path, f.crc, f.pdf.size) as BlobPart, f.blob);
    pieces.push(...(zip.end() as BlobPart[]));
    const suffix = groups.length > 1 ? `-${i + 1}-of-${groups.length}` : '';
    return { name: exportFileName(`${date}${suffix}`, 'zip', 'catch-up-with-pdfs'), blob: new Blob(pieces, { type: 'application/zip' }) };
  });
  return { parts, pdfs: found.length, unread };
}

export interface OpenArchive {
  text: string;
  /** Archive files after the backup, in order, by path. Each is read from disk only when it is needed. */
  entries: { name: string; blob: Blob }[];
}

async function headerAt(file: Blob, at: number) {
  const h = readZipHeader(await blobToBytes(file.slice(at, at + 30 + 1024)));
  // A file that stops in the middle is not whole.
  return h && at + h.length + h.size <= file.size ? { ...h, dataAt: at + h.length } : null;
}

export async function isZip(file: Blob): Promise<boolean> {
  const b = await blobToBytes(file.slice(0, 2));
  return b[0] === 0x50 && b[1] === 0x4b;
}

/** The backup text of an archive and where its PDFs are, or null if this is not one of ours. */
export async function openArchive(file: Blob): Promise<OpenArchive | null> {
  const first = await headerAt(file, 0);
  if (!first || first.name !== BACKUP_NAME) return null;
  const text = await blobToText(file.slice(first.dataAt, first.dataAt + first.size));
  if (!text.includes(BACKUP_FORMAT)) return null;
  const entries: OpenArchive['entries'] = [];
  for (let at = first.dataAt + first.size; ; ) {
    const h = await headerAt(file, at);
    if (!h) break;
    entries.push({ name: h.name, blob: file.slice(h.dataAt, h.dataAt + h.size) });
    at = h.dataAt + h.size;
  }
  return { text, entries };
}

const blobToText = async (b: Blob) => new TextDecoder().decode(await blobToBytes(b));

/**
 * Put the PDFs of an opened archive back, one at a time. Each is linked as it arrives, so stopping halfway keeps
 * what is done and importing the same file again adds the rest. Answers with what did not come back.
 */
export async function bringBackPdfs(
  archive: OpenArchive,
  pdfs: BackupPdf[],
  list: LibrarySnapshot | undefined,
  moduleOf: (id: string) => string,
  onProgress: (p: Progress) => void = () => undefined,
): Promise<{ notBack: FilesNotBack; full: boolean }> {
  const at = new Map(archive.entries.map((e) => [e.name, e.blob]));
  let full = false;
  let waiting = 0;
  onProgress({ done: 0, total: pdfs.length });
  for (const [i, f] of pdfs.entries()) {
    const blob = at.get(f.path);
    try {
      if (blob && (await storeBackupFile(blob, f.hash, f.name))) waiting++;
    } catch {
      full = true; // the disk, most likely: what is stored so far stays
      break;
    }
    if (waiting >= 10) {
      await bringBackFiles(list, moduleOf);
      waiting = 0;
    }
    onProgress({ done: i + 1, total: pdfs.length });
  }
  return { notBack: await bringBackFiles(list, moduleOf), full };
}
