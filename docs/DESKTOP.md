# Desktop behaviour: windows, launcher, background sites

How the extension makes Catch-up feel like a desktop app inside Edge (or Chrome). Code:
`extension/src/background/` (`router.ts` messages, `workspace.ts` windows, `sites.ts` sign-in
and Echo360 refresh, pure helpers in `registry.ts`, `validate.ts`, `nav.ts`, `sections.ts`).

Nothing here has been tried on a real Windows PC, real Edge, or real Warwick accounts yet. It
has been tested in headless Chromium against mock Moodle/Echo360 pages (`scripts/e2e-extension.mjs`).

## Windows the extension manages

The extension only ever moves, focuses, minimises or closes windows and tabs it opened itself.
It keeps a list of them (`chrome.storage.session`, mirrored to `lc:workspace`) and checks the
list against the real windows every time, so it survives the service worker restarting. The
session copy is wiped when the browser closes, so old IDs are never trusted after a restart.

| Window | Type | What it is for |
|---|---|---|
| App window | popup, maximised | The Catch-up app. Only one; "Open Catch-up" focuses it if it exists. |
| Study window | popup, maximised (or full screen, Settings > Desktop) | Echo360 lectures. One window, reused: the next lecture replaces the page. |
| Helper window | normal, minimised, never focused | Background Moodle/Echo360 tabs for sign-in checks and Echo360 refresh. |
| Work windows | popup, one per purpose | ChatGPT and "open original" links. |

Ways to open the app window: the toolbar button ("Open Catch-up"), Alt+Shift+C (change it at
`edge://extensions/shortcuts`), Settings > Desktop > Open window, the Windows launcher, and once
on first install. Full screen: Settings > Desktop > Full screen, or F11.

### Moving between lecture and app (overlay buttons on Echo360 lesson pages)

- Back to Catch-up: focuses the app window (opens it if closed) and minimises the study window.
- Next lecture: next lecture of the same module, in the study window.
- Previous lecture: back to the lecture that was open before, where you left it (or the one before it in the module).
- Next task: the next planned task. A lecture opens in the study window; a sheet opens in the
  app window at `#/sheet/<id>`.

These messages are only accepted from the extension's own Echo360 content scripts.

## Start with Windows (opt-in)

Settings > Desktop > Start with Windows downloads `Catch-up.cmd` with this install's extension
ID filled in. Put it in the Startup folder: Win+R, type `shell:startup`, Enter, move the file in.
To stop: delete it from the same folder. A silent `.vbs` version and a shortcut target (for a
desktop or taskbar shortcut) are offered too. Templates: `windows/`.

The launcher runs `start "" msedge "chrome-extension://<id>/app/index.html?launch=startup"`.
Edge opens that page as a normal tab; the page asks the extension to open (or focus) the app
window and the tab closes itself.

Why this should work (from Chromium source, not from testing on Windows):
- Command-line URLs are checked by `ValidateLaunchUrlWebUnsafe` (`chrome/browser/ui/startup/url_util.cc`):
  http(s), file and about:blank pass, otherwise the scheme must be "web safe".
  `chrome-extension` is registered as a web-safe isolated scheme, so it should be accepted.
- `--app=<url>` (no tab flash) checks the same way, so it should also work, but it is untested
  on Edge; it is left as a commented alternative in the `.cmd` file.
- If Edge is already running (including "Startup boost" keeping it in the background), the URL
  is handed to the running Edge. Extra command-line switches may be ignored in that case.

Things that can go wrong:
- An unpacked extension's ID comes from its folder path. Moving the folder changes the ID, so
  download the launcher again (Settings shows a note about this).
- More than one Edge profile: add `--profile-directory="Profile 1"` after `msedge`
  (`edge://version` shows the profile path).
- Edge or Windows may warn when downloading `.cmd`/`.vbs` files; choose Keep.
- Windows is phasing out VBScript; the `.cmd` is the default for that reason.

Settings > Desktop > "Open when Edge starts" opens the app window on `chrome.runtime.onStartup`.
It does not fire when Startup boost resumes an Edge that never fully closed; the launcher covers that.

## Moodle and Echo360 in the background

"Prepare Moodle and Echo360 on launch" (Settings > Desktop, on by default) runs when the app
window opens, at most every 30 minutes:

1. Sign-in check. If you already have Moodle or Echo360 open, that tab is only read (its URL),
   never reloaded or moved. Otherwise `https://moodle.warwick.ac.uk/my/` and
   `https://echo360.org.uk/` open in the helper window. A sign-in page (Warwick SSO, Microsoft,
   Echo360 login) sets `lc:syncStatus.<site>` to `signed-out`; the status pill shows "Sign-in
   needed" with a Sign in button that shows the helper tab. Signing in clears it.
2. Echo360 refresh. Every module's Echo360 course page is opened once, in the helper window,
   in the background: the union of course links from the Moodle dashboard (`lc:moodle`), modules'
   `echoSectionId`, and courses already seen (`lc:echoSections`), deduped by course ID. Two at a
   time, 30 s timeout, one retry. A course counts as checked only when the course-page script
   reports a parse; error pages and sign-in pages count as failed. Each tab closes afterwards.
   Lesson/video pages are never opened. Progress shows in the status pill. New course links in
   `lc:moodle` start a refresh of just those courses (debounced, from the app window).

The helper window is closed once only our own tabs are left in it and it has nothing to do. If
you open your own tab in it, it becomes your window: the extension stops using it and never
touches it again; a new helper window is made when needed.

## Permissions

| Permission | Why |
|---|---|
| `storage` | Plan, settings, lecture progress and sync status in `chrome.storage`. |
| `unlimitedStorage` | Offline PDFs (IndexedDB on the extension origin) are not evicted or capped by the default quota. No install warning, no extra data access. |
| `tabs` | Read tab URLs to find, reuse and tidy the windows above (and to spot sign-in pages). |
| Host access: Echo360 hosts, `moodle.warwick.ac.uk` | Content scripts on those sites only. |

Extension pages allow `'wasm-unsafe-eval'` (PDF.js needs WASM for some scanned-PDF images); no `eval`.

## Limitations

- Not verified on real Windows, real Edge, or real Warwick/Echo360 sign-in.
- Some Chromium builds show and focus a window created as minimised (headless Chromium does);
  the extension minimises the helper window again within 2 s. Whether Edge on Windows needs this
  is unknown.
- Moodle links to Echo360 that go through LTI (`/mod/lti/view.php`) are opened one at a time;
  if the LTI launch needs a click, that course will be reported as not checked.
- An Echo360 course with no recordings yet writes nothing, so it is reported as not checked.
- After a browser restart, session restore may bring back an old helper window as an ordinary
  window. It is treated as yours; its tabs may be reused for the sign-in check (read only).
- External links opened by other apps may land in the helper window if it is the only normal
  window; the extension then stops using it as the helper.
- The Edge side panel is not used for the main app.
