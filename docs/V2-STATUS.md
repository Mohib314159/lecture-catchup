# V2 build status (work in progress)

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
| Tracking, completion/undo, Echo360 overlay | extension/src/echo/**, extension/src/speed/**, core/src/sync.ts, web/src/state/completion.ts, TrackingSection | in progress |
| App window, study window, launcher, helper window, Echo refresh | extension/src/background/**, manifest, popup, web/src/state/workspace.ts, components/status/**, DesktopSection, windows/**, docs/DESKTOP.md, scripts/e2e-extension.mjs | in progress |
| Moodle library, PDF cache, Library view | web/src/state/library.ts, web/src/lib/idb.ts, web/src/integrations/moodle/**, views/library/**, core/src/library.ts, extension/src/moodle/** | in progress |
| Planner: risk, MVD, ICS calendar, daily summary, Today/Plan/Insights | core/src/scheduler.ts, risk/mvd/ics/summary.ts, views/today|plan|insights/** | in progress |
| PDF viewer | web/src/components/pdf/**, web/src/lib/pdf.ts | in progress |
| Sheet workspace, question timers | views/workspace/**, state/questions.ts, core/src/questions.ts | in progress |
| UI: shell, Backlog overflow, collapsible sidebar, cleaner dashboard | components/shell/**, views/backlog/**, styles, tailwind, components/ui/** | in progress |
| Notes, bookmarks, confusion | views/notes/**, state/notes.ts, components/notes/**, core/src/captures.ts | in progress |
| Inbox | views/inbox/**, state/inbox.ts, core/src/inbox.ts | in progress |
| Search + ChatGPT handoff | core/src/search.ts, tutor.ts, views/search/**, state/search.ts, components/palette/**, components/tutor/** | in progress |
| Data: migrations, backups, import/export | core/src/backup.ts, state/backup.ts, SettingsView, DataSection | in progress |
| Focus session + queue | state/session.ts, components/session/**, core/src/queue.ts | in progress |
| Diagnostics + redaction + sync state machine | core/src/redact.ts, syncstate.ts, state/diagnostics.ts, DiagnosticsSection | in progress |
| Edge-case tests | core/test/edge-*.test.ts | in progress |
| Dependency audit, CI, licences, Windows docs | package files, ci.yml, LICENSES, docs/WINDOWS-EDGE.md | **done, applied** (0 vulnerabilities; vitest 4, vite 6, esbuild 0.28). Run `npm install` in each package after pulling. |

## User decisions to honour
- Download ALL PDFs from each module's Moodle course page by default (not assignment hand-ins); sort/match by numbers in titles; solutions cached but hidden.
- Open every module's Echo360 section (links from Moodle's EchoVideo block) once in a hidden helper window to import lectures.
- Cleaner dashboard in the spirit of the user's reference (progress ring, stat tiles, monthly heatmap, recent activity, more space); keep night sky, purple, module colours.
- Correctness and token efficiency over speed.

## Remaining after all areas report
1. Lead wiring: mergeCaptures in store.readExtension, QuickCapture + SessionHost mounts, inbox badge, SyncStatusPill, withBackup around destructive actions, installErrorCapture, CSP if PDF.js needs WASM.
2. `npm install` per package (new lockfiles), typecheck, tests, builds, smoke (default + SIZES=windows), e2e-extension, e2e-tracking.
3. QA wave: security review, visual QA, full acceptance e2e, user guide.
4. Final commit, push, update instructions (same folder → same extension ID → data kept; export backup first).
