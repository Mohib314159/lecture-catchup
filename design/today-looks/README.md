# Today looks: brief for Claude Code

Catch-up's Today screen gets four looks. The tear-off pad is the default. The user picks another in Settings, Appearance.

| Key | Name | Mock-up | Idea |
| --- | --- | --- | --- |
| `pad` (default) | Tear-off pad | `mockups/pad.html` | One big sheet for the current task. The rest of today is the paper underneath, each strip as thick as its minutes. Done tears the sheet off. |
| `shelf` | Shelf | `mockups/shelf.html` | Tasks are books, thickness is minutes. The current one is pulled up. Finished ones turn cream. |
| `proof` | Proof | `mockups/proof.html` | Today set like a LaTeX paper. Done fills the box at the end of the proof. |
| `minutes` | Big number | `mockups/minutes.html` | The minutes left on the current task, filling the screen. The fill drops as you study. |

Open the mock-ups in a browser. Ticking, Done and the main button work. In each file the layout is the markup inside `<x-dc>`, and the behaviour is the class in the last script. The script at the top is only a viewer: do not port it. `pictures/` has every look at the start, with two done, on a problem sheet, all done, and at phone width.

The mock-ups use the demo's made-up data, and their numbers are written into the file. In the app every number must come from the real model.

## How to work

The owner wants to follow along and steer. Do one step at a time. After each step: run the tests, show screenshots at 1440 and 390 wide beside the mock-up, say in plain English what changed and what is next, then stop and wait.

1. **The setting, with nothing new to see.** Add the preference and the switch, and move the current layout into its own component.
2. **The pad**, normal day only.
3. **The pad, every other state** (the list is below).
4. **Shelf.**
5. **Proof.**
6. **Big number.**
7. **Settings previews, docs and licences.**

Read `TodayView.tsx`, `NextUpCard.tsx`, `ResumeCard.tsx` and `model.ts` before step 1. If something here disagrees with the code, say so instead of guessing.

## Step 1: where it goes

- `core/src/types.ts`: add `today?: 'pad' | 'shelf' | 'proof' | 'minutes'` to `Preferences.appearance`, beside `palette`.
- `core/src/migrate.ts`: add `today: 'pad'` to `DEFAULT_PREFS.appearance`. `withDefaultPrefs` fills missing keys, so existing users should move to the pad too. Add a test for that.
- `web/src/components/shell/appearance.ts`: add a `todayLookOf(state)` next to `paletteOf`, with the same fallback for unknown values.
- `web/src/views/settings/sections/AppearanceSection.tsx`: a second radio group, "Today screen", saved the same way as the palette.
- `web/src/views/today/looks/`: one file per look, plus `types.ts` for the props they share.
- `TodayView.tsx` keeps all the logic it has now: model, session, timer, keyboard (J, K, X, T, Enter), risks, short day, summary. It passes the result to the chosen look. A look only draws. No look reads the store or plans anything.
- Move today's layout into `looks/Classic.tsx`. Use it while a look is unfinished, and for `skeleton`, `no-modules` and `caught-up`. It is not offered in Settings unless the owner asks for it.

The looks have their own top navigation, so on Today `App.tsx` should not draw the sidebar or the header. Build that navigation once, from `NAV` in `components/shell/nav.ts`, and let each look style it. Keep `SampleBanner`, `ConnectionNotice`, `MobileTabBar`, the command palette and the session host working. Other screens keep the current shell and palette.

## What each piece of the mock-up is in the app

| In the mock-up | In the app |
| --- | --- |
| Current task | `heroRow` in `TodayView` |
| The rest of today | `model.rows` without `heroRow`; `lectures` and `sheets` where a look splits them |
| Minutes, title, module, late, part | `row.minutes`, `row.title`, `row.moduleName`, `row.late`, `row.part` |
| The grey line under the title | `detailLine(row)` |
| "42% watched" | `row.watchedFraction` and `progressWords(row)`, which also covers "marked done" |
| Main button | One button. "Carry on from 21:00" when the saved place is this task (see `ResumeCard`), else what `NextUpCard` does now |
| Open lecture, Timer, Done | The same handlers as `NextUpCard` |
| Ticks | `toggleRow` |
| "0 of 8 done", "0m of 5h 1m" | `model.totals` |
| "47% done, 97h left", finish date, on track | `useOverallProgress()` and `planStatus()` |
| Module counts | `lecturesLeft` for each module |
| Yesterday, Details | `SummaryCard` and its data |
| Short on time? | Opens `MvdModal` |
| Revisit, 2 due | `RevisitCard`'s count |
| More | What is behind "More" now |

The resume card goes away as a separate card. If the saved place is a different task from `heroRow`, show it as one quiet line, not a second big button.

## States the mock-ups do not show

- Timer running on this task: clock, then Mark done, Stop, Discard.
- Study session active, paused, on a break, or between tasks (`SessionHero`).
- Lecture with no recording link yet.
- Classes from the timetable (`ClassesCard`), deadline risks (`RiskBanner`), reviews due.
- A day off with nothing planned, a day with one task, a day with fifteen.
- A 70-character title, a module called "Mathematical Modelling and Differential Equations", a subject that is not maths.
- A task of 5 minutes and one of 3 hours.
- All done: use the wording in `DayDoneCard`. The mock-ups still show Open lecture, Timer and Done there. Leave those out.

## Rules for each look

**Pad.** Strip height follows minutes, never under 22px. If the strips would take more than about a third of the screen, scale them all down together, then fold the last ones into one "and 6 more" strip. The torn sheet is decoration: the next task must be usable straight away, not after the animation.

**Shelf.** Book width follows minutes, never under 56px. Too many books: the shelf scrolls sideways and starts at the current one. Pick horizontal or vertical title by width. Long titles shrink, then wrap, and are never cut off without the full title in `aria-label`.

**Proof.** The heading is the module and lecture number, with the title in brackets. Problem sheets use their own name. Numbering follows the list. Nothing in it should be a joke that a non-maths student would not get.

**Big number.** Minutes left, rounded up. It counts down only while the timer or session runs, and uses the app's timer, not its own. Over the plan: stop at 0 and show the time over as text. Three digits must still fit.

## Colour, type and movement

- `module.color` was picked for a dark background. Give each look its own list of module colours, chosen by the module's place in the list, with at least seven. Text on them must reach 4.5 to 1, so work out dark or light text from the colour.
- The dashboard runs inside a browser extension, so fonts must be bundled. Do not load Google Fonts. Use these fontsource packages, only these weights, and load a look's fonts only when it is in use if the build allows it:
  - Pad: `besley` 900, `albert-sans` 400 to 700
  - Shelf: `dm-serif-display` 400, `libre-franklin` 400, 500, 700, 800, `oswald` 600, `zilla-slab` 700
  - Proof: `cmu-serif` 500, 500 italic, 700
  - Big number: `bagel-fat-one` 400, `albert-sans` 400 to 700
- `fonts/` has the same files, with their licences. All are under the SIL Open Font License. Add them to `extension/LICENSES/` and `THIRD_PARTY_NOTICES.md`.
- With reduced motion on, nothing moves and nothing waits for an animation.

## Do not

- Add features, streaks, points, badges or numbers the app does not already have.
- Use gradients, glow, glass, pill badges or rows of equal cards.
- Put a second big button on the screen.
- Change the planner, the timer, stored data or other screens.

## Done means

- Each look matches its mock-up at 1440 and 390 wide, with real data from the demo build.
- Every state above has been looked at in every look.
- Switching looks in Settings changes Today at once and is still there after a restart.
- Keyboard: every control can be reached and has a visible focus ring, and the existing shortcuts still work.
- The existing tests pass, with new ones for the preference, the fallback, and each look on an empty day, a full day and a finished day.
