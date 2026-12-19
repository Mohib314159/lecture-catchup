# Changelog

## 0.2.0 (V2, in progress)

Placeholder bullets; the lead finalises this list.

### Tracking and completion
- TODO

### App window
- TODO

### Library and PDFs
- TODO

### Sheet workspace
- TODO

### Notes
- TODO

### Inbox
- TODO

### Search and tutor
- TODO

### Planner
- TODO

### Data and backups
- TODO

### UI
- TODO

### Build, security and docs
- Dev tooling upgraded to clear all `npm audit` findings (vitest 2 to 4, vite 5 to 6, esbuild 0.24 to 0.28). None of the findings were in code that ships in the extension.
- CI now typechecks, runs every test suite (web tests no longer pass when empty), builds, runs the browser smoke and extension end-to-end tests, and uploads the installable extension.
- Added `THIRD_PARTY_NOTICES.md`, licence texts in `extension/LICENSES/`, and `docs/WINDOWS-EDGE.md` (install and update steps).

## 0.1.0

- First release: Chrome/Edge extension plus React dashboard.
- Imports lectures from Echo360 and sheets/deadlines from Moodle, or add them by hand.
- Tracks real viewing time on Echo360 lectures and records playback speed.
- Plans each day from your deadlines and your measured pace, and re-plans from today.
- Website and extension sync both ways; data stays in your browser.
