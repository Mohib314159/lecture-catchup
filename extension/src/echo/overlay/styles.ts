/** Overlay CSS, scoped by the Shadow DOM so Echo360's styles can't reach it (and ours can't leak). */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.panel {
  font: 12.5px/1.4 Inter, "Segoe UI", ui-sans-serif, system-ui, -apple-system, Roboto, sans-serif;
  color: #E6E8EE;
  background: rgba(12, 14, 20, 0.95);
  border: 1px solid #262A35;
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
  width: 316px;
  max-width: calc(100vw - 24px);
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}
.hdr {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 8px 7px 10px;
  cursor: grab; user-select: none;
  border-bottom: 1px solid #1C2029;
}
.hdr:active { cursor: grabbing; }
.dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; font-size: 12.5px; }
.mini-eta { display: none; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  color: #46B864; font-weight: 700; font-variant-numeric: tabular-nums; }
.icon {
  flex: none; width: 24px; height: 22px; border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: #A4AAB6; cursor: pointer; font: 600 13px/1 inherit; padding: 0;
}
.icon:hover { background: #1B1F28; color: #E6E8EE; }
.body { padding: 8px 10px 10px; display: grid; gap: 7px; }
.line { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.lbl { flex: none; width: 42px; color: #7E8495; font-size: 10.5px; letter-spacing: 0.04em; text-transform: uppercase; }
.eta { color: #46B864; font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; }
.study { color: #C5BEFB; font-variant-numeric: tabular-nums; }
.muted { color: #7E8495; }
.meta { color: #A4AAB6; font-size: 11.5px; font-variant-numeric: tabular-nums; }
.row { display: flex; flex-wrap: wrap; gap: 6px; }
.split { display: inline-flex; }
.split > .b:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
.split > .b:last-child { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: none; padding: 0 7px; }
.b {
  height: 26px; padding: 0 9px; border-radius: 6px;
  border: 1px solid #2E333D; background: #171A21; color: #E6E8EE;
  font: 500 12px/1 Inter, "Segoe UI", system-ui, sans-serif; cursor: pointer; white-space: nowrap;
}
.b:hover { background: #1F232D; border-color: #3B4150; }
.b:focus-visible, .icon:focus-visible, .chip:focus-visible, textarea:focus-visible, input:focus-visible { outline: 2px solid #8B7CF6; outline-offset: 1px; }
.b.primary { background: #7B6CF0; border-color: #7B6CF0; color: #fff; }
.b.primary:hover { background: #8B7CF6; }
.b.done { color: #7FD69A; border-color: #2E5A3E; background: #142019; }
.b.ghost { background: transparent; border-color: transparent; color: #A4AAB6; }
.b.ghost:hover { color: #E6E8EE; background: #1B1F28; }
.b[hidden], [hidden] { display: none !important; }
.nav { border-top: 1px solid #1C2029; padding-top: 7px; }
.form { display: grid; gap: 6px; padding: 8px; border-radius: 8px; background: #11141B; border: 1px solid #262A35; }
.form .ft { color: #A4AAB6; font-size: 11.5px; }
textarea, input[type="text"] {
  width: 100%; resize: vertical; min-height: 54px; padding: 6px 8px; border-radius: 6px;
  border: 1px solid #2E333D; background: #0D0F15; color: #E6E8EE; font: 12.5px/1.4 Inter, "Segoe UI", system-ui, sans-serif;
}
input[type="text"] { min-height: 0; height: 28px; }
.chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip {
  height: 24px; padding: 0 8px; border-radius: 999px; border: 1px solid #2E333D; background: #171A21;
  color: #C9CDD6; font: 500 11.5px/1 Inter, "Segoe UI", system-ui, sans-serif; cursor: pointer;
}
.chip[aria-pressed="true"] { border-color: #8B7CF6; color: #fff; background: #2A2547; }
.banner {
  margin: 0 10px 10px; padding: 8px 9px; border-radius: 8px;
  background: #141826; border: 1px solid #2C3248; display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
}
.banner.can-close { position: relative; padding-right: 34px; }
.banner.can-close > .icon { position: absolute; top: 7px; right: 5px; }
.banner .bt { flex: 1 1 100px; min-width: 0; }
.banner.good { background: #122019; border-color: #275238; }
.card { padding: 10px; display: grid; gap: 8px; }
.card h3 { margin: 0; font-size: 14px; font-weight: 600; }
.card .stat { color: #C9CDD6; font-variant-numeric: tabular-nums; }
.card .ahead { color: #7FD69A; }
.card .behind { color: #F0B36B; }
.card .count { color: #A4AAB6; font-size: 11.5px; display: flex; align-items: center; gap: 8px; }
.keys { color: #7E8495; font-size: 11px; display: grid; gap: 2px; padding: 6px 8px; border-radius: 6px; background: #11141B; }
kbd { font: 10.5px ui-monospace, SFMono-Regular, Consolas, monospace; color: #C9CDD6; border: 1px solid #333846; border-radius: 3px; padding: 0 3px; }
.min .body, .min .card, .min .title { display: none; }
.min .mini-eta { display: block; }
.min .panel { width: auto; min-width: 220px; }
.icon.ask { width: auto; padding: 0 8px; font-size: 12px; color: #E6E8EE; border-color: #2E333D; }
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
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  color: #F4F4F5;
  background: rgba(16, 17, 21, 0.82);
  -webkit-backdrop-filter: blur(22px) saturate(140%);
  backdrop-filter: blur(22px) saturate(140%);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 14px;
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
  .card { background: rgba(16, 17, 21, 0.97); }
}
button, input { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
button:focus-visible, input:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.6); outline-offset: 2px; }

.head { display: flex; align-items: center; gap: 8px; min-height: 28px; margin-bottom: -2px; }
.label { font-variant-caps: all-small-caps; letter-spacing: 0.07em; font-weight: 600; font-size: 13.5px; color: rgba(244, 244, 245, 0.74); }
.at { font-size: 12px; color: rgba(244, 244, 245, 0.56); font-variant-numeric: tabular-nums; }
.sp { flex: 1; }
.x {
  width: 30px; height: 30px; margin-right: -8px; border: 0; border-radius: 8px; background: transparent;
  color: rgba(244, 244, 245, 0.62); font-size: 19px; line-height: 1;
}
.x:hover { background: rgba(255, 255, 255, 0.08); color: #FFFFFF; }

.media { border-radius: 9px; overflow: hidden; background: #000; box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08); }
.thumb { display: block; width: 100%; height: auto; }
.meta { display: flex; gap: 2px; margin: -6px 0 -4px -8px; }
.link {
  height: 28px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent;
  font-size: 12px; font-weight: 500; color: rgba(244, 244, 245, 0.64); font-variant-numeric: tabular-nums;
}
.link:hover { background: rgba(255, 255, 255, 0.07); color: #FFFFFF; }

.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  min-height: 32px; padding: 0 11px; border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.03);
  font-size: 12.5px; font-weight: 500; color: rgba(244, 244, 245, 0.78);
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.chip:hover { border-color: rgba(255, 255, 255, 0.2); color: #FFFFFF; }
.chip[aria-pressed="true"] { background: rgba(255, 255, 255, 0.14); border-color: rgba(255, 255, 255, 0.28); color: #FFFFFF; }
.q {
  width: 100%; height: 38px; padding: 0 11px; border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(0, 0, 0, 0.3); color: #F4F4F5; font-size: 13px;
}
.q::placeholder { color: rgba(244, 244, 245, 0.44); }
.q:focus { outline: none; border-color: rgba(255, 255, 255, 0.3); }

.primary {
  width: 100%; height: 40px; border: 0; border-radius: 10px;
  background: #F4F4F5; color: #0B0B0D; font-size: 13.5px; font-weight: 600;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.primary:hover { background: #FFFFFF; }
.primary:disabled { opacity: 0.55; cursor: default; }
.row { display: flex; gap: 8px; }
.row .primary { flex: 1.4; }
.ghost {
  flex: 1; height: 36px; border-radius: 9px; border: 1px solid rgba(255, 255, 255, 0.12); background: transparent;
  font-size: 12.5px; font-weight: 500; color: rgba(244, 244, 245, 0.88);
}
.ghost:hover { background: rgba(255, 255, 255, 0.07); color: #FFFFFF; }
.foot { margin: -4px 0 0; font-size: 11.5px; color: rgba(244, 244, 245, 0.6); }
.msg { margin: 0; color: rgba(244, 244, 245, 0.88); }
.err {
  display: flex; gap: 9px; align-items: baseline; padding: 9px 11px; border-radius: 9px;
  background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12.5px; color: rgba(244, 244, 245, 0.88);
}
.err::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: #E3AE5B; transform: translateY(-1px); }

.cue { display: grid; gap: 10px; padding: 2px 0; }
.cue-title { font-size: 15px; font-weight: 600; letter-spacing: -0.005em; }
.keys { display: flex; align-items: center; gap: 6px; font-size: 12px; color: rgba(244, 244, 245, 0.56); }
.keys .then { margin: 0 4px; }
kbd {
  display: inline-flex; align-items: center; justify-content: center; min-width: 32px; height: 30px; padding: 0 9px;
  border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.16); border-bottom-width: 2px;
  background: rgba(255, 255, 255, 0.07); box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset;
  font: 600 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #F4F4F5;
}
`;
