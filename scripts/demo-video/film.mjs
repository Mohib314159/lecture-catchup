// The edit: which scene is shown for how long, where the camera and cursor go, and what the caption
// says. Camera rectangles come from the positions measured while recording, so small layout changes
// do not need new numbers here.
import { CUTS, centre, pad, union } from './capture.mjs';

const TAG = 'Demo data';

const SECONDS = {
  landscape: { ill1: 1.6, ill2: 1.8, today: 3.9, lecture: 2.2, skip: 1.2, skipped: 1.9, next: 1.5, pick: 1.2, q1: 2.4, q2: 1.6, notes: 2.0, hint: 1.0, composer: 0.9, handoff: 3.8, ticks: 1.7, after: 2.6, end: 3.3 },
  vertical: { ill1: 1.4, ill2: 1.4, breakdown: 1.8, today: 2.2, lecture: 1.6, skip: 1.0, skipped: 1.6, next: 1.3, q1: 2.6, q2: 1.8, hint: 1.0, composer: 1.0, handoff: 3.8, ticks: 1.8, after: 2.8, end: 2.7 },
};

/** Cursor that travels to a target, arriving just before the click. */
const travel = (from, to, start, click) => [
  { t: start, ...from },
  { t: click - 0.08, ...to },
];

/** The shared opening, and the helpers both edits use. */
function start(d) {
  const whole = (s) => ({ x: 0, y: 0, w: s.view.width, h: s.view.height });
  const app = (name, src, o) => ({ kind: 'app', src, tag: TAG, d: d[name], ...o });
  const shots = [];
  const push = (s) => shots.push(s);

  push({ kind: 'ill', d: d.ill1, from: 0, tag: 'Illustration', caption: '150 lectures behind?' });
  push({ kind: 'ill', d: d.ill2, from: d.ill1, tag: 'Illustration', caption: 'Stop organising. Start catching up.' });
  return { shots, push, app, whole };
}

const SAID = {
  plan: 'Know what to study. Know when you’ll finish.',
  speed: '2× speed, with your finish time.',
  skip: 'Skip the intro.',
  next: 'Next lecture, one click.',
  sheet: 'Open a sheet from your plan.',
  timed: 'Question 1 is already being timed.',
  solved: 'Solved? On to the next one.',
  notes: 'Stuck? Jump to the right notes.',
  hint: 'Ask for a hint.',
  paste: 'You paste and send it, with your own ChatGPT account.',
  ticks: 'Tick off what you’ve done.',
};
// Both figures are read from the screen during the recording.
const changed = ({ before, after }) => `${before.left} left is now ${after.left}.`;

function finish({ shots, push }, d, isPoster, posterFraction) {
  push({ kind: 'end', d: d.end });
  let t = 0;
  let posterAt;
  for (const s of shots) {
    if (posterAt === undefined && isPoster(s)) posterAt = t + s.d * posterFraction;
    t += s.d;
  }
  return { shots, posterAt: posterAt ?? 0 };
}

/** The ticks, one shot per item, sped up and labelled as such. */
function tickShots({ shots }, d, ticks, cam) {
  const each = d.ticks / ticks.steps.length;
  ticks.steps.forEach((step, i) => {
    const prev = i ? ticks.steps[i - 1].at : { x: step.at.x + 140, y: step.at.y + 120 };
    shots.push({
      kind: 'app',
      src: step.before,
      tag: `${TAG} · Sped up`,
      d: each,
      caption: SAID.ticks,
      cam: [cam(step)],
      cursor: [
        { t: 0, ...prev },
        { t: each * 0.6, ...step.at },
      ],
      click: each * 0.6,
    });
  });
}

export function film(cut, recording) {
  return cut === 'vertical' ? tall(recording) : wide(recording);
}

/**
 * 1080x1920. The app is recorded in a phone-width window and every rectangle is `loose`, about 330 to
 * 390 CSS px wide, so the picture runs edge to edge and 12 px interface text is at least 33 px.
 * Scenes that cannot be read at that size (the PDF page, the notes page) are left out.
 */
function tall({ scenes }) {
  const d = SECONDS.vertical;
  const edit = start(d);
  const { push, app } = edit;
  const rect = (x, y, w, h) => ({ x, y, w, h, loose: true });
  const click = (name, target, from) => ({ cursor: travel(from, centre(target), 0, d[name] - 0.2), click: d[name] - 0.2 });

  const { breakdown, breakdownAfter, today, lecture, skipped, next, q1, q2, hintBtn, composer, handoff, ticks, after } = scenes;
  // "How much is left": the totals at the top, the modules under them.
  const totals = rect(16, 30, 358, 414);
  push(app('breakdown', breakdown, { caption: SAID.plan, cam: [totals] }));
  push(app('today', today, { caption: SAID.plan, cam: [rect(8, 64, 374, 432)], ...click('today', today.start, { x: today.start.x + 250, y: today.start.y + 180 }) }));

  // One rectangle for every player shot, holding the overlay and the Skip intro button under it.
  const player = union(pad(lecture.panel, 6), pad(lecture.skip, 6));
  const lesson = rect(player.x, player.y, player.w, player.h);
  push(app('lecture', lecture, { caption: SAID.speed, cam: [lesson] }));
  push(app('skip', { ...lecture, frames: lecture.frames.slice(-1) }, { caption: SAID.skip, cam: [lesson], ...click('skip', lecture.skip, { x: lecture.skip.x + 140, y: lecture.skip.y + 60 }) }));
  push(app('skipped', skipped, { caption: SAID.next, cam: [lesson], ...click('skipped', skipped.next, { x: skipped.next.x + 90, y: skipped.next.y + 90 }) }));
  push(app('next', next, { caption: SAID.next, cam: [lesson] }));

  push(app('q1', q1, { caption: SAID.timed, cam: [rect(16, 218, 358, 420)], ...click('q1', q1.solved, { x: q1.solved.x + 200, y: q1.solved.y + 70 }) }));
  push(app('q2', q2, { caption: SAID.solved, cam: [rect(16, 176, 358, 420)] }));
  push(app('hint', hintBtn, { caption: SAID.hint, cam: [rect(16, 248, 358, 434)], ...click('hint', hintBtn.hint, { x: hintBtn.hint.x - 130, y: hintBtn.hint.y - 100 }) }));
  push(app('composer', composer, { caption: SAID.hint, cam: [rect(12, 340, 366, 405)], ...click('composer', composer.send, { x: composer.send.x - 60, y: composer.send.y - 120 }) }));

  // The instruction and only the first few lines of the copied prompt.
  const { cue, prompt } = handoff;
  if (!prompt) throw new Error('demo film: the copied prompt was not found on the handoff card');
  push(app('handoff', handoff, { caption: SAID.paste, cam: [rect(prompt.x - 7, cue.y + 4, prompt.w + 14, prompt.y - cue.y + 108)] }));

  tickShots(edit, d, ticks, (step) => rect(4, Math.min(Math.max(step.at.y - 330, 230), 318), 382, 442));

  push(app('after', after, { d: 1.1, caption: changed(after), cam: [rect(8, 228, 374, 430)] }));
  push(app('after', breakdownAfter, { d: d.after - 1.1, caption: changed(after), cam: [totals] }));

  return finish(edit, d, (s) => s.src === breakdown, 0.85);
}

/** 1920x1080. */
function wide({ scenes }) {
  const d = SECONDS.landscape;
  const view = CUTS.landscape;
  const edit = start(d);
  const { shots, push, app, whole } = edit;

  const { today } = scenes;
  
  const toStart = (len) => ({
    cursor: travel({ x: today.start.x + 320, y: today.start.y + 190 }, centre(today.start), Math.max(0, len - 1.3), len - 0.2),
    click: len - 0.2,
  });
  // The header's own figures (done, hours left, finish date), alone and large.
  const figures = { x: today.headProgress.x - 125, y: 0, w: today.headProgress.w + 145, h: 66, loose: true };
  push(
    app('today', today, {
      caption: SAID.plan,
      cam: [whole(today), pad(union(today.hero, today.headProgress), 24)],
      move: [d.today * 0.3, d.today * 0.68],
      ...toStart(d.today),
    }),
  );

  const { lecture, skipped, next } = scenes;
  const panelShot = (s) => pad(s.panel, 44);
  push(app('lecture', lecture, { caption: SAID.speed, cam: [whole(lecture), panelShot(lecture)], move: [0.2, d.lecture * 0.6] }));
  push(
    app('skip', { ...lecture, frames: lecture.frames.slice(-1) }, {
      caption: SAID.skip,
      cam: [whole(lecture)],
      cursor: travel({ x: lecture.skip.x - 260, y: lecture.skip.y - 130 }, centre(lecture.skip), 0, d.skip - 0.2),
      click: d.skip - 0.2,
    }),
  );
  push(
    app('skipped', skipped, {
      caption: SAID.next,
      cam: [panelShot(skipped)],
      cursor: travel({ x: skipped.next.x - 120, y: skipped.next.y + 110 }, centre(skipped.next), 0.2, d.skipped - 0.2),
      click: d.skipped - 0.2,
    }),
  );
  push(app('next', next, { caption: SAID.next, cam: [panelShot(next)] }));

  const { pick, q1, q2, notes, askNotes, hintBtn, composer, handoff } = scenes;
  push(
    app('pick', pick, {
      caption: SAID.sheet,
      cam: [pad({ ...pick.row, y: pick.row.y - 120, h: pick.row.h + 200 }, 20)],
      cursor: travel({ x: pick.open.x - 260, y: pick.open.y - 90 }, centre(pick.open), 0, d.pick - 0.2),
      click: d.pick - 0.2,
    }),
  );
  // The question panel alone, so the PDF beside it is never shown cut in half.
  const work = (s) => ({ x: s.timer.x - 6, y: s.timer.y - 52, w: s.timer.w + 12, h: s.timer.h + 122, loose: true });
  push(
    app('q1', q1, {
      caption: SAID.timed,
      cam: [whole(q1), work(q1)],
      move: [0.5, 1.4],
      cursor: travel({ x: q1.solved.x + 230, y: q1.solved.y + 140 }, centre(q1.solved), d.q1 - 1.1, d.q1 - 0.2),
      click: d.q1 - 0.2,
    }),
  );
  push(app('q2', q2, { caption: SAID.solved, cam: [work(q2)] }));
  const notesSplit = 0.55;
  push(
    app('notes', askNotes, {
      d: notesSplit,
      caption: SAID.notes,
      cam: [work(askNotes)],
      cursor: travel({ x: askNotes.notes.x + 180, y: askNotes.notes.y + 90 }, centre(askNotes.notes), 0, notesSplit - 0.1),
      click: notesSplit - 0.1,
    }),
  );
  const { dialog } = notes;
  const page = { x: dialog.x + dialog.w * 0.06, y: dialog.y, w: dialog.w * 0.88, h: dialog.h * 0.62 };
  push(app('notes', notes, { d: d.notes - notesSplit, caption: SAID.notes, cam: [pad(notes.dialog, 10), page], move: [0.05, 0.55] }));

  const hintCam = { ...pad(union(hintBtn.timer, hintBtn.hint), 12), loose: true };
  push(
    app('hint', hintBtn, {
      caption: SAID.hint,
      cam: [hintCam],
      cursor: travel({ x: hintBtn.hint.x - 190, y: hintBtn.hint.y - 110 }, centre(hintBtn.hint), 0, d.hint - 0.18),
      click: d.hint - 0.18,
    }),
  );
  const low = { x: composer.panel.x, y: composer.panel.h - 340, w: composer.panel.w, h: 340, loose: true };
  push(
    app('composer', composer, {
      caption: SAID.hint,
      cam: [low],
      cursor: travel({ x: composer.send.x - 80, y: composer.send.y - 130 }, centre(composer.send), 0, d.composer - 0.16),
      click: d.composer - 0.16,
    }),
  );
  const card = pad(handoff.cue, 3);
  push(
    app('handoff', handoff, {
      caption: SAID.paste,
      // The whole card, then close on the instruction and the start of the copied prompt.
      cam: [{ ...card, loose: true }, { ...card, h: Math.min(card.h, card.w * 0.82), loose: true }],
      move: [0.6, 1.8],
    }),
  );

  const { ticks, after } = scenes;
  const listCam = { x: ticks.list.x - 24, y: 0, w: ticks.list.w * 0.62, h: view.height };
  tickShots(edit, d, ticks, () => listCam);

  // End close on the header figures, which are the recalculated ones.
  push(app('after', after, { caption: changed(after), cam: [pad(union(today.headProgress, after.hero), 24), figures], move: [0.15, 1] }));

  // The poster is the zoomed Today card.
  return finish(edit, d, (s) => s.src === today, 0.75);
}
