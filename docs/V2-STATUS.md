# V2 build status (historical: 0.2.0)

This is a record of the 0.2.0 build. It is not current: file ownership, "remaining" steps and test counts below are out of date.
For the current state see `docs/ROADMAP_STATUS.md` and `CHANGELOG.md`.

Spec: the "Catch-up V2 focused brief" (sections 0–12). Baseline before V2: commit 58e44c0.
Groundwork commits: a16c2e3, fd25e98 (shared contracts). Later commits marked "WIP" are
snapshots of agents mid-work and may not build. **Do not install a WIP commit.**

## Contracts (read these first when resuming)
- `core/src/types.ts` (schema v2), `core/src/migrate.ts` (migrateState, prefs defaults)
- `core/src/messages.ts` (overlay ↔ service worker ↔ app), `core/src/next.ts`
- `web/src/state/store.ts` (`mutate`), `web/src/state/workspace.ts` (openLecture/openSheet/openTask)
- `web/src/state/library.ts`, `web/src/state/completion.ts`, `web/src/router.ts`
- Settings slots: `web/src/views/settings/sections/*`; app effects: `web/src/state/effects.tsx`

## Areas and file ownership
| Area | Owns | Status |
|---|---|---|
| Tracking, completion/undo, Echo360 overlay | extension/src/echo/**, extension/src/speed/**, core/src/sync.ts, web/src/state/completion.ts, TrackingSection | done |
| App window, study window, launcher, helper window, Echo refresh | extension/src/background/**, manifest, popup, web/src/state/workspace.ts, components/status/**, DesktopSection, windows/**, docs/DESKTOP.md, scripts/e2e-extension.mjs | done |
| Moodle library, PDF cache, Library view | web/src/state/library.ts, web/src/lib/idb.ts, web/src/integrations/moodle/**, views/library/**, core/src/library.ts, extension/src/moodle/** | done |
| Planner: risk, MVD, ICS calendar, daily summary, Today/Plan/Insights | core/src/scheduler.ts, risk/mvd/ics/summary.ts, views/today|plan|insights/** | done |
| PDF viewer | web/src/components/pdf/**, web/src/lib/pdf.ts | done |
| Sheet workspace, question timers | views/workspace/**, state/questions.ts, core/src/questions.ts | done |
| UI: shell, Backlog overflow, collapsible sidebar, cleaner dashboard | components/shell/**, views/backlog/**, styles, tailwind, components/ui/** | done |
| Notes, bookmarks, confusion | views/notes/**, state/notes.ts, components/notes/**, core/src/captures.ts | done |
| Inbox | views/inbox/**, state/inbox.ts, core/src/inbox.ts | done |
| Search + ChatGPT handoff | core/src/search.ts, tutor.ts, views/search/**, state/search.ts, components/palette/**, components/tutor/** | done |
| Data: migrations, backups, import/export | core/src/backup.ts, state/backup.ts, SettingsView, DataSection | done |
| Focus session + queue | state/session.ts, components/session/**, core/src/queue.ts | done |
| Diagnostics + redaction + sync state machine | core/src/redact.ts, syncstate.ts, state/diagnostics.ts, DiagnosticsSection | done |
| Edge-case tests | core/test/edge-*.test.ts | done |
| Dependency audit, CI, licences, Windows docs | package files, ci.yml, LICENSES, docs/WINDOWS-EDGE.md | **done, applied** (0 vulnerabilities; vitest 4, vite 6, esbuild 0.28). Run `npm install` in each package after pulling. |

## User decisions to honour
- Download ALL PDFs from each module's Moodle course page by default (not assignment hand-ins); sort/match by numbers in titles; solutions cached but hidden.
- Open every module's Echo360 section (links from Moodle's EchoVideo block) once in a hidden helper window to import lectures.
- Cleaner dashboard in the spirit of the user's reference (progress ring, stat tiles, monthly heatmap, recent activity, more space); keep night sky, purple, module colours.
- Correctness and token efficiency over speed.

## Remaining after all areas report (as planned at the time)
1. Lead wiring: mergeCaptures in store.readExtension, QuickCapture + SessionHost mounts, inbox badge, SyncStatusPill, withBackup around destructive actions, installErrorCapture, CSP if PDF.js needs WASM.
2. `npm install` per package (new lockfiles), typecheck, tests, builds, smoke (default + SIZES=windows), e2e-extension, e2e-tracking.
3. QA wave: security review, visual QA, full acceptance e2e, user guide.
4. Final commit, push, update instructions (same folder → same extension ID → data kept; export backup first).

## Verification at 0.2.0 (simulated, not real Warwick/Windows)
- tsc clean in core, web and extension. Tests: core 506, web 188, extension 170.
- Browser suites: e2e-extension 40/40, e2e-tracking 34/34 (fully offline mocks). Smoke: every view at 1366×768, 1536×864, 1920×1080, 1280×720 and 960 half-width with no errors.
- Read-only security review done; its high and medium findings are fixed.

## Not verified (needs real use)
- Warwick sign-in, real Echo360 player and section pages (overlay placement, empty-course detection), real Moodle markup and downloads, the Windows launcher and startup.
- No single scripted run of app → lecture → complete/undo → sheet → PDF → back (each part has its own tests).

## Known, accepted
- Host permissions cover all Echo360 regions (speed feature); `tabs` is needed for sign-in detection.
- The `moodle` sync-status entry has two writers (background check and app sync); the last write wins.
