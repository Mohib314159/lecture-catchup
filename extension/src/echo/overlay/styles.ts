import { FONT, PROOF_FONT } from '../../lib/font';

/**
 * The dot on a lecture and the one line it opens, scoped by the Shadow DOM so Echo360's styles can't reach it
 * (and ours can't leak). 60px and 56px high: they fit on the wall above the boards and in the black beside them.
 */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.wrap {
  --bg: #120C1C; --ink: #F6F3FF; --ink2: #C9BFEF; --raise: #34264A; --band: #BB91FF;
  position: relative; display: flex; align-items: flex-start; gap: 8px;
  font: 500 15px/20px ${FONT}; color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
.wrap[data-side="right"] { flex-direction: row-reverse; }
button, textarea { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; border: 0; background: none; padding: 0; }
:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }

/* ---- the dot ---- */
.rest { flex: none; width: 60px; height: 60px; border-radius: 50%; touch-action: none; user-select: none; transition: opacity 0.25s; }
.rest svg { display: block; width: 100%; height: 100%; overflow: visible; }
.faint:not(.open) .rest { opacity: 0.6; }
.blink { transform: scaleY(0); transform-box: fill-box; transform-origin: 50% 0; }
.open .blink { animation: blink 0.24s 0.05s; }
.hop .rest svg { animation: hop 0.5s ease-out 2; }
@keyframes blink { 50% { transform: scaleY(1); } }
@keyframes hop { 0%, 100% { transform: none; } 40% { transform: translateY(-7px); } }

/* ---- the line ---- */
.line { position: relative; width: max-content; min-height: 56px; margin-top: 2px; padding: 6px 8px 6px 20px; border-radius: 28px; background: var(--bg); box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.09); }
.wrap[data-side="right"] .line { animation: from-right 0.16s ease-out; }
.wrap[data-side="left"] .line { animation: from-left 0.16s ease-out; }
@keyframes from-right { from { transform: translateX(14px); opacity: 0; } }
@keyframes from-left { from { transform: translateX(-14px); opacity: 0; } }
.view { display: flex; align-items: center; gap: 2px; min-height: 44px; }
.say { flex: none; margin-right: 10px; white-space: nowrap; }
.say:empty { display: none; }
.b { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 44px; padding: 0 13px; border-radius: 22px; font-weight: 600; white-space: nowrap; }
.b:hover { background: var(--raise); }
.b.primary { margin: 0 4px; padding: 0 18px; background: var(--band); color: var(--bg); font-weight: 700; }
.b.primary:hover { background: #CBABFF; }
.b.quiet { font-weight: 500; color: var(--ink2); }
.b.chip { padding: 0 11px; font-weight: 500; }
.b.chip[aria-pressed="true"] { background: var(--band); color: var(--bg); font-weight: 700; }
[data-countdown] { font-variant-numeric: tabular-nums; }
.b.x { width: 40px; padding: 0; color: var(--ink2); }
.b svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
textarea { flex: 1 1 250px; width: 250px; margin-right: 4px; min-width: 110px; min-height: 40px; max-height: 104px; field-sizing: content; resize: none; padding: 10px 16px; border: 0; border-radius: 20px; background: var(--ink); color: var(--bg); scrollbar-width: none; }
textarea::placeholder { color: #6B6383; }
[data-dark] textarea::placeholder { color: #A3978F; }
textarea:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px var(--band); }

/* Next lecture for the last minutes, right next to the dot on whichever side it is. */
[data-look="dot"] .line:has(> .out:not([hidden])) { padding-left: 8px; }
.wrap[data-side="left"] .out .b.x { order: 1; }
.wrap[data-side="left"] .menu [data-act="next-lecture"] { order: -1; }

/* ---- the tear-off pad: coloured cells ---- */
[data-look="pad"] { --bg: #F5F3EE; --ink: #1C1A17; --ink2: #1C1A17; --raise: #E3DFD6; --on: #fff; --field: #fff; --ring: #000; --p1: #FF7F6B; --p2: #FFB52E; --p3: #BB91FF; --p4: #F59AC4; }
[data-look="pad"][data-dark] { --bg: #2A201E; --ink: #EFE6DB; --ink2: #EFE6DB; --raise: #43342F; --on: #1D1513; --field: #1D1513; --ring: #EFE6DB; --p1: #81282F; --p2: #8D5B1C; --p3: #673477; --p4: #944F63; }
[data-look="pad"] .rest { width: 50px; height: 58px; margin: 0 5px; border-radius: 3px; }
[data-look="pad"] .line { margin: 0; padding: 0; border-radius: 0; background: none; box-shadow: none; }
[data-look="pad"] .view { gap: 3px; }
[data-look="pad"] .say, [data-look="pad"] .b { height: 56px; margin: 0; padding: 0 17px; border-radius: 0; background: var(--bg); line-height: 56px; font-weight: 600; }
[data-look="pad"] .b { font-weight: 700; }
[data-look="pad"] .b:hover { background: var(--raise); }
[data-look="pad"] .b.x { width: 48px; padding: 0; }
[data-look="pad"] .b.quiet { font-weight: 600; }
[data-look="pad"] .b.primary, [data-look="pad"] .b[aria-pressed="true"] { background: var(--ink); color: var(--on); }
[data-look="pad"] .menu .has-icon svg { display: none; }
[data-look="pad"] [data-act="confusion"] { background: var(--p1); }
[data-look="pad"] [data-act="note"] { background: var(--p2); }
[data-look="pad"] [data-act="bookmark"] { background: var(--p3); }
[data-look="pad"] [data-act="ask"] { background: var(--p4); }
[data-look="pad"] .menu .has-icon:hover { filter: brightness(1.08); }
[data-look="pad"] textarea { min-height: 56px; padding: 18px 16px; border-radius: 0; background: var(--field); color: var(--ink); }
[data-look="pad"] textarea:focus-visible { box-shadow: inset 0 0 0 2px var(--ink); }

/* ---- LaTeX: paper, with the boxes hyperref draws around links ---- */
[data-look="proof"] { --bg: #fff; --ink: #000; --ink2: #000; --raise: #F1F1EF; --on: #fff; --ring: #000; --edge: #000; --box: #D40000; --box2: #0077C8; font: 400 18px/24px ${PROOF_FONT}; }
[data-look="proof"][data-dark] { --bg: #0D0D0D; --ink: #E5E1D8; --ink2: #E5E1D8; --raise: #2A2A2A; --on: #0D0D0D; --ring: #E5E1D8; --edge: #73716F; --box: #A84A46; --box2: #73716F; }
[data-look="proof"] .rest { width: 46px; height: 46px; margin: 7px 7px 0; border-radius: 0; }
[data-look="proof"] .line { padding: 5px 12px 5px 18px; border-radius: 0; box-shadow: inset 0 0 0 1px var(--edge); }
[data-look="proof"] .view { gap: 9px; }
[data-look="proof"] .say { margin-right: 6px; font-style: italic; }
[data-look="proof"] .b { height: 36px; margin: 0; padding: 0 10px; border: 1.5px solid var(--box); border-radius: 0; font-weight: 400; }
[data-look="proof"] .b[data-act="ask"], [data-look="proof"] .b[data-act="more"], [data-look="proof"] .b[data-act="keys"] { border-color: var(--box2); }
[data-look="proof"] .b.primary, [data-look="proof"] .b[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--on); }
[data-look="proof"] .b.quiet, [data-look="proof"] .b.x { border: 0; font-style: italic; }
[data-look="proof"] .b.x { width: 32px; }
[data-look="proof"] .menu .has-icon svg { display: none; }
[data-look="proof"] textarea { min-height: 36px; padding: 5px 10px; border-radius: 0; background: var(--bg); color: var(--ink); box-shadow: inset 0 0 0 1px var(--edge); }
[data-look="proof"] textarea:focus-visible { box-shadow: inset 0 0 0 2px var(--ink); }
[data-look="proof"] kbd { font-weight: 400; }
[data-look="pad"] :focus-visible, [data-look="proof"] :focus-visible { outline-color: var(--ring); outline-offset: -4px; }
[data-look="pad"] .rest:focus-visible, [data-look="proof"] .rest:focus-visible { outline-color: #fff; outline-offset: 2px; }
[data-look="pad"] .keys, [data-look="proof"] .keys { border-radius: 0; }

/* ---- a narrow player ---- */
.tight .has-icon { padding: 0 12px; }
.tight .has-icon span { display: none; }
[data-look] .tight .has-icon svg { display: block; }
.tight .b:not(.primary) { padding-inline: 10px; }
.tighter .view { flex-wrap: wrap; }
.tighter .say { white-space: normal; flex: 0 1 auto; }

/* ---- the shortcuts ---- */
.keys { position: absolute; top: 66px; display: grid; gap: 6px; padding: 16px 20px; border-radius: 20px; background: var(--bg); box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.09); color: var(--ink2); }
.wrap[data-side="right"] .keys { right: 68px; }
.wrap[data-side="left"] .keys { left: 68px; }
.low .keys { top: auto; bottom: 66px; }
.keys .k { display: flex; gap: 12px; }
.keys .kf { margin-top: 4px; }
kbd { display: inline-block; min-width: 30px; padding: 1px 7px; margin-right: 3px; border-radius: 5px; background: var(--raise); color: var(--ink); font: inherit; font-weight: 700; text-align: center; }
.live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (prefers-reduced-motion: reduce) { *, .line { animation: none !important; transition: none !important; } }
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
