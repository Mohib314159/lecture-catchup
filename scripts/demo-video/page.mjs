// The page that draws one frame of the film: the product card, the cursor, the caption, the opening
// illustration and the end card. window.draw(state) is called once per frame.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const font = (root, name, file) => pathToFileURL(join(root, 'web', 'node_modules', '@fontsource-variable', name, 'files', file)).href;

const CURSOR = `<svg width="100%" height="100%" viewBox="0 0 24 24"><path d="M4 2 L4 19.5 L8.6 15.4 L11.6 22 L14.9 20.5 L11.9 14.1 L18.2 13.8 Z" fill="#fff" stroke="#0b0d14" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

/** Plain invented university pages. No real names, logos or screenshots. */
function illustration(cut) {
  const tabs = ['Week 1 slides', 'Week 2 slides', 'Lecture 7', 'Sheet 2.pdf', 'Module page', 'Timetable', 'Week 3 slides', 'Lecture 12', 'Sheet 3.pdf', 'Solutions?', 'Notes ch. 4', 'Recording', 'Sheet 3 (1).pdf', 'Week 5', 'Lecture 19', 'Forum'];
  const kinds = ['Lecture recording', 'Slides (PDF)', 'Problem sheet (PDF)', 'Reading', 'Lecture recording', 'Solutions (PDF)'];
  const rows = Array.from({ length: 60 }, (_, i) => `<div class="row"><span class="ic"></span><span>Week ${1 + Math.floor(i / 6)}: ${kinds[i % 6]} ${i + 1}</span><em>${i % 6 === 0 || i % 6 === 4 ? '50 min' : 'Download'}</em></div>`).join('');
  const files = ['sheet3.pdf', 'sheet3 (1).pdf', 'slides_week4.pdf', 'sheet3 (2).pdf', 'notes-final.pdf', 'notes-final (1).pdf'];
  return `<div id="ill">
    <div class="win">
      <div class="tabs">${tabs.map((t, i) => `<span class="tab" data-tab="${i}">${t}<i>×</i></span>`).join('')}</div>
      <div class="bar"><span></span></div>
      <div class="body"><h3>Module page</h3><div class="list"><div id="rows">${rows}</div></div></div>
    </div>
    <div id="downloads"><h4>Downloads</h4>${files.map((f, i) => `<div class="dl" data-dl="${i}"><span class="ic pdf">PDF</span>${f}</div>`).join('')}</div>
  </div>`;
}

export function drawPage(cut, L, root) {
  const v = cut === 'vertical';
  return `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Jakarta; src: url(${font(root, 'plus-jakarta-sans', 'plus-jakarta-sans-latin-wght-normal.woff2')}); font-weight: 200 800; }
@font-face { font-family: InterV; src: url(${font(root, 'inter', 'inter-latin-wght-normal.woff2')}); font-weight: 100 900; }
html, body { margin: 0; width: ${L.w}px; height: ${L.h}px; overflow: hidden; background: #07080d; color: #eceef5; font-family: InterV, sans-serif; -webkit-font-smoothing: antialiased; }
div, span { box-sizing: border-box; }
#card { position: absolute; overflow: hidden; border-radius: ${v ? 0 : 18}px; background: #0b0d14; box-shadow: 0 0 0 1px #262b39, 0 30px 80px rgba(0,0,0,.55); }
#img { position: absolute; max-width: none; }
#cursor { position: absolute; width: ${v ? 62 : 44}px; height: ${v ? 62 : 44}px; filter: drop-shadow(0 3px 6px rgba(0,0,0,.45)); }
#ring { position: absolute; border-radius: 50%; border: ${v ? 6 : 4}px solid #9488f5; background: rgba(148,136,245,.18); }
#caption { position: absolute; left: ${L.caption.x}px; top: ${L.caption.y}px; width: ${L.caption.w}px; height: ${L.caption.h}px; display: flex; align-items: center; justify-content: center; text-align: center; font: 700 ${L.caption.size}px/1.16 Jakarta, sans-serif; letter-spacing: -0.02em; text-wrap: balance; }
#tag { position: absolute; right: ${L.tag.right}px; ${v ? `top: ${L.tag.top}px` : `bottom: ${L.tag.bottom}px`}; font: 500 ${v ? 28 : 21}px/1 InterV; color: #aab1c2; background: #12151f; border: 1px solid #262b39; border-radius: 999px; padding: ${v ? '8px 18px' : '8px 14px'}; }
#end { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 ${v ? 70 : 120}px; background: #0b0d14; }
#end h1 { font: 800 ${v ? 108 : 104}px/1.08 Jakarta; letter-spacing: -0.035em; margin: 0 0 ${v ? 60 : 40}px; max-width: ${v ? 940 : 1600}px; text-wrap: balance; }
#end h2 { font: 600 ${v ? 50 : 42}px/1.35 Jakarta; color: #eceef5; margin: 0 0 ${v ? 90 : 60}px; max-width: ${v ? 880 : 1500}px; text-wrap: balance; }
#end .url { font: 600 ${v ? 40 : 34}px/1 InterV; color: #9488f5; margin-bottom: ${v ? 50 : 34}px; }
#end p { font: 400 ${v ? 36 : 25}px/1.5 InterV; color: #aab1c2; margin: 0; max-width: ${v ? 820 : 1400}px; text-wrap: balance; }
#ill { position: absolute; left: ${L.stage.x}px; top: ${L.stage.y}px; width: ${L.stage.w}px; height: ${L.stage.h}px; background: #c9cbd1; border-radius: ${v ? 0 : 18}px; overflow: hidden; color: #24262c; }
#ill .win { position: absolute; left: ${v ? 60 : 50}px; top: ${v ? 36 : 36}px; width: ${v ? 960 : 1270}px; height: ${v ? 1180 : 960}px; background: #fff; border-radius: 14px; box-shadow: 0 20px 60px rgba(0,0,0,.25); overflow: hidden; }
#ill .tabs { display: flex; gap: 3px; background: #dfe1e6; padding: 10px 10px 0; height: ${v ? 66 : 54}px; }
#ill .tab { flex: 1 1 0; min-width: 0; white-space: nowrap; overflow: hidden; background: #eceef2; border-radius: 9px 9px 0 0; padding: ${v ? '14px 8px' : '12px 10px'}; font: 500 ${v ? 24 : 16}px/1.2 InterV; }
#ill .tab i { font-style: normal; float: right; color: #888; }
#ill .bar { background: #f4f5f7; padding: 12px 18px; } #ill .bar span { display: block; height: 30px; border-radius: 16px; background: #e3e5ea; }
#ill h3 { font: 700 ${v ? 46 : 38}px/1 Jakarta; margin: 30px 36px 22px; color: #2b3550; }
#ill .list { height: ${v ? 940 : 740}px; overflow: hidden; margin: 0 36px; }
#ill .row { display: flex; align-items: center; gap: 18px; height: ${v ? 78 : 62}px; border-bottom: 1px solid #e3e5ea; font: 500 ${v ? 34 : 24}px/1 InterV; }
#ill .row em { margin-left: auto; font-style: normal; color: #3554a5; font-size: .85em; }
#ill .ic { width: 26px; height: 32px; border-radius: 4px; background: #aeb6c9; flex: none; }
#downloads { position: absolute; right: ${v ? 24 : 40}px; ${v ? 'bottom: 24px' : 'top: 90px'}; width: ${v ? 640 : 560}px; background: #fff; border-radius: 14px; box-shadow: 0 24px 70px rgba(0,0,0,.32); padding: 18px 22px 8px; }
#downloads h4 { margin: 0 0 8px; font: 700 ${v ? 34 : 28}px/1.3 Jakarta; }
.dl { display: flex; align-items: center; gap: 16px; height: ${v ? 76 : 66}px; border-top: 1px solid #e3e5ea; font: 500 ${v ? 34 : 25}px/1 InterV; }
.dl .ic.pdf { width: 46px; height: 42px; background: #b9433c; color: #fff; font: 700 14px/42px InterV; text-align: center; }
[hidden] { display: none !important; }
</style>
<div id="card" hidden><img id="img" alt=""></div>
<div hidden id="illwrap">${illustration(cut)}</div>
<div id="end" hidden>
  <h1>Less organising. More studying.</h1>
  <h2>Catch-up. Student beta for Warwick, for Edge and Chrome.</h2>
  <div class="url">github.com/Mohib314159/lecture-catchup</div>
  <p>Recorded with made-up data on simulated university pages. Independent student project.</p>
</div>
<div id="ring" hidden></div>
<div id="cursor" hidden>${CURSOR}</div>
<div id="caption"></div>
<div id="tag" hidden></div>
<script>
const el = (id) => document.getElementById(id);
const px = (n) => n + 'px';
window.draw = async (s) => {
  el('card').hidden = s.kind !== 'app';
  el('illwrap').hidden = s.kind !== 'ill';
  el('end').hidden = s.kind !== 'end';
  if (s.kind === 'app') {
    const img = el('img');
    if (img.getAttribute('src') !== s.file) { img.src = s.file; }
    await img.decode();
    Object.assign(el('card').style, { left: px(s.card.x), top: px(s.card.y), width: px(s.card.w), height: px(s.card.h) });
    Object.assign(img.style, { left: px(s.img.x), top: px(s.img.y), width: px(s.img.w), height: px(s.img.h) });
  }
  if (s.kind === 'ill') {
    el('rows').style.transform = 'translateY(' + -(s.t * s.t * 130 + s.t * 120) + 'px)';
    document.querySelectorAll('.tab').forEach((t, i) => { t.hidden = i >= 5 + Math.floor(s.t * 4.5); });
    document.querySelectorAll('.dl').forEach((d, i) => { d.hidden = i > Math.floor((s.t - 0.5) * 2.6); });
    el('downloads').hidden = s.t < 0.5;
  }
  const cur = el('cursor');
  cur.hidden = !s.cursor;
  if (s.cursor) Object.assign(cur.style, { left: px(s.cursor.x - cur.offsetWidth * 0.17), top: px(s.cursor.y - cur.offsetHeight * 0.09) });
  const ring = el('ring');
  ring.hidden = !s.ring;
  if (s.ring) {
    const d = ${v ? 50 : 34} + s.ring.k * ${v ? 100 : 70};
    Object.assign(ring.style, { width: px(d), height: px(d), left: px(s.ring.x - d / 2), top: px(s.ring.y - d / 2), opacity: 1 - s.ring.k });
  }
  el('caption').textContent = s.caption;
  el('caption').style.opacity = s.captionAlpha;
  el('tag').hidden = !s.tag;
  el('tag').textContent = s.tag;
};
</script>`;
}
