# The demo

A copy of Catch-up that opens from a link: no install, no sign-in, made-up data only. It is the product's own
code running on synthetic data. It is not a deployed university integration: it never contacts Moodle,
Echo360 or ChatGPT, and passing in the demo says nothing about behaviour on real university pages or in Edge.

## Build and open it locally

From the `web` folder. Install once:

```bash
npm ci
```

Build (output in `web/demo/dist`):

```bash
npx vite build --config vite.demo.config.ts
```

Serve the built copy, then open the address it prints:

```bash
npx vite preview --config vite.demo.config.ts
```

Or run it with live reload while editing:

```bash
npx vite --config vite.demo.config.ts
```

It has to be served over http. Opening the files directly does not work, and the server needs to support range
requests so the video can seek (the commands above, GitHub Pages and Render static sites do).

Type check the demo code:

```bash
npx tsc --noEmit -p demo
```

## Publish it

Nothing is published automatically.

### GitHub Pages

1. In the repository on GitHub: Settings, Pages, "Build and deployment", set Source to **GitHub Actions**.
2. Actions, "Publish demo (GitHub Pages)", Run workflow. The button appears once the workflow file is on the
   default branch.
3. The run shows the address when it finishes.

### Render static site (a second one, separate from the dashboard)

- Root directory: leave empty (the build reads `core`, `extension` and `demo` as well as `web`).
- Build command: `npm --prefix web ci && cd web && npx vite build --config vite.demo.config.ts`
- Publish directory: `web/demo/dist`

Give the demo its own address. If the address already holds Catch-up data that the demo did not create, the
demo shows a message and changes nothing.

## What is real and what is stood in

Product code, unchanged:

- The dashboard: every screen, the planner, the sheet workspace, PDF viewing, question detection and timing.
- Reading the past papers: the questions, their marks and which lecture each is about are worked out by the same code
  that reads a PDF, so it can pick a wrong lecture here as well.
- The timetable: a made-up calendar file, read by the calendar import.
- On lecture pages, the extension's content scripts: speed control, watch tracking, resume, intro skip, the
  study panel and its Ask card.
- The bridge the extension uses to report watched lectures to a hosted copy of the dashboard.

Stood in by the demo (all in `web/demo`):

- The extension APIs those scripts call. Storage is this site's `localStorage`; the service worker's job of
  opening the next lecture, going back or jumping to a moment is a small function.
- The lecture page. A plain video with speed buttons takes the place of the Echo360 player.
- The files "downloaded from Moodle": three PDFs placed in the browser's offline store on first visit.
- The transcripts "fetched from Echo360": four, placed in the transcript store on first visit.

Synthetic: the modules, lectures, sheets, study history, notes, timetable, transcripts, past papers, the three PDFs
and the one video that every lecture plays. The transcript of Compactness I follows that video's slides. All of it
is in `core/src/demo.ts`, `demo/fixtures` and `web/demo` (`transcripts.ts`, `papers.ts`, `timetable.ts`). No real
course, person or university material. Dates are set relative to the day you open it.

The build also makes two pages of their own: `privacy.html`, and `cooked/` ("How cooked are you?") when
`vite.cooked.config.ts` is built after it.

Needs the installed extension, and says so: Moodle and Echo360 sync, the desktop launcher and the ChatGPT
window.

## Resetting

Changes stay across reloads on the same day. "Reset demo" in the top bar, or opening it on a later day, starts
again. The demo code is built only by `vite.demo.config.ts`; the normal website and the extension do not
contain it.
