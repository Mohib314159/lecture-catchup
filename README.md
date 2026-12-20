# Catch-up

Catch-up is a study planner for recorded lectures. You tell it which lectures and problem sheets you have to get through and when your deadlines are. It works out a realistic plan for each day, watches how much of each Echo360 lecture you actually watch, and learns how fast you really get through material. Then it re-plans.

The loop:

1. Import lectures (from Echo360 and Moodle, or type them in).
2. Plan the day.
3. Track real viewing while you watch.
4. Learn your pace.
5. Re-plan from today.

There is no server and no account. Your data stays in your browser.

## Quick start: the website

Open the site (link: `RENDER_LINK_HERE`, replace once deployed) and add courses, lectures and sheets by hand. It works fully without the extension.

## Install the extension

The extension reads your lecture list and tracks viewing using your own logged-in session. It never sees your university password.

Step by step for Windows and Edge, including how to update without losing data: `docs/WINDOWS-EDGE.md`. The short version:

1. Get the built extension. Either download the `catch-up-extension` artifact from the latest passing run in the GitHub Actions tab and unzip it, or build it yourself (needs Node 22 LTS):

```bash
npm run install:all
npm run build
```

2. In Edge or Chrome, go to `edge://extensions` (or `chrome://extensions`).
3. Turn on Developer mode.
4. Click Load unpacked and choose the `extension/dist` folder.
5. Click the Catch-up icon, then Open dashboard.
6. Open your Echo360 course once via the EchoVideo block on Moodle, so it can read the lecture list.
7. Watch lectures as normal. Viewing is tracked automatically.
8. For problem sheets and deadlines, visit `moodle.warwick.ac.uk/#lc-sync`.

### Updating

Export a backup first (Settings, Data). Then in the same folder run `git pull`, `npm run install:all`, `npm run build`, and click Reload on the extensions page. Always load from the same folder, otherwise the browser treats it as a new extension with empty data. Details in `docs/WINDOWS-EDGE.md`. Changes are listed in `CHANGELOG.md`; third-party licences are in `THIRD_PARTY_NOTICES.md`.

## Using the website and the extension together

The extension's own app window (toolbar icon) is the main way to use Catch-up and needs no website. If you also host the dashboard, build the extension with your site's exact origin (see below); the site then connects by itself, your Echo360 and Moodle data and your plan sync both ways, and the newest edit wins. Without that, the site still works and keeps its own data in that browser.

- "Sync Moodle now" in Settings opens Moodle with `#lc-sync`, which imports sheets and deadlines.
- The website bridge is off in the shipped extension (a wildcard host would let any site on it read your data). To pair a hosted copy, build the extension with its exact origin: `LC_BRIDGE_ORIGINS=https://your-site.onrender.com npm --prefix extension run build`.
- The first time you use it on your real Warwick account, if lectures or sheets don't import, Settings has "Download diagnostics": send that file and the readers can be fixed for Warwick's pages.

## Deploy to Render

1. Push this repo to GitHub.
2. On render.com: New, then Blueprint.
3. Connect the repo. Render reads `render.yaml`.
4. Choose the free plan and apply.

See `docs/DEPLOY.md` for details and other hosts.

## Development

```bash
npm run install:all
npm test
npm run build
```

Parts: `core/` (data model and scheduler), `web/` (dashboard), `extension/` (Chrome extension). See `docs/ARCHITECTURE.md`.

## Credits

- Echo360 Speed Control by WeiChongDevelops (MIT).
- The Echo360 lecture-list approach is informed by soraxas/echo360 (MIT).
