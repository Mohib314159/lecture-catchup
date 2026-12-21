# Catch-up — post-V2 development brief
**For Claude, after V2 has finished and Mohib has tested it on real Warwick Moodle and Echo360 sessions.**

## 0. Read this first

V2 is the foundation. Do not restart the project, overwrite working features, or immediately launch another giant implementation batch. Read the current repository, V2 status and existing tests. Ask me for my real-world testing feedback and reconcile this roadmap against what V2 already implements. Mark items already complete; fix broken behaviour before adding new features. Keep the current dark, polished, desktop-style UI and local-first architecture.

My overall vision is a **self-contained study app**, not a website that sends me to a bajillion browser tabs. I should open one window, see my day, start studying, and have the app automatically manage Echo360, Moodle, lecture transitions, PDFs and my schedule. Keep the useful little touches, particularly the green remaining-time / expected-finish-time overlay. The website will eventually market the app; the browser extension remains the engine.

**Priority:** reliability → seamless personal workflow → easy onboarding → organic sharing → monetisation. Do not let the viral or commercial work distract from the core.

## 1. V2 real-world validation and fixes (P0)

Use my own Warwick account locally for the authenticated acceptance tests. Automated tests alone cannot establish that real Echo360 and Moodle integrations work.

- [ ] Launch the app as a dedicated window, including optional launch on Windows sign-in where practical; avoid opening duplicate windows or tabs.
- [ ] Verify existing authenticated Edge sessions are reused, with relevant Moodle and Echo360 tabs prepared in the background. Never collect credentials or bypass MFA or institutional restrictions.
- [ ] Start a daily plan and open the correct first lecture in the dedicated study window; support full-screen where the browser permits it. If a user gesture is required, make the fallback one obvious click.
- [ ] At the end of a lecture, offer **Next lecture**, **Problem sheet**, **Break**, **Return to plan**; continue the chosen task automatically. Optional auto-next with a short cancellable countdown. Reuse the dedicated study window and return to the app, rather than accumulating tabs.
- [ ] Check that imported lecture links, module associations, and sheet dependencies are correct.
- [ ] Verify lecture completion, resuming, progress persistence, and planner rebalancing after missed or partially completed work; never accidentally lose completions or exceed daily capacity.
- [ ] Verify automatic Moodle sheet/PDF discovery, downloads, offline library, and opening the right sheet from the corresponding task. Keep original source links and avoid duplicate downloads.
- [ ] Verify timers do not double count; question-level sheet timers, difficulty/confusion notes, bookmarks, and delayed ChatGPT help work as intended.
- [ ] Check dashboard responsiveness. Previously the problem-sheet table was clipped horizontally despite lots of unused room on the left; prioritise readable titles, progress, deadlines, actions and responsive layout.
- [ ] Check backups/export/import, migration from V1/V2, and preserving previous manual progress.
- [ ] Confirm dependency checks, build, tests and extension loading in Edge; audit runtime permissions and dependencies separately from development dependencies.
- [ ] Produce a short acceptance-test report and fix regressions before starting P1.

## 2. V2.1 — lecture experience, intelligent study workspace and polish (P1)

### Tracking and intro/outro handling

My concrete issues: historical Echo360 badges were only 84%/82% and tiny. Some dashboard lectures showed 100% but remained unchecked. Skipping to the end did not mark a lecture as complete. I usually skip the first and last five minutes because the lecturer is settling in/leaving.

- [ ] Distinguish four concepts: actual study time, unique watched coverage, current playback position, and completion status. Seeking is not watching; allow an optional position-based progress indicator without inflating actual watched coverage.
- [ ] Configurable intro/outro skip defaults (five minutes each, per-module or per-lecture overrides). Offer a prominent Netflix-style **Skip intro** button and optional auto-skip; never skip short videos incorrectly or force a seek on resume. Prefer simple time-based rules initially, not unreliable audio/noise detection.
- [ ] During the last five minutes (configurable), offer completion with clear feedback and undo. Optional auto-tick on reaching that threshold, respecting the user's chosen completion policy and never silently overriding an explicit undo. Handle pause, seeking, refresh, multi-video players, and playback ended consistently.
- [ ] Compute optional content coverage excluding deliberately configured intro/outro. If a task has 100% coverage but is unchecked, explain why or reconcile it according to the selected policy; no contradictory UI.
- [ ] Import native progress where supported, distinguishing confirmed completion from partial progress or simply having opened a recording. Echo360's black/pink viewed/unviewed indicators are not reliable completion evidence.
- [ ] Retain and polish the live time remaining at selected playback speed, estimated finishing clock time, resume position, playback controls and next-task choices.
- [ ] Native Echo360 section-list badges: optional cosmetic polish (larger, legible, clear completed/in-progress/not-started labels). Low priority because the auto-next workflow should mean I barely see the section list. Do not spend hours on this.
- [ ] Preserve lecture bookmarks and timestamped confusion points in one searchable place, with “jump to this moment.”

### Transcripts and future exam usefulness

- [ ] Investigate what transcripts/captions Echo360 makes available to the signed-in student; use supported/authorized access only and gracefully report unavailable transcripts.
- [ ] Build an opt-in, local transcript library with module/lecture indexing, keyword search, timestamped results, and direct links back to relevant moments.
- [ ] Experimental transcript chapter markers, definition/theorem/proof/explanation candidates and lecturer explanations; mark uncertainty. Maths speech recognition often mangles notation, so preserve original timestamps and verify against original material.
- [ ] Let me bookmark proof explanations and return to them for exams; link them to my notes/confusion points rather than automatically replacing my notes.
- [ ] Do not upload institution-owned lectures, transcripts, PDFs or course material to external services by default. Check relevant Warwick and other university policies and permissions before importing/storing or exporting them; allow user-controlled deletion. Optional ChatGPT handoff should require an explicit choice of material and action.
- [ ] Prefer local, deterministic extraction and search. Defer heavy semantic AI analysis, automatic prerequisite lookup and knowledge graphs until later. Do not add continuous AI processing or require an AI service for everyday study.

### Intelligent study workspace — the actual workflow I want

The goal is to sit down with paper and pen and have the app automatically manage my sheet, question timer, relevant materials and next task. Avoid an overcomplicated AI tutor. Reuse the existing V2 sheet workspace, timers, PDF library, planner and study-window routing instead of creating competing systems.

#### Automatic question extraction and lap timer
- [ ] Parse the exercise-sheet PDF to detect question numbers, subquestions (e.g. 1(a), 1(b)) and page locations. Start with text extraction, layout and numbering heuristics; support a manual add/remove/reorder/merge or split fallback for malformed or scanned sheets. Never invent questions or require AI for parsing.
- [ ] On starting a scheduled problem-sheet session (not merely browsing the PDF), open the correct sheet in the dedicated workspace, focus the first unfinished question and automatically start its timer. On resume, restore the current question, PDF page and accumulated elapsed time.
- [ ] Keep the timer, question number and question-status controls visible and unobtrusive while working. Use a lap-timer flow: **Completed / Solved**, **Attempted (not solved)**, or **Skip**. One press records the current lap, saves that question's time/status and automatically moves to the next unfinished question and starts its timer immediately. No repeated start/stop clicks or manual timer resets.
- [ ] Offer optional subquestion-level timing when extracted reliably; otherwise time the whole question. Skipped questions stay outstanding; an attempted question is not silently treated as solved. Record multiple attempts independently and accumulate actual time.
- [ ] Provide pause/resume, back/undo and manual correction for accidental clicks. Pause when leaving the sheet workspace or explicitly taking a break; do not assume inactivity means the student stopped working, since I may be writing maths on paper. Stop when the final question is reached and show a sheet summary plus the next study task.
- [ ] Keep only one active study timer. Integrate with V2's focus-session timer takeover; persist state across refresh/restart and never double-count timer laps as separate sheet and focus-session study time.
- [ ] Display each question's state, actual time, difficulty (optional quick rating), and any confusion note. Keep total time separate from the percentage solved. Allow marking a sheet attempted for planning purposes without losing its list of outstanding questions.
- [ ] Once a session is finished, offer follow-up work or the next scheduled task through the existing seamless app workflow, not a new uncontrolled browser tab.

#### Released solutions — discover automatically, reveal deliberately
- [ ] Find existing released solution/answer PDFs in the signed-in Moodle course and match them to the exercise sheet using module, week, sheet number, filenames and link labels. Use local matching rules first; allow correction and remember it. If no solution is released or matching is uncertain, show that rather than guessing.
- [ ] Keep solutions hidden by default while attempting the sheet. Offer a configurable reveal policy: after all questions have been attempted (solved or attempted, not skipped), after an individual question has been attempted where a question-specific solution can be located, or an explicit manual reveal. Provide an override so the app does not arbitrarily lock authorized resources.
- [ ] Open the correct solution PDF or relevant page inside the existing study workspace when requested; side-by-side question and solution view is optional. Don't accidentally expose other answers when revealing one question; if the layout cannot reliably isolate it, warn before opening the full solution document.
- [ ] After checking, optionally record whether the student solved independently, needed a hint, needed the solution, or still does not understand. Preserve original attempt and elapsed time instead of overwriting it.
- [ ] Use only material already released and accessible to the student; do not try to discover hidden or unreleased solutions. Store authorized PDFs locally under the established library controls and respect institutional policies.

#### Lecture notes, chapters and contextual links — on demand, not during playback
- [ ] Automatically find lecture-note PDFs and useful associated resources. Some modules upload separate weekly notes; others supply one large PDF covering the whole module. Index titles, filenames, week numbers, dates, headings, page numbers and PDF bookmarks.
- [ ] Associate lecture or sheet with the most likely document and chapter/page. Where available, locally index keywords from transcripts and notes (e.g. theorem/definition names) to suggest likely links. Start with straightforward metadata and text matches instead of AI semantic inference.
- [ ] Add an **Open relevant notes** action on lecture or problem-sheet tasks and bookmark/confusion views. Open the matching weekly PDF or candidate page/chapter within the app; show alternatives and allow manual mapping when confidence is low. Persist corrected associations.
- [ ] Link a question to potentially relevant notes, definitions or lecture segments when there is a reliable match. Make these optional resources to consult, not spoilers or automatically generated solutions.
- [ ] Do not try to synchronise or auto-scroll lecture notes in the background as a full-screen lecture plays. It makes no sense for my desired full-screen video workflow. Open the notes only when I ask for them and return to the same lecture position afterwards. Do not interrupt playback or split the video by default.

#### Automatically keep the library up to date
- [ ] Once per day or on the first app launch that day, check the authorized connected Moodle/Echo360 module sources for newly uploaded problem sheets, released solutions, lecture notes, recorded lectures and relevant materials. Reuse existing integration adapters, authenticated browser sessions and library index.
- [ ] Include a manual refresh and a small last-checked / newly-found status; gracefully defer when offline or signed out, and catch up the next time the connection is available. A browser-extension background job can only run when the browser/environment permits it; do not require a constantly running server or repeatedly hammer university pages.
- [ ] Deduplicate by stable source identity, preserve previous progress, detect updated PDFs without overwriting the student's annotations, and never silently recreate completed tasks. Surface genuinely new work in the academic inbox with appropriate planning integration. Newly released solutions should be linked to existing sheets even if already attempted.

#### Resume, revisit, and improve estimates
- [ ] Resume exactly where I left off across app restarts: recording and timestamp, study task, PDF and page, currently active question, saved timer laps, bookmarks and notes. Reconcile recovered sessions without logging time that was not studied.
- [ ] Learn realistic sheet/question estimates by module using actual recorded study time (including difficult sheets). Use existing manual estimates until enough history exists; offer an override and avoid overreacting to outliers. Feed estimates back into the existing planner.
- [ ] Maintain an **Unfinished questions** queue across modules with attempted-but-unsolved/skipped questions, difficulty, elapsed time, last attempt, and direct links to the relevant sheet/question. Keep them separate from solved questions, even if the parent sheet was attempted.
- [ ] Offer a lightweight revisit queue scheduling another attempt at hard/unsolved questions a few days later, configurable by the student. Respect available study hours and deadlines; don't silently overload the schedule or add duplicate tasks.

#### AI only when necessary
- [ ] Keep existing optional, delayed ChatGPT handoff if it works. Default to no automatic AI requests, no always-on AI features, and no AI dependency in question parsing, timing, material matching or planner operations.
- [ ] After a configurable minimum period of independent effort, make a help action available. Only if I explicitly choose it, prepare a minimal user-reviewed prompt containing the current question, my attempted reasoning and any relevant notes I choose to include. Open my existing ChatGPT session through a user-initiated handoff (copy/open fallback is fine); default to hint-only, no decisive solution unless requested. Do not automatically send files, notes or prompts or claim unrestricted external access.
- [ ] Prefer normal question/solution workflows over AI. Do not spend time on a full tutor, automated proof analysis or complex AI integrations right now.
- [ ] Save the proof-confidence tracker (understood proof vs can reproduce independently) for later exam mode. For now retain ordinary bookmarks, confusion notes, difficulty and independent-attempt history.

**Acceptance test:** open a real scheduled sheet, confirm detected questions, start Q1 automatically, mark it solved, see Q2 timing immediately, mark Q2 attempted, move on, pause/resume a later question, finish the sheet, open the released solution deliberately, and find the unsolved question in the revisit queue. Confirm all times and statuses persist without double-counting. Verify weekly notes and a single whole-module PDF can both be matched and opened on request without interrupting full-screen video. Run daily discovery twice against unchanged materials to verify idempotence. Implement the core lap-timer and material discovery first; treat uncertain matching or future AI/exam ideas as optional rather than blockers.

### Product reliability and onboarding

- [ ] Offer one-click installation where possible via Edge/Chrome stores after testing, a desktop shortcut and a dedicated app window. Do not require terminal/Git/npm for ordinary users.
- [ ] Build an onboarding flow: detect compatible university pages, import modules and existing progress, set hours and deadlines, confirm today's plan; allow correction of bad imports.
- [ ] Keep automatic updates and backwards-compatible data migrations. Avoid data loss on extension upgrades.
- [ ] Audit hardcoded Warwick module names, URLs, selectors, authentication assumptions and date formats. Factor source adapters/configuration cleanly so another Moodle/Echo360 institution can be added without rewriting the app. Start with Warwick; don't promise compatibility before testing.
- [ ] Offline mode and clear sync errors/recovery. No need for a server account merely to use local planning and tracking.

## 3. Viral features and growth loop (P2)

Build the core sharing flow only after actual daily study works reliably. Each share must be opt-in, privacy-safe, visually polished, and useful or entertaining even without an account. Shareable graphics should include a subtle app name/URL. Never publicly reveal module names, university, personal details, deadlines or course content unless the student explicitly chooses to.

### 3.1 Academic Damage Report — first-run wow moment
- [ ] After import, display total remaining lecture count, problem sheets, estimated study hours, earliest realistic catch-up date, and a feasible recovery plan.
- [ ] Optional slick screenshot/share card with anonymised or user-selected information.
- [ ] Distinguish raw recording hours from estimated real study hours (speed, pauses, notes and sheets).

### 3.2 “How cooked are you?” calculator — acquisition
- [ ] Free interactive tool on the public marketing website; no installation or sign-in needed.
- [ ] Enter backlog, available daily hours, target and playback/worksheet estimates. Show catch-up date, workload, a playful non-shaming rating, and realistic options.
- [ ] Generate a shareable result and offer installation to import the actual schedule automatically. Process inputs locally where possible.
- [ ] Make this work even for students whose universities are not supported by the extension.

### 3.3 Academic comeback arc — organic sharing
- [ ] Record progress snapshots locally and visualise the backlog falling over time.
- [ ] Example: “19 Dec: 87 lectures behind → 27 Dec: 42 → 4 Jan: caught up.” These are illustrative values, not actual user data.
- [ ] Beautiful share card and later optional short animated vertical video showing the comeback. Celebrate progress and realistic rest days.

### 3.4 Study Wrapped — retention and sharing
- [ ] Weekly/monthly/termly summary: lectures completed, sheets completed, estimated playback time saved, progress by module, difficult topics and biggest comeback.
- [ ] Optional extra personal stats (most replayed lecture, etc.) when the underlying data is accurate; private by default.
- [ ] Generate aesthetically consistent, shareable story cards. No leaderboards rewarding unhealthy hours.

### 3.5 “I'm cooked” emergency button
- [ ] Reassess remaining tasks, deadlines, dependencies, available hours and target. Produce an achievable prioritised recovery plan.
- [ ] Reuse the existing planner, minimum viable day and deadline-risk logic rather than create a separate inconsistent scheduler. Show the tradeoffs if the target cannot be met; do not silently extend deadlines or cram impossible hours into the day.
- [ ] Show a before/after preview and preserve completed work.

### 3.6 Time reclaimed
- [ ] Display estimated recording playback time saved by speed and explicitly skipped idle segments. Avoid presenting skipped course content as time saved or counting overlapping savings twice.
- [ ] Shareable “I reclaimed X hours this term” card, qualified as an estimate.

### 3.7 Catch-up challenges and friends (later experiment)
- [ ] Seven-day academic comeback, reading week reset, holiday catch-up and “clear your backlog before term starts” challenges; customise targets.
- [ ] Optional invite-only friend groups to compare fraction of their own goals completed rather than excessive study hours. No public progress by default.
- [ ] Referral links/invite codes if the first cohort likes the product.
- [ ] Anonymous opt-in module-level aggregates only after enough consenting users exist; suppress small cohorts, avoid identifiable data and clearly label that participants are not representative of the whole class. Never scrape classmates’ data.

**Recommended viral MVP order:** Damage Report → How Cooked calculator → Comeback Arc → Study Wrapped. Emergency button can ship earlier if it is a small UI over already-working recovery logic. Friends and class comparisons require real users, consent/privacy work and potentially a backend; don't build these just yet.

## 4. Distribution and marketing (after stable personal use)

**Positioning: a desktop-style study app that connects to your university, not another manual planner.** Distribute as a Chromium extension; use the website as the storefront and calculator. Avoid implying official university/Echo360/Moodle affiliation.

- [ ] Landing page with a concise value proposition: “Weeks behind on lectures? Catch up without the chaos.”
- [ ] 30-second real product demo: import → plan → watch → automatically move on → open sheet → track progress.
- [ ] Clear free installation CTA, verified supported universities/platforms, permissions/privacy explanation, troubleshooting, and feedback channel.
- [ ] Test with 20–30 Warwick students across different departments using Echo360 and Moodle. First recruit through friends, course groups and societies, respecting their posting rules.
- [ ] Measure the funnel with consent: visits → installs → successful import → first study session → use after one and two weeks. Prioritise real retention over vanity metrics.
- [ ] Ask TikTok/Instagram student creators for real demos (disclose paid promotions clearly if used). Test hooks:
  - “POV: You're 47 lectures behind and term starts in two weeks.”
  - “I built an app because Moodle was ruining my life.”
  - “Watch me organise a whole term in 30 seconds.”
  - “How cooked are you? Calculate your actual lecture backlog.”
  - “Day 1 of my academic comeback using an app I built.”
  - “I made Moodle and Echo360 actually useful.”
- [ ] Use synthetic or consented demo data and avoid publishing university-owned lectures or private screenshots. Use a distinct brand; get any necessary trademark/branding permissions.
- [ ] Expand to one additional compatible university at a time after proving adapters, auth, import and daily workflows.

## 5. Monetisation and funding (validate before implementing)

- Free core experience: import, daily plan, playback/queue, reliable progress tracking, basic sheet workflow and privacy-safe share cards.
- Test optional premium extras later: richer planning customisation, advanced analytics/revision features, sync/backup options or other features users actually request. Never hold someone's own study history hostage.
- Pricing hypotheses, NOT decisions: around £3.99/month or £24.99/year; assess student willingness to pay before coding billing. Consider student discounts/semester pricing.
- Local-first core should minimise recurring infrastructure cost. Only add backend accounts, cross-device sync or social services when justified. If billing is implemented, verify extension-store rules, payment/refund terms, student privacy and relevant legal requirements.
- Before commercial launch, review current institutional acceptable-use, recording and intellectual-property policies. Keep authenticated course material within authorized local workflows; no redistributed recordings, PDFs or transcripts, no credential collection or ad targeting based on academic data.
- Consider Warwick Enterprise coaching and the Lord Rootes Fund for an independent student venture/proof-of-concept, user research, compatibility/testing and launch validation. Check the current application window, eligibility, eligible costs and approval requirements; don't assume funding or use a grant for excluded expenses. Official starting point: https://warwick.ac.uk/fac/cross_fac/enterprise/launch/lord-rootes-fund/
- Keep a simple record of real beta outcomes, usage and student feedback for a future funding pitch.
- No subscription infrastructure or expensive infrastructure until retention and willingness to pay are supported by evidence.

## 6. Explicitly defer unless I request them
- Mobile companion and full native desktop rewrite.
- Knowledge graph / automatic prerequisite lookup.
- Full exam mode (including the proof-confidence tracker: understanding vs independently reproducing a proof), extensive AI proof analysis, automatic tutoring and auto-generated comprehensive notes.
- Live lecture-note synchronisation/auto-scrolling during full-screen playback: not part of this product workflow. Notes should open on demand.
- Grade calculator.
- Large public social network, general-purpose university platform support, invasive analytics or mandatory cloud accounts.
- Complex audio-based intro detection before a configurable time-based skip has been tried.

## 7. Delivery instructions

When I send this after testing V2:
1. Read my feedback, inspect current implementation and list each relevant item as done / partial / missing / blocked.
2. Fix P0 defects first; show exact build/test results and an authenticated manual test checklist. Don't claim real-world university tests that you could not perform.
3. Recommend a manageable V2.1 scope and agree it with me before implementing large new capabilities. Prioritise the question lap-timer, released-solution and notes matching, daily material discovery and restoring the study session. Keep changes small, tested, and reversible, with commits and updated status notes; prefer local non-AI methods.
4. Keep later roadmap items as separate tickets. Prefer reusable components rather than duplicated logic. Protect existing data with tested migrations/backups.
5. Polish the UI, especially full-screen workflows, responsive tables and shareable cards. Preserve the current visual identity and useful ETA overlay.
6. Only then consider the viral MVP and a public landing page. The primary goal is that I actually use this every day and no longer manually navigate lectures and sheets.

