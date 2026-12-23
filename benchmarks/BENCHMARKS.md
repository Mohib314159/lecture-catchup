# Benchmarks

Small, repeatable measurements on synthetic data. No real course material, no real accounts.
Nothing here shows time saved for any real student.

## Run

Needs the packages installed (`npm install` in `web/` and `extension/`), Playwright and its Chromium.

```bash
node benchmarks/run-all.mjs       # everything, about 5 minutes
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
From `results/2026-12-23-8839cf7.json`: commit 8839cf7 with 98 uncommitted files, Node v22.23.5, Chromium 158.0.8127.88, 4 x Intel(R) Xeon(R) Processor @ 2.10GHz, Linux 6.18.44-fc-v5705 x64.

**Taken on a busy machine** (load average 7.48 at the start). Rerun on an idle one before quoting any timing.

### Planner compute time (observed-synthetic)

| Backlog | Case | n | Median ms | p95 ms | Max ms | Failed checks |
| --- | --- | --- | --- | --- | --- | --- |
| 5-modules | first plan | 3 x 500 | 4.799 | 14.287 | 22.128 | 0 |
| 5-modules | replan after a missed day | 3 x 200 | 5.169 | 13.923 | 19.183 | 2 |
| 5-modules | replan after availability changed | 3 x 200 | 5.152 | 16.251 | 25.994 | 0 |
| 5-modules | replan after a lecture was completed | 3 x 200 | 5.219 | 11.92 | 17.23 | 0 |
| 20-modules | first plan | 3 x 60 | 112.432 | 202.203 | 316.8 | 0 |
| 20-modules | replan after a missed day | 3 x 30 | 80.778 | 171.579 | 173.068 | 0 |
| 20-modules | replan after availability changed | 3 x 30 | 93.427 | 172.642 | 183.801 | 2 |
| 20-modules | replan after a lecture was completed | 3 x 30 | 97.645 | 176.563 | 231.969 | 0 |

Median is the middle of three separate processes. p95 and max are from the worst of the three.

Failed checks:

- 5-modules, replan after a missed day: says it does not fit, but every item is planned and there is no finish date past the target; warns that sheets depend on missing lectures, but no sheet is left unplanned.
- 20-modules, replan after availability changed: says it does not fit, but every item is planned and there is no finish date past the target; warns that sheets depend on missing lectures, but no sheet is left unplanned.

### Question detection (observed-synthetic, seed 7301, not real-world accuracy)

| Group | Exact sheets | Main precision | Main recall | Subpart precision | Subpart recall | Page |
| --- | --- | --- | --- | --- | --- | --- |
| Predicted to pass | 52 of 57 | 95% | 91% | 100% | 100% | 100% |
| Predicted to fail | 3 of 21 | 56% | 28% | n/a | n/a | 100% |
| All | 55 of 78 | 88% | 72% | 100% | 100% | 100% |

Layouts that did not come out exactly:

| Layout | Predicted | Exact | Main precision | Main recall |
| --- | --- | --- | --- | --- |
| three pages with running header and footer | pass | 1 of 3 | 100% | 54% |
| indented numbered steps inside printed solutions | pass | 0 of 3 | 0% | 0% |
| two columns | fail | 0 of 3 | 100% | 50% |
| numbered list at the question margin inside a question | fail | 0 of 3 | 0% | 0% |
| numbering that starts at 5 | fail | 0 of 3 | n/a | 0% |
| starred question "3*." | fail | 0 of 3 | 100% | 40% |
| lettered questions "Question A" | fail | 0 of 3 | n/a | 0% |
| numbering restarts in each section | fail | 0 of 3 | 0% | 0% |

Why, in short:

- A numbered list longer than the real numbering (printed solution steps, a list of conditions) is taken as the questions, even when indented. The labels look right and point at the wrong lines.
- A question line at the top of a page that matches another page apart from its digits is dropped as a running header, and every later question goes with it. Here it happens because the fixtures reuse sentences.
- Two columns are read straight across, so the second column is lost.
- Numbering that does not start at 1, a starred number, lettered questions and numbering that restarts per section are not handled.
- One prediction was wrong the other way: a number set slightly above its text is detected.

### Web app timings (observed-synthetic, headless Chromium)

| From | To | n | Median ms | p95 ms | Max ms |
| --- | --- | --- | --- | --- | --- |
| Opening the dashboard (empty cache) | Today's list on screen | 25 | 395 | 484.8 | 578.8 |
| Click Open sheet | First question timer running | 25 | 110.5 | 162.2 | 193.4 |
| Keystroke in Search (index ready) | First result on screen | 25 | 84.8 | 107.7 | 108.4 |

Fixture: 5 modules, 153 lectures, 50 sheets.

### Clicks and key presses for the fixed workflow

| Way of working | Operations | Kind |
| --- | --- | --- |
| Catch-up, default settings | 28 (21 performed by the script, 7 assumed) | counted-on-simulated-pages |
| Catch-up, session auto-advance switched on | 21 (14 performed by the script, 7 assumed) | counted-on-simulated-pages |
| By hand, ordinary user | 89 | modelled |
| By hand, fast user | 44 | modelled |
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
