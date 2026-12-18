import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STORAGE_KEYS, targetDateOf, today, type WeeklyMinutes } from '@core';
import { actions, isExtension, useAppState, useExtensionData } from '../../state/store';
import { formatDate } from '../../lib/format';
import { Modal, Segmented } from '../../components/ui';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Display order Mon..Sun mapped to weekly[] indices (0 = Sunday). */
const ORDER = [1, 2, 3, 4, 5, 6, 0];

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-x-10 gap-y-4 py-8 border-b border-line last:border-b-0">
      <div>
        <h2 className="text-base font-medium text-ink">{title}</h2>
        {hint && <p className="text-sm text-ink-3 mt-1 max-w-[220px]">{hint}</p>}
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-6">
      <div className="min-w-0">
        <div className="text-sm text-ink">{label}</div>
        {help && <div className="text-xs text-ink-3 mt-0.5 max-w-md">{help}</div>}
      </div>
      <div className="shrink-0 flex items-center gap-2">{children}</div>
    </div>
  );
}

/** Number input in hours that tolerates partial typing and commits valid values. */
function NumField({
  value,
  min,
  max,
  step,
  onCommit,
  width = 'w-20',
  label,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
  width?: string;
  label: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (t: string) => {
    const n = parseFloat(t);
    if (Number.isFinite(n)) onCommit(Math.min(max, Math.max(min, n)));
  };
  return (
    <input
      type="number"
      aria-label={label}
      className={`input num ${width}`}
      value={text}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        setText(e.target.value);
        commit(e.target.value);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="inline-flex items-center gap-1">
      <button className="btn w-8 justify-center px-0" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="num text-sm text-ink w-8 text-center">{value}</span>
      <button className="btn w-8 justify-center px-0" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

const h = (min: number) => Math.round((min / 60) * 100) / 100;
const fmtH = (min: number) => `${h(min)} h`;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ */

function PlanSection() {
  const s = useAppState((x) => x.settings);
  const target = targetDateOf(s.startDate, s.targetWeeks);
  const band = (key: 'lectureBand' | 'sheetBand', i: 0 | 1, hours: number) => {
    const b: [number, number] = [...s[key]];
    b[i] = Math.round(hours * 60);
    if (i === 0 && b[0] > b[1]) b[1] = b[0];
    if (i === 1 && b[1] < b[0]) b[0] = b[1];
    actions.setSettings({ [key]: b });
  };
  return (
    <Section title="Plan" hint="When you start, when you want to be done, and how much you are happy to do in a day.">
      <Row label="Start date">
        <input
          type="date"
          aria-label="Start date"
          className="input num"
          value={s.startDate}
          onChange={(e) => e.target.value && actions.setSettings({ startDate: e.target.value })}
        />
      </Row>
      <Row label="Target length" help={`Target date: ${formatDate(target, 'long')}`}>
        <Stepper label="weeks" value={s.targetWeeks} min={1} max={12} onChange={(v) => actions.setSettings({ targetWeeks: v })} />
        <span className="text-sm text-ink-3">{s.targetWeeks === 1 ? 'week' : 'weeks'}</span>
      </Row>
      <Row label="Lectures per day" help="Comfort range. The planner stays inside it unless you'd miss the target.">
        <NumField label="Lectures minimum hours" value={h(s.lectureBand[0])} min={0} max={14} step={0.5} onCommit={(v) => band('lectureBand', 0, v)} />
        <span className="text-ink-4">to</span>
        <NumField label="Lectures maximum hours" value={h(s.lectureBand[1])} min={0} max={14} step={0.5} onCommit={(v) => band('lectureBand', 1, v)} />
        <span className="text-sm text-ink-3">h</span>
      </Row>
      <Row label="Sheets per day" help="Comfort range. The planner stays inside it unless you'd miss the target.">
        <NumField label="Sheets minimum hours" value={h(s.sheetBand[0])} min={0} max={14} step={0.5} onCommit={(v) => band('sheetBand', 0, v)} />
        <span className="text-ink-4">to</span>
        <NumField label="Sheets maximum hours" value={h(s.sheetBand[1])} min={0} max={14} step={0.5} onCommit={(v) => band('sheetBand', 1, v)} />
        <span className="text-sm text-ink-3">h</span>
      </Row>
      <Row label="Smallest sheet chunk" help="A problem sheet is never split into pieces shorter than this.">
        <Segmented
          options={[15, 30, 45, 60].map((m) => ({ value: String(m), label: `${m} min` }))}
          value={String(s.minChunkMin)}
          onChange={(v) => actions.setSettings({ minChunkMin: Number(v) })}
        />
      </Row>
      <Row label="Buffer days" help="Aim to finish this many days before the target date.">
        <Stepper label="buffer days" value={s.bufferDays} min={0} max={7} onChange={(v) => actions.setSettings({ bufferDays: v })} />
      </Row>
    </Section>
  );
}

function AvailabilitySection() {
  const avail = useAppState((x) => x.availability);
  const [date, setDate] = useState('');
  const total = avail.weekly.reduce((a, b) => a + b, 0);
  const setDay = (idx: number, hours: number) => {
    const w = [...avail.weekly] as WeeklyMinutes;
    w[idx] = Math.round(hours * 60);
    actions.setWeekly(w);
  };
  const preset = (wd: number, we: number) =>
    actions.setWeekly([we, wd, wd, wd, wd, wd, we].map((x) => x * 60) as WeeklyMinutes);
  const t = today();
  const overrides = Object.entries(avail.overrides)
    .filter(([d]) => d >= t)
    .sort(([a], [b]) => a.localeCompare(b));

  return (
    <Section title="Weekly availability" hint="Hours you can study on each day of the week.">
      <div className="space-y-2">
        {ORDER.map((idx) => (
          <div key={idx} className="flex items-center gap-3">
            <div className="w-24 text-sm text-ink-2 shrink-0">{DAY_NAMES[idx]}</div>
            <div className="flex-1 h-1.5 rounded-full bg-raised overflow-hidden min-w-0">
              <div className="h-full bg-accent rounded-full" style={{ width: `${Math.min(100, (avail.weekly[idx] / (14 * 60)) * 100)}%` }} />
            </div>
            <NumField label={`${DAY_NAMES[idx]} hours`} value={h(avail.weekly[idx])} min={0} max={14} step={0.5} onCommit={(v) => setDay(idx, v)} />
            <span className="text-sm text-ink-3 w-3">h</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="text-sm text-ink-2">
          Total <span className="num text-ink font-medium">{fmtH(total)}</span> per week
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => preset(8, 6)}>Weekdays 8h, weekends 6h</button>
          <button className="btn" onClick={() => preset(8, 8)}>Every day 8h</button>
        </div>
      </div>

      <div className="border-t border-line pt-5">
        <div className="text-sm text-ink mb-3">Day overrides</div>
        {overrides.length === 0 ? (
          <p className="text-sm text-ink-3 mb-3">No upcoming days off or changed days.</p>
        ) : (
          <ul className="mb-3 divide-y divide-line border border-line rounded">
            {overrides.map(([d, min]) => (
              <li key={d} className="flex items-center justify-between px-3 h-9 text-sm">
                <span className="text-ink">{formatDate(d, 'weekday')}</span>
                <span className="flex items-center gap-3">
                  <span className="num text-ink-2">{min === 0 ? 'Day off' : fmtH(min)}</span>
                  <button className="btn-ghost" aria-label={`Remove override for ${d}`} onClick={() => actions.setOverride(d, null)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="Day off date" className="input num" min={t} value={date} onChange={(e) => setDate(e.target.value)} />
          <button
            className="btn"
            disabled={!date}
            onClick={() => {
              actions.setOverride(date, 0);
              setDate('');
            }}
          >
            Add day off
          </button>
        </div>
      </div>
    </Section>
  );
}

const STEPS = [
  <>Download or clone the repo and run <code className="font-mono text-ink">npm run install:all && npm run build</code>. If the GitHub release has an extension zip, download and unzip that instead.</>,
  <>Open <code className="font-mono text-ink">chrome://extensions</code>, turn on Developer mode, choose Load unpacked and select the <code className="font-mono text-ink">extension/dist</code> folder.</>,
  <>Click the extension icon, then Open dashboard.</>,
  <>Open an Echo360 course page (through Moodle's EchoVideo block) once so it imports the lecture list. Watch lectures as normal and progress is tracked.</>,
  <>Open <code className="font-mono text-ink">moodle.warwick.ac.uk/#lc-sync</code> to import sheets and deadlines.</>,
];

function ExtensionSection() {
  const data = useExtensionData();
  const courses = data ? Object.keys(data.echoSections).length : 0;
  const tracked = data ? Object.keys(data.watch).length : 0;
  const moodle = data?.moodle;
  const [msg, setMsg] = useState('');

  const diagnostics = async () => {
    try {
      const got = await chrome.storage.local.get(STORAGE_KEYS.diagnostics);
      const d = got[STORAGE_KEYS.diagnostics] ?? {};
      download(`catch-up-diagnostics-${today()}.json`, JSON.stringify(d, null, 2));
      setMsg('');
    } catch (e) {
      setMsg(`Could not read diagnostics: ${(e as Error).message}`);
    }
  };

  return (
    <Section title="Extension" hint="Tracks Echo360 viewing and imports lectures and Moodle sheets.">
      <div className="flex items-center gap-2 text-sm">
        <span className={`w-1.5 h-1.5 rounded-full ${isExtension ? 'bg-good' : 'bg-ink-4'}`} />
        <span className="text-ink">{isExtension ? 'Running inside the Catch-up extension' : 'Not connected'}</span>
      </div>
      {isExtension && (
        <dl className="grid grid-cols-3 gap-3 max-w-md">
          {[
            ['Echo360 courses', courses],
            ['Tracked lectures', tracked],
            ['Moodle courses', moodle?.courses.length ?? 0],
          ].map(([k, v]) => (
            <div key={k as string} className="border border-line rounded px-3 py-2">
              <dd className="num text-lg text-ink">{v}</dd>
              <dt className="text-xs text-ink-3">{k}</dt>
            </div>
          ))}
          <div className="col-span-3 text-xs text-ink-3">
            Last Moodle sync: {moodle ? new Date(moodle.scrapedAt).toLocaleString() : 'never'}
          </div>
        </dl>
      )}
      {!isExtension && (
        <p className="text-sm text-ink-3 max-w-lg">
          This page is running as a normal website, so it can only use what you type in. Install the extension to track Echo360 automatically.
        </p>
      )}
      <ol className="space-y-2.5 max-w-xl">
        {STEPS.map((step, i) => (
          <li key={i} className="flex gap-3 text-sm text-ink-2">
            <span className="num text-ink-3 w-4 shrink-0">{i + 1}.</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => window.open('https://moodle.warwick.ac.uk/my/#lc-sync', '_blank')}>
          Sync Moodle now
        </button>
        {isExtension && (
          <button className="btn" onClick={diagnostics}>
            Download diagnostics
          </button>
        )}
      </div>
      {isExtension && (
        <p className="text-xs text-ink-3 max-w-lg">
          If lectures aren't importing, send this file so the reader can be fixed for Warwick's Echo360 pages.
        </p>
      )}
      {msg && <p className="text-sm text-bad">{msg}</p>}
    </Section>
  );
}

function DataSection() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [confirm, setConfirm] = useState<null | 'reset' | 'clear'>(null);

  const onFile = async (f: File | undefined) => {
    setError('');
    setOk('');
    if (!f) return;
    try {
      actions.importJSON(await f.text());
      setOk(`Imported ${f.name}.`);
    } catch (e) {
      setError(e instanceof SyntaxError ? 'That file is not valid JSON.' : (e as Error).message);
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <Section title="Data" hint="Your data lives in this browser only (or inside the extension). Export it to move it between devices.">
      <Row label="Export" help="Download everything as a JSON file.">
        <button className="btn" onClick={() => download(`catch-up-${today()}.json`, actions.exportJSON())}>
          Export JSON
        </button>
      </Row>
      <Row label="Import" help="Replaces the current data with a previous export.">
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Choose file
        </button>
      </Row>
      {error && <p className="text-sm text-bad">{error}</p>}
      {ok && <p className="text-sm text-good">{ok}</p>}
      <Row label="Reset to sample data" help="Replaces everything with the built-in example.">
        <button className="btn" onClick={() => setConfirm('reset')}>Reset</button>
      </Row>
      <Row label="Clear everything" help="Removes all modules, lectures, sheets and history.">
        <button className="btn text-bad" onClick={() => setConfirm('clear')}>Clear</button>
      </Row>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'reset' ? 'Reset to sample data?' : 'Clear everything?'}
      >
        <p className="text-sm text-ink-2 mb-5">
          {confirm === 'reset'
            ? 'This replaces your current data with the sample data. Export first if you want to keep it.'
            : 'This deletes all modules, lectures, sheets and history. Export first if you want to keep it.'}
        </p>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
          <button
            className="btn-primary"
            onClick={() => {
              if (confirm === 'reset') actions.resetToSample();
              else actions.clearAll();
              setConfirm(null);
            }}
          >
            {confirm === 'reset' ? 'Reset' : 'Clear everything'}
          </button>
        </div>
      </Modal>
    </Section>
  );
}

function AboutSection() {
  return (
    <Section title="About">
      <p className="text-sm text-ink-2 max-w-xl">
        Each estimate is recording length ÷ speed × (1 + notes overhead) × your learned pace. The planner fills each day inside your comfort
        ranges, keeps sheets after their lectures, and re-plans from today every time you open it, so missed work rolls forward without moving
        the target unless it has to.
      </p>
      <p className="text-xs text-ink-3">Speed control adapted from Echo360 Speed Control by WeiChongDevelops (MIT).</p>
    </Section>
  );
}

export default function SettingsView() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-8 pb-16">
      <header className="pt-8 pb-2">
        <h1 className="text-xl text-ink">Settings</h1>
      </header>
      <PlanSection />
      <AvailabilitySection />
      <ExtensionSection />
      <DataSection />
      <AboutSection />
    </div>
  );
}
