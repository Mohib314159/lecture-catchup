# Benchmarks

Small, repeatable measurements on synthetic data. No real course material, no real accounts.
Nothing here shows time saved for any real student.

## Run

Needs the packages installed (`npm install` in `web/` and `extension/`), Playwright and its Chromium.

```bash
node benchmarks/run-all.mjs       # everything, about 8 minutes
```

```bash
node benchmarks/scheduler.mjs     # planner compute time and plan checks
```

```bash
node benchmarks/questions.mjs     # question detection on synthetic layouts
```

```bash
node benchmarks/app-timings.mjs   # web app timings in Chromium
```

```bash
node benchmarks/actions.mjs       # clicks and key presses for one workflow
```

```bash
node benchmarks/tasks.mjs         # clicks and waiting time for everyday tasks
```

```bash
node benchmarks/tracking.mjs      # watched time against known viewing
```

```bash
node benchmarks/planning.mjs      # a missed day, and plans made by simple rules
```

```bash
node benchmarks/replanning/run.mjs   # keeping the plan against starting again and an exact solver
```

Two tests have their own page: [finding the right page and answering from it](retrieval/README.md) and [replanning after a missed day](replanning/README.md).

```bash
node benchmarks/library.mjs       # PDF requests and stored copies (needs openssl)
```

```bash
node benchmarks/by-hand.mjs       # by-hand steps beside the app's (after tasks and planning)
```

Each script writes its section into `benchmarks/results/<date>-<commit>.json`, with the commit,
whether the tree had uncommitted changes, Node and Chromium versions, CPU, OS, load average, seeds and
sample sizes. Run timings on an idle machine: `run-all` records `quietMachine: false` when the load
average is above 1.

`run-all` also rewrites the Results block below from that file (`node benchmarks/report.mjs` does only that).

Every figure has one of three kinds:

- **observed-synthetic**: measured here, on generated data.
- **counted-on-simulated-pages**: counted while driving the real extension against stand-in pages.
- **modelled**: added up from a written list of steps. Not observed.

## Results

<!-- results:start -->
From `results/2026-12-23-5abf98b.json`: commit 5abf98b, Node v22.23.5, Chromium 158.0.8127.88, 4 x Intel(R) Xeon(R) Processor @ 2.10GHz, Linux 6.18.44-fc-v5705 x64.

### Planner compute time (observed-synthetic)

| Backlog | Case | n | Median ms | p95 ms | Max ms | Failed checks |
| --- | --- | --- | --- | --- | --- | --- |
| 5-modules | first plan | 3 x 500 | 4.577 | 7.814 | 12.746 | 0 |
| 5-modules | replan after a missed day | 3 x 200 | 4.749 | 6.633 | 9.275 | 0 |
| 5-modules | replan after availability changed | 3 x 200 | 4.748 | 6.647 | 9.134 | 0 |
| 5-modules | replan after a lecture was completed | 3 x 200 | 4.417 | 6.98 | 8.44 | 0 |
| 20-modules | first plan | 3 x 60 | 72.951 | 85.243 | 109.376 | 0 |
| 20-modules | replan after a missed day | 3 x 30 | 75.089 | 84.965 | 101.145 | 0 |
| 20-modules | replan after availability changed | 3 x 30 | 71.657 | 81.066 | 84.77 | 0 |
| 20-modules | replan after a lecture was completed | 3 x 30 | 76.026 | 85.304 | 88.338 | 0 |

Median is the middle of three separate processes. p95 and max are from the worst of the three.

### Question detection (observed-synthetic, seed 7301, not real-world accuracy)

| Group | Exact sheets | Main precision | Main recall | Subpart precision | Subpart recall | Page |
| --- | --- | --- | --- | --- | --- | --- |
| Predicted to pass | 57 of 57 | 100% | 100% | 100% | 100% | 100% |
| Predicted to fail | 6 of 21 | 63% | 38% | n/a | n/a | 100% |
| All | 63 of 78 | 93% | 81% | 100% | 100% | 100% |

Layouts that did not come out exactly:

| Layout | Predicted | Exact | Main precision | Main recall |
| --- | --- | --- | --- | --- |
| two columns | fail | 0 of 3 | 100% | 50% |
| numbered list at the question margin inside a question | fail | 0 of 3 | 0% | 0% |
| numbering that starts at 5 | fail | 0 of 3 | n/a | 0% |
| lettered questions "Question A" | fail | 0 of 3 | n/a | 0% |
| numbering restarts in each section | fail | 0 of 3 | 0% | 0% |

Why, in short:

- Two columns are read straight across, so the second column is lost.
- A numbered list at the same margin as the questions, and longer than their numbering, is taken as the questions.
- Numbering that does not start at 1, lettered questions and numbering that restarts per section are not handled.
- Two layouts were predicted to fail and pass: a number set slightly above its text, and starred questions (supported since the first run).

### Web app timings (observed-synthetic, headless Chromium)

| From | To | n | Median ms | p95 ms | Max ms |
| --- | --- | --- | --- | --- | --- |
| Opening the dashboard (empty cache) | Today's list on screen | 25 | 239.9 | 278.1 | 279.4 |
| Click Open sheet | First question timer running | 25 | 85.7 | 96.8 | 99.1 |
| Keystroke in Search (index ready) | First result on screen | 25 | 95.4 | 100 | 103.4 |

Fixture: 5 modules, 153 lectures, 50 sheets.

### Clicks and key presses for the fixed workflow

| Way of working | Operations | Kind |
| --- | --- | --- |
| Catch-up, default settings | 28 (21 performed by the script, 7 assumed) | counted-on-simulated-pages |
| By hand, ordinary user | 89 | modelled |
| By hand, fast user | 44 | modelled |

### Everyday tasks: in the app and by hand

App presses are counted on simulated pages, and "ready after" is timed there. By-hand steps and all hands-on seconds are **modelled**.

| Task | App: presses | App: ready after, median (range) | App: hands-on s | Ordinary by hand: steps | hands-on s | Fast by hand: steps | hands-on s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Open the first lecture | 1 | 1332 ms (1281 to 1385) | 2.7 | 4 | 13.6 | 2 | 8.4 |
| Next lecture, same module | 1 | 124 ms (113 to 165) | 2.7 | 3 | 10.7 | 2 | 5.4 |
| Next lecture, other module | 1 | 124 ms (104 to 158) | 2.7 | 5 | 16.3 | 2 | 8.4 |
| Go back to a half-watched lecture | 1 | 2308 ms (1285 to 2359) | 2.7 | 4 | 13.6 | 2 | 8.4 |
| Open the next problem sheet | 1 | 517 ms (460 to 583) | 2.7 | 2 | 8.3 | 2 | 8.4 |
| Go back to a sheet, same page and question | 1 | 355 ms (328 to 462) | 2.7 | 2 | 11.3 | 1 | 2.3 |
| Time and record six questions | 6 | 17 ms (13 to 23) | 10.2 | 17 | 46.9 | 9 | 23.9 |
| Open the matching solutions and come back | 2 | 464 ms (414 to 641) | 5.3 | 3 | 10.7 | 2 | 4.2 |
| Open the matching lecture notes and come back | 2 | 516 ms (395 to 560) | 5.3 | 3 | 13.7 | 2 | 7.2 |
| Ask ChatGPT for a hint with the question in view | 3 | 645 ms (513 to 761) | 7.6 | 5 | 24.9 | 5 | 15.1 |
| Move the work after a missed day | 0 | 135 ms (122 to 157) | 0 | 16 | 66.4 | 16 | 66.4 |

Go back to a half-watched lecture: Assumes the player remembers the place by itself. If it does not, add finding the place.

Time and record six questions: Fast keeps lap times only, with no solved or attempted mark per question.

Ask ChatGPT for a hint with the question in view: Up to the paste. The app’s prompt holds the module, sheet, question and hint rules; the by-hand ones do not.

Move the work after a missed day: The least a person could do: find a new day for each item that was missed. Adding up hours and checking deadlines is not counted. The app replans all the remaining work instead. This was measured on a version that made a new plan each time; from 0.8.0 most work stays where it was ([replanning](replanning/README.md)).

### How much of a lecture was watched (observed-synthetic)

Error in percentage points of the lecture, 220 simulated viewing sessions with a known answer.

| Method | Median | Worst | Worst when a section is replayed |
| --- | --- | --- | --- |
| The app's tracker | 0.02 | 4.5 | 0.1 |
| Playing time x speed | 0.00 | 46.7 | 46.7 |
| Furthest point reached | 1.15 | 67.5 | 67.5 |

The tracker's largest miss is an undercount: many small skips lose up to about a second each. It never overcounted by more than 0.1 points.

### Planning against simple rules (observed-synthetic)

40 generated backlogs, each 5 modules, 153 lectures, 50 sheets, part done. Median (range) per plan.

| Method | Overloaded days | Minutes over the free time | Sheets before their lectures | Missed deadlines |
| --- | --- | --- | --- | --- |
| Catch-up planner | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 3) |
| same number of items a day | 11 (6 to 16) | 1,592 (711 to 2,559) | 0 (0 to 0) | 0 (0 to 6) |
| fill each free day in order | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 1 (0 to 6) |
| deadlines first | 0 (0 to 0) | 0 (0 to 0) | 15 (8 to 19) | 0 (0 to 0) |

After one missed day, 8 (4 to 13) items need a new day at the very least. A new plan from nothing, which is what the app made up to 0.7.0, moves 136 (67 to 156) of 157 (136 to 174) items and its finish date by 1 (0 to 2) days.

### PDFs: requests and copies (observed-synthetic, stand-in Moodle on this machine)

| Case | File requests | of which "not changed" | File bytes | Files stored |
| --- | --- | --- | --- | --- |
| Same sheet opened 10 times | 1 | 0 | 0.2 MB | 1 |
| Same file behind a second link | 1 | 0 | 0.2 MB | 1 |
| Sync again, nothing changed | 0 | 0 | 0.0 MB | 31 |
| Check for updates, 32 files, nothing changed | 32 | 32 | 0.0 MB | 31 |
| The same, when the server gives no version tag | 32 | 0 | 6.4 MB | 31 |
| Default settings: first sync, before anything is opened | 32 | 0 | 6.4 MB | 32 |

Opening a file the first time took 66 ms (median of 30), later times 12 ms. All 60 opens showed the right file.

With the default settings every PDF is fetched once up front, so the app can use more data than opening a few files by hand.
<!-- results:end -->

## What is being measured

**Planner.** `buildPlan` in Node on two generated backlogs with part progress, deadlines,
prerequisites, a learned pace (from actual minutes on finished items), a busy calendar and date
overrides. This is compute time only. It is not how long the screen takes to update.
Every plan produced is checked: no day over capacity, no sheet before its lectures, lectures in order,
nothing finished scheduled again, planned plus left-over time equals remaining time, late sheets
flagged, and the "does it fit" verdict agreeing with the plan. The checks use core's own remaining-time
functions, so they would not catch an error inside those.

**Question detection.** Positioned text for 26 hand-written layouts, three variants each, run through
the app's line grouping and then `detectQuestions`. PDF.js itself is not run. A question counts as found
only if its number is right and its text starts on the right line. Each layout carries a pass or fail
prediction written before it was run, and all of them are in the totals. These are layouts someone
thought of, **not a sample of real problem sheets**, so the percentages are not real-world accuracy.

The first run (23 December 2026) had 55 of 78 sheets exact. It showed three faults that were then fixed: a
longer list indented inside a question replaced the real questions, a question at the top of a page could be
dropped as a running header, and starred numbers were missed. The current figure comes after those fixes, on
the same layouts that exposed them, so it is a regression check and not an independent test.

The first planner run also found a fault, since fixed with a test: leftovers of a few seconds on several
sheets could add up and make a plan that fits say "does not fit".

**App timings.** The web build in headless Chromium at 1440x900, 25 runs after 2 warm-ups, a new
browser context each run. Each ends on a painted frame.

**Counted actions.** Six lectures from six different modules, then two sheets of six questions. One
operation is one click, tap or key press. The app path is scripted once, with the default settings. Two of its steps
are counted but not performed: the toolbar icon, and pressing play on each lecture. Watching is
simulated by seeking. The by-hand paths are models; their steps are listed below and in the results file.

| By hand, ordinary (89) | By hand, fast (44) |
| --- | --- |
| Open the tracker: 1 | |
| Per lecture, 8: module page, Echo360 link, recording, speed menu, speed, play, go to tracker, tick | Per lecture, 4: switch tab, recording, play, tick |
| Per sheet, 20: module page, PDF, open stopwatch, start, 6 laps, stop, go to tracker, 6 marks, type time, tick | Per sheet, 10: switch tab, start, 6 laps, stop, tick |

The fast path keeps less: lap times, but no solved or attempted record per question.
In the app, 12 of the presses are the per-question "solved" key.

**Everyday tasks.** Each task is driven in the real built extension, 10 runs after one warm-up. "Ready" is the
moment the thing is usable: the player can play, the PDF page is painted, the question timer runs. The by-hand
steps are written lists in `by-hand.mjs`. "Ordinary" follows Warwick's public guide for finding a recording;
"fast" has the right pages open in tabs already. Hands-on seconds use the Keystroke-Level Model (Card, Moran and
Newell, 1980) in the same way for both sides, plus an assumed 3 s to find the right entry in a list. The model
describes a practised person who makes no mistakes. Pressing play, choosing a speed, waiting for pages, signing in
and setting up are left out on both sides.

**Watched time.** 220 generated viewing sessions: straight through, replays, seeks, long pauses, small skips,
closing and reopening, two tabs, random mixes, at 1x to 4x. The generator knows which seconds were played. The
real tracker sees one sample a second, as in the browser. The page script and a real video are not run.

**Planning.** 40 generated backlogs. Three simple rules get the same time estimates and free time as the planner:
the same number of items a day, filling each day in order, and nearest deadline first. They are not observations
of students, and a careful person could do better than any of them.

**PDFs.** The real extension syncs with a stand-in Moodle on 127.0.0.1 that counts requests. 32 made-up PDFs of
about 200 KB, two of them identical.

## Limitations

- Timings are from a shared Linux virtual machine with local files. Edge on Windows, a laptop on
  battery, a real network and a large real library will differ.
- App timings leave out signing in, the first import, the network, PDF rendering and the extension
  itself (the pages are served from 127.0.0.1).
- Simulated Echo360 pages are not proof of how the real site behaves.
- Counts leave out setup, scrolling, finding your place and thinking, on both sides. They are not time.
- The by-hand model is one reasonable way of working, not a study of how students work.

## Not measured yet

- A real first import from a Warwick account.
- Time from install to the first playable lecture.
- How long making and repairing a timetable by hand takes.
- Time saved for any user.
