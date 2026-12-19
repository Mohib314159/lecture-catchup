import { STORAGE_KEYS } from '@core';
import type { EchoSectionSnapshot, EchoWatchRecord } from '@core';
import { findRows, isFutureRow, parseSection } from './section-parser';
import { onRouteChange } from './route';
import { recordDone } from './watch-tracker';

const DEBOUNCE_MS = 800;
let timer: number | undefined;
let watch: Record<string, EchoWatchRecord> = {};

const sig = (s: EchoSectionSnapshot) =>
  JSON.stringify([s.name, s.lessons.map((l) => [l.lessonId, l.title, l.future, l.startISO, l.endISO])]);

async function scrape(): Promise<void> {
  const rows = findRows(document);
  decorate(rows);
  const snap = parseSection(document, location.href);
  if (!snap || !snap.lessons.length) return;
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
    };
    const patch: Record<string, unknown> = { [STORAGE_KEYS.diagnostics]: diagnostics };
    if (!prev || sig(prev) !== sig(snap)) {
      patch[STORAGE_KEYS.echoSections] = { ...sections, [snap.sectionId]: snap };
    }
    await chrome.storage.local.set(patch);
  } catch { /* extension context invalidated etc. */ }
}

function pillText(rec: EchoWatchRecord | undefined): string | null {
  if (!rec) return null;
  // Completion (latest event, else the legacy flag) and coverage are shown separately.
  const pct = rec.durationSec && rec.durationSec > 0 ? Math.min(100, Math.floor((rec.coveredSec / rec.durationSec) * 100)) : 0;
  if (recordDone(rec)) return pct > 0 && pct < 90 ? `Done ✓ · ${pct}% watched` : 'Done ✓';
  return pct > 0 ? `${pct}%` : null;
}

function decorate(rows: Element[]): void {
  for (const row of rows) {
    try {
      if (isFutureRow(row)) continue;
      const id = row.getAttribute('data-test-lessonid');
      if (!id) continue;
      const text = pillText(watch[id]);
      let pill = row.querySelector<HTMLElement>(':scope > .lc-pill, .lc-pill');
      if (!text) { pill?.remove(); continue; }
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'lc-pill';
        pill.style.cssText =
          'display:inline-block;margin-left:8px;padding:1px 8px;font-size:11px;line-height:16px;border-radius:999px;' +
          'background:rgba(139,156,247,0.15);color:#8B9CF7;pointer-events:none;vertical-align:middle;';
        row.appendChild(pill);
      }
      if (pill.textContent !== text) pill.textContent = text;
    } catch { /* ignore */ }
  }
}

function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void scrape(), DEBOUNCE_MS);
}

let observer: MutationObserver | null = null;
let active = false;

function onStorage(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local' || !changes[STORAGE_KEYS.watch]) return;
  watch = changes[STORAGE_KEYS.watch].newValue ?? {};
  decorate(findRows(document));
}

async function start(): Promise<void> {
  if (active) return;
  active = true;
  try {
    const s = await chrome.storage.local.get(STORAGE_KEYS.watch);
    watch = s[STORAGE_KEYS.watch] ?? {};
  } catch { /* ignore */ }
  if (!active) return; // route changed while loading
  chrome.storage.onChanged.addListener(onStorage);
  observer = new MutationObserver((muts) => {
    // Ignore our own pill insertions to avoid loops.
    if (muts.every((m) => Array.from(m.addedNodes).concat(Array.from(m.removedNodes))
      .every((n) => n instanceof Element && n.classList.contains('lc-pill')))) return;
    schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  schedule();
}

function stop(): void {
  if (!active) return;
  active = false;
  window.clearTimeout(timer);
  observer?.disconnect();
  observer = null;
  try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* ignore */ }
  document.querySelectorAll('.lc-pill').forEach((p) => p.remove());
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
