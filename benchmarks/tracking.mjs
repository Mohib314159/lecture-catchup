// How close is the app's "unique minutes watched" to what was really played?
// A simulated player makes viewing sessions, so the true set of watched seconds is known from the
// generator. The real WatchTracker and mergeWatchRecords are sampled once a second and flushed every
// 10 s, the way lesson-content.ts does it (lesson-content.ts itself and a real <video> are not run).
// Two simple estimates are set beside it: total playing time x speed, and furthest point reached.
// Usage: node benchmarks/tracking.mjs
import { environment, loadTs, rng, round, saveSection, stats } from './lib/common.mjs';

const { WatchTracker, mergeWatchRecords } = await loadTs('watch', 'extension/src/echo/watch-tracker.ts');

const SEED = 20261223;
const RATES = [1, 1.25, 1.5, 2, 4];
const SAMPLE_MS = 1000;
const FLUSH_MS = 10_000;
const JITTER_MS = 20;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

/** One page (tab) on the lecture. Records what the player shows over time, and what was really played. */
function page(duration, openSec = 0) {
  const p = { duration, openAt: T0 + openSec * 1000, now: T0 + openSec * 1000, pos: 0, rate: 1, segments: [], played: [] };
  const hold = (ms) => {
    p.segments.push({ t0: p.now, t1: p.now + ms, p0: p.pos, rate: p.rate, playing: false });
    p.now += ms;
  };
  /** Wait with the video paused (wall seconds). */
  p.pause = (sec) => hold(sec * 1000);
  /** Play this many seconds of the RECORDING at `rate` (stops at the end). */
  p.watch = (mediaSec, rate = p.rate) => {
    p.rate = rate;
    const b = Math.min(duration, p.pos + Math.max(0, mediaSec));
    if (b <= p.pos) return;
    const ms = ((b - p.pos) / rate) * 1000;
    p.segments.push({ t0: p.now, t1: p.now + ms, p0: p.pos, rate, playing: true });
    p.played.push([p.pos, b]);
    p.now += ms;
    p.pos = b;
  };
  p.watchTo = (to, rate) => p.watch(to - p.pos, rate);
  /** Jump; takes no time, as with a click on the progress bar. */
  p.seek = (to) => {
    p.pos = Math.max(0, Math.min(duration, to));
  };
  p.pause(1.5); // the page has loaded and the student has not pressed play yet
  return p;
}

/** Sample and flush every page in time order into one shared stored record, then close each page. */
function track(pages, random) {
  const jobs = [];
  pages.forEach((p, i) => {
    p.pause(0.8); // a moment between stopping and closing the tab
    const tracker = new WatchTracker({ sessionId: `page${i}` });
    let seg = 0;
    const sampleAt = (t) => {
      while (seg < p.segments.length - 1 && t >= p.segments[seg].t1) seg++;
      const s = p.segments[seg];
      const at = Math.min(t, s.t1);
      tracker.sample({ now: Math.round(t), currentTime: s.playing ? s.p0 + ((at - s.t0) / 1000) * s.rate : s.p0, duration: p.duration, paused: !s.playing, playbackRate: s.rate, visible: true });
    };
    const phase = random() * SAMPLE_MS;
    let lastFlush = p.openAt;
    for (let t = p.openAt + phase; t < p.now; t += SAMPLE_MS) {
      const at = t + (random() * 2 - 1) * JITTER_MS;
      const flush = at - lastFlush >= FLUSH_MS;
      if (flush) lastFlush = at;
      jobs.push({ at, run: () => (sampleAt(at), flush) , tracker });
    }
    // pagehide: one last sample, then write.
    jobs.push({ at: p.now, run: () => (sampleAt(p.now), true), tracker });
  });
  jobs.sort((a, b) => a.at - b.at);
  const meta = { lessonId: 'G_bench_lesson', url: 'https://echo360.invalid/lesson/G_bench_lesson' };
  let stored;
  for (const j of jobs) if (j.run() && j.tracker.hasData) stored = mergeWatchRecords(stored, j.tracker.toRecord(meta, Math.round(j.at)), Math.round(j.at));
  return stored;
}

/** Exact length of the union of the played ranges (no gap filling, unlike the app). */
function unionLength(ranges) {
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

function measure(group, name, pages, random) {
  const duration = pages[0].duration;
  const played = pages.flatMap((p) => p.played);
  const truth = unionLength(played);
  const est = {
    tracker: track(pages, random)?.coveredSec ?? 0,
    playTimeTimesSpeed: Math.min(duration, played.reduce((s, [a, b]) => s + (b - a), 0)),
    furthestPoint: played.reduce((m, [, b]) => Math.max(m, b), 0),
  };
  const signed = Object.fromEntries(Object.entries(est).map(([k, v]) => [k, ((v - truth) / duration) * 100]));
  return { group, name, durationSec: duration, trueSec: round(truth, 1), trackerSec: est.tracker, signed };
}

/* ---------------- scenarios ---------------- */

const GROUPS = {
  straight(p, r) {
    p.watch(r() < 0.5 ? p.duration : p.duration * (0.2 + 0.7 * r()), r.pick(RATES));
  },
  'replay a section'(p, r) {
    const rate = r.pick(RATES);
    const from = r.int(0, p.duration - 900);
    p.seek(from);
    for (let i = 0; i < r.int(2, 3); i++) {
      p.seek(from);
      p.watch(600, rate);
      p.pause(r.int(1, 20));
    }
  },
  'seek forward'(p, r) {
    const rate = r.pick(RATES);
    for (let i = 0; i < r.int(1, 4); i++) {
      p.watch(r.int(120, 500), rate);
      p.seek(p.pos + r.int(30, 600));
    }
    p.watch(r.int(120, 600), rate);
  },
  'seek back'(p, r) {
    const rate = r.pick(RATES);
    p.watch(r.int(400, 900), rate);
    for (let i = 0; i < r.int(2, 6); i++) {
      p.seek(p.pos - r.int(10, 300));
      p.watch(r.int(60, 500), rate);
    }
  },
  'long pauses'(p, r) {
    const rate = r.pick(RATES);
    for (let i = 0; i < r.int(2, 4); i++) {
      p.watch(r.int(200, 700), rate);
      p.pause(r.int(360, 3600));
    }
  },
  'small skips (5 to 30 s)'(p, r) {
    const rate = r.pick(RATES);
    const size = r.pick([5, 10, 15, 30]);
    const end = p.duration * (0.4 + 0.6 * r());
    while (p.pos < end) {
      p.watch(r.int(20, 90), rate);
      p.seek(p.pos + size);
    }
  },
};

/** Close part way, open the lecture again later and carry on (sometimes a little earlier). */
function reopen(duration, r) {
  const rate = r.pick(RATES);
  const a = page(duration);
  a.watch(duration * (0.3 + 0.4 * r()), rate);
  const b = page(duration, (a.now - T0) / 1000 + r.int(60, 1800));
  b.seek(a.pos - r.pick([0, 0, 30, 120]));
  b.watch(duration * (0.2 + 0.8 * r()), rate);
  return [a, b];
}

/** The same lecture in two tabs, each watching its own stretch, overlapping in wall time. */
function twoTabs(duration, r) {
  return [0, r.int(1, 200)].map((openSec) => {
    const p = page(duration, openSec);
    p.seek(r.int(0, duration * 0.6));
    p.watch(r.int(200, 1500), r.pick(RATES));
    return p;
  });
}

/** A random mix of everything, including changes of speed. */
function mix(duration, r) {
  let p = page(duration);
  const pages = [p];
  const steps = r.int(8, 25);
  for (let i = 0; i < steps; i++) {
    const k = r();
    if (k < 0.45) p.watch(r.int(5, 400), r.pick(RATES));
    else if (k < 0.6) p.seek(p.pos + r.pick([5, 10, 30, r.int(30, 600)]));
    else if (k < 0.75) p.seek(p.pos - r.pick([5, 10, 30, r.int(30, 600)]));
    else if (k < 0.92) p.pause(r.pick([1, 3, 10, 60, 600]));
    else {
      const next = page(duration, (p.now - T0) / 1000 + r.int(10, 600));
      next.seek(p.pos);
      pages.push((p = next));
    }
  }
  p.watch(r.int(30, 400), r.pick(RATES));
  return pages;
}

const COUNTS = { straight: 20, 'replay a section': 20, 'seek forward': 25, 'seek back': 25, 'long pauses': 20, 'small skips (5 to 30 s)': 20, 'close and reopen': 25, 'two tabs': 25, 'random mix': 40 };

const random = rng(SEED);
const rows = [];
for (const [group, count] of Object.entries(COUNTS)) {
  for (let i = 0; i < count; i++) {
    const duration = random.int(2400, 3600);
    let pages;
    if (group === 'close and reopen') pages = reopen(duration, random);
    else if (group === 'two tabs') pages = twoTabs(duration, random);
    else if (group === 'random mix') pages = mix(duration, random);
    else {
      pages = [page(duration)];
      GROUPS[group](pages[0], random);
    }
    rows.push(measure(group, `${group} ${i + 1}`, pages, random));
  }
}

/* Fixed cases on a 50 minute lecture, easy to check by hand. */
const D = 3000;
const one = (fn) => {
  const p = page(D);
  fn(p);
  return [p];
};
const fixed = [
  ...[1, 1.5, 2, 4].map((x) => [`straight through at ${x}x`, one((p) => p.watch(D, x))]),
  ['same 10 minutes twice', one((p) => (p.watch(600, 1), p.seek(0), p.watch(600, 1)))],
  ['skip 10 minutes forward', one((p) => (p.watch(900, 1.5), p.seek(1500), p.watch(900, 1.5)))],
  ['seek back 5 minutes', one((p) => (p.watch(1500, 1.5), p.seek(1200), p.watch(900, 1.5)))],
  ['20 minute pause half way', one((p) => (p.watch(1500, 1), p.pause(1200), p.watch(1500, 1)))],
  ['close half way and reopen', (() => {
    const a = page(D);
    a.watch(1500, 1.5);
    const b = page(D, 3600);
    b.seek(a.pos);
    b.watch(1500, 1.5);
    return [a, b];
  })()],
  ['two tabs: 0-20 and 10-30 minutes', (() => {
    const a = page(D);
    a.watch(1200, 1);
    const b = page(D, 5);
    b.seek(600);
    b.watch(1200, 1.5);
    return [a, b];
  })()],
  ['jump to the last minute only', one((p) => (p.seek(2940), p.watch(60, 1)))],
  ['10 s skip every minute, 1x', one((p) => { while (p.pos < D) (p.watch(60, 1), p.seek(p.pos + 10)); })],
  ['2 s nudge forward every 5 s, 2x', one((p) => { while (p.pos < D) (p.watch(5, 2), p.seek(p.pos + 2)); })],
].map(([name, pages]) => measure('fixed', name, pages, random));

/* ---------------- report ---------------- */

const METHODS = ['tracker', 'playTimeTimesSpeed', 'furthestPoint'];
function summary(list) {
  return {
    sessions: list.length,
    ...Object.fromEntries(
      METHODS.map((m) => {
        const abs = stats(list.map((x) => Math.abs(x.signed[m])));
        const signed = list.map((x) => x.signed[m]);
        return [m, { medianAbsErrorPoints: abs.median, worstAbsErrorPoints: abs.max, mostOverPoints: round(Math.max(0, ...signed)), mostUnderPoints: round(Math.max(0, ...signed.map((s) => -s))) }];
      }),
    ),
  };
}

const groups = Object.keys(COUNTS).map((group) => ({ group, ...summary(rows.filter((x) => x.group === group)) }));
const overall = summary(rows);
const fixedCases = fixed.map((x) => ({ name: x.name, trueSec: x.trueSec, trackerSec: x.trackerSec, absErrorPoints: Object.fromEntries(METHODS.map((m) => [m, round(Math.abs(x.signed[m]), 2)])) }));

const cell = (s) => `${s.medianAbsErrorPoints.toFixed(2).padStart(6)} /${s.worstAbsErrorPoints.toFixed(1).padStart(5)}`;
console.log('Error in percentage points of the lecture, median / worst');
console.log('group'.padEnd(26), 'n'.padStart(4), '  tracker       play x speed  furthest point');
for (const g of [...groups, { group: 'ALL RANDOM', ...overall }]) console.log(g.group.padEnd(26), String(g.sessions).padStart(4), METHODS.map((m) => cell(g[m])).join('  '));
console.log('\nFixed cases (true s, tracker s, error points tracker / play x speed / furthest):');
for (const c of fixedCases) console.log(`- ${c.name.padEnd(34)} ${String(c.trueSec).padStart(6)} ${String(c.trackerSec).padStart(7)}   ${METHODS.map((m) => c.absErrorPoints[m]).join(' / ')}`);

const worst = [...rows].sort((a, b) => Math.abs(b.signed.tracker) - Math.abs(a.signed.tracker)).slice(0, 5).map((x) => ({ name: x.name, durationSec: x.durationSec, trueSec: x.trueSec, trackerSec: x.trackerSec, signedErrorPoints: round(x.signed.tracker, 2) }));
console.log('\nLargest tracker errors:', worst.map((w) => `${w.name} ${w.signedErrorPoints}`).join('; '));

saveSection('tracking', {
  note: 'Simulated player, not real viewing logs. The real WatchTracker and mergeWatchRecords run; lesson-content.ts, chrome.storage and a real video element do not. Overall figures depend on the chosen mix of scenarios. "play x speed" is the media time played, replays included, capped at the lecture length (a generous version). Seeks take no time and each tab is sampled every 1 s with 20 ms jitter; background-tab throttling is not simulated.',
  kind: 'observed-synthetic',
  seed: SEED,
  warmups: null,
  iterations: rows.length,
  unit: 'percentage points of lecture length, absolute error',
  environment: environment(),
  overall,
  groups,
  fixedCases,
  largestTrackerErrors: worst,
});
