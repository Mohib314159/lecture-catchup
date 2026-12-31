# Changelog

## 0.18.3 (a calmer first day)

- A new install starts at 4 hours of study a day, not 9, so somebody new gets about five lectures on the first day and not ten. The intro and Settings change it as before. Hours you already have stay exactly as they are.
- "Finding your modules" has an Add a module button, for a student who is not at Warwick or has nothing on Moodle.
- Installing from the zip is explained step by step in the README, the Windows guide and on the release page, with no GitHub account needed.

## 0.18.2 (fixes from using it hard)

Lectures

- What you watch and your place are kept when a lecture closes straight away, when Catch-up updates while one is open, and when two lectures save at the same moment.
- When the player loads its video again and starts at 0, Catch-up goes back to where you were.
- Next lecture goes past lectures with no recording link, and no longer opens the next one twice on a slow computer.
- Lectures keep using their one window after Catch-up restarts, or after the browser put the tab to sleep. After a restart Catch-up only uses windows that are certainly its own.

Plan and numbers

- A wrong laptop clock that is put right, a flight west or weeks away no longer leave Today empty or stop work showing in your other window.
- A fix offered on Plan or in I'm cooked is now the amount that really fixes it, the same on every page, and it works once you use it.
- Someone with only a little time each day gets a plan too.
- "100%" is only said when nothing is left, and things done after midnight in summer show the right day.
- The recap opens on the last week or month with something in it.
- Insights moves on to the new month by itself, says which days of last week it compares with, and keeps the time you logged for a module you removed.

Modules you type in

- Say how many lectures a module has and how long they are, when you add it or later. Essays, reading and other work can be added too, and are no longer called problem sheets.
- An archived module can be brought back from the bottom of Modules.
- Modules and Today now give the same minutes for a lecture.

Sheets, PDFs and backups

- A note on a question is no longer wiped by a second window on the same sheet, or lost by closing straight after typing.
- Putting a newer PDF on a sheet you have started offers to update its question list. Your times and marks stay.
- A sheet that writes (a)(i) on one line now lists the numbered parts under (a).
- PDFs that will not open, a full disk and choosing the wrong file to import are explained in plain words.
- Deleting an automatic backup can be undone.

Everywhere

- Every page name in the top menu stays in sight, also with the ChatGPT panel open or a timer running.
- The Inbox, the toolbar pop-up and Settings say so when no site is connected, and the intro says why the browser asks about a site.
- The licences of the picture and colour decoders inside the PDF viewer are now included.
- The privacy page says exactly what is kept, and what each delete button deletes.

## 0.18.1 (a module's transcripts in one download, and Backlog is now Modules)

- Backlog is now called Modules. It is the same page in the same place, and 3, G then B, and searching for "backlog" still open it. G then M does too.
- A module's page in Modules has a Download button next to its transcripts: every one saved so far, in one ZIP with a text or Markdown file per lecture, numbered in order. Settings, Transcripts has the same for each module.

## 0.18.0 (your timetable, straight from Tabula)

- Settings, Calendar has **Connect Tabula**. The browser asks whether Catch-up may use tabula.warwick.ac.uk, and it then reads your own lectures, seminars and labs with the sign-in you already have. No password, no calendar link. It looks for changes once a day at most, and Disconnect takes it all away again.
- Of each class only the module, type, time and place are kept. Anything else in your timetable, such as a meeting, is kept as busy time without its name.
- With Working from home on, Today shows each lecture's recording and lectures stop taking study time, as with an imported file. The file import is still there for when Tabula says no.
- Written from Warwick's published description of Tabula and tested against a made-up one, not yet against a real account.

## 0.17.0 (jump to the theorem)

- Next to a lecture's transcript there is now a list of where the lecturer states a definition or a theorem, starts a proof or starts an example. Press one to go to that part of the text, or its time to play the lecture from there. It works from the lecturer's words on your device, so it can miss some.
- Your own bookmarks and the moments you marked as confusing are in the same list, so you can see what was being said when you got lost.

## 0.16.0 (your week, time saved, and a way out when you're behind)

- Your week, month or term on one page: every lecture and sheet you finished is a block with its name on it, standing on the day you did it. Press a block to open that lecture or sheet. It also shows the time you studied, your most confusing lecture and the question that took longest. Find it on Today at the start of a week, in Insights, or by searching for "recap".
- Make a picture of it to send to someone. It has no lecture or module names on it unless you switch module names on, and nothing is sent anywhere by itself.
- Time saved: Catch-up now adds up the time you save by playing lectures faster than normal speed. It counts each part of a recording once, so watching something again doesn't add to it, and skipping doesn't either. For lectures you watched before this version it is an estimate on the low side.
- "I'm cooked" on Today, for when the plan doesn't fit: it says how bad it is, gives you the one thing to start with, and works out changes that would make it fit, such as more hours a day or a later date. One button uses a change, and Undo takes it back.
- Fixed: every saved PDF is now checked for a newer version on Moodle. Before, only the first 30 in the list were asked about each time, so with a lot of PDFs the later ones never were. Sheets you still have to do are checked every day, everything else every three days.
- Fixed: when opening lectures stops working, the line offering Restart Catch-up now stays until it works again. Another check answering at the same moment could make it vanish.
- In Chrome, Catch-up now says Chrome instead of Edge, and "Start with Windows" opens Chrome.

## 0.15.3 (lectures run to their real end, and a calmer dot)

- The last 5 minutes of a lecture no longer count as its outro. Nothing is ticked off and nothing jumps to the next lecture while the lecturer is still teaching. This is switched off for everyone, once. Settings > Lecture tracking has both the outro length and the automatic next lecture if you want them back, and a module can now have no outro while others do.
- With 5 minutes left, Next lecture comes out next to the dot and stays there until you press it or the lecture ends. Pressing it marks the lecture you leave as complete if you watched at least half of it (Settings > Lecture tracking has that number). Hide puts it back among the other buttons.
- A lecture you watched enough of is ticked when it ends or when you leave it, not while it is still playing.
- At the end, Catch-up only goes back to its own window by itself if there is no next lecture to offer.
- The intro works as before.
- The dot on a lecture is just a face now, without the minutes left. They show when you point at it. Settings > Lecture tracking can put them back.
- The dot no longer grows and shrinks over and over while a lecture plays under its edge. It keeps one size.

## 0.15.2 (updates go in with your browser open)

- On Windows, updates now go in by themselves with your browser, windows and tabs open. When one is in, Catch-up starts on it the next time you open it, or when you press "Restart Catch-up" at the top. You don't have to turn Catch-up off and on any more. If you unticked installing by itself, that still holds.
- When Echo360 can't be reached from your computer (the browser says "can't reach this page"), Catch-up notices within seconds, says it is the connection and stops opening pages. It tries again by itself, and reads your courses once Echo360 answers.

## 0.15.1 (reading Echo360 no longer gets stuck)

- When the browser stopped Catch-up's background part while it was reading Echo360, "Reading Echo360 0 of 5" stayed on screen for good and the sync button stayed grey. Now the reading carries on by itself within about a minute and a half while Catch-up is open, and otherwise when you next open it. Pages that were already read are not read again.
- One Echo360 page that never opens can't hold up the others any more.
- An Echo360 page that is still loading after 30 seconds gets another 30 before it is given up on. That helps when a lot of tabs are open.

## 0.15.0 (transcripts you can read, a calmer problem sheet panel, a plan that gives back)

Transcripts
- Read a lecture's transcript in Catch-up. View transcript and Copy full transcript are in every lecture's menu and in the player, under More.
- Copy with or without times, download it as TXT or Markdown, find words in it, and click a time to jump to that moment.
- Select a passage to copy it or ask ChatGPT about it, with the lecture and your usual prompts already filled in. Nothing is sent until you press the button. A whole transcript that is too long to paste goes in parts, or as a file.
- Each module shows how many of its lectures have a transcript, and can fetch the rest one at a time. No lecture is opened, so your viewing history stays as it is.
- They stay on your computer.

Problem sheets
- The panel beside a sheet is redrawn. Pausing shows one clear Resume with your time next to it, and nothing moves or overlaps.
- "Open relevant notes" is its own box under the timer. It looks for the words of the question you're on in your notes, and names the page and the words they share. When nothing fits well enough it opens the sheet's notes as before. It's in the full-size bar too.
- Questions are found on more sheets: words that some PDFs ran together are now read apart.
- Long question names and times over an hour fit, and the times written on the page shrink to fit its margin.

Planning
- Un-ticking something, or Undo, gives back the plan you had. A day off keeps what you had already finished.
- The finish date, hours left and deadlines at risk are the same on every page, and move on at midnight.
- Revisit questions can have time in the plan. It is off until you switch it on, in Settings > Revisit.

Files and backups
- An older Catch-up window can no longer write over newer data, and a save that fails says so.
- Restoring, importing, clearing and resetting wait until a backup is stored. If there is no room for one, nothing is changed.
- An empty copy of your data can never replace a full one that has no date on it.
- Export can include your PDFs. Importing brings back the file list, and doesn't make a second copy of a module you already have.
- A PDF that has gone missing says so. Relevant notes open from a bookmark or a confused mark too.

Damage report
- How far behind you are, what it really takes, and when it's over. From Insights or Ctrl+K.
- Make a picture of it. It's drawn on your computer, with nothing personal on it unless you switch it on.
- Then and now: once your backlog has gone down, a picture of that.

Small things
- A module's name in Ctrl+K opens it. Long titles in the LaTeX look don't break inside a word. Exam priorities asks which module.

## 0.14.0 (update without closing the browser, dark LaTeX and pad)

Updating
- New versions go in with your browser open. Open Update Catch-up on your desktop, turn Catch-up off in `edge://extensions`, press Install, turn it on again. Every window and tab stays, and so does your data. Catch-up opens by itself on the new version.
- Installing by itself while the browser is closed is still there, and you can now untick it.

Looks
- The tear-off pad and LaTeX looks can now be dark, in Settings > Appearance or with Ctrl+K. The dot on lectures matches.

Problem sheets
- The timer and the summary stay on screen as you finish questions.
- Two questions that were split by mistake can be merged, with Undo.
- After Solved you can say how it went: with a hint, with the solution, or still stuck, which puts it in Revisit.
- Choose when solutions open without asking: ask first, after a question, or always (Settings > Library).
- Each question can have its own notes.

Lectures
- Going to another lecture in the same window no longer adds time to the one before.
- A half-typed note is saved if you leave. A video that has stalled stops counting after five minutes.
- One lecture can have its own start and end, under More.
- The marks in the Echo360 class list are bigger, with "Not started" added.

Search and ChatGPT
- Search no longer empties while you type, finds "l18", "lec 4" and "week 4", and forgives small typos.
- Prompts for ChatGPT fit your subject, and hint-only is just as strict in all of them.
- Exam priorities copes with essay papers and a choice of questions, and says when it has only one paper to go on.

Everywhere
- The first screens say what is happening, and what to do when a sign-in waits for your phone.
- Ticking in Backlog can be undone and keeps your place. Eight modules fit on a small laptop.
- Weekly hours can be dragged. Menus, dialogs and tabs work with the keyboard.
- Many small fixes to text that was cut off, counts that disagreed, and buttons that looked pressable when they were not.

## 0.13.3 (updates itself on Windows, and no more dead buttons)

- Automatic updates on Windows. Double-click "Set up updates" in the `windows` folder once. New versions then download by themselves, are checked, and go in when your browser is closed. If anything fails the old version is put back and you are told. Your progress, PDFs and settings stay.
- The top of Settings shows which version you have and whether it is the newest.
- Buttons no longer go dead when the browser stops answering, for example after the laptop has been asleep. Lectures and pages still open, and Catch-up offers a restart that keeps your place.
- The time left in the lecture bar is purple, and "at 2.25x" has its space back.

## 0.13.2 (builds on Windows again)

- Catch-up builds on Windows again. Since 0.12.0 it failed there, because two pairs of files had names that differed only in upper and lower case. Your data is not touched.
- Every change is now built on Windows as well before it counts as passing, and file names that Windows would mix up are caught first.

## 0.13.1 (Plan and Today agree)

- Work you finish today now shows as done on Plan, with a tick and the time it really had left. Before, it still looked untouched there.
- Untick it from Plan too, with the tick or from the card. Ticking something on Plan now counts the same way as ticking it on Today.
- A lecture ticked on Today and then unticked in Backlog no longer shows twice.
- Prompts for ChatGPT no longer assume you study second-year mathematics. They read your subject and year from the module code, and leave it out when the code does not say.

## 0.13.0 (the problem sheet, marked as you go)

- Problem sheets have a full-size view with one bar on top. Your question numbers, the timer, Solved, Attempted and Skip are all in it, and everything else is under the three dots.
- The question you are on is highlighted on the sheet itself, with the opening line it belongs to in a paler yellow. Finished ones get a red pen tick in the margin with your time. This works on sheets you already have; a scan just shows without marks.
- The empty margins are cut off, so the text is much bigger, and the next question comes into view by itself.
- The next sheet opens the way you left the last one: full size, or with the question list beside it.
- With the list beside it, the sheet has one row of controls instead of two, and the timer is no longer a box inside a box.
- The small messages that carry Undo are bigger and easier to spot.

## 0.12.0 (a small face on your lectures, and two new looks)

- The window on a lecture is now a small dot in the corner. Its two eyes are the minutes left and the ring is how much you have watched. It sits in the black beside the video, so it does not cover the board, and playing or pausing never opens anything.
- Point at the dot (or press Alt+Shift+H) for one line of buttons along the top: Confused, Note, Bookmark, Ask and More. Confused and Bookmark save straight away, and you can add a reason, a tag or an undo after. Mark complete moves to the front when you are nearly finished.
- When the lecture ends, the same line offers the next lecture, its problem sheet, a break, or Catch-up.
- New look: Tear-off pad. Today is a coloured pad. Finish a task and the page comes off.
- New look: LaTeX. Today is typeset like a paper, and the box at the end fills in when you are done. Both are in Settings > Appearance, and the dot changes shape to match.

## 0.11.0 (a proper first time, and the lecture window redrawn)

- New first screens. Pick your look, connect, check your modules, set your hours, and see the date you would be caught up by, which moves as you change them. They are drawn like Today, so the big button is already where you expect it.
- New quick tour. It dims the page and points at the real parts of Today one at a time. Skip it whenever you like, and open it again from Settings > Setup.
- The window on top of a lecture is redrawn as a small Today: a purple band with the lecture, the time left and how much you have watched, then flat buttons underneath. Mark complete stays quiet until you are near the end. While the video plays it is still a small dark strip.
- Everything in the new look is purple now: the band, buttons and marks. Module colours stay on the small squares.

## 0.10.0 (a new Today, and a lecture card that gets out of the way)

- Today has a new look. The next task fills the top of the page in purple, with the time left in big numbers, the rest of today underneath and your finish date beside it. The menu runs along the top of every page. On a laptop screen the whole day fits without scrolling.
- The old layout is still there: Settings > Appearance > Original.
- The card on top of a lecture is redrawn to match. The green and purple are gone, everything fits on one row, and it folds down to a small strip with the time left while the video plays, so it stops covering the board. Point at it or pause to open it. The ? button has a switch to keep it open.
- Echo360's player bar, the Skip intro button, the Ask ChatGPT card, the labels on the class list and the toolbar popup match too.

## 0.9.3 (an interrupted sync picks itself up)

- Fixed: closing the dashboard halfway through a Moodle sync could leave it saying "Syncing", with Sync now greyed out, until later that day or the next. The next window now notices nobody is syncing and starts it again.
- The build is now minified, so the copy you install is the same one a browser store would get. The install and update commands haven't changed, and neither has the folder, so your data stays where it is.

## 0.9.2 (a way back from the wrong lecture)

- New on the player card: Previous lecture. It takes you back to the lecture you were just on, in the same window, at the place you left it. If you opened this one directly, it goes to the one before it in the module.
- The lecture you go back to doesn't count down to the next one again, so you aren't sent straight off.

## 0.9.1 (fairer matching when only some lectures have transcripts)

- Exam priorities no longer sends most questions to the few lectures that have a transcript. In the test, with transcripts for a tenth of the lectures, 40% of questions landed on the right topic. Now it is 67%, the same as with titles alone.

## 0.9.0 (what to study first before an exam)

- New: Exam priorities, on each module's page in Backlog. Add past papers as PDFs and say how many hours you have. Catch-up finds the questions and marks, works out which lecture each came from, and lists the lectures worth the most for the time they take, with the past questions to practise.
- Mark a lecture new, shaky or solid and the list changes. Any question can be moved to another lecture, or left out if the topic isn't taught any more.
- Everything is read on your device. The papers themselves are not kept.
- Tested on 23 real finals of one open course, each judged only from the papers before it. With time for half the lectures, the app's list covered 63% of the marks from three past papers and 69% from all of them. Going in order covered 45%. It does not predict exams, and it helps much less when topics build on each other.

## 0.8.0 (plans that stay put, whole questions in Search)

- After a missed day, a day off or new work, your plan stays as it was and only what has to move does. In tests on made-up backlogs, a missed day used to move about 136 of 157 items. Now it moves about 15, and you finish on the same day.
- If keeping the plan would make a sheet late that a new plan would save, you get the new plan. Plan > Adjust > Make a new plan does it by hand.
- Undo after a day off or a missed day puts the plan back exactly.
- Search takes whole questions. When no page has every word, it shows the closest ones and says so. Lecture transcripts work the same way, down to the minute.
- In a test on 82 questions about real open courses, half of them full sentences now bring up the right place in the first five results. Before, none did.
- Experimental: where your browser has its own language model, Search can answer a question from your pages and transcripts, with the exact line and a link to it. It runs on your computer, only when you ask, and nothing is sent. The model is small and often wrong (6 of 16 answers in our test), so check the source.

## 0.7.0 (your timetable on Today, faster search, sharper pictures)

- A timetable file from Tabula (Export as iCal) now shows today's classes on Today, with their time and place, and each lecture's recording once it is posted.
- Working from home: a switch on Today and in Settings. Lectures stop taking study time, because you watch the recordings. Seminars and labs still do.
- For anything in a calendar that isn't a class, only the busy time is kept, as before. The calendar link itself is never asked for or stored.
- Search gets through your PDFs several times faster. It reuses one PDF reader instead of starting a new one for every file, takes the smallest files first, and loads everything it has read before in one go.
- Saved PDFs are read quietly in the background, one at a time, so Search is usually ready before you open it. Nothing extra is downloaded.
- Search forgives typing mistakes: a word that is found nowhere shows the closest spellings, and says so. Words in "quotes" still have to match exactly.
- When nothing is found, Search says how many PDFs are still being read, or that the match is in your other material.
- Problem sheet pages copied for ChatGPT leave out the empty margins and are drawn sharper, so the writing is larger.
- "Ask about this frame" says when Echo360 is playing at a low quality, which makes any picture of it soft.

## 0.6.2 (the next lecture starts by itself again)

- Watching a lecture straight through now counts down to the next one in its last minutes, as the setting says. It only did so if you had skipped ahead.
- If the recording ends while that countdown is running, it carries on instead of changing to "Back to Catch-up".
- Pressing Next lecture or Next task on the player moves the study session on too. Its timer used to stay on the lecture you had left.

## 0.6.1 (sheets opened from the Library stay open)

- A problem sheet opened from the Library no longer jumps straight back to the Library. It happened when the app had started or been reloaded on the Library screen.

## 0.6.0 (back button, safer solutions, try-it demo)

- Problem sheets have a Back button (also Alt+Left and the browser's back). It returns to the screen you came from with the scroll position, filters and open groups as you left them. The question timer stops while you are away and keeps its time.
- Library, Search, Backlog, Notes and Inbox remember their filters and open groups when you come back to them.
- Solutions stay out of Search until you choose to reveal them. They then open at the question you are on, or at page 1 with a note when the numbering does not match. Moving to another question offers "Go to Question N" instead of jumping.
- When Moodle replaces a sheet's PDF, the question list can be updated without losing worked questions, times or laps.
- A lecture restored from a backup resumes at the place the app remembers.
- "Take a break" on the card at the end of a lecture and after a finished sheet, also without a study session running.
- Today says "42% watched" (or "marked done" for your own ticks) instead of "42% done".
- The plan no longer says "does not fit" when only a few seconds were left over on several part-done sheets.
- Question detection: a numbered list inside a question no longer replaces the real questions, a question at the top of a page is no longer mistaken for a header, and starred questions are found.
- "Copy & open ChatGPT" with the page's picture is ready before you press it, so the copy no longer fails when another window opens at that moment.
- The study session bar no longer covers buttons on the sheet page or in the ChatGPT panel, and is readable on a narrow window. The header no longer overlaps itself on narrow windows.
- Backups say plainly that PDF files are not inside them; after an import you get a list of the ones to add again.
- The watched pill in the Echo360 list says what its % means.
- The shortcuts window lists the problem-sheet keys. Player messages keep their close button in the corner.
- Demo: the whole app on made-up data in a browser, no install or sign-in. See docs/DEMO.md.
- Benchmarks on made-up data, with their method and limits: benchmarks/BENCHMARKS.md. Run them with `npm run bench`.

## 0.5.0 (transcripts, exact resume, intro and outro, first-run setup)

- Pick up where you left off: Today offers the sheet (question and page), PDF page or lecture position you were last on, with one Resume button. Shown once per launch, for places under three days old. No time is logged for the gap.
- Intro and outro: skip the intro automatically, show a Skip intro button on the player, or turn it off. Lengths can be set per module. The watched % leaves the intro and outro out, and is the same number on the player, the Echo360 list, Today and the Backlog.
- A lecture you have watched enough of is ticked even if the player was not there to do it. One you unticked stays unticked, is never auto-ticked again, and says "unticked by you". The end card has an Undo.
- Transcripts (off by default): save a lecture's transcript on this device and search it by timestamp; a result opens the lecture at that moment. Nothing is uploaded; delete per module or all in Settings. See docs/TRANSCRIPTS.md.
- Bookmarks and notes jump to their moment even when a saved resume position exists or the lecture is already open.
- First-run setup for new users (connect, modules, hours and deadlines, today's plan); reopen it from Settings.
- Data safety: a copy of the stored data is kept before every upgrade. Data that cannot be upgraded is never overwritten.
- One plain line when offline, signed out or a sync fails, with Sign in or Retry.

## 0.4.1 (polish: UI and reliability)

- Sheet page: Solved / Attempted / Skip are large stacked buttons that no longer truncate; the clipped keyboard-hint footer is gone; bigger targets for difficulty, Undo and question rows; one clear next-step button.
- ChatGPT panel tidier (no duplicate starter cards); header keeps the page title whole when the panel is open. Library and Revisit buttons are larger; long titles wrap.
- Lap timer: a lap across midnight is split between the two days; closing the workspace window no longer leaves a lap running; a second app window shows live time correctly.
- Website: one tab can no longer overwrite another tab's saved laps.
- ChatGPT window: no longer shrinks the app window each time you return from a lecture, and restores it on close. Page pictures refresh when the sheet PDF is updated. Chat history merges between two open windows.
- Lecture Ask card: a second copy no longer leaves the first stuck; clearer "try again" message when busy.
- Study timer: time while the laptop slept (30+ minutes of silence) is left out, with a note saying how much.
- A notes link you chose is never replaced by an automatic match; summer-time deadlines just after midnight are labelled correctly.

## 0.4.0 (new materials daily, relevant notes, revisit queue)

- Daily check: on the first launch each day the existing Moodle sync runs once; new problem sheets, notes and released solutions appear in the Inbox. Solutions are linked to their sheet only when the match is certain, never over your own choice. "Checked today · N new" with Check now in the Library and Today. Running it twice finds nothing new.
- Open relevant notes: on a sheet, a Backlog lecture or a Today task, opens the matching notes PDF at the right page (weekly notes, or a chapter of a whole-module PDF from its contents). When unsure you pick, and the choice is remembered. Never opens on its own or during a video.
- Revisit: a new page listing Attempted and Skipped questions (Due / Later), with Try again (opens that question with its timer), Snooze and Dismiss. Today shows "Revisit · n due". Days before a question comes back is a setting (default 3).

## 0.3.2

- Library: clicking a problem sheet opens the timer workspace (Hint and ChatGPT included); the eye icon is still the quick PDF view. Settings > Library can switch back to the viewer.
- The Library PDF viewer has a "Start sheet" button for problem sheets.
- Module by module: "Work through" on each module in the Library opens its next unfinished sheet, and finishing a sheet offers the next sheet in the same module.

## 0.3.1

- Lecture "Ask" card copies only the picture (ChatGPT pasted the text instead of the image when both were copied). The question is printed under the frame.
- Each question in a sheet has a Hint button that opens ChatGPT ready for that question, with its page as an image.
- Help is always available; the wait before help is now an optional suggestion (off by default).
- Fixed the Hint label overlapping the timing dot and the clipped Attempted icon.

## 0.3.0 (lap timer, ChatGPT, Ask about this frame)

Update in the same folder and click Reload in edge://extensions. No new site access; your data is kept.

- Problem sheets: questions and parts like (a), (ii) are found in the sheet PDF automatically. Anything you edited by hand is kept, and "Detect questions again" merges.
- Lap timer: opening a sheet starts Question 1. Solved / Attempted / Skip (S / A / K) records the time, saves the status and starts the next question. Undo, Pause (Space), difficulty 1-5, revisit by clicking a question, and a summary at the end. It never pauses because you stopped moving the mouse, and it picks up exactly where you left off.
- Solutions: the matching solutions file is found for the sheet and offered after you attempt (a guess is labelled as one, with a picker to correct it).
- ChatGPT panel (Ctrl+. or the header button): one chat per question, Hint only by default, Check my reasoning / Explain a concept / Explain a proof, and Full solution only when you confirm. One click copies the prompt and opens a single ChatGPT window docked beside Catch-up, signed in with your own account. Nothing is sent and no file is attached unless you choose it.
- Lecture player: "Ask" (or Alt+Shift+W) pauses the video and grabs the current frame. A card in the top right offers "What should I write down?" / "Explain this slide" / "Explain this step" or your own question; "Copy & open ChatGPT" opens a small ChatGPT window in the top right, then you press Ctrl+V and Enter. The card closes when you press play.
- End of a lecture: a "Problem sheet" button opens the sheet that lecture unlocks.

## 0.2.5 (Echo360 history from the icon class, full-screen lectures)

- Viewed state now comes from the recording icon's `highlight` class first, overriding labels and percentages (0.2.4 let a row label or 0% progress mark every lecture not viewed). The painted colour is used only without the class convention; labels last.
- Snapshots are rewritten when only the counts change, so 0.2.3/0.2.4 data upgrades on the next read.
- Each lesson records what decided it; the Backlog line shows icon vs label counts and the deciding label text.
- "Sync Echo360 now" shows the worker's real reply (pages to read, skipped and why, errors) and live progress.
- Lectures open full screen every time (switched on once for existing data; Settings > Desktop can turn it off).

## 0.2.4 (Echo360 history fix)

- Reads a lesson's icon even when Echo360 puts it beside the row's header rather than inside it.
- The class-list reader can no longer be postponed forever by a page that keeps restyling itself.
- Updating the extension resets the Echo360 refresh cooldown, so the next launch re-reads every class list.
- Backlog always shows an Echo360 history line: modules read, viewed / not viewed / unreadable counts, suggestions held back (already tracked), viewed recordings with no matching lecture, sync errors, and "Sync Echo360 now".

## 0.2.3 (Echo360 viewed history that works)

Update in the same folder and click Reload in edge://extensions. Your data is kept.

- Past lectures you opened on Echo360 are now read from the class list: Echo360 draws the icon raspberry (class `highlight`) until you open a lecture, and black after. The painted colour is a backup should the class change. Nothing is opened to read it, so the markers are not changed.
- Classes with no recording neither count nor break the run of watched lectures.
- Backlog shows one line across all modules with "Mark N lectures as watched" (one undo); uncertain ones stay in each module's Review.
- The background refresh reads a class list only once it has settled, and revisits Echo360 courses only when they come from one of this year's Moodle courses (or an active module).

## 0.2.2 (this year only, working downloads)

Update in the same folder and click Reload in edge://extensions. Edge may ask you to allow one new site: Warwick's Moodle file storage, which is where Moodle sends every PDF. Your data is kept.

### This academic year only
- Only 2026/27 courses are read. A course's year comes from a year in its name ("2026/27", "(26/27)") or else its Moodle start date. Last year's courses are left out before any page is opened, so nothing of theirs is downloaded.
- Modules made earlier from last year's courses are archived, not deleted: their history, ticks and notes stay, and they come back if you include the course in Settings > Modules.
- Last year's PDFs you never opened leave the Library; any you had saved stay.
- Assignment hand-in pages are gone from the Library and downloads. Due dates still reach the plan, and an assignment's question sheet PDF is kept.

### Downloads
- Moodle hands PDFs to Warwick's file storage with a signed, short-lived link. That one host is now allowed, matched exactly. Every file is still checked for the PDF signature, size and HTML sign-in pages; signed links are never stored or reported; any other destination is refused.
- Remembered failures are cleared, so everything is retried once.
- Automatic downloads start with two files; if both fail, they pause with the reason instead of failing hundreds.

### Moodle
- "Open on Moodle" opens the resource in the view window. Background session checks use their own tab and no longer send you to the Dashboard.

### Echo360 history
- If Echo360 marks recordings as viewed, Catch-up suggests marking them watched: the unbroken run from Lecture 1, with viewed recordings after a gap flagged as uncertain. Nothing changes until you confirm, each change can be undone, and it never adds watch time or overrides your own progress.

## 0.2.1 (real-world fixes)

Update in the same folder and click Reload in edge://extensions. Your data is kept; the demo sample is removed automatically.

### Your real data, automatically
- No sample data on a fresh install. Existing installs drop the demo modules, sheets, sessions and the fake progress they lent to real recordings (v3 migration). Your own ticks, notes and bookmarks stay.
- Moodle courses with a module code or Echo360 recordings become modules on their own, with clean names. Settings > Modules shows each course and lets you include or exclude it.
- Echo360 recordings land in the right module (via the Moodle link that opened them). Generic titles like "MA270 - 2026-11-02" show as "Lecture N".
- An assignment and its sheet PDF with the same number become one sheet with the assignment's due date.

### Downloads and Moodle sign-in
- PDFs that Moodle serves as force-download are accepted (the PDF signature decides). Old remembered failures are cleared.
- An expired Moodle session is renewed quietly in the background Moodle tab; "Sign in" only appears if that tab really stays on the Warwick sign-on page.
- Opening a sheet fetches its PDF straight away. The Library shows each failure's reason, "Retry failed downloads" and a redacted "Copy download report".

### Watching
- Final minutes: checks on seeks and playback up to 4x, works when the stream reports no duration, and auto-completes by default (Settings > Tracking).
- Intro skip on a fresh start (5 min, recordings over 15 min), with "Watch from start". Outro: a cancelable countdown to the next lecture.
- Every completion says how it happened: "Auto-completed · reached the end", "Ticked by you", "Imported".
- Returning to Catch-up focuses the open window and changes page without a reload.

### Design
- Today is one column around "what to study now"; stats, reviews, tomorrow and recent activity sit under "More". Plan's adjust actions and forecast are tucked into a menu and a section.
- Three palettes in Settings > Appearance: Night, Stone and Paper (light).

## 0.2.0 (V2)

Update in the same folder so the extension keeps its ID and your data (see README). Export a backup first.

### Tracking and completion
- Coverage (unique viewing) is tracked separately from "done". Completion comes from the final minutes, Mark complete, optional auto-tick, or a dashboard tick, each with an Undo that survives reloads.
- Manual partial ticks are stored as `manualFraction` and never pose as measured coverage.
- Resume position with "Start over"; module speed applied after in-app navigation.

### Echo360 overlay
- Draggable panel on the lecture page: time left at your speed, Mark complete/Undo, bookmarks, notes, confusion flags, Back / Next lecture / Next task, with calm messages when there is no next item.

### App window
- One app window, one reused study window, a minimised helper window for sign-in checks and the Echo360 refresh, optional Windows launcher. Your own tabs are never closed or moved.

### Library and PDFs
- Background Moodle sync (no visible tabs) reads every module page and folder and downloads real PDFs automatically (opt out per module; solutions hidden; assignment hand-ins never touched). Files are de-duplicated, changed files keep the old version, and sheets link to their PDF when the match is confident.
- In-app PDF viewer (pdf.js) that remembers the page.

### Sheet workspace
- Per-question status, timers and progress next to the PDF; skipped questions leave the denominator.

### Notes, inbox, search and tutor
- Markdown notes with maths, bookmarks and confusion flags with review dates; quick capture with Shift+N / Shift+C.
- Academic inbox for new resources and deadlines.
- One search across lectures, notes, sheets and PDF text (Ctrl K).
- Timed ChatGPT hints: the prompt is copied to the clipboard and chatgpt.com opened; nothing is sent automatically or stored.

### Planner
- Deadline risk, "Short on time today?" minimum viable day, calendar (ICS file) busy time, daily summary, unscheduled-work list. Capacity is a hard limit.
- Focus sessions that move through the day's queue, with breaks.

### Data and backups
- Versioned schema (v2) with migrations on every load and import. Rolling automatic backups, including before import, reset and clear. Export as JSON, CSV or zip with an import preview.

### UI
- Cleaner Today, collapsible sidebar, full-width toggle, no horizontal scroll at common Windows sizes.

### Build, security and docs
- Security review fixes: the website bridge is no longer injected on any site in the shipped build (opt in with `LC_BRIDGE_ORIGINS`), stricter URL checks, range-checked page messages, sanitised notes HTML, security headers for a hosted copy. Diagnostics exports are redacted.
- Permissions: added `unlimitedStorage` for offline PDFs (no install warning).
- Dev tooling upgraded to clear all `npm audit` findings (vitest 2 to 4, vite 5 to 6, esbuild 0.24 to 0.28). None of the findings were in code that ships in the extension.
- CI now typechecks, runs every test suite (web tests no longer pass when empty), builds, runs the browser smoke and extension end-to-end tests, and uploads the installable extension.
- Added `THIRD_PARTY_NOTICES.md`, licence texts in `extension/LICENSES/`, and `docs/WINDOWS-EDGE.md` (install and update steps).

## 0.1.0

- First release: Chrome/Edge extension plus React dashboard.
- Imports lectures from Echo360 and sheets/deadlines from Moodle, or add them by hand.
- Tracks real viewing time on Echo360 lectures and records playback speed.
- Plans each day from your deadlines and your measured pace, and re-plans from today.
- Website and extension sync both ways; data stays in your browser.
