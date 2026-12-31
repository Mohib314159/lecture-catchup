/** Display formatting shared by every view. Pure functions, no React. */

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** 45 -> '45m', 240 -> '4h', 260 -> '4h 20m', 0 -> '0m'. Rounds to whole minutes. */
export function formatMin(min: number): string {
  if (!Number.isFinite(min)) return '0m';
  const total = Math.max(0, Math.round(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** 750 -> '12.5h', 600 -> '10h'. One decimal, trailing .0 dropped. */
export function formatHours(min: number): string {
  if (!Number.isFinite(min)) return '0h';
  const h = Math.max(0, min) / 60;
  const r = Math.round(h * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}h`;
}

function parse(iso: string): Date {
  if (iso.length > 10) return new Date(iso);
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * short 'Mon 21 Dec' · long 'Monday 21 December' · weekday 'Mon' · day '21'.
 * Accepts 'YYYY-MM-DD' or a full ISO timestamp (the day it was here).
 */
export function formatDate(iso: string, style: 'short' | 'long' | 'weekday' | 'day' = 'short'): string {
  if (!iso) return '';
  const d = parse(iso);
  if (Number.isNaN(d.getTime())) return '';
  const wd = d.getDay();
  const day = d.getDate();
  const mo = d.getMonth();
  switch (style) {
    case 'long':
      return `${DAYS_LONG[wd]} ${day} ${MONTHS_LONG[mo]}`;
    case 'weekday':
      return DAYS_SHORT[wd];
    case 'day':
      return String(day);
    default:
      return `${DAYS_SHORT[wd]} ${day} ${MONTHS_SHORT[mo]}`;
  }
}

/** 'Today', 'Tomorrow', 'Yesterday', else the short date. Both args 'YYYY-MM-DD'. */
export function relativeDay(iso: string, today: string): string {
  if (!iso) return '';
  const diff = Math.round((parse(iso).getTime() - parse(today).getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return formatDate(iso, 'short');
}

/** 0.623 -> '62%'. Clamped to 0..100, and never 100% while some of it is left. */
export function pct(x: number): string {
  if (!Number.isFinite(x)) return '0%';
  return `${x < 1 - 1e-6 ? Math.min(99, Math.round(Math.max(0, x) * 100)) : 100}%`;
}

/** 754 seconds -> '12:34', 3754 -> '1:02:34'. */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

/** Time left, sized for headlines: '45m', '4h 20m' under 10h, then whole hours ('41h'). */
export function formatLeft(min: number): string {
  if (!Number.isFinite(min) || min <= 0) return '0m';
  if (min < 600) return formatMin(min);
  return `${Math.round(min / 60)}h`;
}
