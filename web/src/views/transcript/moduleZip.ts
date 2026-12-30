/** Every saved transcript of one module in a ZIP, one file per lecture, numbered so that they stay in order. */
import { paragraphsOf, transcriptFileName, transcriptKeyOf, transcriptMarkdown, transcriptTxt, type Lecture, type Module, type TranscriptRecord } from '@core';
import { zipStore } from '@core/backup';
import { toast } from '../../lib/toast';
import { saveBlob } from '../../state/backup';
import { cleanLectureTitle } from '../backlog/present';

export interface TranscriptZip {
  name: string;
  data: Uint8Array;
  count: number;
}

/** Null when nothing is saved for this module. A recording listed twice is in it once. */
export function transcriptZip(m: Module, lectures: readonly Lecture[], records: ReadonlyMap<string, TranscriptRecord>, ext: 'txt' | 'md', times: boolean): TranscriptZip | null {
  const mine = lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index);
  const digits = Math.max(2, String(mine.length).length);
  const seen = new Set<string>();
  const files = mine.flatMap((l, i) => {
    const key = transcriptKeyOf(l);
    const saved = key && !seen.has(key) ? records.get(key) : undefined;
    if (!key || saved?.status !== 'ok' || !saved.cues.length) return [];
    seen.add(key);
    const title = cleanLectureTitle(l, m);
    const text = (ext === 'md' ? transcriptMarkdown : transcriptTxt)({ title, module: m.name }, paragraphsOf(saved.cues), times);
    // The place in the module, so a lecture that is not saved yet leaves a gap you can see.
    return [{ name: transcriptFileName(`${String(i + 1).padStart(digits, '0')} ${title}`, ext), data: new TextEncoder().encode(text) }];
  });
  if (!files.length) return null;
  return { name: transcriptFileName(m.name, 'txt').replace(/ - transcript\.txt$/, ' - transcripts.zip'), data: zipStore(files), count: files.length };
}

export function downloadTranscripts(...args: Parameters<typeof transcriptZip>): void {
  const zip = transcriptZip(...args);
  if (!zip) return toast('No transcripts are saved for this module yet');
  saveBlob(zip.name, zip.data as BlobPart, 'application/zip');
  toast(`Saved ${zip.count === 1 ? '1 transcript' : `${zip.count} transcripts`} to your downloads`);
}
