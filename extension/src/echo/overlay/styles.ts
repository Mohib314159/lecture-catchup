import { FONT } from '../../lib/font';

/**
 * The mini window on a lecture, scoped by the Shadow DOM so Echo360's styles can't reach it (and ours can't leak).
 * It is Today in miniature: the purple band with what is left and how much is watched, then flat cells edge to edge.
 * While the video plays it is a dark strip with a purple line, because a bright block over a board is a nuisance.
 */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.panel {
  --band: #BB91FF; --on: #120C1C; --rest: #865EC2;
  --bg: #141517; --ink: #F2F2F0; --ink2: #A8AAAE; --raise: #212327; --edge: #2D2F33;
  font: 500 13px/18px ${FONT};
  color: var(--ink); background: var(--bg);
  border-radius: 10px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08), 0 14px 36px rgba(0, 0, 0, 0.5);
  width: 324px; max-width: calc(100vw - 24px); max-height: calc(100vh - 8px);
  overflow: hidden auto; scrollbar-width: none;
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
}
button, input, textarea { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; border: 0; background: none; padding: 0; }
h3, p { margin: 0; font: inherit; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: -3px; border-radius: 6px; }

/* ---- the band ---- */
.hdr, .now, .say { background: var(--band); color: var(--on); }
.hdr :focus-visible, .now :focus-visible { outline-color: var(--on); }
.hdr { display: flex; align-items: flex-start; padding: 12px 8px 0 16px; cursor: grab; user-select: none; }
.hdr:active, .now:active { cursor: grabbing; }
.dot { display: none; width: 10px; height: 10px; flex: none; margin-right: 9px; }
.title { flex: 1; min-width: 0; font-weight: 600; }
.title span { display: block; overflow: hidden; }
.place { white-space: nowrap; text-overflow: ellipsis; padding-bottom: 1px; }
.name { display: -webkit-box !important; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-size: 21px; line-height: 26px; font-weight: 800; letter-spacing: -0.035em; padding-bottom: 1px; font-variant-numeric: normal; text-wrap: balance; }
.title .sep { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
.mini-eta { display: none; flex: 1; white-space: nowrap; color: var(--ink2); }
.mini-eta b { font-weight: 700; color: var(--ink); }
.icon { flex: none; width: 28px; height: 28px; margin-top: -4px; border-radius: 6px; font-size: 15px; line-height: 1; font-weight: 600; }
.icon:hover { background: rgba(18, 12, 28, 0.12); }

/* One pixel of overlap, or a zoomed page shows a seam between the two halves of the band. */
.now, .say { position: relative; margin-top: -1px; }
.now { padding: 1px 16px 13px; cursor: grab; }
.eta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.big { white-space: nowrap; }
.num { font-size: 58px; line-height: 62px; font-weight: 300; letter-spacing: -0.045em; }
.unit { margin-left: 7px; font-size: 17px; font-weight: 700; letter-spacing: -0.01em; }
.big.long .num { font-size: 46px; }
.big.words .num { font-size: 30px; line-height: 50px; letter-spacing: -0.03em; }
.rest { font-weight: 600; text-align: right; white-space: nowrap; }
.under { display: flex; justify-content: space-between; gap: 10px; }
.meta { margin-left: auto; font-weight: 700; white-space: nowrap; }
.meta.long { margin-left: 0; white-space: normal; }
.track { height: 6px; background: var(--rest); }
.track i { display: block; height: 100%; background: #fff; }
.track.none { visibility: hidden; height: 0; }

/* ---- flat cells, edge to edge ---- */
.b { display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 13px; border-radius: 6px; background: #34373D; font-weight: 600; line-height: 1; white-space: nowrap; }
.b:hover { background: #40434A; }
.b.primary { background: var(--ink); color: var(--bg); font-weight: 700; }
.b.primary:hover { background: #fff; }
.b.ghost { background: none; color: var(--ink2); padding: 0 8px; }
.b.ghost:hover { color: var(--ink); }
.tools, .row.cells { display: flex; }
.tools .b, .cells .b, .body > .b, .nav .b { border-radius: 0; background: none; }
.tools .b { flex: 1 1 auto; height: 46px; padding: 0 4px; }
.tools > * + * { border-left: 1px solid var(--edge); }
.tools .b:hover, .body > .b:hover, .cells .b:hover { background: var(--raise); }
.split { display: flex; flex: 1.45 1 auto; }
.split .b { padding: 0 0 0 10px; }
.split .b:last-child { flex: none; width: 27px; padding: 0; }
.split .b:last-child::after { content: ""; width: 6px; height: 6px; border: solid var(--ink2); border-width: 0 1.5px 1.5px 0; transform: translateY(-2px) rotate(45deg); }
.split .b:last-child:hover::after { border-color: var(--ink); }
.body > .b { width: 100%; height: 48px; border-top: 1px solid var(--edge); font-size: 15px; font-weight: 700; }
.body > .b.primary { background: var(--ink); }
.body > .b.primary:hover { background: #fff; }
.body > .b.done { justify-content: space-between; padding: 0 16px; }
.b.done u { font-size: 13px; font-weight: 600; color: var(--ink2); text-underline-offset: 4px; }
.b.done:hover u { color: var(--ink); }
.nav { display: flex; align-items: center; gap: 16px; padding: 0 16px; border-top: 1px solid var(--edge); }
.nav .sp { flex: 1; }
.nav .b { height: 42px; padding: 0; font-weight: 500; color: var(--ink2); }
.nav .b:hover { color: var(--ink); }

/* ---- writing something down ---- */
.form { display: grid; gap: 10px; padding: 14px 16px 16px; background: var(--raise); border-top: 1px solid var(--edge); }
.form .ft { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
.row { display: flex; flex-wrap: wrap; gap: 6px; }
textarea, input[type="text"] { width: 100%; resize: vertical; min-height: 64px; padding: 9px 11px; border-radius: 6px; border: 1px solid #44474E; background: var(--bg); }
textarea::placeholder, input::placeholder { color: #8E9197; }
input[type="text"] { min-height: 0; height: 36px; }
textarea:focus, input[type="text"]:focus { outline: none; border-color: var(--band); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { height: 30px; padding: 0 11px; border-radius: 6px; background: var(--bg); font-weight: 600; }
.chip:hover { background: #34373D; }
.chip[aria-pressed="true"] { background: var(--band); color: var(--on); }

/* ---- something to tell you ---- */
.banner { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 16px; background: var(--raise); border-top: 1px solid var(--edge); }
.banner.can-close { padding-right: 40px; }
.banner.can-close > .icon { position: absolute; top: 11px; right: 8px; color: var(--ink2); }
.banner .icon:hover { background: #34373D; color: var(--ink); }
.banner .bt { flex: 1 1 130px; min-width: 0; font-weight: 600; }

/* ---- the lecture is over ---- */
.say { padding: 3px 16px 18px; font-weight: 600; }
.say h3 { margin-bottom: 4px; font-size: 30px; line-height: 36px; font-weight: 800; letter-spacing: -0.04em; }
.say .ahead, .say .behind { font-weight: 800; }
.over .title span { display: inline !important; font-size: 13px; line-height: 18px; font-weight: 600; letter-spacing: 0; }
.over .title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.over .title .sep { position: static; clip-path: none; }
.row.cells { gap: 0; }
.cells .b { flex: 1 1 30%; height: 44px; border-top: 1px solid var(--edge); color: var(--ink); font-weight: 600; }
.cells .b + .b:not(.first) { border-left: 1px solid var(--edge); }
.cells .b.primary { flex-basis: 100%; height: 50px; border: 0; background: var(--ink); color: var(--bg); font-size: 15px; font-weight: 700; }
.cells .b.primary:hover { background: #fff; }
.count, .card .stat { display: flex; align-items: center; justify-content: space-between; min-height: 42px; padding: 0 8px 0 16px; border-top: 1px solid var(--edge); color: var(--ink2); }
.say .stat { display: block; min-height: 0; padding: 0; border: 0; color: inherit; }

/* ---- behind the ? ---- */
.keys { display: grid; gap: 6px; padding: 14px 16px; border-top: 1px solid var(--edge); color: var(--ink2); }
.keys .fold { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; color: var(--ink); font-weight: 600; cursor: pointer; }
.keys .fold input { width: 16px; height: 16px; accent-color: var(--band); }
.keys .k { display: flex; gap: 12px; }
kbd { display: inline-block; min-width: 24px; padding: 1px 6px; margin-right: 3px; border-radius: 4px; background: var(--raise); color: var(--ink); font: inherit; font-weight: 700; text-align: center; }

/* ---- the strip: made small by hand, or folded while the video plays ---- */
.min .now, .min .body, .min .card, .min .title, .min .keys-btn { display: none; }
.min .mini-eta, .min .dot { display: block; }
.min .panel { width: auto; min-width: 176px; }
.min .panel:has(.banner:not([hidden])) { width: 324px; }
.min .hdr { align-items: center; height: 37px; padding: 0 8px 0 14px; background: none; color: var(--ink); }
.min .mini-eta { margin-right: 6px; }
.min .icon { margin: 0; color: var(--ink2); }
.min .icon:hover { background: var(--raise); color: var(--ink); }
.min .hdr :focus-visible { outline-color: var(--ink); }
.min .track { height: 3px; background: #393C42; }
.min .track i { background: var(--band); }
.folded .hdr .icon { display: none; }
.folded .panel { background: rgba(20, 21, 23, 0.94); }
`;

/**
 * The "Ask ChatGPT" card (ask-card.ts, its own Shadow DOM): dark glass, hairline border, system font,
 * one quiet light primary button. Dense enough to stay legible over a white slide (the glass is 82%
 * dark before the blur), and opaque where backdrop-filter isn't available.
 */
export const ASK_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.card {
  width: 340px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto;
  display: grid; gap: 12px; padding: 14px 16px 16px;
  font: 13px/1.45 ${FONT};
  color: #F2F2F0;
  background: rgba(20, 21, 23, 0.86);
  -webkit-backdrop-filter: blur(22px) saturate(140%);
  backdrop-filter: blur(22px) saturate(140%);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 10px;
  box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.5), 0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 20px 50px rgba(0, 0, 0, 0.45);
  -webkit-font-smoothing: antialiased;
  animation: lc-ask-in 180ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.card[data-open="false"] { animation: lc-ask-out 150ms ease-in both; pointer-events: none; }
@keyframes lc-ask-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@keyframes lc-ask-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(-4px); } }
@media (prefers-reduced-motion: reduce) {
  .card { animation: none; }
  .card[data-open="false"] { animation: none; opacity: 0; }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .card { background: #141517; }
}
button, input { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
button:focus-visible, input:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.6); outline-offset: 2px; }

.head { display: flex; align-items: center; gap: 8px; min-height: 28px; margin-bottom: -2px; }
.label { font-weight: 650; font-size: 15px; }
.at { font-size: 12px; color: rgba(242, 242, 240, 0.56); font-variant-numeric: tabular-nums; }
.sp { flex: 1; }
.x {
  width: 30px; height: 30px; margin-right: -8px; border: 0; border-radius: 6px; background: transparent;
  color: rgba(242, 242, 240, 0.62); font-size: 19px; line-height: 1;
}
.x:hover { background: rgba(255, 255, 255, 0.08); color: #FFFFFF; }

.media { border-radius: 6px; overflow: hidden; background: #000; box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08); }
.thumb { display: block; width: 100%; height: auto; }
.meta { display: flex; gap: 2px; margin: -6px 0 -4px -8px; }
.link {
  height: 28px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent;
  font-size: 12px; font-weight: 500; color: rgba(242, 242, 240, 0.64); font-variant-numeric: tabular-nums;
}
.link:hover { background: rgba(255, 255, 255, 0.07); color: #FFFFFF; }

.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  min-height: 32px; padding: 0 11px; border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.03);
  font-size: 12.5px; font-weight: 500; color: rgba(242, 242, 240, 0.78);
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.chip:hover { border-color: rgba(255, 255, 255, 0.2); color: #FFFFFF; }
.chip[aria-pressed="true"] { background: rgba(255, 255, 255, 0.14); border-color: rgba(255, 255, 255, 0.28); color: #FFFFFF; }
.q {
  width: 100%; height: 38px; padding: 0 11px; border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(0, 0, 0, 0.3); color: #F2F2F0; font-size: 13px;
}
.q::placeholder { color: rgba(242, 242, 240, 0.44); }
.q:focus { outline: none; border-color: rgba(255, 255, 255, 0.3); }

.primary {
  width: 100%; height: 40px; border: 0; border-radius: 6px;
  background: #F2F2F0; color: #141517; font-size: 13.5px; font-weight: 600;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.primary:hover { background: #FFFFFF; }
.primary:disabled { opacity: 0.55; cursor: default; }
.row { display: flex; gap: 8px; }
.row .primary { flex: 1.4; }
.ghost {
  flex: 1; height: 36px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.12); background: transparent;
  font-size: 12.5px; font-weight: 500; color: rgba(242, 242, 240, 0.88);
}
.ghost:hover { background: rgba(255, 255, 255, 0.07); color: #FFFFFF; }
.foot { margin: -4px 0 0; font-size: 11.5px; color: rgba(242, 242, 240, 0.6); }
.msg { margin: 0; color: rgba(242, 242, 240, 0.88); }
.err {
  display: flex; gap: 9px; align-items: baseline; padding: 9px 11px; border-radius: 6px;
  background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12.5px; color: rgba(242, 242, 240, 0.88);
}
.err::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: #E3AE5B; transform: translateY(-1px); }

.cue { display: grid; gap: 10px; padding: 2px 0; }
.cue-title { font-size: 15px; font-weight: 600; letter-spacing: -0.005em; }
.keys { display: flex; align-items: center; gap: 6px; font-size: 12px; color: rgba(242, 242, 240, 0.56); }
.keys .then { margin: 0 4px; }
kbd {
  display: inline-flex; align-items: center; justify-content: center; min-width: 32px; height: 30px; padding: 0 9px;
  border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.16); border-bottom-width: 2px;
  background: rgba(255, 255, 255, 0.07); box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset;
  font: 600 12px/1 ${FONT}; color: #F2F2F0;
}
`;
