/**
 * Overlay CSS, scoped by the Shadow DOM so Echo360's styles can't reach it (and ours can't leak).
 * Drawn to match the app's band look: near-black, off-white, square module mark, one light number.
 * No colour of its own: the module's colour is the only one, so nothing fights the lecture.
 */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.panel {
  --ink: #F2F2F0; --ink2: #A8AAAE; --raise: #212327; --edge: #2E3035; --warn: #EDBB66;
  font: 500 12.5px/1.4 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
  color: var(--ink); background: #141517;
  border-radius: 10px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08), 0 12px 32px rgba(0, 0, 0, 0.45);
  width: 304px; max-width: calc(100vw - 24px);
  overflow: hidden; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
}
button, input, textarea { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; border: 0; background: none; padding: 0; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }

.hdr { display: flex; align-items: center; gap: 4px; height: 38px; padding: 0 6px 0 14px; cursor: grab; user-select: none; }
.hdr:active { cursor: grabbing; }
.dot { width: 10px; height: 10px; flex: none; margin-right: 6px; }
.title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; font-size: 13px; }
.mini-eta { display: none; flex: 1; white-space: nowrap; font-size: 13px; color: var(--ink2); }
.mini-eta b { font-weight: 650; color: var(--ink); }
.icon { flex: none; width: 26px; height: 26px; border-radius: 6px; color: var(--ink2); font-size: 14px; line-height: 1; }
.icon:hover { background: var(--raise); color: var(--ink); }
.icon.ask { width: auto; padding: 0 8px; font-size: 12.5px; font-weight: 600; color: var(--ink); }

.body { padding: 0 14px 6px; }
.eta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.big { white-space: nowrap; }
.num { font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; font-size: 42px; line-height: 46px; font-weight: 300; letter-spacing: -0.03em; }
.unit { margin-left: 6px; font-size: 15px; font-weight: 600; }
.big.words .num { font-size: 21px; line-height: 34px; font-weight: 650; letter-spacing: -0.01em; }
.rest { color: var(--ink2); text-align: right; }
.study { margin-top: 2px; color: var(--ink2); }
.track { height: 4px; margin-top: 10px; background: #393C42; }
.track i { display: block; height: 100%; background: var(--ink); }
.meta { margin-top: 6px; font-size: 12px; color: var(--ink2); }

.b { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 12px; border-radius: 6px; background: var(--raise); font-size: 12.5px; font-weight: 600; line-height: 1; white-space: nowrap; }
.b:hover { background: #2B2E33; }
.b.primary { background: var(--ink); color: #141517; }
.b.primary:hover { background: #fff; }
.b.ghost { background: none; color: var(--ink2); padding: 0 8px; }
.b.ghost:hover { color: var(--ink); }
.b.done { justify-content: space-between; }
.b.done u { font-weight: 500; color: var(--ink2); text-underline-offset: 3px; }
.b.done:hover u { color: var(--ink); }
.body > .b { width: 100%; height: 36px; margin-top: 10px; font-size: 13px; }
.row { display: flex; flex-wrap: wrap; gap: 6px; }
.tools { display: grid; grid-template-columns: 1.35fr 0.8fr 1fr; gap: 6px; margin-top: 6px; }
.tools > * { padding: 0; }
.split { display: grid; grid-template-columns: 1fr 26px; gap: 1px; }
.split > .b { padding: 0; }
.split > .b:first-child { border-radius: 6px 0 0 6px; padding-left: 4px; }
.split > .b:last-child { border-radius: 0 6px 6px 0; }
.split > .b:last-child::after { content: ""; width: 6px; height: 6px; border: solid var(--ink2); border-width: 0 1.5px 1.5px 0; transform: translateY(-2px) rotate(45deg); }
.nav { display: flex; align-items: center; gap: 14px; margin-top: 8px; border-top: 1px solid var(--edge); }
.nav .sp { flex: 1; }
.nav .b { height: 36px; padding: 0; background: none; font-size: 12px; color: var(--ink2); }
.nav .b:hover { color: var(--ink); }

.form { display: grid; gap: 8px; margin-top: 8px; padding: 10px; border-radius: 6px; background: var(--raise); }
.form .b:not(.primary) { background: none; }
.form .ft { font-weight: 600; }
textarea, input[type="text"] { width: 100%; resize: vertical; min-height: 56px; padding: 7px 9px; border-radius: 6px; border: 1px solid #44474E; background: #141517; }
textarea::placeholder, input::placeholder { color: #8E9197; }
input[type="text"] { min-height: 0; height: 32px; }
textarea:focus, input[type="text"]:focus { outline: none; border-color: var(--ink); }
.chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { height: 26px; padding: 0 9px; border-radius: 6px; background: #141517; font-size: 12px; }
.chip:hover { background: #2B2E33; }
.chip[aria-pressed="true"] { background: var(--ink); color: #141517; font-weight: 600; }

.banner { margin: 0 8px 8px; padding: 10px 12px; border-radius: 6px; background: var(--raise); display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.banner .b:not(.primary) { background: #34373D; }
.banner.can-close { position: relative; padding-right: 34px; }
.banner.can-close > .icon { position: absolute; top: 6px; right: 5px; }
.banner .bt { flex: 1 1 100px; min-width: 0; }

.card { padding: 4px 14px 14px; display: grid; gap: 8px; }
.card h3 { margin: 0; font-size: 21px; line-height: 27px; font-weight: 700; letter-spacing: -0.015em; }
.card .stat { color: var(--ink2); }
.card .ahead { font-weight: 600; }
.card .behind { font-weight: 600; color: var(--warn); }
.card .count { color: var(--ink2); display: flex; align-items: center; gap: 8px; }

.keys { display: grid; gap: 5px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--edge); font-size: 12px; color: var(--ink2); }
.keys .fold { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; color: var(--ink); cursor: pointer; }
.keys .fold input { width: 15px; height: 15px; accent-color: var(--ink); }
.keys .k { display: flex; gap: 10px; }
kbd { display: inline-block; min-width: 24px; padding: 1px 5px; margin-right: 3px; border-radius: 4px; background: var(--raise); color: var(--ink); font: inherit; font-weight: 600; text-align: center; }

/* The strip: minimised by hand, or folded while the video plays. */
.min .body, .min .card, .min .title { display: none; }
.min .mini-eta { display: block; }
.min .panel { width: auto; }
.min .panel:has(.banner:not([hidden])) { width: 304px; }
.min .hdr { height: 34px; }
.min .mini-eta { margin-right: 8px; }
.folded .icon { display: none; }
.folded .panel { background: rgba(20, 21, 23, 0.92); }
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
  font: 13px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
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
  font: 600 12px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #F2F2F0;
}
`;
