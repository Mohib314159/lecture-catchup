# Read this first

These are designs for Catch-up, made with the owner, a student who uses the app himself. They are directions, not blueprints. **Your job is to work out what is best for the student using it, and use the designs to get there.**

- Keep the idea and the character. Change the shape, size, position, wording or colour whenever the mock-up would be worse to use.
- If a design is bad for the user in some state, do not build it that way. Say what you changed and why, in one line.
- If two things pull against each other, this is the order: does not get in the way of the lecture or the maths, then obvious what to press, then calm, then charming.
- Do not add features, streaks, points or numbers that the app does not have.

Written against 0.11.0. If this file and the code disagree, trust the code and say so.

## What is here

| Folder | What | Open |
| --- | --- | --- |
| `player-popup/` | Eight small versions of the card on top of a lecture | `mockups/*.html`, `pictures/` |
| `problem-sheet/` | Three versions of the full screen problem sheet | `mockups/*.html`, `pictures/` |
| `today-looks/` | Four looks for Today, with their own `README.md` | `mockups/*.html`, `pictures/` |
| `later/` | The orrery. An idea for Insights, not for Today | `mockups/orrery.html` |

The mock-ups open in a browser and the buttons work. The layout is the markup inside `<x-dc>`, the behaviour is the class in the last script, and the script at the top is only a viewer: do not port it. Their numbers are made up. In the app, every number comes from the real model.

## Which goes with which

| Look | Pop-up | Problem sheet |
| --- | --- | --- |
| `band` (the default) | `dot` | `bar` |
| `pad` | `pad` | `pad` |
| `proof` (the LaTeX one) | `proof` | `marked` |
| `shelf` | `shelf` | your call: probably `bar` in its colours |
| `minutes` | `minutes` | your call: probably `bar` in its colours |
| `classic` | leave as it is | leave as it is |

`chalk`, `rider` and `line` are experiments that belong to no look. Build one only if the owner asks.

Do not write eight pop-ups. Write one, with one set of behaviour, and let a look change its resting shape, colours and font. The same goes for the problem sheet as far as it makes sense.

## The player pop-up

The owner's words, tidied: it takes more space than it needs, it should not be there all the time, and it must not interfere when you are actually watching. He likes the small folded strip because it is not distracting. He wants to try a little avatar you can press, whose eyes show the time left.

The app already folds the card to a strip of about 200 by 40 after 4 seconds of playing, and 0.11.0 redrew the open card as a small Today. Keep that machinery (`panel.ts`, `FOLD_AFTER_MS`, `busy`, drag, saved position, shortcuts, forms, tests). What changes:

1. **Resting shape: under 60 by 60.** One small thing with the minutes left. For `dot`, the two eyes are the two digits. The ring is how much has been watched.
2. **Opening is one line, 56px high, along the top edge.** Everything fits in that line: the four actions, a note, the bookmark tags, More, and "lecture complete". It never drops down over the board.
3. **Pausing does not open it.** Today it does, to 324 by 319. Students pause to read or copy the board, so that is the worst moment to cover it. Point at it, press it, tab to it or use a shortcut to open it.
4. **It only speaks first once**, when the lecture is over and the next one is about to start. In the final minutes the shape may change, but nothing pops open.
5. **Mark complete is not the bright button** until near the end. 0.11.0 does this already (`NEARLY_DONE`).
6. Confused saves at once, and the reason is optional. Bookmark saves at once, and the tags are optional.

Measured on the owner's laptop (1533 by 862 CSS px, 125% zoom), in full screen: the video has a black strip on each side about 68px wide, and the wall above the boards is about 75px high. In a window with the Echo360 header, the strips are about 105px. The resting shape sits in the strip and the line sits over the wall, so no board is covered.

**Work these out:**

- The open card in 0.11.0 is good, and shows more than the line does (time with notes, percent watched). Is there a place for it, such as behind More? Or does the line replace it? Show the owner both on a real board before removing anything.
- No black strip (a wide video, a narrow window, side by side with notes): slide it half off the edge? Fade it? Bottom corner? Pick what hides least and test it.
- Slides instead of boards: the top edge may be the slide's title. Is the bottom better there? Remember where the student dragged it, either way.
- Over 99 minutes, under one minute, length unknown, live recordings. Two digits do not cover these.
- Is the time in the eyes still readable at 60px on a real lecture, at a glance, at 100% zoom? If not, make it bigger or show the number plainly.
- Is the face distracting in the corner of your eye? Blinking may be too much. Moving nothing while the video plays is a fine answer. With reduced motion, nothing moves.
- Narrow windows: which actions stay in the line, and which go under More.
- `rider` only: Echo360 may hide its bar in full screen.
- Ask ChatGPT has its own card with a picture of the frame. Keep it and restyle it. The mock-up only hints at it.

## The problem sheet

This is `SheetWorkspace.tsx`, mostly the full screen view (`FullscreenBar`, `PdfPane`, `PdfViewer`). On an 862px high window the PDF gets about 670px, because there are two toolbars above it and a bar below. Several buttons appear twice: full screen, open the original, and page up and down. At 200% the page is wider than the window.

What the designs agree on:

1. **The sheet gets the room.** One bar at most. Zoom, search, change PDF, import, the original, notes, hints and solutions go under one Tools button. Every one of them still exists.
2. **Fit the text, not the paper.** Trim the PDF's empty margins and fit the text to the window, so nothing scrolls sideways and a short sheet fits on one screen.
3. **You can see which question you are on**, on the sheet itself, not just as "1(a)" in a bar.
4. **Solved, Attempted and Skip are easy to reach**, and S, A, K, U and Space keep working.

`marked` is the best of the three. The current question is highlighted, the controls sit beside it, and what you have done is marked in the margin in red pen with the time it took. If only one is built, build the ideas in this one.

The catch: `marked` and `pad` need to know where each question sits on the page. `readPdfLines` already has the `x` and `y` of every line, but `DetectedQuestion` and `SheetQuestion` keep only `page`. Add an optional position there, filled in by detection, and keep old saved sheets working. When a question has no position (added by hand, a scanned PDF, detection failed), fall back to `bar`.

**Work these out:**

- A question that runs over two pages, or has a figure. `pad` shows one question at a time, so cropping it wrong is worse than not cropping it.
- Subquestions need the opening line of their question. The mock-ups show it in paler yellow, or above.
- White paper is bright at night. Is a dimmer paper worth it for the Night palette? Never change the colours of figures without asking.
- Twenty questions, long labels, two-column sheets, landscape sheets.
- The normal view beside the question list: which of this carries over.
- Ticking seconds can feel like pressure. Would minutes be calmer until you look at it?
- After a press, the app offers Undo and a difficulty from 1 to 5. Keep both. The mock-ups show only Undo.

## Things that apply everywhere

- **Colour.** The newer look has one colour: Today's band and the accents are always purple, whatever the module (`topnav.css`, `band.css`), and teal and green are not used as accents. `dot`, `rider` and `bar` are drawn in that purple, `#bb91ff`. The Shelf and Big number mock-ups for Today have teal and green in them: pick other colours. Where a look does show module colours, follow `shownColor`.
- **Window height.** The Today mock-ups were drawn 940px high. Real windows are 650 to 780. The main button, today's list and the finish date must show without scrolling on a laptop. In the mock-ups they do not: Big number's button falls off the bottom, and Pad loses the finish date.
- No gradients, glow, glass, pill badges or rows of equal cards. Nothing that looks templated or AI-made. Plain words, no em dashes.
- Text reaches 4.5 to 1. Everything works by keyboard with a visible focus ring. Targets are 44px where there is room.
- Fonts are bundled, never loaded from Google. The files and licences are in `today-looks/fonts/` (all SIL Open Font License).

## How to work with the owner

He wants to follow along and steer. One step at a time. After each step: run the tests, show a screenshot from the demo build beside the mock-up, say in plain English what changed and what you decided differently from the design, then **stop and wait**.

1. **Pop-up behaviour, in the current style.** The one line along the top, not opening on pause, and the smaller resting shape. No new look yet.
2. **The dot** for `band`. Try it on the demo lecture at 100% and 125% zoom, in a window and in full screen.
3. **Problem sheet: one bar**, trimmed margins, Tools.
4. **Question positions**, then the highlight and the marks in the margin.
5. **The other Today looks**, from `today-looks/README.md`, each with its pop-up and sheet.

One question to ask him before step 5: he first asked for the tear-off pad as the default for Today, and 0.10.0 has `band`. Which should new users get?
