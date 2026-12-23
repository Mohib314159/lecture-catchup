// Sets a written list of by-hand steps beside the app steps counted by tasks.mjs, for the same everyday tasks,
// and turns both into hands-on seconds with the Keystroke-Level Model (Card, Moran and Newell, 1980).
// The by-hand steps and every number of seconds here are MODELLED. Only the app's step counts are counted.
// Usage: node benchmarks/by-hand.mjs     (after tasks.mjs and planning.mjs, same results file)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resultsFile, round, saveSection } from './lib/common.mjs';

/** Seconds. The first five are the published values; LOOK is an assumption (scan a list or page for the right item). */
export const KLM = { think: 1.35, point: 1.1, click: 0.2, key: 0.28, moveHand: 0.4 };
export const LOOK = { low: 1, central: 3, high: 6 };

const click = (what) => ({ what, kind: 'click' });
const tap = (what) => ({ what, kind: 'tap' }); // on a phone
const key = (what) => ({ what, kind: 'key' });
const chord = (what) => ({ what, kind: 'chord' });
const type = (what, chars) => ({ what, kind: 'type', chars });
const look = (what) => ({ what, kind: 'look' }); // costs time, never counted as an operation
const times = (n, ...steps) => Array.from({ length: n }, () => steps).flat();

/** One operation is one click, tap, key, key chord or typed entry, as in actions.mjs and tasks.mjs. */
export const operations = (steps) => steps.filter((s) => s.kind !== 'look').length;

/** Hands-on seconds: a moment to think before each step, the step, and moving the hand between mouse, keys and phone. */
export function seconds(steps, lookSec = LOOK.central) {
  let hand = 'mouse';
  let t = 0;
  for (const s of steps) {
    if (s.kind === 'look') {
      t += lookSec;
      continue;
    }
    const at = s.kind === 'click' ? 'mouse' : s.kind === 'tap' ? 'phone' : 'keys';
    if (at !== hand) t += KLM.moveHand;
    hand = at;
    t += KLM.think;
    if (at !== 'keys') t += KLM.point + KLM.click;
    else t += KLM.key * (s.kind === 'chord' ? 2 : s.kind === 'type' ? s.chars : 1);
  }
  return round(t, 1);
}

// "Ordinary" follows Warwick's own guide for recordings: from the Moodle dashboard open the module, open the side
// drawer, open "EchoVideo Lecture capture", pick the recording (warwick.ac.uk/services/digitallearning/support/
// student-guides/echo360/view, read December 2026). "Fast" has the right pages open in tabs already.
// Play, speed and sign-in are left out on both sides.
const officialRoute = [click('the module on the dashboard'), click('the side drawer'), click('EchoVideo Lecture capture'), look('the list of recordings'), click('the recording')];
const openTab = [chord('switch to the open tab')];

export const TASKS = {
  'launch-lecture': {
    label: 'Open the first lecture',
    ordinary: officialRoute,
    fast: [...openTab, look('the list'), click('the recording')],
    app: [click('Start studying')],
  },
  'next-lecture-same-module': {
    label: 'Next lecture, same module',
    ordinary: [key('leave full screen'), click('back to the list'), look('the list'), click('the next recording')],
    fast: [chord('back to the list'), click('the next recording')],
    app: [click('Next lecture')],
  },
  'next-lecture-other-module': {
    label: 'Next lecture, other module',
    ordinary: [click('back to the dashboard'), ...officialRoute],
    fast: [...openTab, look('the list'), click('the recording')],
    app: [click('Next task')],
  },
  'resume-lecture': {
    label: 'Go back to a half-watched lecture',
    note: 'Assumes the player remembers the place by itself. If it does not, add finding the place.',
    ordinary: officialRoute,
    fast: [...openTab, look('the list'), click('the recording')],
    app: [click('Resume')],
  },
  'open-sheet': {
    label: 'Open the next problem sheet',
    ordinary: [click('the module on the dashboard'), look('the week'), click('the sheet')],
    fast: [...openTab, look('the week'), click('the sheet')],
    app: [click('Start studying')],
  },
  'reopen-sheet': {
    label: 'Go back to a sheet, same page and question',
    ordinary: [click('the module on the dashboard'), look('the week'), click('the sheet'), look('the page')],
    fast: openTab,
    app: [click('Open sheet')],
  },
  'six-questions': {
    label: 'Time and record six questions',
    note: 'Fast keeps lap times only, with no solved or attempted mark per question.',
    ordinary: [tap('open the phone stopwatch'), tap('start'), ...times(6, tap('lap')), tap('stop'), chord('go to the tracker'), ...times(6, type('time and result', 6)), type('total', 3)],
    fast: [tap('start'), ...times(6, tap('lap')), tap('stop'), chord('tick the sheet')],
    app: times(6, key('S (solved)')),
  },
  'reveal-solution': {
    label: 'Open the matching solutions and come back',
    ordinary: [...openTab, look('the week'), click('the solutions'), chord('back to the sheet')],
    fast: [...openTab, chord('back to the sheet')],
    app: [click('Show solutions'), click('the Sheet tab')],
  },
  'relevant-notes': {
    label: 'Open the matching lecture notes and come back',
    ordinary: [...openTab, look('the week'), click('the notes'), look('the chapter'), chord('back to the sheet')],
    fast: [...openTab, look('the chapter'), chord('back to the sheet')],
    app: [click('Open relevant notes'), click('Close')],
  },
  'ask-chatgpt': {
    label: 'Ask ChatGPT for a hint with the question in view',
    note: 'Up to the paste. The app’s prompt holds the module, sheet, question and hint rules; the by-hand ones do not.',
    ordinary: [chord('screen snip'), click('drag over the question'), chord('go to ChatGPT'), chord('paste the picture'), type('a one-line request', 50)],
    fast: [chord('screen snip'), click('drag over the question'), chord('go to ChatGPT'), chord('paste the picture'), type('a few words', 15)],
    app: [click('Hint'), click('Copy & open ChatGPT'), chord('paste')],
    appPressesOutsideTheApp: 1,
  },
  'missed-day-replan': {
    label: 'Move the work after a missed day',
    note: 'The least a person could do: find a new day for each item that was missed. Adding up hours and checking deadlines is not counted. The app spreads all the remaining work again instead.',
    perItem: [look('a day with room'), click('pick the item up'), click('drop it on the day')],
    app: [],
  },
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { sections } = JSON.parse(readFileSync(resultsFile(), 'utf8'));
  const counted = (id) => sections.tasks.metrics.find((m) => m.id === id)?.value;
  const planned = (id) => sections.planning.metrics.find((m) => m.id === `missed-day/${id}`).median;
  const rows = Object.entries(TASKS).map(([id, t]) => {
    const least = t.perItem && times(planned('items-on-that-day'), ...t.perItem);
    const ordinary = t.ordinary ?? least;
    const fast = t.fast ?? least;
    // The app's list above must be what the scripted run really pressed.
    const pressed = counted(id) + (counted(`${id}-back`) ?? 0) + (t.appPressesOutsideTheApp ?? 0);
    if (pressed !== operations(t.app)) throw new Error(`${id}: the run counted ${pressed} presses, the list has ${operations(t.app)}`);
    const side = (steps) => ({ operations: operations(steps), seconds: seconds(steps), secondsRange: [seconds(steps, LOOK.low), seconds(steps, LOOK.high)] });
    return { id, label: t.label, ...(t.note ? { note: t.note } : {}), ordinary: side(ordinary), fast: side(fast), app: side(t.app), steps: { ordinary: t.ordinary ?? { perItem: t.perItem }, fast: t.fast ?? { perItem: t.perItem }, app: t.app } };
  });
  console.log('task'.padEnd(50), 'by hand, ordinary  by hand, fast     app');
  const cell = (s) => `${String(s.operations).padStart(4)} ${String(s.seconds).padStart(7)} s`;
  for (const r of rows) console.log(r.label.padEnd(50), cell(r.ordinary), '   ', cell(r.fast), '   ', cell(r.app));
  saveSection('byHand', {
    note: 'By-hand steps are written lists, not observations of anyone. Seconds are modelled for both sides with the same rule and leave out waiting for pages, sign-in, first set-up and mistakes. Warwick pages were not used; the ordinary route to a recording follows the university’s public guide.',
    kind: 'modelled',
    klmSeconds: KLM,
    lookSeconds: LOOK,
    rows,
  });
}
