# Changelog

## 0.2.0 (V2)

Update in the same folder so the extension keeps its ID and your data (see README). Export a backup first.

### Tracking and completion
- Coverage (unique viewing) is tracked separately from "done". Completion comes from the final minutes, Mark complete, optional auto-tick, or a dashboard tick, each with an Undo that survives reloads.
- Manual partial ticks are stored as `manualFraction` and never pose as measured coverage.
- Resume position with "Start over"; module speed applied after in-app navigation.

### Echo360 overlay
- Draggable panel on the lecture page: time left at your speed, Mark complete/Undo, bookmarks, notes, confusion flags, Back / Next lecture / Next task, with calm messages when there is no next item.

### App window
- One app window, one reused study window, a minimised helper window for sign-in checks and the Echo360 refresh, optional Windows launcher. Your own tabs are never closed or moved.

### Library and PDFs
- Background Moodle sync (no visible tabs) reads every module page and folder and downloads real PDFs automatically (opt out per module; solutions hidden; assignment hand-ins never touched). Files are de-duplicated, changed files keep the old version, and sheets link to their PDF when the match is confident.
- In-app PDF viewer (pdf.js) that remembers the page.

### Sheet workspace
- Per-question status, timers and progress next to the PDF; skipped questions leave the denominator.

### Notes, inbox, search and tutor
- Markdown notes with maths, bookmarks and confusion flags with review dates; quick capture with Shift+N / Shift+C.
- Academic inbox for new resources and deadlines.
- One search across lectures, notes, sheets and PDF text (Ctrl K).
- Timed ChatGPT hints: the prompt is copied to the clipboard and chatgpt.com opened; nothing is sent automatically or stored.

### Planner
- Deadline risk, "Short on time today?" minimum viable day, calendar (ICS file) busy time, daily summary, unscheduled-work list. Capacity is a hard limit.
- Focus sessions that move through the day's queue, with breaks.

### Data and backups
- Versioned schema (v2) with migrations on every load and import. Rolling automatic backups, including before import, reset and clear. Export as JSON, CSV or zip with an import preview.

### UI
- Cleaner Today, collapsible sidebar, full-width toggle, no horizontal scroll at common Windows sizes.

### Build, security and docs
- Security review fixes: the website bridge is no longer injected on any site in the shipped build (opt in with `LC_BRIDGE_ORIGINS`), stricter URL checks, range-checked page messages, sanitised notes HTML, security headers for a hosted copy. Diagnostics exports are redacted.
- Permissions: added `unlimitedStorage` for offline PDFs (no install warning).
- Dev tooling upgraded to clear all `npm audit` findings (vitest 2 to 4, vite 5 to 6, esbuild 0.24 to 0.28). None of the findings were in code that ships in the extension.
- CI now typechecks, runs every test suite (web tests no longer pass when empty), builds, runs the browser smoke and extension end-to-end tests, and uploads the installable extension.
- Added `THIRD_PARTY_NOTICES.md`, licence texts in `extension/LICENSES/`, and `docs/WINDOWS-EDGE.md` (install and update steps).

## 0.1.0

- First release: Chrome/Edge extension plus React dashboard.
- Imports lectures from Echo360 and sheets/deadlines from Moodle, or add them by hand.
- Tracks real viewing time on Echo360 lectures and records playback speed.
- Plans each day from your deadlines and your measured pace, and re-plans from today.
- Website and extension sync both ways; data stays in your browser.
