/**
 * Speed wiring adapted from echo360-speed-control by WeiChongDevelops, MIT licence,
 * https://github.com/WeiChongDevelops/echo360-speed-control
 */
import { speedStore } from '../lib/speed-store';

const SPEED_KEY = 'speed_echo360';
const slider = document.getElementById('speedSlider') as HTMLInputElement;
const speedEl = document.getElementById('currentSpeed')!;
const statusEl = document.getElementById('status')!;
const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('.chip'));

function fmt(s: number): string {
  return `${Math.round(s * 100) / 100}x`;
}

function render(speed: number): void {
  speedEl.textContent = fmt(speed);
  slider.value = String(speed);
  slider.style.setProperty('--at', `${((Math.min(4, Math.max(0.25, speed)) - 0.25) / 3.75) * 100}%`);
  chips.forEach((c) => c.classList.toggle('active', Number(c.dataset.speed) === speed));
}

function setSpeed(speed: number): void {
  render(speed);
  void speedStore().set({ [SPEED_KEY]: speed });
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const id = tabs[0]?.id;
    if (id === undefined) return;
    chrome.tabs.sendMessage(id, { action: 'setSpeed', speed }, () => {
      if (chrome.runtime.lastError) {
        statusEl.textContent = 'Saved. Applies next time a lecture opens.';
      } else {
        statusEl.textContent = 'Applied to this tab.';
      }
    });
  });
}

slider.addEventListener('input', () => setSpeed(parseFloat(slider.value)));
chips.forEach((c) => c.addEventListener('click', () => setSpeed(Number(c.dataset.speed))));

chrome.runtime.onMessage.addListener((req: { action?: string; speed?: number }) => {
  if (req.action === 'updateSpeed' && typeof req.speed === 'number') render(req.speed);
});

speedStore().get(SPEED_KEY, (r) => {
  const v = parseFloat(String(r[SPEED_KEY]));
  render(Number.isFinite(v) ? v : 1);
});

function countKeys(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === 'object') return Object.keys(v).length;
  return 0;
}

chrome.storage.local.get(['lc:watch', 'lc:echoSections', 'totalTimeSavedSeconds'], (r) => {
  const lectures = countKeys(r['lc:watch']);
  const courses = countKeys(r['lc:echoSections']);
  document.getElementById('counts')!.textContent = courses || lectures
    ? `${courses} Echo360 ${courses === 1 ? 'class' : 'classes'} added, ${lectures || 'no'} ${lectures === 1 ? 'lecture' : 'lectures'} watched so far.`
    : 'No Echo360 class added yet.';
  const saved = r['totalTimeSavedSeconds'];
  if (typeof saved === 'number' && saved >= 60) {
    const el = document.getElementById('saved')!;
    const h = Math.floor(saved / 3600);
    const m = Math.floor((saved % 3600) / 60);
    el.textContent = `Watching faster has saved you ${h > 0 ? `${h}h ` : ''}${m}m.`;
    el.hidden = false;
  }
});

// Opens (or focuses) THE Catch-up app window; the service worker owns window management.
document.getElementById('openDashboard')!.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'lc/open-app', reason: 'manual' }, () => {
    void chrome.runtime.lastError;
    window.close();
  });
});
