/**
 * Academic inbox: one list built from new recordings (Echo360), Moodle deadlines and
 * assignments, library resources (new / changed / removed) and deadline risks.
 *
 * Pure and deterministic: the same inputs always give the same items in the same order.
 * Nothing here invents a date. A missing due date is reported as `dueStatus: 'missing'`.
 *
 * Ids are stable (the same thing keeps its id across syncs):
 *   echo-new:<lessonId>   moodle-event:<eventId>   moodle-item:<courseId>:<itemId>
 *   res-new:<resId>       res-changed:<resId>:<hash>   res-removed:<resId>   deadline-risk:<id>
 *
 * Seen / dismissed are stored in `state.inbox` under the item's `stateKey`, which is the id
 * plus a version for things whose content can change in place: a deadline carries its due
 * date, a risk carries its level. A changed deadline therefore comes back as a new,
 * unseen item flagged `dueStatus: 'changed'`; a dismissed item whose content did not
 * change stays dismissed. `res-changed` already has the file hash in its id.
 */
import type {
  AppState,
  ExtensionData,
  ISODateTime,
  LibraryResource,
  MoodleCourseSnapshot,
  MoodleEvent,
  MoodleItem,
  ModuleId,
  ProblemSheet,
} from './types';
import { toISODate } from './dates';
import { matchSolution } from './library';
import type { DeadlineRisk } from './risk';

export type InboxKind = 'recording' | 'deadline' | 'resource' | 'changed' | 'removed' | 'risk';
export type InboxSource = 'echo' | 'moodle' | 'library' | 'planner';
export type InboxStatus = 'new' | 'unread' | 'seen' | 'dismissed';
export type DueStatus = 'confirmed' | 'estimated' | 'missing' | 'overdue' | 'changed' | 'cancelled';
export type RiskSeverity = 'watch' | 'high' | 'urgent';

export interface InboxItem {
  id: string;
  /** Key used in state.inbox.seen / dismissed. Differs from `id` only for versioned items. */
  stateKey: string;
  /** Ids of duplicates merged into this item; treated as seen/dismissed if they were. */
  aliases: string[];
  kind: InboxKind;
  /** What a deadline is: 'assignment' | 'quiz' | 'event'. */
  what?: 'assignment' | 'quiz' | 'event' | 'sheet';
  source: InboxSource;
  moduleId?: ModuleId;
  title: string;
  /** One plain-English line. */
  detail: string;
  /** When it happened (release / change time) or, for deadlines, the due time. */
  date?: ISODateTime;
  dueStatus?: DueStatus;
  /** Present when a deadline risk is attached. */
  severity?: RiskSeverity;
  risk?: DeadlineRisk;
  urgent: boolean;
  status: InboxStatus;
  /** Link to the original page or recording. */
  url?: string;
  resourceId?: string;
  lectureId?: string;
  sheetId?: string;
  /** True when the work is already in the planner (lecture or sheet exists). */
  inPlan: boolean;
  /** True when "Add to plan" would create a sheet. */
  canAddToPlan: boolean;
}

export interface InboxInput {
  state: AppState;
  ext: ExtensionData | null;
  library: LibraryResource[];
  risks: DeadlineRisk[];
  now: ISODateTime | Date;
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** A recording / resource counts as 'new' (not just unread) for this long. */
export const NEW_WINDOW_MS = 48 * HOUR;
const RECORDING_WINDOW_MS = 21 * DAY;
const RESOURCE_WINDOW_MS = 14 * DAY;
const CHANGE_WINDOW_MS = 30 * DAY;
const OVERDUE_WINDOW_MS = 7 * DAY;
const URGENT_DUE_MS = 48 * HOUR;
/** Resources first seen within this long of the oldest one are the initial import, not news. */
const INITIAL_IMPORT_MS = 10 * 60_000;

/** Timestamp in ms. A bare 'YYYY-MM-DD' (a due day) means the end of that local day. */
const ts = (iso: string | undefined): number => {
  if (!iso) return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59).getTime() : Date.parse(iso);
};

export function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(is|are)\s+(due|open|closes?|opens?)\b/g, ' ')
    .replace(/\b(due|closes?|opens?|opened)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Moodle course-module id from a /mod/<type>/view.php?id=N url. */
function cmidOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const m = /\/mod\/[a-z_]+\/[a-z_]+\.php\?(?:[^#]*&)?id=(\d+)/i.exec(url);
  return m?.[1];
}

function fmtMin(min: number): string {
  const t = Math.max(0, Math.round(min));
  const h = Math.floor(t / 60);
  const m = t % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function severityOf(level: DeadlineRisk['level']): RiskSeverity | undefined {
  if (level === 'tight') return 'watch';
  if (level === 'at-risk') return 'high';
  if (level === 'impossible' || level === 'overdue') return 'urgent';
  return undefined;
}

function riskDetail(r: DeadlineRisk): string {
  if (r.level === 'overdue') return 'Past its due date and not finished.';
  if (r.shortfallMin > 0) {
    return `Needs ${fmtMin(r.requiredMin)} of work, ${fmtMin(r.availableMin)} available: ${fmtMin(r.shortfallMin)} short.`;
  }
  return `Needs ${fmtMin(r.requiredMin)} of work, ${fmtMin(r.availableMin)} available: little slack.`;
}

function sheetMatches(sheet: ProblemSheet, ids: { resourceId?: string; url?: string; title: string; moduleId?: ModuleId }): boolean {
  if (ids.resourceId && sheet.resourceId === ids.resourceId) return true;
  if (ids.url && sheet.url && sheet.url === ids.url) return true;
  const t = normTitle(ids.title);
  return !!t && normTitle(sheet.title) === t && (!ids.moduleId || sheet.moduleId === ids.moduleId);
}

export function findExistingSheet(
  sheets: ProblemSheet[],
  ids: { resourceId?: string; url?: string; title: string; moduleId?: ModuleId },
): ProblemSheet | undefined {
  return sheets.find((s) => sheetMatches(s, ids));
}

interface Draft extends Omit<InboxItem, 'status' | 'stateKey' | 'urgent' | 'aliases'> {
  version?: string;
  aliases?: string[];
}

export function deriveInbox(input: InboxInput): InboxItem[] {
  const { state, ext, library, risks } = input;
  const nowMs = input.now instanceof Date ? input.now.getTime() : Date.parse(input.now);
  const seen = state.inbox?.seen ?? {};
  const dismissed = state.inbox?.dismissed ?? {};

  const modByCourse = new Map<number, ModuleId>();
  const modBySection = new Map<string, ModuleId>();
  for (const m of state.modules) {
    if (m.moodleCourseId !== undefined) modByCourse.set(m.moodleCourseId, m.id);
    if (m.echoSectionId) modBySection.set(m.echoSectionId, m.id);
  }

  const drafts: Draft[] = [];

  /* ---- recordings that became available ---- */
  const lecturesByEcho = new Map(state.lectures.filter((l) => l.echoLessonId).map((l) => [l.echoLessonId as string, l]));
  for (const sec of Object.values(ext?.echoSections ?? {})) {
    const moduleId = modBySection.get(sec.sectionId);
    for (const les of sec.lessons) {
      if (les.future) continue;
      const when = les.endISO ?? les.startISO;
      const whenMs = ts(when);
      if (!when || Number.isNaN(whenMs)) continue; // never invent a release time
      if (nowMs - whenMs > RECORDING_WINDOW_MS || whenMs > nowMs) continue;
      const lec = lecturesByEcho.get(les.lessonId);
      if (lec?.done) continue; // nothing left to do
      drafts.push({
        id: `echo-new:${les.lessonId}`,
        kind: 'recording',
        source: 'echo',
        moduleId: moduleId ?? lec?.moduleId,
        title: les.title,
        detail: lec ? 'Recording available. It is in your plan.' : 'Recording available.',
        date: when,
        url: les.url,
        lectureId: lec?.id,
        inPlan: !!lec,
        canAddToPlan: false,
      });
    }
  }

  /* ---- Moodle deadlines and assignments ---- */
  const courses = new Map<number, MoodleCourseSnapshot>((ext?.moodle?.courses ?? []).map((c) => [c.id, c]));
  const scrapedAt = ext?.moodle?.scrapedAt;

  interface Dl {
    id: string;
    what: 'assignment' | 'quiz' | 'event';
    courseId?: number;
    title: string;
    url?: string;
    dueISO?: string;
    cmid?: string;
    aliases: string[];
  }
  const dls: Dl[] = [];
  const keysOf = (d: { courseId?: number; cmid?: string; title: string }): string[] => {
    const ks = [`t:${d.courseId ?? ''}:${normTitle(d.title)}`];
    if (d.cmid) ks.unshift(`cm:${d.cmid}`);
    return ks;
  };
  const byKey = new Map<string, Dl>();
  const find = (d: Dl) => keysOf(d).map((k) => byKey.get(k)).find(Boolean);
  const register = (d: Dl) => {
    for (const k of keysOf(d)) if (!byKey.has(k)) byKey.set(k, d);
    dls.push(d);
  };

  for (const e of ext?.moodle?.events ?? ([] as MoodleEvent[])) {
    const dl: Dl = {
      id: `moodle-event:${e.id}`,
      what: e.modulename === 'quiz' ? 'quiz' : e.modulename === 'assign' ? 'assignment' : 'event',
      courseId: e.courseId,
      title: e.name,
      url: e.url,
      dueISO: e.dueISO,
      cmid: cmidOf(e.url),
      aliases: [],
    };
    const dup = find(dl);
    if (dup) {
      dup.aliases.push(dl.id);
      continue;
    }
    register(dl);
  }
  for (const c of ext?.moodle?.courses ?? []) {
    for (const it of c.items as MoodleItem[]) {
      if (it.kind !== 'assignment' && it.kind !== 'quiz') continue;
      const dl: Dl = {
        id: `moodle-item:${c.id}:${it.id}`,
        what: it.kind,
        courseId: c.id,
        title: it.title,
        url: it.url,
        dueISO: it.dueISO,
        cmid: /^\d+$/.test(it.id) ? it.id : cmidOf(it.url),
        aliases: [],
      };
      const existing = find(dl);
      if (existing) {
        existing.aliases.push(dl.id);
        existing.courseId ??= dl.courseId;
        existing.url ??= dl.url;
        existing.dueISO ??= dl.dueISO;
        continue;
      }
      register(dl);
    }
  }

  // Risks: attach to a matching deadline where possible, otherwise they stand alone.
  const usedRisks = new Set<string>();
  const riskFor = new Map<Dl, DeadlineRisk>();
  const sheetsById = new Map(state.sheets.map((s) => [s.id, s]));
  for (const r of risks) {
    if (severityOf(r.level) === undefined) continue;
    let match = dls.find((d) => d.id === r.id || d.aliases.includes(r.id));
    if (!match) {
      const sh = sheetsById.get(r.id);
      if (sh) {
        match = dls.find((d) => {
          const mod = d.courseId !== undefined ? modByCourse.get(d.courseId) : undefined;
          return (
            (!!sh.url && sh.url === d.url) ||
            (normTitle(sh.title) === normTitle(d.title) && (!mod || mod === sh.moduleId))
          );
        });
      }
    }
    if (match && !riskFor.has(match)) {
      riskFor.set(match, r);
      usedRisks.add(r.id);
    }
  }

  for (const d of dls) {
    const dueMs = ts(d.dueISO);
    const hasDue = !!d.dueISO && !Number.isNaN(dueMs);
    if (hasDue && nowMs - dueMs > OVERDUE_WINDOW_MS) continue; // stale
    const moduleId = d.courseId !== undefined ? modByCourse.get(d.courseId) : undefined;
    const sheet = findExistingSheet(state.sheets, { url: d.url, title: d.title, moduleId });
    // A date the user set on their own sheet wins over the imported one.
    const userDue = sheet?.dueDate;
    let date = d.dueISO;
    let dueStatus: DueStatus = hasDue ? 'confirmed' : 'missing';
    let overridden = false;
    // Compare local days: a deadline just after midnight is a different UTC date.
    if (userDue && (!hasDue || userDue !== toISODate(new Date(dueMs)))) {
      date = userDue;
      dueStatus = hasDue ? 'confirmed' : 'estimated';
      overridden = true;
    }
    const effMs = ts(date);
    if (date && !Number.isNaN(effMs) && effMs < nowMs && !sheet?.done) dueStatus = 'overdue';
    if (sheet?.done) continue; // finished: not an inbox matter
    const r = riskFor.get(d);
    const sev = r ? severityOf(r.level) : undefined;
    const label = d.what === 'quiz' ? 'Quiz' : d.what === 'assignment' ? 'Assignment' : 'Deadline';
    let detail = date ? `${label} on Moodle.` : `${label} on Moodle. No due date is published yet.`;
    if (overridden) detail = `${label}. Due date set by you.`;
    if (r) detail = riskDetail(r);
    drafts.push({
      id: d.id,
      aliases: d.aliases,
      kind: 'deadline',
      what: d.what,
      source: 'moodle',
      moduleId: moduleId ?? sheet?.moduleId,
      title: d.title,
      detail,
      date: date ?? scrapedAt,
      dueStatus: date ? dueStatus : 'missing',
      severity: sev,
      risk: r,
      url: d.url,
      sheetId: sheet?.id,
      inPlan: !!sheet,
      canAddToPlan: !sheet && d.what !== 'event' && !!(moduleId),
      version: `${date ?? 'none'}|${r?.level ?? ''}`,
    });
  }

  /* ---- standalone deadline risks ---- */
  for (const r of risks) {
    const sev = severityOf(r.level);
    if (!sev || usedRisks.has(r.id)) continue;
    drafts.push({
      id: `deadline-risk:${r.id}`,
      aliases: [],
      kind: 'risk',
      source: 'planner',
      moduleId: r.moduleId ?? sheetsById.get(r.id)?.moduleId,
      title: r.title,
      detail: riskDetail(r),
      date: r.dueDate,
      dueStatus: r.level === 'overdue' ? 'overdue' : r.confirmed ? 'confirmed' : 'estimated',
      severity: sev,
      risk: r,
      sheetId: sheetsById.has(r.id) ? r.id : undefined,
      inPlan: true,
      canAddToPlan: false,
      version: r.level,
    });
  }

  /* ---- library resources ---- */
  const live = library.filter((r) => !state.resourceEdits?.[r.id]?.hidden);
  const firstSeen = live.map((r) => ts(r.firstSeenAt)).filter((n) => !Number.isNaN(n));
  const baseline = firstSeen.length ? Math.min(...firstSeen) : NaN;
  for (const r of live) {
    const moduleId = r.moduleId ?? modByCourse.get(r.courseId);
    const sheetLike = r.kind === 'sheet';
    const sheet = findExistingSheet(state.sheets, { resourceId: r.id, url: r.url, title: r.title, moduleId });
    const base = {
      source: 'library' as const,
      moduleId,
      title: r.title,
      url: r.url,
      resourceId: r.id,
      sheetId: sheet?.id,
    };
    const firstMs = ts(r.firstSeenAt);
    const lastMs = ts(r.lastSeenAt);
    if (r.removed) {
      if (!Number.isNaN(lastMs) && nowMs - lastMs <= CHANGE_WINDOW_MS) {
        drafts.push({
          ...base,
          id: `res-removed:${r.id}`,
          aliases: [],
          kind: 'removed',
          detail: r.cached ? 'No longer on Moodle. Your offline copy is kept.' : 'No longer on Moodle.',
          date: r.lastSeenAt,
          inPlan: !!sheet,
          canAddToPlan: false,
        });
      }
      continue;
    }
    const prev = r.cached?.previous;
    if (r.cached && prev && prev.length > 0) {
      const cachedMs = ts(r.cached.cachedAt);
      if (!Number.isNaN(cachedMs) && nowMs - cachedMs <= CHANGE_WINDOW_MS) {
        drafts.push({
          ...base,
          id: `res-changed:${r.id}:${r.cached.hash}`,
          aliases: [],
          kind: 'changed',
          detail: 'The file was updated on Moodle. The new version is saved.',
          date: r.cached.cachedAt,
          inPlan: !!sheet,
          canAddToPlan: false,
        });
      }
    }
    const initial = !Number.isNaN(baseline) && firstMs - baseline < INITIAL_IMPORT_MS;
    if (!initial && !Number.isNaN(firstMs) && nowMs - firstMs <= RESOURCE_WINDOW_MS) {
      // Released solutions are named after the sheet they belong to, attempted or not.
      const solved =
        r.kind === 'solutions'
          ? (state.sheets.find((s) => s.solutionResourceId === r.id) ??
            state.sheets.find((s) => {
              if (s.moduleId !== moduleId) return false;
              const m = matchSolution(state, live, s.id);
              return m.confidence === 'high' && m.item?.id === r.id;
            }))
          : undefined;
      drafts.push({
        ...base,
        ...(solved ? { title: `Solutions released for ${solved.title}`, sheetId: solved.id } : {}),
        id: `res-new:${r.id}`,
        aliases: [],
        kind: 'resource',
        detail: solved
          ? `${r.title} on Moodle.`
          : sheet
            ? 'New on Moodle. It is in your plan.'
            : `New ${r.kind === 'other' ? 'resource' : r.kind === 'notes' ? 'lecture notes' : r.kind} on Moodle.`,
        date: r.firstSeenAt,
        inPlan: !!(sheet ?? solved),
        canAddToPlan: !sheet && sheetLike && !!moduleId,
      });
    }
  }

  /* ---- finish: status, stateKey, dedupe, changed-due detection, sort ---- */
  const byId = new Map<string, Draft>();
  for (const d of drafts) if (!byId.has(d.id)) byId.set(d.id, d);

  const items: InboxItem[] = [];
  for (const d of byId.values()) {
    const stateKey = d.version !== undefined ? `${d.id}#${d.version}` : d.id;
    const keys = [stateKey, ...(d.aliases ?? [])];
    const marked = (m: Record<string, string>) => keys.some((k) => k in m);
    let dueStatus = d.dueStatus;
    // Same deadline, different date than the one you last saw or dismissed.
    if (d.version !== undefined) {
      const prefix = `${d.id}#`;
      const prior = [...Object.keys(seen), ...Object.keys(dismissed)].some((k) => k.startsWith(prefix) && k !== stateKey);
      if (prior && !marked(seen) && !marked(dismissed) && dueStatus !== 'overdue' && dueStatus !== 'missing') {
        dueStatus = 'changed';
      }
    }
    const dateMs = ts(d.date);
    const urgentDue =
      d.kind === 'deadline' && !Number.isNaN(dateMs) && dateMs - nowMs <= URGENT_DUE_MS && d.dueStatus !== 'missing';
    const urgent = dueStatus === 'overdue' || d.severity === 'high' || d.severity === 'urgent' || urgentDue;
    let status: InboxStatus;
    if (marked(dismissed)) status = 'dismissed';
    else if (marked(seen)) status = 'seen';
    else if (!Number.isNaN(dateMs) && dateMs <= nowMs && nowMs - dateMs <= NEW_WINDOW_MS) status = 'new';
    else status = 'unread';
    if (status === 'unread' && d.kind === 'deadline' && !Number.isNaN(dateMs) && dateMs > nowMs) status = 'new';
    const { version: _v, aliases, ...rest } = d;
    void _v;
    items.push({ ...rest, aliases: aliases ?? [], dueStatus, stateKey, urgent, status });
  }

  return items.sort((a, b) => compare(a, b, nowMs));
}

function sevRank(s: RiskSeverity | undefined): number {
  return s === 'urgent' ? 3 : s === 'high' ? 2 : s === 'watch' ? 1 : 0;
}

/** Urgent first (worst risk, then soonest due); then upcoming deadlines soonest first; then newest first. */
function compare(a: InboxItem, b: InboxItem, nowMs: number): number {
  const tier = (i: InboxItem) => (i.urgent ? 0 : i.kind === 'deadline' && ts(i.date) > nowMs ? 1 : 2);
  const ta = tier(a);
  const tb = tier(b);
  if (ta !== tb) return ta - tb;
  const da = ts(a.date);
  const db = ts(b.date);
  const na = Number.isNaN(da) ? -Infinity : da;
  const nb = Number.isNaN(db) ? -Infinity : db;
  if (ta === 0) {
    const s = sevRank(b.severity) - sevRank(a.severity);
    if (s) return s;
    if (na !== nb) return na - nb;
  } else if (ta === 1) {
    if (na !== nb) return na - nb;
  } else if (na !== nb) {
    return nb - na;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Items the user still has to look at: not seen, not dismissed. */
export function unreadCount(items: InboxItem[]): number {
  return items.filter((i) => i.status === 'new' || i.status === 'unread').length;
}
