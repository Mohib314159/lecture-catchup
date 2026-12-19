/**
 * Shared data model. This file is the contract between the scheduler (core),
 * the dashboard (web) and the browser extension (extension).
 * Change it only deliberately: every package imports from here.
 */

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
}

export type ItemSource = 'manual' | 'echo360' | 'moodle';

export interface Lecture {
  id: string;
  moduleId: ModuleId;
  /** 1-based order within the module. Lectures are studied in this order. */
  index: number;
  title: string;
  /** Recorded length at 1x, in minutes. */
  durationMin: number;
  /** 0..1, how much of the recording has been watched. */
  watchedFraction: number;
  done: boolean;
  doneAt?: ISODateTime;
  /** Actual study minutes spent on this lecture so far (tracked or logged). */
  actualMin?: number;
  source: ItemSource;
  echoLessonId?: string;
  /** Link that opens the recording. */
  url?: string;
  /** When the lecture was originally given. */
  recordedAt?: ISODateTime;
}

export interface ProblemSheet {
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
}

/** Minutes available per weekday. Index 0 = Sunday ... 6 = Saturday (JS Date.getDay()). */
export type WeeklyMinutes = [number, number, number, number, number, number, number];

export interface Availability {
  weekly: WeeklyMinutes;
  /** Specific dates that differ from the weekly pattern (0 = day off). */
  overrides: Record<ISODate, number>;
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
}

export type TaskKind = 'lecture' | 'sheet';

/** A block of actual work done (from the focus timer, the extension, or a checkbox). */
export interface StudySession {
  id: string;
  date: ISODate;
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  minutes: number;
  startedAt?: ISODateTime;
  source: 'timer' | 'extension' | 'manual';
}

export interface AppState {
  version: 1;
  modules: Module[];
  lectures: Lecture[];
  sheets: ProblemSheet[];
  availability: Availability;
  settings: PlanSettings;
  sessions: StudySession[];
  /** True while the state is the built-in sample data and the user has not edited it. */
  isSample?: boolean;
  /** Last time the user changed anything. Used to sync the website and the extension (newest wins). */
  updatedAt?: ISODateTime;
}

/* ------------------------------------------------------------------ */
/* Scheduler output                                                    */
/* ------------------------------------------------------------------ */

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
}

export interface PlanOptions {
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
} as const;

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
  /** coveredSec >= 90% of duration, or reached the final 60 s with >= 75% covered. */
  completed: boolean;
  /** Wall-clock seconds per local date, for analytics: { '2026-12-18': 1520 }. */
  activeByDate: Record<ISODate, number>;
  firstSeenAt: ISODateTime;
  updatedAt: ISODateTime;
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
}

export interface MoodleSnapshot {
  host: string;
  scrapedAt: ISODateTime;
  courses: MoodleCourseSnapshot[];
  events: MoodleEvent[];
}

/** Everything the extension has collected, as read by the dashboard. */
export interface ExtensionData {
  echoSections: Record<string, EchoSectionSnapshot>;
  watch: Record<string, EchoWatchRecord>;
  moodle?: MoodleSnapshot;
}
