# Roadmap status (0.6.0)

Read from the code, not from older docs. Audit base: commit 8839cf7 (0.5.0), updated for the changes in 0.6.0.
DONE means implemented and covered by code or tests in simulated pages; it is not proof of behaviour on real Warwick or Edge.
BLOCKED needs a real account, real devices or a decision. Tests named here were not re-run for this audit.

- Core requirements (R1 to R32): DONE 25, PARTIAL 6, MISSING 0, BLOCKED 1.
- `POST_V2_ROADMAP.md` checkboxes (1 to 90, in file order): DONE 38, PARTIAL 22, MISSING 20, BLOCKED 10.

## Core study loop

### Navigation and study flow

| # | Requirement | Status | Evidence / what is missing |
|---|---|---|---|
| R1 | Back button on the sheet workspace, restoring scroll and filter | DONE | `web/src/state/viewState.ts`, tests `viewState.test.tsx` and `SheetBack.test.tsx`. Checked in Chromium on test data for Library, Backlog and Today; not on real Edge. |
| R2 | Back/Next/return to the app across viewer, notes, solutions, lecture, workspace; no reloads, own tabs untouched | DONE | Window return: `extension/src/background/app-return.ts:45`, test `planAppReturn`. Screen-to-screen Back: `viewState.ts`. A sheet opened from the lecture player goes back to Today; that path is unit-tested only. |
| R3 | Lecture auto-next, next sheet, end card, countdown and Undo, full screen | DONE | `extension/src/echo/overlay/controller.ts:274`, `:464`; `workspace.ts:112`; test `intro skip and outro advance`. |
| R4 | Large, unclipped controls | DONE | 0.4.1 polish; `scripts/smoke.mjs` sizes. Not re-run for this audit. |
| R5 | Watched, opened history, study time and completion kept distinct; no unexplained 100% unticked | DONE | Model and notes: `core/src/coverage.ts:157` (test `coverage.test.ts`). Today says "watched" or "marked done" (`today/model.ts`, `today.test.ts`); the Echo360 list uses the same words (`section-content-pill.test.ts`). |
| R6 | Five-minute intro/outro, per module and per lecture, safe for short and resumed video, undo | PARTIAL | Per module only (`core/src/types.ts:386`). No per-lecture override. Rest done: `skip-rules.ts:48`, tests `decideIntroSkip`, `resuming never skips`. |
| R7 | End of session: next lecture, next task or sheet, break, return | DONE | Lecture end card has Take a break (`controller.ts`). After a sheet: next lecture or sheet, break, Back (`NextSteps.tsx`, `NextSteps.test.tsx`), inside or outside a study session. |

### PDFs, sheets and notes

| # | Requirement | Status | Evidence / what is missing |
|---|---|---|---|
| R8 | Downloads, de-duplication, replaced files, stale links, offline reopen, original link | PARTIAL | SHA-256 blobs and old versions kept (`cache.ts:44`, test `saveVersion`). Replaced files are re-checked only after 3 days, 30 per run (`library.ts:53`, `:1137`). After a replacement the question list is updated without losing work (`workspace/hooks.ts`, `SheetSolutions.test.tsx`). |
| R9 | Search opens the right lecture, sheet, solution or notes, showing source and offline state | DONE | `core/src/search.ts`; `SearchView`, command palette. But see R11 on solution text. |
| R10 | Q1 auto-start, Solved/Attempted/Skip, auto-next, subparts, manual fix, timing, resume, revisit | DONE | `state/questions.ts:256`, `question-extract.ts:236`; tests `automatic lap timer`, `sheet workspace`. No merge of two questions. |
| R11 | Solutions hidden by default, deliberate reveal, right question or page, fallback when unsure | DONE | Hidden until revealed, also from Search (`hiddenSolutionIds` in `state/search.ts`). Opens at the current question when the numbering matches exactly, else page 1 with a plain message (`SheetSolutions.test.tsx`, `scripts/e2e-sheet.mjs`). |
| R12 | Relevant notes on request, weekly or whole-term, page match, remembered choice | DONE | `core/src/notes-match.ts`, `notesLinks.ts`; tests `matchNotes`, `relevant notes`. |
| R13 | PDF typing and search, zoom, keyboard, screen sizes | DONE | `components/pdf/PdfViewer.tsx`; narrow layout `SheetWorkspace.tsx`. Sheet keys are absent from the shortcuts dialog (`ShortcutsModal.tsx:44`). |

### ChatGPT handoff

| # | Requirement | Status | Evidence / what is missing |
|---|---|---|---|
| R14 | Own-account panel or window, hint-only default, full solution on request, no enforced wait | DONE | `assistant/settings.ts:20`, `AssistantPanel.tsx`. |
| R15 | Lecture Ask: capture frame, pause, prepare prompt | DONE | `overlay/ask.ts:451`, test `overlay-ask.test.ts`. Real Echo360 capture unverified. |
| R16 | Per-question hint with page image; full sheet as a deliberate attachment | DONE | `QuestionList.tsx:72`, `Composer.tsx:51`; test `page-handoff.test.ts`. |
| R17 | Clipboard handoff only: user pastes and sends | DONE | `assistant/handoff.ts`; described that way in README. |
| R18 | No app-funded inference API, no Catch-up account | DONE | No backend; `extension/manifest.json` hosts. |
| R19 | AI optional, nothing uploaded automatically | DONE | Parsing and planning are local rules. |

### Planner and data

| # | Requirement | Status | Evidence / what is missing |
|---|---|---|---|
| R20 | Academic inbox, prioritised and dismissible | DONE | `core/src/inbox.ts`; test `inbox.test.ts`. |
| R21 | Deadline risk: finish date, feasibility, extra time per day, reason | DONE | `core/src/risk.ts:182`, `RiskBanner.tsx:50`; test `risk.test.ts`. |
| R22 | Short-day mode, calendar busy time, focus sessions and breaks, daily review | DONE | `core/src/mvd.ts:103`, `ics.ts:622`, `summary.ts:94`; tests `mvd`, `dailySummary`. |
| R23 | Import past lectures from Echo360 history, without inventing watch time | DONE | `core/src/history.ts`; test `history.test.ts`. Real markers unverified. |
| R24 | Export/import, progress history, bookmarks, confusion notes | PARTIAL | Import ignores the exported library list (`DataSection.tsx:93`), so hand-imported PDFs do not come back. |
| R25 | Next action and progress first; the rest tucked away | DONE | `views/today/TodayView.tsx`. |

### Onboarding, sync and recovery

| # | Requirement | Status | Evidence / what is missing |
|---|---|---|---|
| R26 | Real modules only, no silent sample data, exclude modules, keep archives | DONE | `WelcomeView.tsx:225`, `ModulesSection.tsx`; tests `first run`. |
| R27 | Automatic discovery of modules, PDFs, deadlines and history | BLOCKED | Implemented and tested in simulated pages. Needs a real Warwick run. |
| R28 | This academic year only; history kept on migration | DONE | `core/src/academic-year.ts`, `migrate.ts`; tests `academic-year`, `migrate`. |
| R29 | Reuse sessions; explain expired login, MFA, unsupported source | PARTIAL | Expired login handled (`connection.ts`, `moodle-session.ts`). No MFA wording. Real sign-on unverified. |
| R30 | Daily check, idempotent, last-checked time, useful errors | DONE | `state/discovery.ts`; tests `compareSeen`, `runDiscovery`. |
| R31 | Calendar / Tabula with timezones | PARTIAL | No live Tabula connection. `.ics` file import for busy time only (`CalendarSection.tsx:118`). Deadlines come from Moodle (`moodle/sync.ts:329`). |
| R32 | Backups and migrations; offline PDF backup | PARTIAL | PDF bytes are not in backups (README says so; the Data screen does not, `DataSection.tsx:365`). No offline-library export. |

## Post-V2 roadmap checkboxes

### Real-world checks (roadmap 1)

| # | Item | Status | Note |
|---|---|---|---|
| 1 | Dedicated window, launch on sign-in | DONE | Dedicated window, Windows launcher, no duplicates. `registry.ts`; test `workspace-registry`. Windows unverified. |
| 2 | Reuse Edge sessions | BLOCKED | Reuse of real Edge sign-ins. |
| 3 | Open first planned lecture | DONE | Start the first planned lecture in the study window. Real full screen unverified. |
| 4 | End-of-lecture choices | DONE | Next lecture, next task, break and return on the player card and after a sheet. |
| 5 | Links, modules, dependencies | BLOCKED | Real lecture links, module matching, sheet order. |
| 6 | Completion, resume, re-planning | BLOCKED | Completion, resume and re-planning against the real player. |
| 7 | PDF discovery and offline library | BLOCKED | Real Moodle discovery and downloads. |
| 8 | Timers and notes | DONE | No double-counted timers. Tests `questions.test.ts`, `timer.test.ts`. |
| 9 | Dashboard responsiveness | DONE | Responsive layout. `scripts/smoke.mjs`. |
| 10 | Backup, import, migration | PARTIAL | Backup/import/migration: library list not restored. |
| 11 | Edge loading, audit, permissions | BLOCKED | Loading in Edge. CI runs audit, tests, build. |
| 12 | Acceptance report | BLOCKED | Acceptance report on a real account. |

### Lecture tracking (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 13 | Study time, coverage, position, completion | DONE | Four concepts separate in data and in the words on Today. |
| 14 | Intro/outro defaults and overrides | PARTIAL | Intro/outro: per module, not per lecture. |
| 15 | Completion near the end | DONE | Completion near the end with Undo. `completion-rules.ts`; test `final window`. |
| 16 | Content coverage explained | DONE | Content coverage with explanation, and the same wording on the Echo360 list. |
| 17 | Native progress import | DONE | History import as suggestions. `history.ts`. |
| 18 | Live time left and finish time | DONE | Time left, finish clock time, resume, next choices. `overlay/format.ts`. |
| 19 | Echo360 list badges | PARTIAL | Echo360 list pills are small and have no not-started label. |
| 20 | Bookmarks and confusion points | DONE | Bookmarks and confusion points searchable with jump. `NotesView.tsx`. |

### Transcripts (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 21 | Transcript availability | BLOCKED | Availability on real Echo360 unverified. `docs/TRANSCRIPTS.md`. |
| 22 | Local transcript library | DONE | Opt-in local library and timestamped search. `core/src/transcripts.ts`. |
| 23 | Chapter and proof markers | MISSING | Chapter and definition/theorem/proof markers. |
| 24 | Proof bookmarks | PARTIAL | Proof bookmarks exist; no explicit link to confusion points. |
| 25 | No uploads, user deletion | DONE | Nothing uploaded; delete per module or all. |
| 26 | Local extraction and search | DONE | Local deterministic search only. |

### Sheet workspace (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 27 | Question detection and manual fix | PARTIAL | Detection, subparts, add/remove/move/split. No merge. |
| 28 | Auto-start and restore | DONE | Opening starts the first unfinished question; resume restores it. |
| 29 | Lap-timer flow | DONE | One-press lap flow. |
| 30 | Subquestion timing | DONE | Optional subquestion timing. |
| 31 | Pause, undo, summary | DONE | Pause, Undo, correction, summary. `questions.test.ts`. |
| 32 | One active timer | DONE | One active timer across sheet and focus session. |
| 33 | Per-question details | DONE | Status, time, difficulty, note per question. |
| 34 | Follow-up task | DONE | Next task offered in the app. `NextSteps.tsx`. |

### Solutions (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 35 | Find and match solutions | DONE | Local matching with remembered correction. `core/src/library.ts`. |
| 36 | Hidden, reveal policy | PARTIAL | Hidden and manually revealable, and absent from Search until then; no reveal-policy setting. |
| 37 | Open at the right page | DONE | Opens at the current question's page when certain; says so when not (`SheetSolutions.test.tsx`). |
| 38 | Record how it went | PARTIAL | "Solved with help" only; no separate hint / solution / still-stuck outcomes. |
| 39 | Released material only | DONE | Only files already on the signed-in Moodle course. |

### Notes (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 40 | Index notes | DONE | Notes files indexed by week, title and headings. |
| 41 | Match document and page | PARTIAL | Match by numbers and headings; transcript words not used. |
| 42 | Open relevant notes action | PARTIAL | Open notes from sheet, Today and Backlog; not from bookmark or confusion views. |
| 43 | Notes per question | MISSING | Notes link for a single question (`notesLinks.ts:12` covers lecture and sheet only). |
| 44 | No auto-scroll in playback | DONE | Notes never open or scroll during playback. |

### Daily library, resume, revisit, AI (roadmap 2)

| # | Item | Status | Note |
|---|---|---|---|
| 45 | Daily source check | DONE | Daily check of Moodle and Echo360. `discovery.ts`, `sites.ts:419`. |
| 46 | Manual refresh, last checked | DONE | Manual refresh and last-checked line. |
| 47 | Dedup and updated files | PARTIAL | Stable ids and no overwrites. A replaced sheet offers "Update the question list" and keeps worked questions. Updated files are still noticed late (3-day re-check). |
| 48 | Resume where you left off | DONE | Exact resume. `state/resume.ts`; test `resume record`. |
| 49 | Learned estimates | DONE | Estimates learned per module. `velocity.ts:56`; test `velocity.test.ts`. |
| 50 | Unfinished-question queue | DONE | Unfinished-question queue. `revisit.ts:43`; test `unfinishedQuestions`. |
| 51 | Scheduled revisit | PARTIAL | Due/Later list with delay setting; not budgeted into daily hours. |
| 52 | Handoff default off | DONE | Handoff is manual and off by default. |
| 53 | Help after effort | DONE | User-initiated, hint-only; suggested wait is optional. |
| 54 | No complex AI | DONE | No tutor or proof analysis built. |
| 55 | Proof-confidence tracker | MISSING | Proof-confidence tracker (deferred by the roadmap itself). |

### Reliability and onboarding

| # | Item | Status | Note |
|---|---|---|---|
| 56 | One-click install | PARTIAL | Launcher and app window; no store one-click install. |
| 57 | Onboarding flow | DONE | First-run setup. `WelcomeView.tsx`. |
| 58 | Updates and migrations | PARTIAL | Data migrations done; unpacked builds do not auto-update. |
| 59 | Institution adapters | PARTIAL | Audit written (`docs/INSTITUTION_ADAPTERS.md`); adapters not factored out. |
| 60 | Offline and errors | DONE | Works offline; plain errors with Retry. `ConnectionNotice.tsx`. |

### Sharing features (roadmap 3)

| # | Item | Status | Note |
|---|---|---|---|
| 61 | First-run summary | PARTIAL | Totals and finish date exist across Today/Plan; no first-run summary. |
| 62 | Summary share card | MISSING | Share card. |
| 63 | Raw vs study hours | PARTIAL | Estimates apply speed and pace; raw hours not shown side by side. |
| 64 | Calculator | MISSING | Public calculator. |
| 65 | Calculator inputs | MISSING | Calculator results. |
| 66 | Calculator sharing | MISSING | Shareable calculator result. |
| 67 | Calculator for any university | MISSING | Calculator for unsupported universities. |
| 68 | Progress snapshots | PARTIAL | Burndown chart in Insights; no stored snapshots. |
| 69 | Comeback timeline | MISSING | Comeback timeline. |
| 70 | Comeback card | MISSING | Comeback share card or video. |
| 71 | Periodic summary | PARTIAL | Daily summary only; no weekly or term summary. |
| 72 | Extra stats | MISSING | Extra personal stats. |
| 73 | Story cards | MISSING | Story cards. |
| 74 | Recovery button | PARTIAL | Parts exist (short day, risk fixes, What if); no single recovery flow. |
| 75 | Reuse planner logic | DONE | Reuses the planner, minimum viable day and risk logic. |
| 76 | Before/after preview | PARTIAL | Short-day and What if show previews; no one before/after recovery view. |
| 77 | Time saved display | MISSING | Time reclaimed. |
| 78 | Time saved card | MISSING | Time reclaimed card. |
| 79 | Challenges | MISSING | Challenges. |
| 80 | Friend groups | MISSING | Friend groups. |
| 81 | Referrals | MISSING | Referrals. |
| 82 | Aggregates | MISSING | Aggregates. |

### Distribution (roadmap 4)

| # | Item | Status | Note |
|---|---|---|---|
| 83 | Landing page | MISSING | Landing page. |
| 84 | Product demo | PARTIAL | Interactive demo builds and runs locally on made-up data (`web/demo/`, `docs/DEMO.md`). Not published yet. |
| 85 | Install and support page | PARTIAL | Install steps, privacy and feedback in README; no landing-page CTA. |
| 86 | Student testing | BLOCKED | User testing. |
| 87 | Funnel measurement | MISSING | Consented funnel measurement (needs a decision). |
| 88 | Creator demos | BLOCKED | Creator demos (needs a decision). |
| 89 | Demo data | DONE | Synthetic demo data (`core/src/demo.ts`, test `demo.test.ts`) and made-up PDFs and video (`demo/fixtures/`). |
| 90 | Second university | BLOCKED | Second university. |
