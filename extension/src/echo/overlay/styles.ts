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
.banner .bt { flex: 1 1 140px; min-width: 0; }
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
`;
