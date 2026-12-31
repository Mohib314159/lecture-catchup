/**
 * Shared data model. This file is the contract between the scheduler (core),
 * the dashboard (web) and the browser extension (extension).
 * Change it only deliberately: every package imports from here.
 */
import type { ExamPaper, Grasp } from './exam';


/** Calendar date in local time, 'YYYY-MM-DD'. */
export type ISODate = string;
/** Full timestamp, ISO 8601. */
export type ISODateTime = string;
export type ModuleId = string;

export interface Module {
  id: ModuleId;
  /** Optional Warwick module code, e.g. 'MA270'. Used to auto-link Moodle courses. */
  code?: string;
  name: string;
  /** Hex colour, e.g. '#7C8CF8'. The only saturated colour a module gets in the UI. */
  color: string;
  /** 1 = low, 2 = normal, 3 = high. Higher priority modules get scheduled earlier. */
  priority: 1 | 2 | 3;
  /** Playback speed used for lectures in this module, e.g. 2 means 60 min recorded = 30 min watching. */
  playbackSpeed: number;
  /**
   * Extra time on top of watching for pausing, rewinding and writing notes,
   * as a fraction of watch time. 0.35 means 30 min watching takes 40.5 min.
   */
  overhead: number;
  /** Echo360 section id (UUID) this module's recordings live in, if linked. */
  echoSectionId?: string;
  /** Moodle course id, if linked. */
  moodleCourseId?: number;
  archived?: boolean;
  /** Set when discovery archived it as another academic year's module (it un-archives itself if the course is included again). */
  autoArchived?: 'other-year';
  /**
   * How the module came to exist. 'moodle' / 'echo360': discovered automatically (no manual setup).
   * 'sample': demo data, never real progress. Missing on older data (treated as 'manual').
   */
  origin?: 'moodle' | 'echo360' | 'manual' | 'sample';
}

export type ItemSource = 'manual' | 'echo360' | 'moodle';

export interface Lecture {
  /** The lecture-notes document (and page) most relevant to this lecture. A manual choice is never replaced. */
  notesLink?: NotesLink;
  /** Created by the demo sample (sampleState). Never counts as real progress; removed when real data arrives. */
  sample?: true;
  id: string;
  moduleId: ModuleId;
  /** 1-based order within the module. Lectures are studied in this order. */
  index: number;
  title: string;
  /** Recorded length at 1x, in minutes. Until durationVerified is true this is the scheduled/estimated length. */
  durationMin: number;
  /** 0..1, UNIQUE coverage of the recording (union of played intervals / duration). Never inflated by completion. */
  watchedFraction: number;
  /**
   * 0..1, progress the user reported by ticking part of a planned block in the app ("Lecture 5, part 1 of 2").
   * The tracker never writes it and it never counts as measured coverage; planning uses
   * max(watchedFraction, manualFraction) via lectureProgress().
   */
  manualFraction?: number;
  /** Completion status. Completion is NOT proof of coverage: see `completion.source`. */
  done: boolean;
  doneAt?: ISODateTime;
  /** How and when the lecture was last marked complete (present while done). */
  completion?: Completion;
  /**
   * Last time completion changed from ANY source (app tick, overlay button, auto rule, undo).
   * A tracker completion event is applied only if its `at` is later than this, so a manual
   * undo is never reversed by an unchanged automatic record.
   */
  completionChangedAt?: ISODateTime;
  /** True once the real media duration was measured from the video element. */
  durationVerified?: boolean;
  /** Resume position in recording seconds (where you left off, NOT the furthest point). */
  positionSec?: number;
  /** Actual active watching minutes measured by the extension (wall clock, includes rewatching). */
  watchActiveMin?: number;
  /** Actual study minutes spent on this lecture so far (tracked or logged). */
  actualMin?: number;
  source: ItemSource;
  echoLessonId?: string;
  /** Link that opens the recording. */
  url?: string;
  /** When the lecture was originally given. */
  recordedAt?: ISODateTime;
  /**
   * What Echo360's own Viewed / Not viewed marker suggests about a PAST lecture (see history.ts).
   * Display and suggestion only: it is kept apart from `watchedFraction` (measured coverage),
   * `manualFraction` and `done`, never counts toward study time, and changes no plan numbers until
   * the user confirms it ("Mark as watched"), which is then an ordinary completion with source
   * 'import' and origin 'echo-history'.
   */
  history?: LectureHistory;
}

/** Historical progress inferred from Echo360 (stored on Lecture.history). */
export interface LectureHistory {
  status: 'likely-done' | 'uncertain';
  /** 0..100: Echo360's real percentage when the page exposed one; never derived from `viewed`. */
  percent?: number;
  source: 'echo-viewed';
  /** When the class list was read (the snapshot's scrapedAt). */
  seenAt: ISODateTime;
  /** The user's answer: 'done' = confirmed watched, 'not-done' = "not watched" (never suggested again). */
  confirmed?: 'done' | 'not-done';
  confirmedAt?: ISODateTime;
}

export interface ProblemSheet {
  /** Created by the demo sample (sampleState). Never counts as real progress; removed when real data arrives. */
  sample?: true;
  id: string;
  moduleId: ModuleId;
  title: string;
  /** Estimated total minutes to complete the sheet. */
  estMin: number;
  /** Index of the last lecture the sheet needs. The sheet is not scheduled before that lecture. */
  afterLecture?: number;
  dueDate?: ISODate;
  /** 0..1 */
  progress: number;
  done: boolean;
  doneAt?: ISODateTime;
  actualMin?: number;
  source: ItemSource;
  url?: string;
  /** Library resource (PDF) the user or the matcher linked to this sheet. A manual link is never overwritten. */
  resourceId?: string;
  resourceLink?: 'manual' | 'auto';
  /** Questions on the sheet. When present (and progressOverride is not set) progress is computed from them. */
  questions?: SheetQuestion[];
  /** True if the user set `progress` by hand; question statuses then do not change it. */
  progressOverride?: boolean;
  /** Workspace resume state. */
  lastPage?: number;
  selectedQuestionId?: string;
  /** Question detection ran on this PDF (once per resource; re-run only on request). */
  /** `hash` is the file that was read, so a replaced PDF is noticed (absent on older data). */
  questionsDetectedFrom?: { resourceId: string; hash?: string; at: ISODateTime; count: number };
  /** Released solutions PDF for this sheet: matched automatically or chosen by the user (a manual choice is kept). */
  solutionResourceId?: string;
  solutionLink?: 'manual' | 'auto';
  /** When the user deliberately revealed the solutions. */
  solutionRevealedAt?: ISODateTime;
  /** The lecture-notes document (and page) most relevant to this sheet. A manual choice is never replaced. */
  notesLink?: NotesLink;
  /** `progress` when the sheet was ticked part way through, so that unticking gives it back. */
  progressBefore?: number;
}

/** A lecture or sheet's most relevant lecture-notes PDF, found automatically or chosen by the user. */
export interface NotesLink {
  resourceId: string;
  /** 1-based page in that PDF, when known. */
  page?: number;
  source: 'auto' | 'manual';
  at: ISODateTime;
}

export type QuestionStatus =
  | 'not-started'
  | 'attempting'
  | 'solved'
  | 'solved-with-help'
  | 'stuck'
  | 'skipped'
  | 'needs-revision';

export interface SheetQuestion {
  id: string;
  /** e.g. '1', '1a', '2(ii)' */
  label: string;
  status: QuestionStatus;
  /** 1 (easy) .. 5 (very hard), the user's own rating. */
  difficulty?: 1 | 2 | 3 | 4 | 5;
  /** 1 (no idea) .. 5 (fully confident). */
  confidence?: 1 | 2 | 3 | 4 | 5;
  note?: string;
  /** Active seconds spent on this question (timer, excluding pauses and idle). */
  activeSec: number;
  /** When each help level was unlocked/requested. Chat contents are never stored. */
  hints?: { level: 1 | 2 | 3; at: ISODateTime }[];
  /** A hint/lesson the user chose to save. */
  savedHint?: string;
  updatedAt?: ISODateTime;
  /** PDF page (1-based) where the question starts, when known. */
  page?: number;
  /** Detected from the sheet PDF's text, or added/edited by hand (a manual question is never replaced by detection). */
  origin?: 'detected' | 'manual';
  /** Label of the parent question for a subquestion ('1' for '1(a)'). */
  parentLabel?: string;
  /** Lap-timer history, oldest first. `activeSec` stays the running total of all laps. */
  laps?: QuestionLap[];
  /** Local date (YYYY-MM-DD) to try this attempted/skipped question again; '9999-12-31' means dismissed. Unset: last attempt + N days. */
  revisitAt?: string;
  /** What a 'solved-with-help' question needed. Unset (older records): not said. */
  help?: 'hint' | 'solution';
  /** Notes linked to this question alone; without one the sheet's are used. */
  notesLink?: NotesLink;
}

/** One lap of the sheet lap timer: the time spent on a question until Solved / Attempted / Skip. */
export interface QuestionLap {
  startedAt: ISODateTime;
  endedAt: ISODateTime;
  /** Active seconds in this lap (explicit pauses excluded; inactivity is NOT excluded: work on paper counts). */
  sec: number;
  outcome: 'solved' | 'attempted' | 'skipped';
  /** Optional 1..5 difficulty given at the end of the lap. */
  difficulty?: 1 | 2 | 3 | 4 | 5;
}

export type CompletionSource =
  /** Unique coverage crossed the threshold (e.g. 90%). */
  | 'coverage'
  /** Reached the final-minutes window with auto-tick on. */
  | 'final-window'
  /** Mark complete button on the player overlay. */
  | 'overlay'
  /** Checkbox/button in the dashboard. */
  | 'app'
  /** "Completed through lecture N" bulk action. */
  | 'bulk'
  /** Imported from a backup, CSV or prior progress. */
  | 'import';

export interface Completion {
  source: CompletionSource;
  at: ISODateTime;
  /** Id of the tracker event that caused it, if any. */
  eventId?: string;
  /** Set when the user confirmed a suggestion from Echo360's Viewed history (source is 'import'). */
  origin?: 'echo-history';
}

/** An imported calendar. The ICS text is not stored; only its busy blocks are. */
/** One timetabled class on one day. */
export interface TimetableClass {
  date: ISODate;
  /** Minutes after local midnight. */
  start: number;
  end: number;
  /** Module code, e.g. 'MA270'. */
  code: string;
  /** 'lecture' is the only type with a recording. 'class': the calendar did not say. */
  type: 'lecture' | 'seminar' | 'practical' | 'class';
  place?: string;
}

export interface CalendarFeed {
  id: string;
  name: string;
  url?: string;
  importedAt: ISODateTime;
  eventCount: number;
  /** Busy intervals per local date, minutes after midnight [start, end), merged. Clipped to the study window only when summed. */
  blocks?: Record<ISODate, [number, number][]>;
  /** `blocks` without the lectures, for when prefs.workFromHome is on. Missing when the calendar has no lectures. */
  homeBlocks?: Record<ISODate, [number, number][]>;
  /** University classes found in the calendar (events with a module code). Other events keep their busy time only. */
  classes?: TimetableClass[];
  /** Date range the import covered (inclusive). */
  from?: ISODate;
  to?: ISODate;
  /** Events skipped because their repeat rule is not supported (only their first occurrence was used). */
  unsupported?: number;
}

/** Minutes available per weekday. Index 0 = Sunday ... 6 = Saturday (JS Date.getDay()). */
export type WeeklyMinutes = [number, number, number, number, number, number, number];

export interface Availability {
  weekly: WeeklyMinutes;
  /** Specific dates that differ from the weekly pattern (0 = day off). */
  overrides: Record<ISODate, number>;
  /**
   * Busy minutes per date from imported calendars, subtracted from that day's capacity
   * (after overrides; never below 0). Recomputed on each calendar import, never summed twice.
   */
  busy?: Record<ISODate, number>;
}

export interface PlanSettings {
  /** First day of the catch-up plan. */
  startDate: ISODate;
  /** Target length in weeks. Target date = startDate + targetWeeks * 7 - 1 (inclusive). */
  targetWeeks: number;
  /** Comfortable range of lecture study minutes per day, e.g. [240, 300]. */
  lectureBand: [number, number];
  /** Comfortable range of problem-sheet minutes per day, e.g. [180, 240]. */
  sheetBand: [number, number];
  /** Smallest piece a problem sheet is split into, in minutes. */
  minChunkMin: number;
  /** Aim to finish this many days before the target date. */
  bufferDays: number;
  /** Questions due for another look take time in the plan. The value is how many days after the last attempt they come back. Absent: not counted. */
  countRevisit?: number;
}

export type TaskKind = 'lecture' | 'sheet';

/** A block of actual work done (from the focus timer, the extension, or a checkbox). */
export interface StudySession {
  /** Created by the demo sample (sampleState). Never counts as real progress; removed when real data arrives. */
  sample?: true;
  id: string;
  date: ISODate;
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  minutes: number;
  startedAt?: ISODateTime;
  endedAt?: ISODateTime;
  /** For sheet sessions from the workspace: the question worked on. */
  questionId?: string;
  source: 'timer' | 'extension' | 'manual' | 'workspace';
}

/* ------------------------------------------------------------------ */
/* Notes, bookmarks, confusion                                         */
/* ------------------------------------------------------------------ */

export type NoteTarget =
  | { kind: 'lecture'; id: string; sec?: number }
  | { kind: 'sheet'; id: string; questionId?: string; page?: number }
  | { kind: 'resource'; id: string; page?: number }
  | { kind: 'module'; id: ModuleId }
  | { kind: 'general' };

export type BookmarkTag = 'definition' | 'theorem' | 'proof' | 'example' | 'difficult' | 'unclear' | 'other';

export interface Bookmark {
  id: string;
  lectureId: string;
  /** Recording seconds. */
  sec: number;
  label?: string;
  tag?: BookmarkTag;
  createdAt: ISODateTime;
}

export interface Note {
  id: string;
  target: NoteTarget;
  /** Markdown with $...$ / $$...$$ LaTeX. */
  body: string;
  /** Weak-topic flag. */
  weak?: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Confusion {
  id: string;
  target: NoteTarget;
  /** What is unclear and why. */
  text: string;
  confidence?: 1 | 2 | 3 | 4 | 5;
  resolved: boolean;
  resolvedAt?: ISODateTime;
  /** Date of a small review task the user chose to schedule. */
  reviewOn?: ISODate;
  createdAt: ISODateTime;
}

/* ------------------------------------------------------------------ */
/* Preferences (not plan settings)                                     */
/* ------------------------------------------------------------------ */

export interface Preferences {
  /** Set once the full-screen default has been switched on for existing data (then the user's choice stands). */
  fullscreenDefaultApplied?: boolean;
  /** The outro and the jump to the next lecture were switched off once for existing data (see migrate.ts). */
  outroOffApplied?: boolean;
  /**
   * Overrides for automatic module discovery. By default a Moodle course becomes a module when it
   * looks like a taught module (Warwick module code, or an Echo360 link). These lists win over that.
   */
  discovery?: {
    /** Moodle course ids never turned into modules (the user removed or excluded them). */
    excludedCourseIds?: number[];
    /** Moodle course ids always turned into modules, even without a module code or Echo360 link. */
    includedCourseIds?: number[];
  };
  tracking: {
    /** Unique coverage fraction that auto-completes a lecture. Default 0.9. */
    coverageThreshold: number;
    /** The outro in minutes, scaled down for short recordings. Default 0: a lecture runs to its real end. */
    finalWindowMin: number;
    /** Show the completion prompt when entering the final window. Default true. */
    finalWindowPrompt: boolean;
    /** Auto-tick on entering the final window (without an outro: at the end). Default true (DEFAULT_PREFS); never after an explicit undo of that lecture. */
    autoTickFinalWindow: boolean;
    /** Auto-tick only if at least this much was covered first (0 = position alone is enough). Default 0.5. */
    autoTickMinCoverage: number;
    /** Skip the first N minutes of a fresh long recording (0 = off). Default 5. */
    skipIntroMin?: number;
    /** Intro skipping applies only to recordings longer than this many minutes. Default 15. */
    skipIntroMinDurationMin?: number;
    /** When the recording ends (or reaches its outro), count down and open the next lecture. Default false. */
    autoAdvance?: boolean;
    /** Seconds of that countdown. Default 8. */
    autoAdvanceDelaySec?: number;
    /** Write the minutes left on the dot. Default false: a countdown in view puts pressure on. */
    minutesOnDot?: boolean;
    /**
     * Intro of a long recording: 'auto' jumps past it on a fresh start (with an undo chip), 'button' shows a
     * Skip intro button during it, 'off' does neither. Default 'auto' ('off' when skipIntroMin is 0). See coverage.ts.
     */
    introMode?: 'auto' | 'button' | 'off';
    /** Intro / outro minutes for one module's lectures, overriding skipIntroMin / finalWindowMin. Missing = global. */
    moduleOverrides?: Record<ModuleId, { introMin?: number; outroMin?: number }>;
    /** Watched % counts only the content between the intro and the final minutes (the outro). Default true. */
    contentCoverage?: boolean;
  };
  playback: {
    /** Fallback speed when a module has none. Default 2. */
    defaultSpeed: number;
    /** Apply the module's playbackSpeed automatically on Echo360. Default true. */
    applyModuleSpeed: boolean;
  };
  desktop: {
    /** Open/prepare Moodle and Echo360 in a managed background window on launch. Default true. */
    prepareSitesOnLaunch: boolean;
    /** Open the lecture study window fullscreen, every time a lecture is opened. Default true. */
    studyFullscreen: boolean;
    /** After completing a lecture, return to the dashboard after a cancelable countdown. Default true. */
    autoReturn: boolean;
    autoReturnSec: number;
    /** Open the app window when the browser starts. Default false (opt-in). */
    openOnBrowserStart: boolean;
  };
  library: {
    /** Modules whose PDFs are cached automatically (opt-in). */
    autoCacheModules: ModuleId[];
    /** Cache size cap in MB. Default 500. */
    maxCacheMB: number;
    /** Hide solutions until the user asks. Default true. */
    hideSolutions: boolean;
    /**
     * Download every PDF of every Moodle course linked to a module after each sync (default true).
     * When true, `autoCacheExcluded` lists the modules opted out; when false, only `autoCacheModules` are cached.
     */
    autoCacheAll?: boolean;
    /** Modules opted out of automatic downloads while `autoCacheAll` is on. */
    autoCacheExcluded?: ModuleId[];
    /**
     * When a sheet's solutions can be opened without asking: never ('ask', the default), once a question
     * on the sheet is finished, or always. A match that is only a guess always asks.
     */
    solutionReveal?: 'ask' | 'finished' | 'always';
  };
  tutor: {
    enabled: boolean;
    /** Active minutes on a question before each help level unlocks. Default [10, 20, 40]. */
    unlockMin: [number, number, number];
  };
  /** Lectures are watched from the recording: they stop taking study time, other classes still do. Missing = off. */
  workFromHome?: boolean;
  /** Local lecture transcript library (docs/TRANSCRIPTS.md). Opt-in: a missing value means off. */
  transcripts?: {
    save: boolean;
    /** Times go with copied and downloaded text. A missing value means off. */
    times?: boolean;
  };
  /** Look of the dashboard. Optional: a missing value means look 'band' and palette 'night'. */
  appearance?: {
    /**
     * Layout of Today and of the menu: 'band' (default: the next task in its module's colour, menu along the
     * top), 'pad' (a tear-off pad, always on light paper), 'proof' (typeset like a LaTeX paper, also light) or 'classic' (the first layout, menu down the side).
     */
    look?: 'band' | 'pad' | 'proof' | 'classic';
    /** Colour palette: 'night' (dark violet, default), 'stone' (warm graphite, teal accent), 'paper' (light). */
    palette?: 'night' | 'stone' | 'paper';
    /** Light or dark version of the pad and LaTeX looks, which leave `palette` alone. Missing = light. */
    shade?: 'light' | 'dark';
  };
}

/* ------------------------------------------------------------------ */
/* Library (Moodle resources)                                          */
/* ------------------------------------------------------------------ */

export type ResourceKind = 'sheet' | 'solutions' | 'notes' | 'slides' | 'handout' | 'other';

/** User edits to an imported library resource. Stored in AppState so they are backed up. */
export interface ResourceEdit {
  title?: string;
  kind?: ResourceKind;
  moduleId?: ModuleId;
  hidden?: boolean;
}

/** One resource found on Moodle. Observed metadata only (no user edits). Stored under STORAGE_KEYS.library. */
export interface LibraryResource {
  /** Stable id: `moodle:<courseId>:<cmid>` or `moodle:<courseId>:<cmid>:<fileName>` for files inside folders. */
  id: string;
  courseId: number;
  /** Module this course is linked to, if known at import time. */
  moduleId?: ModuleId;
  title: string;
  kind: ResourceKind;
  /** Moodle activity type: 'resource' | 'folder' | 'url' | 'page' | 'assign' | ... */
  modType: string;
  /** The Moodle page for this resource (always works as an "open original" fallback). */
  url: string;
  /** Direct file URL (pluginfile.php) if known. */
  fileUrl?: string;
  mimeType?: string;
  /** Course section heading, e.g. 'Week 3'. */
  section?: string;
  week?: number;
  firstSeenAt: ISODateTime;
  /** Last time this resource was seen on Moodle. */
  lastSeenAt: ISODateTime;
  /** Set when a cached copy exists in IndexedDB. */
  cached?: CachedFileInfo;
  /** True if it disappeared from Moodle on the last sync. */
  removed?: boolean;
  /** File name for files inside folders (and imported PDFs). */
  fileName?: string;
  /** Moodle activity completion shown on the course page, if any. */
  completion?: 'complete' | 'incomplete';
  /** Moodle section number (0 = General) and position on the course page, for "Moodle order". */
  sectionNumber?: number;
  position?: number;
}

export interface CachedFileInfo {
  /** SHA-256 hex of the file bytes; also the IndexedDB key. */
  hash: string;
  size: number;
  mimeType: string;
  cachedAt: ISODateTime;
  etag?: string;
  lastModified?: string;
  /** Previous versions kept when the file changed (hashes, newest first). */
  previous?: string[];
  /** Last time the copy was checked against Moodle (conditional request). */
  checkedAt?: ISODateTime;
  /** Moodle file path the copy came from (pluginfile path, no query string; encodes Moodle's file revision). */
  sourceUrl?: string;
  /** True when Moodle has a newer version than this copy (detected but not downloaded yet). */
  stale?: boolean;
}

export interface LibrarySnapshot {
  resources: Record<string, LibraryResource>;
  syncedAt?: ISODateTime;
  /** Courses seen on the last sync (names for grouping resources of courses not linked to a module). */
  courses?: LibraryCourse[];
  /** Listed courses that were not read: another academic year's, or excluded. Their saved files stay but are hidden. */
  outOfScopeCourseIds?: number[];
}

export interface LibraryCourse {
  id: number;
  fullname: string;
  shortname: string;
  url: string;
}

/* ------------------------------------------------------------------ */
/* Sync / auth status (shown in the UI, written by syncers)            */
/* ------------------------------------------------------------------ */

export type SyncState = 'idle' | 'syncing' | 'ok' | 'signed-out' | 'offline' | 'error';

export interface SourceStatus {
  state: SyncState;
  at?: ISODateTime;
  /** Plain-English detail, never containing session keys, cookies or signed URLs. */
  message?: string;
  progress?: { done: number; total: number };
  /** The site could not be reached from this computer at all. Tried again after `nextRetryAt` (epoch ms). */
  unreachable?: boolean;
  nextRetryAt?: number;
}

export interface SyncStatus {
  moodle?: SourceStatus;
  echo?: SourceStatus;
  library?: SourceStatus;
}

/** Current schema version. Bump together with a migration in core/src/migrate.ts. */
export const SCHEMA_VERSION = 3;

export interface AppState {
  /** Schema version; old data is upgraded by migrateState() on load and import. */
  version: number;
  modules: Module[];
  lectures: Lecture[];
  sheets: ProblemSheet[];
  availability: Availability;
  settings: PlanSettings;
  sessions: StudySession[];
  /** Added in v2. migrateState() always fills these. */
  prefs?: Preferences;
  bookmarks?: Bookmark[];
  notes?: Note[];
  confusions?: Confusion[];
  /** Capture ids (CaptureEvent.id) the user deleted after they were merged; mergeCaptures never brings them back. */
  deletedCaptureIds?: string[];
  /** User edits to library resources, keyed by resource id. */
  resourceEdits?: Record<string, ResourceEdit>;
  /** Academic inbox: item id -> when it was seen / dismissed. */
  inbox?: { seen: Record<string, ISODateTime>; dismissed: Record<string, ISODateTime> };
  /** Imported calendar feeds (ICS text is not stored, only parsed busy blocks feed availability.busy). */
  calendars?: CalendarFeed[];
  /**
   * Study window used to count calendar busy time, minutes after local midnight: [start, end).
   * Events outside it do not reduce study time. Default [480, 1320] (08:00–22:00).
   */
  calendarWindow?: [number, number];
  /** Daily achievement summary bookkeeping. */
  summary?: { lastShownFor?: ISODate };
  /** Last "today" a minimum viable day was applied, with the minutes chosen. */
  mvd?: { date: ISODate; minutes: number; taskIds: string[] };
  /**
   * Today's queue adjustments (reorder, skip-for-today, substitutes). Only valid for `date`; a stale date is ignored,
   * so skipped items roll forward on their own because the plan is rebuilt daily. Entries are task keys `${kind}:${refId}`.
   */
  queue?: { date: ISODate; order: string[]; skipped: string[]; added?: string[] };
  /** The plan the student last saw, so that a missed day moves as little of it as possible (core/replan.ts). */
  kept?: KeptPlan;
  /** Past papers and how well each lecture is known, by module (core/exam.ts). Only on this device, like everything here. */
  exams?: Record<ModuleId, ExamPrep>;
  /** True while the state is the built-in sample data and the user has not edited it. */
  isSample?: boolean;
  /** Last time the user changed anything. Used to sync the website and the extension (newest wins). */
  updatedAt?: ISODateTime;
  /** Minutes of part-done blocks ticked off on `date`: they used some of that day's time, though nothing is finished. */
  doneParts?: { date: ISODate; lecture: number; sheet: number };
}

/* ------------------------------------------------------------------ */
/* Scheduler output                                                    */
/* ------------------------------------------------------------------ */

/** A plan as it is saved: which item, on which day, for how many minutes. */
export interface KeptPlan {
  /** The settings it was made with; different settings ask for a new plan. */
  key: string;
  items: [key: string, date: ISODate, minutes: number][];
  /** The day it was made for or last changed. Missing on plans saved before this was written down. */
  day?: ISODate;
}

export interface PlanTask {
  /** Stable id: `${kind}:${refId}:${date}`. */
  id: string;
  date: ISODate;
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  title: string;
  /** Planned study minutes for this block. */
  minutes: number;
  /** Fraction of the whole item this block covers (sheets and long lectures can be split). */
  fraction: number;
  isPartial: boolean;
  /** For lectures: link to the recording. */
  url?: string;
  /** For sheets with a due date: true if this block lands after the due date. */
  late?: boolean;
}

export interface PlanDay {
  date: ISODate;
  tasks: PlanTask[];
  lectureMin: number;
  sheetMin: number;
  /** Minutes available that day. */
  capacityMin: number;
  /** True if the day is after the target date. */
  overTarget: boolean;
  /** Calendar busy minutes already taken off `capacityMin` (set only when > 0). */
  busyMin?: number;
  /** Minutes for questions due for another look, already taken off `capacityMin` (set only when > 0). */
  revisitMin?: number;
}

/** An unfinished item (or the part of one) that the plan could not place. */
export interface UnscheduledItem {
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  title: string;
  /** Minutes of this item that are not in the plan (0 when there is no estimate). */
  remainingMin: number;
  /**
   * no-capacity: no study time at all in the planning horizon. horizon: did not fit in the horizon (maxDays).
   * blocked: waits for lectures that can never be planned. no-estimate: the item has no usable duration/estimate.
   */
  reason: 'no-capacity' | 'horizon' | 'blocked' | 'no-estimate';
}

export interface ModuleForecast {
  moduleId: ModuleId;
  totalLectures: number;
  doneLectures: number;
  remainingLectures: number;
  remainingLectureMin: number;
  totalSheets: number;
  doneSheets: number;
  remainingSheetMin: number;
  /** Day the module's last task is planned, or null if nothing is left. */
  finishDate: ISODate | null;
  onTrack: boolean;
}

export interface Plan {
  /** The 'today' the plan was built for. */
  generatedFor: ISODate;
  targetDate: ISODate;
  /** Date the last planned task lands, or null if nothing is left. */
  finishDate: ISODate | null;
  /** True if everything fits on or before the target date. */
  feasible: boolean;
  /** Minutes of work that do not fit before the target date. */
  shortfallMin: number;
  /** Extra minutes per remaining day needed to hit the target (0 if feasible). */
  extraMinPerDayNeeded: number;
  /** Days of the plan, starting today, until everything is done (may run past the target). */
  days: PlanDay[];
  modules: ModuleForecast[];
  totals: {
    remainingMin: number;
    remainingLectureMin: number;
    remainingSheetMin: number;
    /** Minutes available from today to the target date. */
    capacityToTargetMin: number;
  };
  /** remainingMin / capacityToTargetMin. Above 1 means the target is impossible as set. */
  loadFactor: number;
  /** Plain-English notes, e.g. 'Sheet 4 is due before its lectures can be finished.' */
  warnings: string[];
  /** Unfinished work that is not in `days` (always set by buildPlan; empty when everything is planned). */
  unscheduled?: UnscheduledItem[];
}

export interface PlanOptions {
  /** Ignore the kept plan. */
  fresh?: boolean;
  /** Temporary settings for what-if simulations; the stored settings stay unchanged. */
  settingsOverride?: Partial<PlanSettings>;
  /** Temporary per-module playback speeds for what-if simulations. */
  speedOverride?: Record<ModuleId, number>;
  /** Temporary weekly availability for what-if simulations. */
  weeklyOverride?: WeeklyMinutes;
  /** Learned pace multipliers; if omitted the scheduler computes them from sessions. */
  velocity?: Record<ModuleId, Velocity>;
  /** Hard stop for the simulation, in days from today. Default 180. */
  maxDays?: number;
}

/** Learned pace: actual minutes / estimated minutes. 1 = estimates are right. */
export interface Velocity {
  lecture: number;
  sheet: number;
  /** Number of completed items the estimate is based on. */
  samples: number;
}

/* ------------------------------------------------------------------ */
/* Extension -> dashboard bridge (chrome.storage.local)                */
/* ------------------------------------------------------------------ */

/** chrome.storage.local keys. The dashboard state itself lives under STORAGE_KEYS.state. */
export const STORAGE_KEYS = {
  state: 'lc:state',
  echoSections: 'lc:echoSections',
  watch: 'lc:watch',
  moodle: 'lc:moodle',
  diagnostics: 'lc:diagnostics',
  /** LibrarySnapshot: Moodle resources metadata (file bytes live in IndexedDB, see LIBRARY_DB). */
  library: 'lc:library',
  /** CaptureEvent[]: bookmarks/notes/confusion captured on the Echo360 overlay, merged by the app. */
  captures: 'lc:captures',
  /** SyncStatus */
  syncStatus: 'lc:syncStatus',
  /** Service worker's managed windows/tabs registry (WorkspaceRegistry). */
  workspace: 'lc:workspace',
  /** Rolling automatic backups of AppState (BackupEntry[]), newest first. */
  backups: 'lc:backups',
  /**
   * Record<echoSectionId (lowercase), moodleCourseId>: written by the service worker when an Echo360
   * section page parses in a helper tab it opened from that Moodle course's Echo360 link. Lets the
   * app attach recordings to the right module without name matching.
   */
  echoCourseMap: 'lc:echoCourseMap',
} as const;

/** IndexedDB used for cached files (extension origin). Object store 'files': key = sha256 hex, value = { hash, blob, mimeType, size, storedAt }. */
export const LIBRARY_DB = { name: 'catchup-library', version: 1, files: 'files', text: 'text' } as const;

/** One lecture row scraped from an Echo360 course (section) page. */
export interface EchoLessonSnapshot {
  /** The data-test-lessonid value, e.g. 'G_..._2026-10-06T10:00:00.000_2026-10-06T11:00:00.000'. */
  lessonId: string;
  sectionId: string;
  title: string;
  /** Scheduled start/end parsed from the lesson id or the row, if available. */
  startISO?: ISODateTime;
  endISO?: ISODateTime;
  /** Scheduled length in minutes (end - start), a first guess at the recording length. */
  scheduledMin?: number;
  /** True if the row is a future/live lecture with no recording yet. */
  future: boolean;
  /** https://echo360.org.uk/lesson/<lessonId>/classroom */
  url: string;
  /**
   * The class list's Viewed / Not viewed indicator for this row, when the page showed one.
   * Absent = no indicator found (unknown), NOT "not viewed". Read from the list only; recordings are never opened to find out.
   */
  viewed?: boolean;
  /** 0..100, a per-lesson viewing percentage if the list exposed one (not known to exist). Validated by the parser. */
  viewedPercent?: number;
  /** The class list shows no media icon for this past class: nothing was recorded (not a gap in watching). */
  noMedia?: boolean;
  /** Which rule decided `viewed` (diagnosis): the recording icon's class, its colour, or a label. */
  viewedBy?: 'icon-class' | 'icon-colour' | 'label';
  /** For a label decision, the text or attribute that decided it. */
  viewedEvidence?: string;
}

export interface EchoSectionSnapshot {
  sectionId: string;
  /** e.g. 'echo360.org.uk' */
  host: string;
  /** Course name from the page heading. */
  name: string;
  url: string;
  lessons: EchoLessonSnapshot[];
  scrapedAt: ISODateTime;
  /** What the class-list reader found (past lessons): for the history status line. */
  markers?: {
    viewed: number; unviewed: number; noMedia: number; unknown: number; icons: number;
    /** Which rule decided (past lessons): the recording icon's class, its colour, or a label. */
    byIconClass?: number; byColour?: number; byLabel?: number;
    /** The first label that decided a lesson, e.g. `progressbar aria-valuenow=0` (diagnosis only). */
    labelEvidence?: string;
  };
}

/** Viewing record for one Echo360 lesson, written by the extension while you watch. */
export interface EchoWatchRecord {
  lessonId: string;
  sectionId?: string;
  title?: string;
  url: string;
  /** Recording length from the video element, in seconds. */
  durationSec?: number;
  /** Seconds of the recording actually played (union of played intervals). */
  coveredSec: number;
  /** Furthest position reached, in seconds. */
  maxPositionSec: number;
  /** Wall-clock seconds the lesson tab was open and in use (playing, or paused under 5 min while visible). */
  activeSec: number;
  /** Played intervals in recording seconds, merged and sorted: [[start, end], ...]. */
  intervals: [number, number][];
  lastSpeed: number;
  /**
   * LEGACY (0.1.0): coverage-based completion flag. Kept for old records. New code emits
   * `events` instead; sync applies a legacy `completed` only to lectures that never had a
   * completion change (completionChangedAt unset).
   */
  completed: boolean;
  /** Current playback position when last saved (resume point), recording seconds. */
  positionSec?: number;
  /** Completion events from the player (auto rules and overlay buttons), oldest first, max 50. */
  events?: WatchEvent[];
  /** Wall-clock seconds per local date, for analytics: { '2026-12-18': 1520 }. */
  activeByDate: Record<ISODate, number>;
  /**
   * Seconds saved per local date by playing faster than normal speed, measured as it played. Only the first time a
   * part of the recording is watched counts; rewatching, seeking and skipping never do. Missing before 0.16.0.
   */
  savedByDate?: Record<ISODate, number>;
  firstSeenAt: ISODateTime;
  updatedAt: ISODateTime;
  /**
   * Where the student said this one lecture starts and ends (recording seconds), instead of the module's intro and
   * outro lengths. `at` is when; the newest wins a merge, and one with neither time means "back to usual".
   */
  edges?: { startSec?: number; endSec?: number; at: number };
}

export interface MoodleItem {
  /** Moodle course-module id (cmid) or a stable hash. */
  id: string;
  courseId: number;
  kind: 'sheet' | 'assignment' | 'quiz' | 'resource';
  title: string;
  url: string;
  dueISO?: ISODateTime;
}

export interface MoodleEvent {
  id: number;
  courseId?: number;
  name: string;
  dueISO: ISODateTime;
  url?: string;
  /** e.g. 'assign', 'quiz' */
  modulename?: string;
}

export interface MoodleCourseSnapshot {
  id: number;
  fullname: string;
  shortname: string;
  url: string;
  /** Echo360 section URLs found on the course page (the EchoVideo block). */
  echoLinks: string[];
  items: MoodleItem[];
  /** Moodle's course id number, start and end dates (unix seconds; 0 = not set), for the academic-year filter. */
  idnumber?: string;
  startdate?: number;
  enddate?: number;
  /**
   * Listed but its page was not read: another academic year's course, or one you excluded. Kept in the
   * snapshot (no items) so its module can be archived and Settings can offer to include it.
   */
  unfetched?: 'other-year' | 'excluded';
}

export interface MoodleSnapshot {
  host: string;
  scrapedAt: ISODateTime;
  courses: MoodleCourseSnapshot[];
  events: MoodleEvent[];
}

/**
 * A completion change made on the player. Each event has a unique id and is emitted ONCE
 * (e.g. when coverage first crosses the threshold), never re-emitted on every save.
 */
export interface WatchEvent {
  id: string;
  type: 'complete' | 'uncomplete';
  source: CompletionSource;
  at: ISODateTime;
}

/** Something captured on the Echo360 overlay, merged into AppState by the app (idempotent by id). */
export interface CaptureEvent {
  id: string;
  kind: 'bookmark' | 'note' | 'confusion';
  lessonId: string;
  sec?: number;
  text?: string;
  tag?: BookmarkTag;
  at: ISODateTime;
  /** Captures this one stands in for: a tag or reason added after the first, instant save. */
  replaces?: string[];
  /** Taken back straight after saving: whatever it replaces goes. */
  removed?: boolean;
}

/** Everything the extension has collected, as read by the dashboard. */
export interface ExtensionData {
  echoSections: Record<string, EchoSectionSnapshot>;
  watch: Record<string, EchoWatchRecord>;
  moodle?: MoodleSnapshot;
  captures?: CaptureEvent[];
  /** See STORAGE_KEYS.echoCourseMap. */
  echoCourseMap?: Record<string, number>;
}

export interface ExamPrep {
  papers: ExamPaper[];
  /** By lecture id. Absent: new until watched, shaky after. */
  grasp?: Record<string, Grasp>;
  /** Time left to study this module before the exam. */
  hours?: number;
}
