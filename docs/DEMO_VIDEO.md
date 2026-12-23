# Demo video

Two short, silent-friendly films of the real extension and dashboard, recorded by `scripts/record-demo.mjs`.

| File | Size | Length | For |
|---|---|---|---|
| `catch-up-demo-landscape.mp4` | 1920x1080 | about 35 s | people reviewing the project |
| `catch-up-demo-vertical.mp4` | 1080x1920 | about 30 s | TikTok and Reels |

Each comes with a poster image (`...-poster.jpg`). Both are H.264, yuv420p, 30 fps, with faststart. Video files are not committed.

## What is real and what is not

- **Real:** the built extension, its dashboard, the player overlay, the question timer, the notes, the prepared ChatGPT card and the recalculated plan. Every click in the film is a click in the product.
- **Synthetic:** the modules, lectures, sheets and study history (`core/src/demo.ts`), and the PDFs and lecture video (`demo/fixtures/`).
- **Simulated:** the lecture page. It is our own page, served at an Echo360 address inside the recording browser. It is not Echo360 and proves nothing about how Echo360 or Warwick behave.
- **Illustration:** the opening university-style pages. They are invented, and labelled "Illustration".
- **Added by the edit:** the cursor, click ring, zooms and captions. The tall cut uses a phone-width window, the app's own narrow layout, and crops to one panel at a time.
- **Set up for the recording:** today's queue is reordered so the lecture with matching slides comes first. There is no real Moodle, so the sync status is set to "Up to date". The second lecture starts part-way through the same video.
- **Never shown:** the ChatGPT site or a reply from it. The product only copies the prompt. You paste and send it.

## Storyboard

Times are seconds. The tall cut is framed for a phone: the app is recorded in a phone-width window, the picture is edge to edge and 65% of the height, and the caption, label and picture stay out of the top and bottom 12%. Scenes that cannot be read at that size (the sheet PDF and the notes page) are left out of it.

### Wide cut

| Time | Picture | Caption |
|---|---|---|
| 0 to 1.6 | Invented module page, many tabs (Illustration) | 150 lectures behind? |
| 1.6 to 3.4 | Long list, the same files downloaded again | Stop organising. Start catching up. |
| 3.4 to 7.3 | Today: hours left, finish date, next lecture, Start studying | Know what to study. Know when you'll finish. |
| 7.3 to 9.5 | Lecture with the overlay at 2x | 2x speed, with your finish time. |
| 9.5 to 10.7 | Skip intro | Skip the intro. |
| 10.7 to 14.1 | Next lecture | Next lecture, one click. |
| 14.1 to 15.3 | Open the sheet | Open a sheet from your plan. |
| 15.3 to 17.7 | Question 1 timer already running, press Solved | Question 1 is already being timed. |
| 17.7 to 19.3 | Timer moves to 2(a) | Solved? On to the next one. |
| 19.3 to 21.3 | Open relevant notes, the matching page | Stuck? Jump to the right notes. |
| 21.3 to 23.2 | Hint on 2(a), then Copy & open ChatGPT | Ask for a hint. |
| 23.2 to 27.0 | The prepared card and copied prompt | You paste and send it, with your own ChatGPT account. |
| 27.0 to 28.7 | Today's items ticked (labelled "Sped up") | Tick off what you've done. |
| 28.7 to 31.3 | Header with the new figures | 98h left is now 94h. |
| 31.3 to 34.6 | End card | Less organising. More studying. |

### Tall cut

| Time | Picture | Caption |
|---|---|---|
| 0 to 1.4 | Invented module page, many tabs (Illustration) | 150 lectures behind? |
| 1.4 to 2.8 | Long list, the same files downloaded again | Stop organising. Start catching up. |
| 2.8 to 4.6 | "How much is left": done, hours left, finish date | Know what to study. Know when you'll finish. |
| 4.6 to 6.8 | Today: next lecture and Start studying | Know what to study. Know when you'll finish. |
| 6.8 to 8.4 | The overlay on the lecture, at 2x | 2x speed, with your finish time. |
| 8.4 to 9.4 | Skip intro | Skip the intro. |
| 9.4 to 12.3 | Next lecture | Next lecture, one click. |
| 12.3 to 14.9 | The sheet, question 1 already timed, press Solved | Question 1 is already being timed. |
| 14.9 to 16.7 | Timer moves to 2(a) | Solved? On to the next one. |
| 16.7 to 18.7 | Hint on 2(a), then Copy & open ChatGPT | Ask for a hint. |
| 18.7 to 22.5 | The instruction and first lines of the copied prompt | You paste and send it, with your own ChatGPT account. |
| 22.5 to 24.3 | Today's items ticked (labelled "Sped up") | Tick off what you've done. |
| 24.3 to 27.1 | "Today's list is done", then "How much is left" again | 98h left is now 94h. |
| 27.1 to 29.8 | End card | Less organising. More studying. |

The end card also reads: "Catch-up. Student beta for Warwick, for Edge and Chrome.", "Recorded with made-up data on simulated university pages. Independent student project." and the repository address.

The hours in the second-to-last caption are read from the app during the recording, so they can differ from the example. "150 lectures" is the size of the demo backlog, about half of which is already done.

## Make the videos

You need Node, ffmpeg (with libx264) and Playwright with its Chromium, the same as the other scripts in `scripts/`.

Install the web dependencies (once):

```bash
cd web && npm ci
```

Install the extension dependencies (once):

```bash
cd extension && npm ci
```

Build the dashboard:

```bash
cd web && npx vite build
```

Build the extension, which bundles the dashboard:

```bash
cd extension && node build.mjs
```

Record both cuts:

```bash
EXT_DIR=extension/dist OUT=/tmp/catch-up-demo node scripts/record-demo.mjs
```

Record one cut and keep the captured frames:

```bash
CUT=vertical KEEP=1 OUT=/tmp/catch-up-demo node scripts/record-demo.mjs
```

Change only captions or timing, without recording again (needs an earlier run with `KEEP=1`):

```bash
REUSE=1 KEEP=1 OUT=/tmp/catch-up-demo node scripts/record-demo.mjs
```

Check a few moments without encoding a video (needs an earlier run with `KEEP=1`). This writes one JPEG for each time, in seconds:

```bash
REUSE=1 KEEP=1 CUT=vertical STILLS=3,8,21 OUT=/tmp/catch-up-demo node scripts/record-demo.mjs
```

If the browser refuses the clipboard write, the script records that cut again, up to two more times.

The edit is in `scripts/demo-video/film.mjs`. The steps recorded are in `scripts/demo-video/capture.mjs`. If a button or heading is renamed, the script stops and says what it could not find, and leaves `failed-*.png` pictures in the frames folder.

## A hand-recorded version on Windows

This path has not been rehearsed. Do a dry run first.

1. Make a new Edge profile used only for recording. Load the built extension from `edge://extensions` (Developer mode, Load unpacked).
2. In the dashboard choose "Try with sample data". Import the PDFs from `demo/fixtures/` where you need a sheet with real text.
3. Do not record a real lecture. For the player scenes, reuse the scripted clip.
4. Hide the bookmarks bar, close other tabs, and turn on Do not disturb in Windows.
5. In OBS, add a Window Capture of Edge. Set canvas and output to 1920x1080 at 30 fps and record to mp4. Without OBS, `Win+Shift+R` opens the Snipping Tool recorder.
6. Set the browser zoom to 125% so text is readable on a phone.
7. Follow the storyboard. Pause on each screen for two or three seconds.
8. Add the captions afterwards, keeping them in one place. Keep "Demo data" on screen.

## Do not show

- Your name, initials, email address, student number or profile picture
- Real module names, codes, sheets or solutions
- Real lecture footage, slides, voices or faces
- Notifications, chat windows or other apps
- The bookmarks bar, other tabs, history or address suggestions
- A ChatGPT page, account menu or reply
- Any number of users, hours saved or grades

## Other opening lines

1. "Twelve tabs open and no idea where to start?"
2. "When will you actually be caught up?"
3. "Your backlog, with a finish date."

## Video description

Catch-up is an independent student project: an Edge and Chrome extension that plans your lecture and problem sheet backlog, shown here with made-up data on simulated university pages. github.com/Mohib314159/lecture-catchup

## Text descriptions

**Landscape.** A silent, captioned film of about 35 seconds. It opens on an illustration of a crowded module page and repeated downloads. The Catch-up app then shows the next lecture, hours left and a finish date. A demo lecture plays at double speed with a small panel showing the finish time, then the intro is skipped and the next lecture opened. A problem sheet opens with a timer already running; one question is marked solved, the matching notes are opened, and a hint prompt is copied for the student to paste into ChatGPT. Items are ticked off, the hours left go down, and an end card names the project.

**Vertical.** The same story in about 30 seconds, framed for a phone: one panel at a time, with large captions above it. There is no speech or sound, and every point made is in the on-screen text.
