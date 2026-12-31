/**
 * Calendar import. OWNER: planner agent.
 * An .ics file (e.g. the Warwick timetable export, Outlook or Google Calendar) is read in the browser;
 * its busy blocks and the university classes in it (events with a module code) are kept. Busy minutes inside the study window are taken off each day's study
 * time by the planner. Tabula can also be read directly (TabulaRow). A calendar link is private (whoever has it can read
 * the timetable), so it is never asked for or stored.
 */
import { useMemo, useRef, useState } from 'react';
import { CalendarDays, ExternalLink, Trash2, Upload } from 'lucide-react';
import { STORE_EDITION, TABULA_FEED_ID, TABULA_PAGE, today as todayFn, type CalendarFeed } from '@core';
import { calendarDays, calendarFromIcs, DEFAULT_STUDY_WINDOW, studyWindowOf } from '@core/ics';
import { formatDate, formatMin } from '../../../lib/format';
import { toast } from '../../../lib/toast';
import { plural } from '../../../share/words';
import { restoreCalendars, setWorkFromHome, snapshotCalendars, withCalendars } from '../../../state/calendars';
import { mutate, useAppState } from '../../../state/store';
import { canReadTabula } from '../../../state/tabula';
import { Row, Section, Switch } from '../parts';
import { TabulaRow } from './TabulaRow';

const DAYS = 182;
const SHOWN = 6;

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const toMin = (v: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

function nameOf(text: string, fileName: string): string {
  const m = /^X-WR-CALNAME:(.+)$/im.exec(text);
  const n = (m?.[1] ?? fileName.replace(/\.ics$/i, '')).replace(/\\([,;\\])/g, '$1').trim();
  return n.slice(0, 60) || 'Calendar';
}

export default function CalendarSection() {
  const calendars = useAppState((s) => s.calendars);
  const windowSetting = useAppState((s) => s.calendarWindow);
  const availability = useAppState((s) => s.availability);
  const home = useAppState((s) => s.prefs?.workFromHome === true);
  const today = todayFn();
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const list = calendars ?? [];
  const files = list.filter((c) => c.id !== TABULA_FEED_ID);
  const win = studyWindowOf(windowSetting);
  const hasClasses = list.some((c) => c.classes?.length);
  const days = useMemo(
    () => calendarDays({ availability, calendars: list, calendarWindow: windowSetting }, today, 28, home),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [availability, calendars, windowSetting, today, home],
  );

  const pick = (id: string | null) => {
    replaceId.current = id;
    setError(null);
    fileRef.current?.click();
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const id = replaceId.current ?? `cal-${Date.now().toString(36)}`;
      const old = list.find((c) => c.id === id);
      const { feed, occurrences, invalid } = calendarFromIcs(text, { id, name: old?.name ?? nameOf(text, file.name), today, days: DAYS });
      const prev = snapshotCalendars();
      mutate((s) => withCalendars(s, [...(s.calendars ?? []).filter((c) => c.id !== id), feed]));
      const found = feed.classes?.length ?? 0;
      const extra = [invalid ? `${invalid} unreadable` : '', feed.unsupported ? `${feed.unsupported} with repeat rules only partly read` : ''].filter(Boolean).join(', ');
      toast(`${feed.name}: ${plural(occurrences, 'event')} over the next 26 weeks${found ? `, ${plural(found, 'class', 'classes')}` : ''}${extra ? ` (${extra})` : ''}`, { label: 'Undo', run: () => restoreCalendars(prev) }, 6000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    } finally {
      replaceId.current = null;
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = (c: CalendarFeed) => {
    const prev = snapshotCalendars();
    mutate((s) => withCalendars(s, (s.calendars ?? []).filter((x) => x.id !== c.id)));
    toast(`${c.name} removed. Its busy time no longer counts.`, { label: 'Undo', run: () => restoreCalendars(prev) }, 6000);
  };

  const setWindow = (i: 0 | 1, v: string) => {
    const m = toMin(v);
    if (!Number.isFinite(m)) return;
    const next: [number, number] = i === 0 ? [m, win[1]] : [win[0], m];
    if (next[1] <= next[0]) return;
    mutate((s) => withCalendars(s, s.calendars ?? [], next));
  };

  const shown = showAll ? days : days.slice(0, SHOWN);
  const busyTotal = days.reduce((a, d) => a + Math.min(d.busyMin, d.plannedMin), 0);

  return (
    <Section title="Calendar" hint="Import your timetable so lectures, shifts and appointments come off your study time.">
      <input ref={fileRef} type="file" accept=".ics,text/calendar" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />

      <TabulaRow today={today} />

      <Row
        label={canReadTabula() ? 'Import a calendar file' : 'Import a calendar'}
        help={
          list.length > files.length
            ? "For shifts and appointments: Outlook and Google Calendar files work. For anything that isn't a class, only the busy time is kept."
            : STORE_EDITION
              ? "Export your timetable from your uni's timetable page, Outlook or Google Calendar as an .ics file (sometimes called iCal), then choose it here. Classes are recognised by their module code. For anything else, only the busy time is kept."
            : "Your timetable: open it in Tabula, press Export as iCal and save the file, then choose it here. If you get a link instead, open it in a new tab to download the file. Outlook and Google Calendar files work too: for anything that isn't a class, only the busy time is kept."
        }
      >
        {!STORE_EDITION && (
          <a className="btn-ghost" href={TABULA_PAGE} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} strokeWidth={1.75} />
            Open Tabula
          </a>
        )}
        <button type="button" className="btn" onClick={() => pick(null)}>
          <Upload size={14} strokeWidth={1.75} />
          Choose .ics file
        </button>
      </Row>
      {error && <p className="text-sm text-bad">{error}</p>}

      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {files.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5">
              <CalendarDays size={15} strokeWidth={1.75} className="shrink-0 text-ink-3" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-ink">{c.name}</div>
                <div className="num truncate text-xs text-ink-3">
                  {plural(c.eventCount, 'event')}{c.classes?.length ? ` · ${plural(c.classes.length, 'class', 'classes')}` : ''} · imported {formatDate(c.importedAt, 'short')}
                  {c.to ? ` · covers until ${formatDate(c.to, 'short')}` : ''}
                  {c.unsupported ? ` · ${c.unsupported} repeating ${c.unsupported === 1 ? 'event' : 'events'} only counted once` : ''}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className="btn-ghost text-xs" onClick={() => pick(c.id)} title="Import a newer copy of this calendar">
                  Update
                </button>
                <button type="button" className="btn-ghost h-9 w-9 justify-center px-0" onClick={() => remove(c)} aria-label={`Remove ${c.name}`} title="Remove">
                  <Trash2 size={14} strokeWidth={1.75} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(hasClasses || home) && (
        <Row label="Working from home" help="Lectures stop taking study time, because you watch the recordings. Seminars and labs still do. Today shows each lecture's recording once it is posted.">
          <Switch label="Working from home" checked={home} onChange={setWorkFromHome} />
        </Row>
      )}

      <Row label="Study window" help="Only busy time inside these hours is taken off your study time.">
        <input
          type="time"
          className="input num w-[132px]"
          value={hhmm(win[0])}
          step={900}
          onChange={(e) => setWindow(0, e.target.value)}
          aria-label="Study window start"
        />
        <span className="text-sm text-ink-3">to</span>
        <input
          type="time"
          className="input num w-[132px]"
          value={hhmm(win[1])}
          step={900}
          onChange={(e) => setWindow(1, e.target.value)}
          aria-label="Study window end"
        />
        {(win[0] !== DEFAULT_STUDY_WINDOW[0] || win[1] !== DEFAULT_STUDY_WINDOW[1]) && (
          <button type="button" className="btn-ghost text-xs" onClick={() => mutate((s) => withCalendars(s, s.calendars ?? [], DEFAULT_STUDY_WINDOW))}>
            Reset
          </button>
        )}
      </Row>

      {list.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-sm text-ink">Next 4 weeks</div>
            <div className="num text-xs text-ink-3">{days.length ? `${formatMin(busyTotal)} of study time taken` : 'No clashes with your study time'}</div>
          </div>
          {days.length > 0 && (
            <ul className="mt-2 space-y-1">
              {shown.map((d) => (
                <li key={d.date} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-3 rounded-sm px-2 py-1.5 text-sm odd:bg-raised/40">
                  <span className="num text-ink-2">{formatDate(d.date, 'short')}</span>
                  <span className="num truncate text-xs text-ink-3">
                    {d.blocks
                      .slice(0, 3)
                      .map(([a, b]) => (a === 0 && b >= 1440 ? 'all day' : `${hhmm(a)}–${hhmm(Math.min(b, 1440))}`))
                      .join(', ')}
                    {d.blocks.length > 3 ? ` +${d.blocks.length - 3}` : ''}
                  </span>
                  <span className={`num text-xs ${d.plannedMin > 0 && d.freeMin === 0 ? 'text-warn' : 'text-ink-3'}`}>
                    {d.plannedMin === 0 ? 'day off anyway' : `${formatMin(d.freeMin)} of ${formatMin(d.plannedMin)} left`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {days.length > SHOWN && (
            <button type="button" className="btn-ghost mt-1 h-7 text-xs" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${days.length} days`}
            </button>
          )}
        </div>
      )}
    </Section>
  );
}
