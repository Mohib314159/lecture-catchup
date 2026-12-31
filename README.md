# Catch-up

**Behind on lectures? Stop organising your backlog. Start clearing it.**

Catching up at university shouldn't mean opening dozens of tabs, hunting for problem sheets, manually counting recordings and spending an evening working out what to study next.

Catch-up brings Moodle, Echo360, course PDFs and study planning into one connected desktop-style experience. It discovers your coursework, builds a realistic daily plan, and takes you from one task to the next. As you work, the plan adapts to your actual progress.

Built by a Warwick mathematics student.

**[Try the demo](https://mohib314159.github.io/lecture-catchup/)**: the real app on made-up data, in your browser. Nothing to install and no sign-in.

> **Current beta:** Microsoft Edge / Chrome (unpacked extension). The Moodle integration currently targets the University of Warwick. No separate Catch-up account or hosted service is required.

## From a semester-long backlog to a single study session

1. **Connect.** Sign in to your university platforms as usual. Catch-up discovers your modules, recordings, problem sheets, notes and deadlines.
2. **Plan.** See what to study today, how much work remains and when you can realistically finish.
3. **Start.** Open a lecture or problem sheet directly from your plan, without hunting through university websites.
4. **Study.** Track actual lecture coverage, time individual questions, capture notes and ask for contextual hints.
5. **Continue.** Move straight to the next task. The schedule updates as you complete work, fall behind or change your availability.

## What you can do

### Watch lectures without the admin

- Import lecture recordings from Echo360, with reviewable suggestions for recordings you previously opened.
- Open lectures in a dedicated fullscreen study window, resume where you left off and move directly to the next lecture or relevant problem sheet.
- Use playback speeds up to 4×, configurable intro skipping and optional completion near the end of a recording.
- See the time remaining at your chosen speed. Actual viewing coverage is tracked separately from completion.
- Bookmark a moment, flag something confusing or capture a note without leaving the lecture.
- Optionally save lecture transcripts on your device (off by default): read, search, copy or download them, one at a time or a whole module as a ZIP, fetch the rest of a module, or ask ChatGPT about a passage you select.

### Your course materials in one place

- Discover and download authorised Moodle PDFs into a searchable offline library: problem sheets, lecture notes and solutions.
- Find newly uploaded materials on the daily check, without manually visiting every module.
- Open the relevant notes for the question you're on, with the page that shares its words when the match is confident. Review or correct uncertain matches.
- Keep solutions out of sight until you're ready to use them. PDFs can be viewed inside Catch-up.

### Work through problem sheets question by question

- Detect questions and subparts from the PDF automatically, with manual corrections when needed.
- Start a timer for the current question. Mark it **Solved**, **Attempted** or **Skip** to record the time and advance to the next question.
- Record difficulty, resume a partially completed sheet, and revisit questions you couldn't solve.
- Discover matching solutions and return to difficult questions through the revisit queue.

### Get AI help without breaking your train of thought

- Ask about a lecture frame or a specific problem-sheet question without repeatedly taking screenshots and typing out mathematical notation.
- Prepare context-specific prompts for hints, explanations, checking your reasoning or a full solution when explicitly requested.
- Open a dedicated ChatGPT window using your own account. You review, paste and send the prepared context yourself; Catch-up does not automatically submit messages or need an API key.

### Make a plan that adjusts to real life

- Estimate remaining work using playback speed, time spent studying and your progress.
- Replan around deadlines, daily study capacity and imported calendar commitments. Miss a day and the rest of the plan stays where it was: about 15 of 157 items move in [tests on made-up backlogs](benchmarks/replanning/README.md), down from 136.
- See today's classes, each with its recording, and switch to working from home. The timetable comes from Warwick's Tabula (not yet tried with a real account) or from a calendar file.
- See deadline risk, choose a shorter plan on a busy day and review what you've accomplished.
- Short of time before an exam? Add past papers and see which lectures were worth the most marks for the time they take, and which past questions to practise. [Tested on 23 real finals](benchmarks/exam/README.md). It shows what was asked before, not what comes next.
- Search across lectures, sheets, PDF text, transcripts, bookmarks and notes, with a few words or a whole question. [Scored on 82 labelled questions](benchmarks/retrieval/README.md) about open courses.
- Experimental: get a short answer with the exact line it came from, written on your device by the browser's own model. No key, no account, nothing sent. It is often wrong, and the same page says how often.

## Privacy and control

Catch-up runs locally in your browser. There is no application server to create an account with, and your study history, saved PDFs and notes are stored locally. University access uses your existing authorised browser session; Catch-up does not collect university passwords.

AI assistance is an optional handoff to ChatGPT, not an automatic upload. Only share course material with external services when you have permission to do so.

You can export your study data, restore backups and control which modules are imported. PDF files are not included in the data backup, so keep separate copies of any imported files you cannot download again.

## Get started

### Install in Edge or Chrome

The extension includes the dashboard and opens in its own app window; a separate website is not needed.

**Option A: download it (no coding, no GitHub account)**

1. Open the [latest release](https://github.com/Mohib314159/lecture-catchup/releases/latest) and, under **Assets**, download the file called `catch-up-` and a version number, such as `catch-up-0.18.3.zip`. Not "Source code".
2. Right-click it, choose **Extract All**, and pick a folder you will keep, such as `C:\Catch-up`. Catch-up runs from there, so do not move or delete it later.
3. Open `edge://extensions` in Edge (or `chrome://extensions` in Chrome).
4. Turn on **Developer mode**, press **Load unpacked** and choose the folder that has `manifest.json` in it.
5. Catch-up opens by itself. To have it to hand next time, press the puzzle piece in the toolbar and pin it: its icon has an **Open Catch-up** button.

**Option B: build from source**

Install [Node.js 22](https://nodejs.org/) and Git, then clone and build:

```bash
git clone https://github.com/Mohib314159/lecture-catchup.git
cd lecture-catchup
npm run install:all
npm run build
```

On Windows PowerShell, use `npm.cmd` instead of `npm` if PowerShell blocks the npm script.

Follow steps 3–5 above, selecting `extension/dist` as the unpacked extension folder.

### First launch

Sign in to Moodle and Echo360 normally if prompted. Catch-up uses your existing session to discover your courses in the background. Check the modules and library, and review any suggested historical lecture completions before applying them.

Only Warwick's Moodle is read. Anywhere else, press **Add a module** and type in how many lectures you have left.

If a course is missing, use the sync controls in Settings or Modules. You can also open its Echo360 class list from Moodle to help the extension discover it.

See the [Windows and Edge guide](docs/WINDOWS-EDGE.md) for detailed setup and troubleshooting.

### Automatic updates on Windows

This is for option B. The zip in option A has no `windows` folder, so update it by hand, as below.

Double-click **`windows\Set up updates.cmd`** once. From then on Catch-up checks the [releases](https://github.com/Mohib314159/lecture-catchup/releases) every hour, downloads a new version that passed every check, verifies it and puts it in. Your browser, windows and tabs stay open, and your data stays. Catch-up starts on it the next time you open it, or when you press **Restart Catch-up** at the top if it is open. To check straight away, or to untick installing by itself, open **Update Catch-up** on the desktop. If anything fails, the old version is put back and Catch-up tells you. The version you have is at the top of **Settings**, and **`windows\Turn off updates.cmd`** removes all of it.

### Updating by hand

Export a backup from **Settings → Data** first.

**Option A:** download the new zip, extract it, and copy everything inside it into your Catch-up folder, replacing what is there. Then press **Reload** on Catch-up's card in `edge://extensions`.

**Option B:** from the same source folder:

```bash
git pull
npm run install:all
npm run build
```

Then reload Catch-up on the browser's extensions page.

**Keep the installation folder the same.** Loading it from a different folder creates a separate unpacked extension with its own local data.

## Under the hood

Catch-up is a TypeScript/React application packaged as a Manifest V3 browser extension.

| Component | Purpose |
| --- | --- |
| `core/` | Shared data model, progress tracking and adaptive scheduling |
| `web/` | Dashboard, planner, PDF workspace and local study interface |
| `extension/` | Authenticated course discovery, Echo360 integration, background sync and desktop-style study windows |

The scheduler distinguishes actual playback coverage, estimated remaining workload and explicit completion. Background readers import and reconcile course data, deduplicate materials and provide diagnostics when a sync fails.

See the [architecture documentation](docs/ARCHITECTURE.md), [changelog](CHANGELOG.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

### Development

```bash
npm run install:all
npm test
npm run build
```

GitHub Actions runs type checks, unit tests, browser checks and builds the installable extension.

- [Try it on made-up data](docs/DEMO.md): the whole app in a browser, no install or sign-in.
- [Benchmarks](benchmarks/BENCHMARKS.md): what was measured, how, and what it does not show.

### Optional hosted dashboard

The planner can also run as a standalone website with manually entered courses, lectures and sheets. This is optional: the full integrated workflow works from the extension itself.

Render deployment instructions and alternative hosts are in [docs/DEPLOY.md](docs/DEPLOY.md). To deploy on Render, connect this repository as a Blueprint and use the included `render.yaml`.

The extension's website bridge is disabled by default. To connect a separately hosted dashboard, build the extension with the exact trusted site origin:

```bash
LC_BRIDGE_ORIGINS=https://your-site.onrender.com npm --prefix extension run build
```

The connected site and extension can then synchronise study data, with the newest edit winning. Never enable a wildcard of untrusted websites.

## Feedback

Catch-up is in active development. If you're a Warwick student trying it out, feedback on onboarding, lecture tracking and the problem-sheet workflow is especially useful. Open an [issue](https://github.com/Mohib314159/lecture-catchup/issues) with the steps to reproduce a problem. If sharing diagnostics from Settings, review the file first and remove personal information.

## Credits

- Echo360 Speed Control by WeiChongDevelops (MIT).
- The Echo360 lecture-list approach is informed by soraxas/echo360 (MIT).

Catch-up is an independent student project, not an official University of Warwick, Moodle, Echo360 or OpenAI product.
