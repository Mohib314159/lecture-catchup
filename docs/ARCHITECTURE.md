# Architecture

## Components and data flow

```
 Echo360 course page --> [Echo360 reader] --\
 Echo360 <video>     --> [Playback tracker] --+--> chrome.storage.local
 Moodle (AJAX/pages) --> [Moodle import] ----/            |
                                                          v
                         core: scheduler  <----  dashboard (web/, React)
                         (pure TS)                  |
                                                    v
                                   plan for today, backlog, insights

 Website mode: same dashboard, manual entry, data in localStorage.
```

No backend. The dashboard is the same build on the website and inside the extension (dist/app/).

## Why an extension

It runs in the student's own logged-in browser session, so it can read Echo360 and Moodle pages without any university password being stored anywhere.

## Echo360 reader

Reads lecture rows from the course page: `div.class-row[data-test-lessonid]`. The JSON syllabus endpoint no longer works on echo360.org.uk as of 2026, so the page DOM is used.

## Playback tracker

A content script in the isolated world samples the `<video>` element. It records covered intervals (so skipping and rewatching are handled), active watch time, and content coverage (intro and outro left out by default). A lecture is ticked when it ends, or is left, with coverage at the threshold (default 90%), or when its end is reached with enough watched (default 50%). The end is the real one unless an outro is set (off by default). An explicit untick is never overridden. Rules: `core/src/coverage.ts`, `extension/src/echo/completion-rules.ts`.

## Moodle import

Courses and deadlines come from Moodle's AJAX `service.php` using the page's sesskey. Problem sheets, notes and solutions come from parsing course pages; PDFs are cached in IndexedDB (`web/src/integrations/moodle/`).

## Calendar

An `.ics` file (for example a Tabula timetable export) can be imported for busy time (`core/src/ics.ts`). Events with a module code are also kept as classes, and Today matches each lecture to its recording by module, day and start time. Working from home (`prefs.workFromHome`) stops lectures counting as busy. The calendar link is never stored.

Tabula can also be read directly (`web/src/state/tabula.ts`, `core/src/tabula.ts`). It is an optional site the browser asks about when you press Connect; one GET then asks for the signed-in student's own events (`/api/v1/member/me/timetable/events`) with the browser's own session, on a press or at most once a day. A redirect to the sign-in page is not followed. Staff names, addresses, comments and event names in the reply are dropped before anything is stored. The store copy does not ask for Tabula yet.

## Windows and messaging

The service worker manages one app window, one study window and a minimised helper window (`extension/src/background/`). Content scripts never write `lc:state`; the app merges their records.

## Scheduler (core/)

- Estimate = duration / speed x (1 + overhead) x learned velocity.
- Each day is filled within comfort bands, stretching only when a target needs it.
- Sheets are placed after their lectures.
- Re-plans from today on every open. The plan that was shown is saved (`AppState.kept`) and `replan.ts` moves only what has to move. A new plan is made when the settings change, or when keeping the old one would cost a deadline.

## Exam priorities

- Past papers are read in the page (`readPdfLines`), split into questions with their marks and matched to lectures by title, transcript, notes and lecture-notes pages (`core/src/exam.ts`). Only each question's number, marks, first 1,000 characters and lecture are saved, in `AppState.exams`.
- `bestUse` picks the lectures: a 0/1 knapsack over 5-minute steps. Share of past marks times what is left to learn, against the minutes left. Tested in `benchmarks/exam`.

## Search and answers

- `core/src/search.ts`: an inverted index, built in a worker. Every word first, then the closest matches. Pages are added as PDFs are saved or changed.
- `core/src/transcripts.ts`: saved transcripts indexed by the minute, two per step so the page stays responsive.
- `core/src/answer.ts` and `web/src/state/answer.ts`: the browser's built-in model (Prompt API) reads the best five pages and three lecture minutes one at a time. An answer is shown only if its words are in the extract and a separate question to the model agrees. Solutions that are still hidden are never read.

## Storage keys

chrome.storage.local (`STORAGE_KEYS` in core/src/types.ts):

- `lc:state` dashboard state
- `lc:echoSections`, `lc:watch`, `lc:moodle`, `lc:captures` (read from university pages and the player)
- `lc:library` (resource metadata), `lc:syncStatus`, `lc:workspace`, `lc:backups`, `lc:echoCourseMap`, `lc:diagnostics`

PDF bytes and extracted text are in IndexedDB; opt-in transcripts are in a separate database (`docs/TRANSCRIPTS.md`). Lap, resume and some device settings are in localStorage. Backups hold study state, not PDFs or transcripts.

## Verified vs untested

Scheduler and data model are unit tested. All Echo360 and Moodle selectors and endpoints are untested against a real Warwick account until first use. A diagnostics download exists to capture what the pages actually look like if something fails.
