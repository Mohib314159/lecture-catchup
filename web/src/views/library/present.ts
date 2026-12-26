/** Pure presentation helpers for the Library view (filtering, grouping, labels). Tested in present.test.ts. */
import type { LibraryCourse, Module, ModuleId, ResourceKind } from '@core';
import { offlineStatus, type LibraryItem, type OfflineStatus } from '@core/library';

export const KIND_LABEL: Record<ResourceKind, string> = {
  sheet: 'Problem sheet',
  solutions: 'Solutions',
  notes: 'Notes',
  slides: 'Slides',
  handout: 'Handout',
  other: 'Other',
};

export const KINDS: ResourceKind[] = ['sheet', 'solutions', 'notes', 'slides', 'handout', 'other'];

export type OfflineFilter = 'all' | OfflineStatus;

export interface Filters {
  q: string;
  moduleId: string;
  kind: '' | ResourceKind;
  week: string;
  offline: OfflineFilter;
  /** Solutions are listed only when this is on (or hideSolutions is off). */
  showSolutions: boolean;
  showHidden: boolean;
}

export const EMPTY_FILTERS: Filters = { q: '', moduleId: '', kind: '', week: '', offline: 'all', showSolutions: false, showHidden: false };

/** File format shown next to the kind ("PDF", "Link", "Moodle page"...). */
export function formatLabel(r: Pick<LibraryItem, 'id' | 'modType' | 'mimeType' | 'fileName' | 'fileUrl' | 'title'>): string {
  switch (r.modType) {
    case 'url':
      return 'Link';
    case 'page':
      return 'Moodle page';
    case 'book':
      return 'Moodle book';
    case 'assign':
      return 'Assignment';
    case 'quiz':
      return 'Quiz';
    case 'lti':
      return 'External tool';
  }
  const name = (r.fileName ?? r.fileUrl ?? '').toLowerCase().split('?')[0];
  const mime = (r.mimeType ?? '').toLowerCase();
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'PDF';
  if (/\.(pptx?|key)$/.test(name) || mime.includes('presentation')) return 'Slides file';
  if (/\.(docx?|odt|rtf)$/.test(name) || mime.includes('word')) return 'Word';
  if (/\.(zip|tar|gz)$/.test(name)) return 'Archive';
  if (/\.(png|jpe?g|gif|svg)$/.test(name) || mime.startsWith('image/')) return 'Image';
  if (r.modType === 'folder') return 'Folder';
  return r.modType === 'resource' || r.modType === 'file' ? 'File' : 'Moodle item';
}

export function formatBytes(n: number | undefined): string {
  if (!n || n < 0) return '0 KB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "today", "yesterday", "4 days ago", then "12 Nov". */
export function relativeDay(iso: string | undefined, now: number): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const a = new Date(t);
  const b = new Date(now);
  const days = Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]}${a.getFullYear() !== b.getFullYear() ? ` ${a.getFullYear()}` : ''}`;
}

/** "just now", "12 min ago", "3 h ago", else relativeDay. */
export function relativeTime(iso: string | undefined, now: number): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.round((now - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 12 * 60) return `${Math.round(min / 60)} h ago`;
  return relativeDay(iso, now);
}

export function sectionTitle(r: Pick<LibraryItem, 'id' | 'section' | 'week'>): string {
  if (r.id.startsWith('local:')) return 'Imported from your computer';
  if (r.section?.trim()) return r.section.trim();
  return r.week ? `Week ${r.week}` : 'General';
}

/** Does a resource pass the filters? `moduleName` supplies the searchable module label. */
export function matchesFilters(r: LibraryItem, f: Filters, opts: { hideSolutions: boolean; moduleName?: string }): boolean {
  if (r.hidden && !f.showHidden) return false;
  if (r.kind === 'solutions' && opts.hideSolutions && !f.showSolutions && f.kind !== 'solutions') return false;
  if (f.moduleId) {
    if (f.moduleId === '__none' ? !!r.moduleId : r.moduleId !== f.moduleId) return false;
  }
  if (f.kind && r.kind !== f.kind) return false;
  if (f.week && String(r.week ?? '') !== f.week) return false;
  if (f.offline !== 'all' && offlineStatus(r) !== f.offline) return false;
  const q = f.q.trim().toLowerCase();
  if (q) {
    const hay = [r.title, r.fileName, r.section, opts.moduleName, KIND_LABEL[r.kind], r.original.title].filter(Boolean).join(' ').toLowerCase();
    for (const tok of q.split(/\s+/)) if (!hay.includes(tok)) return false;
  }
  return true;
}

export interface SectionGroup {
  key: string;
  title: string;
  items: LibraryItem[];
}

export interface ModuleGroup {
  key: string;
  title: string;
  subtitle?: string;
  color?: string;
  moduleId?: ModuleId;
  sections: SectionGroup[];
  count: number;
  offline: number;
  bytes: number;
}

/**
 * Group (already sorted) resources by module, then by Moodle section/week, keeping the incoming order.
 * Order: modules as in the plan, then courses not linked to a module, then imports without a module.
 */
export function groupLibrary(items: LibraryItem[], modules: Module[], courses: LibraryCourse[] = []): ModuleGroup[] {
  const byKey = new Map<string, ModuleGroup>();
  const sectionMaps = new Map<string, Map<string, SectionGroup>>();
  const modIndex = new Map(modules.map((m, i) => [m.id, i]));
  const courseById = new Map(courses.map((c) => [c.id, c]));
  for (const r of items) {
    let key: string;
    let make: () => ModuleGroup;
    const m = r.moduleId ? modules.find((x) => x.id === r.moduleId) : undefined;
    if (m) {
      key = `m:${m.id}`;
      make = () => ({ key, title: m.code ? `${m.code} ${m.name}` : m.name, color: m.color, moduleId: m.id, sections: [], count: 0, offline: 0, bytes: 0 });
    } else if (r.courseId) {
      const c = courseById.get(r.courseId);
      key = `c:${r.courseId}`;
      make = () => ({ key, title: c?.fullname || c?.shortname || `Moodle course ${r.courseId}`, subtitle: 'Not linked to a module', sections: [], count: 0, offline: 0, bytes: 0 });
    } else {
      key = 'local';
      make = () => ({ key, title: 'Imported PDFs', subtitle: 'Not linked to a module', sections: [], count: 0, offline: 0, bytes: 0 });
    }
    let g = byKey.get(key);
    if (!g) {
      g = make();
      byKey.set(key, g);
      sectionMaps.set(key, new Map());
    }
    const title = sectionTitle(r);
    const sKey = r.id.startsWith('local:') ? 'local' : `${r.courseId}:${r.sectionNumber ?? title}`;
    const sm = sectionMaps.get(key)!;
    let s = sm.get(sKey);
    if (!s) {
      s = { key: sKey, title, items: [] };
      sm.set(sKey, s);
      g.sections.push(s);
    }
    s.items.push(r);
    g.count++;
    if (r.cached) {
      g.offline++;
      g.bytes += r.cached.size;
    }
  }
  const rank = (g: ModuleGroup) => (g.moduleId ? modIndex.get(g.moduleId) ?? 0 : g.key === 'local' ? 1e6 : 1e5);
  return [...byKey.values()].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

/** Resources first seen within a week that arrived after the course's first sync ("new" badge). */
export function newIds(items: LibraryItem[], now: number): Set<string> {
  const first = new Map<number, number>();
  for (const r of items) {
    if (!r.courseId) continue;
    const t = Date.parse(r.firstSeenAt);
    if (!first.has(r.courseId) || t < first.get(r.courseId)!) first.set(r.courseId, t);
  }
  const out = new Set<string>();
  for (const r of items) {
    if (!r.courseId || r.removed) continue;
    const t = Date.parse(r.firstSeenAt);
    if (now - t < 7 * DAY && t - (first.get(r.courseId) ?? t) > 3_600_000) out.add(r.id);
  }
  return out;
}

export function weekOptions(items: LibraryItem[]): number[] {
  return [...new Set(items.map((r) => r.week).filter((w): w is number => typeof w === 'number'))].sort((a, b) => a - b);
}

/** Read a positive page number from a query value. */
export function pageParam(v: string | null): number | undefined {
  const n = v ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const pdfs = (n: number) => `${n} PDF${n === 1 ? '' : 's'}`;

/** Said before offline copies are cleared: these cannot be downloaded again. */
export function ownPdfsGone(n: number): string {
  return n ? ` ${n === 1 ? 'One of them is a PDF' : `${n} of them are PDFs`} you added yourself: ${n === 1 ? 'it is' : 'those are'} deleted for good, unless you have ${n === 1 ? 'it' : 'them'} elsewhere.` : '';
}

/** What became of the files the student picked or dropped: added, already there (and where), or why not. */
export function importMessage(
  added: LibraryItem[],
  here: LibraryItem[],
  failed: { name: string; why: string }[],
  moduleName: (id: string | undefined) => string | undefined,
): { text: string; open?: string } {
  const out: string[] = [];
  if (added.length) out.push(added.length === 1 ? `Imported ${added[0].title}.` : `Imported ${pdfs(added.length)}.`);
  const where = (r: LibraryItem) => {
    const under = moduleName(r.moduleId);
    return `${under ? `under ${under}` : 'without a module'}${r.hidden ? ', hidden' : ''}`;
  };
  if (here.length === 1) out.push(`${here[0].title} is already in Library, ${where(here[0])}.`);
  else if (here.length) out.push(`${pdfs(here.length)} were already in Library.`);
  if (failed.length) {
    const named = failed.slice(0, 3).map((x) => `${x.name} (${x.why.replace(/\.$/, '').replace(/^That file is /, '')})`);
    out.push(`Not added: ${named.join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}.`);
  }
  const all = [...added, ...here];
  return { text: out.join(' ') || 'No files were chosen.', ...(all.length === 1 ? { open: all[0].id } : {}) };
}
