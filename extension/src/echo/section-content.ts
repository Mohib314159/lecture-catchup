// Relative core import (not @core) so vitest resolves it without an alias; esbuild bundles it either way.
import { STORAGE_KEYS, type AppState, type EchoSectionSnapshot, type EchoWatchRecord } from '../../../core/src/types';
import { contentFraction, coveragePct, coverageText, coverageThresholdOf } from '../../../core/src/coverage';
import { effectiveCompletion } from '../../../core/src/sync';
import { explicitlyUndone } from './completion-rules';
import { findRows, iconState, isFutureRow, isLoadedSection, parseSection, readViewed, rowScope, type IconTone } from './section-parser';
import { classifyColor, parseCssColor } from './icon-tone';
import { onRouteChange } from './route';
import { MSG_SECTION_SEEN } from './seen';
import { STORE_EDITION } from '../../../core/src/edition';
import { hideOffer, resetOffer, showOffer } from './add-button';

const DEBOUNCE_MS = 800;
/** An empty list is only believed once the page has stayed empty this long (the SPA renders lessons late). */
export const EMPTY_SETTLE_MS = 4000;
let emptySince: number | undefined;
let timer: number | undefined;
let watch: Record<string, EchoWatchRecord> = {};

const sig = (s: EchoSectionSnapshot) =>
  JSON.stringify([s.name, s.lessons.map((l) => [l.lessonId, l.title, l.future, l.startISO, l.endISO, l.viewed, l.viewedPercent, l.noMedia]), s.markers ?? null]);

/** The background refresh closes this tab once a parse is reported, so report only once two parses agree. */
const STABLE_MS = 1200;
const MAX_UNSTABLE = 6;
let lastSig: string | undefined;
let unstable = 0;
let lastWriteAt = 0;
let writtenSig: string | undefined;

const shown = (cs: CSSStyleDeclaration) => cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || '1') > 0.1;

/**
 * Backup to the `highlight` class: the colour the icon is painted in. Evidence comes only from what
 * draws a shape (SVG fill/stroke, a background colour behind an icon mask, an icon-font glyph), never
 * from inherited text colour, hidden parts or tooltips, so an icon drawn another way gives no answer.
 */
function paintedTone(icon: Element): IconTone | undefined {
  let viewed = false;
  const nodes = [icon, ...Array.from(icon.querySelectorAll('*'))].slice(0, 40);
  for (const n of nodes) {
    const cs = getComputedStyle(n);
    if (!shown(cs)) continue;
    const colours = n instanceof SVGElement ? [cs.fill, cs.stroke] : [cs.backgroundColor];
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(n, pseudo);
      const glyph = ps.content && ps.content !== 'none' && ps.content !== 'normal' && !/attr\(/i.test(ps.content) && ps.content.replace(/["']/g, '').trim();
      if (glyph && shown(ps)) colours.push(ps.color, ps.backgroundColor);
    }
    for (const c of colours) {
      const t = classifyColor(parseCssColor(c));
      if (t === 'unviewed') return 'unviewed';
      if (t === 'viewed') viewed = true;
    }
  }
  return viewed ? 'viewed' : undefined;
}

async function scrape(): Promise<void> {
  const rows = findRows(document);
  decorate(rows);
  const snap = parseSection(document, location.href, new Date(), paintedTone);
  if (!snap) return;
  if (!snap.lessons.length) {
    // A correctly loaded course with no lectures yet still counts as checked (empty list + fresh
    // timestamp). Error pages, sign-in redirects and not-yet-rendered pages write nothing.
    if (!isLoadedSection(document)) { emptySince = undefined; return; }
    emptySince ??= Date.now();
    if (Date.now() - emptySince < EMPTY_SETTLE_MS) { schedule(); return; }
  } else emptySince = undefined;
  // Echo360 may restyle the icons a moment after drawing the list, and the background refresh closes
  // this tab as soon as anything is written: write (and report) only once two parses agree.
  const cur = sig(snap);
  if (snap.lessons.length && cur !== lastSig && unstable < MAX_UNSTABLE) {
    lastSig = cur;
    unstable++;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void scrape(), STABLE_MS);
    return;
  }
  lastSig = cur;
  unstable = 0;
  if (cur === writtenSig && Date.now() - lastWriteAt < 30_000) {
    // Nothing changed since the last write (a hover restyling a row, say): just confirm the section.
    void chrome.runtime.sendMessage({ type: MSG_SECTION_SEEN, sectionId: snap.sectionId }).catch(() => undefined);
    return;
  }
  if (!STORE_EDITION) return void (await keep(snap, rows, cur));
  // Store copy: this page is only kept when its button is pressed, and then only if it says something new.
  const known = await storedSection(snap.sectionId);
  if (known && says(known) === says(snap)) return hideOffer();
  if (offered === cur && document.getElementById('lc-add')) return;
  offered = cur;
  // As Catch-up counts them: one that hasn't happened yet isn't added until it has.
  showOffer({ lectures: snap.lessons.filter((l) => !l.future).length, known: !!known, add: () => keep(snap, rows, cur) });
}

/** What a list says, however the browser ordered its fields when it stored it. */
const says = (s: EchoSectionSnapshot) => sig({ ...s, markers: s.markers && (Object.fromEntries(Object.entries(s.markers).sort(([a], [b]) => (a < b ? -1 : 1))) as typeof s.markers) });

/** Store copy: what the button showing now is about. */
let offered: string | undefined;

async function storedSection(id: string): Promise<EchoSectionSnapshot | undefined> {
  try {
    return ((await chrome.storage.local.get(STORAGE_KEYS.echoSections))[STORAGE_KEYS.echoSections] as Record<string, EchoSectionSnapshot> | undefined)?.[id];
  } catch {
    return undefined;
  }
}

/** Hand the list to the app. False when it could not be saved. */
async function keep(snap: EchoSectionSnapshot, rows: Element[], cur: string): Promise<boolean> {
  try {
    const store = await chrome.storage.local.get([STORAGE_KEYS.echoSections, STORAGE_KEYS.diagnostics]);
    const sections: Record<string, EchoSectionSnapshot> = store[STORAGE_KEYS.echoSections] ?? {};
    const prev = sections[snap.sectionId];
    const diagnostics = store[STORAGE_KEYS.diagnostics] ?? {};
    diagnostics.section = {
      url: location.href,
      scrapedAt: snap.scrapedAt,
      rowCount: rows.length,
      sampleRowsHtml: rows.slice(0, 3).map((r) => r.outerHTML.slice(0, 3000)),
      // One media icon of each reading, so a wrong reading can be diagnosed from the local report.
      icons: iconSamples(rows),
    };
    const patch: Record<string, unknown> = { [STORAGE_KEYS.diagnostics]: diagnostics };
    if (!prev || sig(prev) !== sig(snap) || !snap.lessons.length) {
      patch[STORAGE_KEYS.echoSections] = { ...sections, [snap.sectionId]: snap };
    }
    await chrome.storage.local.set(patch);
    lastWriteAt = Date.now();
    writtenSig = cur;
    // Tell the worker which section this tab showed (it knows which course link it opened here).
    void chrome.runtime.sendMessage({ type: MSG_SECTION_SEEN, sectionId: snap.sectionId }).catch(() => undefined);
    return true;
  } catch {
    return false; // extension context invalidated etc.
  }
}

function iconSamples(rows: Element[]): Array<{ state: string; html: string }> {
  const out: Array<{ state: string; html: string }> = [];
  const seen = new Set<string>();
  for (const row of rows.slice(0, 80)) {
    const icon = row.querySelector('.courseMediaIndicator');
    if (!icon) continue;
    const state = iconState(icon, paintedTone) ?? 'unknown';
    if (seen.has(state)) continue;
    seen.add(state);
    out.push({ state, html: icon.outerHTML.slice(0, 1500) });
  }
  return out;
}

/** The app's state, read only, for the intro/outro settings. */
let app: Pick<AppState, 'lectures' | 'prefs'> | undefined;

type PillState = 'done' | 'part' | 'new';
interface Pill {
  state: PillState;
  text: string;
}

function pillFor(lessonId: string, rec: EchoWatchRecord | undefined): Pill | null {
  const lec = app?.lectures?.find((l) => l.echoLessonId === lessonId);
  // Completion (your ticks and the player's events) and coverage are shown separately.
  // Coverage leaves the configured intro and outro out, like the player and the dashboard.
  const fraction = rec ? (contentFraction(rec, app?.prefs?.tracking, lec?.moduleId) ?? 0) : 0;
  const { done } = effectiveCompletion(lec, rec);
  if (done) {
    const pct = coveragePct(fraction);
    return { state: 'done', text: pct > 0 && pct < 90 ? `Done ✓ · ${pct}% watched` : 'Done ✓' };
  }
  // Unticked: the same words as the app, never a bare 100%.
  const unticked = explicitlyUndone(done, lec, rec) ? 'unticked' : '';
  const text = rec ? coverageText({ done, completionChangedAt: unticked }, fraction, coverageThresholdOf(app?.prefs?.tracking))?.text : undefined;
  if (text) return { state: 'part', text };
  // Only for lectures Catch-up knows about, with nothing anywhere saying any of it has been seen.
  if (!lec || lec.watchedFraction > 0 || (rec?.coveredSec ?? 0) > 0) return null;
  return { state: 'new', text: 'Not started' };
}

/** Dark on purple when done, white on near-black part way, outlined when not started: told apart without reading. */
const PILL_COLOURS: Record<PillState, string> = {
  done: 'background:#BB91FF;color:#120C1C;border-color:#BB91FF;',
  part: 'background:#120C1C;color:#FFFFFF;border-color:#BB91FF;',
  new: 'background:#FFFFFF;color:#120C1C;border-color:#120C1C;',
};

function pillCss(state: PillState): string {
  const look = app?.prefs?.appearance?.look;
  const radius = look === 'proof' ? 0 : look === 'pad' ? 3 : 999;
  return (
    'display:inline-block;margin-left:10px;padding:1px 10px;font-size:13px;font-weight:700;line-height:18px;white-space:nowrap;' +
    `border:2px solid;border-radius:${radius}px;pointer-events:none;vertical-align:middle;${PILL_COLOURS[state]}`
  );
}

/** Echo360 already counts this class as opened, or it has no recording: "Not started" would be wrong. */
function seenOrEmpty(row: Element, rows: Element[]): boolean {
  const icon = (r: Element) => rowScope(r).querySelector('.courseMediaIndicator');
  if (!icon(row) && rows.some(icon)) return true;
  return readViewed(row, paintedTone).viewed === true;
}

function decorate(rows: Element[]): void {
  for (const row of rows) {
    try {
      if (isFutureRow(row)) continue;
      const id = row.getAttribute('data-test-lessonid');
      if (!id) continue;
      let shownAs = pillFor(id, watch[id]);
      if (shownAs?.state === 'new' && seenOrEmpty(row, rows)) shownAs = null;
      let pill = row.querySelector<HTMLElement>(':scope > .lc-pill, .lc-pill');
      if (!shownAs) { pill?.remove(); continue; }
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'lc-pill';
        row.appendChild(pill);
      }
      const key = `${shownAs.state} ${app?.prefs?.appearance?.look ?? ''}`;
      if (pill.dataset.lc !== key) {
        pill.dataset.lc = key;
        pill.style.cssText = pillCss(shownAs.state);
      }
      if (pill.textContent !== shownAs.text) pill.textContent = shownAs.text;
    } catch { /* ignore */ }
  }
}

/** Read at most this long after the first change, even if the page keeps restyling (no starvation). */
const MAX_WAIT_MS = 3000;
let pendingSince: number | undefined;
function schedule(): void {
  const now = Date.now();
  pendingSince ??= now;
  window.clearTimeout(timer);
  const wait = Math.max(0, Math.min(DEBOUNCE_MS, pendingSince + MAX_WAIT_MS - now));
  timer = window.setTimeout(() => { pendingSince = undefined; void scrape(); }, wait);
}

let observer: MutationObserver | null = null;
let active = false;

function onStorage(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local' || (!changes[STORAGE_KEYS.watch] && !changes[STORAGE_KEYS.state])) return;
  if (changes[STORAGE_KEYS.watch]) watch = changes[STORAGE_KEYS.watch].newValue ?? {};
  if (changes[STORAGE_KEYS.state]) app = changes[STORAGE_KEYS.state].newValue;
  decorate(findRows(document));
}

async function start(): Promise<void> {
  if (active) return;
  active = true;
  try {
    const s = await chrome.storage.local.get([STORAGE_KEYS.watch, STORAGE_KEYS.state]);
    watch = s[STORAGE_KEYS.watch] ?? {};
    app = s[STORAGE_KEYS.state];
  } catch { /* ignore */ }
  if (!active) return; // route changed while loading
  chrome.storage.onChanged.addListener(onStorage);
  observer = new MutationObserver((muts) => {
    // Ignore our own pill insertions to avoid loops.
    const ours = (n: Node) => n instanceof Element && (n.id === 'lc-add' || n.classList.contains('lc-pill') || !!n.closest('.lc-pill'));
    if (muts.every((m) => {
      if (m.type === 'attributes') return ours(m.target);
      const nodes = Array.from(m.addedNodes).concat(Array.from(m.removedNodes));
      return nodes.length > 0 && nodes.every(ours);
    })) return;
    schedule();
  });
  // Class changes too: Echo360 marks a class viewed by restyling its icon, without new nodes.
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  schedule();
}

function stop(): void {
  if (!active) return;
  active = false;
  emptySince = undefined;
  lastSig = undefined;
  unstable = 0;
  lastWriteAt = 0;
  writtenSig = undefined;
  window.clearTimeout(timer);
  observer?.disconnect();
  observer = null;
  try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* ignore */ }
  document.querySelectorAll('.lc-pill').forEach((p) => p.remove());
  if (STORE_EDITION) {
    offered = undefined;
    resetOffer();
  }
}

function init(): void {
  let currentSection: string | null = null;
  onRouteChange((route) => {
    if (route.kind !== 'section') { currentSection = null; stop(); return; }
    if (active && currentSection !== route.sectionId) { stop(); } // different section: tear down, rescrape
    currentSection = route.sectionId;
    void start();
  });
}

if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.storage) init();
