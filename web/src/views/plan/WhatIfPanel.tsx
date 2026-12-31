/** What-if simulator: change hours, target, bands and speeds; preview the plan; apply or reset. */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { diffDays, targetDateOf, type AppState, type Plan, type WeeklyMinutes } from '@core';
import { ModuleDot } from '../../components/ui';
import { formatDate, formatMin } from '../../lib/format';
import { extraADay } from '../../lib/moreTime';
import { Slider, Stepper } from './controls';
import { activeModules, avgPerDay, baseDraft, finishText, formatWeeks, loadText, plural, type Draft, type DraftDiff, type DraftEdits } from './simulate';

interface Props {
  state: AppState;
  edits: DraftEdits;
  draft: Draft;
  diff: DraftDiff;
  current: Plan;
  sim: Plan;
  onEdit: (patch: DraftEdits) => void;
  onApply: () => void;
  onReset: () => void;
  onClose: () => void;
}

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_LABEL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_DAY = 12 * 60;

export function WhatIfPanel({ state, edits, draft, diff, current, sim, onEdit, onApply, onReset, onClose }: Props) {
  const base = baseDraft(state);
  const pattern = edits.pattern ?? base.weekly;
  const avgPattern = avgPerDay(pattern);
  const avg = avgPerDay(draft.weekly);

  const setAvg = (a: number) => {
    if (avgPattern <= 0) {
      onEdit({ pattern: [a, a, a, a, a, a, a], scale: 1 });
      return;
    }
    onEdit({ scale: a / avgPattern });
  };

  const setDay = (idx: number, min: number) => {
    const w = [...draft.weekly] as WeeklyMinutes;
    w[idx] = min;
    onEdit({ pattern: w, scale: 1 });
  };

  const targetDate = targetDateOf(state.settings.startDate, draft.targetWeeks);
  const minWeeks = Math.max(1 / 7, (diffDays(state.settings.startDate, current.generatedFor) + 1) / 7);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line pl-4 pr-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-medium text-ink">What if</h2>
          <span className="kbd">W</span>
        </div>
        <button type="button" className="btn-ghost h-7 w-7 justify-center px-0" onClick={onClose} aria-label="Close what-if panel">
          <X size={15} strokeWidth={1.75} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <DiffSummary current={current} sim={sim} dirty={diff.any} />

        <Section title="Hours available">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-ink-2">Average a day</span>
            <span className={`num text-sm ${diff.weekly ? 'text-ink' : 'text-ink-2'}`}>{formatMin(avg)}</span>
          </div>
          <Slider
            className="mt-2"
            value={Math.round(avg / 15) * 15}
            min={0}
            max={MAX_DAY}
            step={15}
            onChange={setAvg}
            label="Average hours a day"
            valueText={formatMin(avg)}
            baseline={Math.round(avgPerDay(base.weekly) / 15) * 15}
          />
          <WeekBars weekly={draft.weekly} baseWeekly={base.weekly} onChange={setDay} />
        </Section>

        <Section title="Target">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className={`num text-sm ${diff.targetWeeks ? 'text-ink' : 'text-ink-2'}`}>{formatDate(targetDate, 'short')}</div>
              <div className="text-xs text-ink-3">{formatWeeks(draft.targetWeeks)} from {formatDate(state.settings.startDate, 'short')}</div>
            </div>
            <Stepper
              label="target length"
              value={draft.targetWeeks}
              step={1}
              min={Math.min(draft.targetWeeks, Math.max(1, Math.ceil(minWeeks)))}
              max={52}
              onChange={(v) => onEdit({ targetWeeks: v })}
              format={(v) => formatWeeks(v)}
              changed={diff.targetWeeks}
              width={78}
            />
          </div>
        </Section>

        <Section title="Daily bands" hint="Comfortable range per day">
          <BandRow
            label="Lectures"
            band={draft.lectureBand}
            changed={diff.lectureBand}
            onChange={(b) => onEdit({ lectureBand: b })}
          />
          <BandRow label="Sheets" band={draft.sheetBand} changed={diff.sheetBand} onChange={(b) => onEdit({ sheetBand: b })} />
        </Section>

        <Section title="Playback speed">
          <div className="space-y-3.5">
            {activeModules(state).map((m) => {
              const v = draft.speeds[m.id] ?? m.playbackSpeed;
              const changed = diff.speeds.includes(m.id);
              return (
                <div key={m.id}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <ModuleDot color={m.color} />
                      <span className="truncate text-sm text-ink-2">{m.name}</span>
                    </div>
                    <span className={`num text-sm ${changed ? 'text-ink' : 'text-ink-3'}`}>{fmtSpeed(v)}</span>
                  </div>
                  <Slider
                    className="mt-1"
                    value={v}
                    min={1}
                    max={3}
                    step={0.25}
                    color={m.color}
                    baseline={m.playbackSpeed}
                    onChange={(s) => onEdit({ speeds: { ...(edits.speeds ?? {}), [m.id]: s } })}
                    label={`${m.name} playback speed`}
                    valueText={fmtSpeed(v)}
                  />
                </div>
              );
            })}
            {activeModules(state).length === 0 && <div className="text-sm text-ink-3">No modules yet.</div>}
          </div>
        </Section>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-4 py-3">
        <span className="text-xs text-ink-3">{diff.any ? 'Preview only until you apply' : 'No changes'}</span>
        <div className="flex gap-2">
          <button type="button" className="btn" onClick={onReset} disabled={!diff.any} style={diff.any ? undefined : { opacity: 0.5 }}>
            Reset
          </button>
          <button type="button" className="btn-primary" onClick={onApply} disabled={!diff.any} style={diff.any ? undefined : { opacity: 0.5, cursor: 'not-allowed' }}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

const fmtSpeed = (v: number) => `${Number(v.toFixed(2))}×`;

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="label">{title}</h3>
        {hint && <span className="text-2xs text-ink-4">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function BandRow({ label, band, changed, onChange }: { label: string; band: [number, number]; changed: boolean; onChange: (b: [number, number]) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <span className="text-sm text-ink-2">{label}</span>
      <div className="flex items-center gap-1.5">
        <Stepper
          label={`${label} minimum`}
          value={band[0]}
          step={15}
          min={0}
          max={band[1]}
          onChange={(v) => onChange([v, band[1]])}
          format={formatMin}
          changed={changed}
          width={58}
          className="[&_button]:w-6"
        />
        <span className="text-ink-4">–</span>
        <Stepper
          label={`${label} maximum`}
          value={band[1]}
          step={15}
          min={Math.max(15, band[0])}
          max={MAX_DAY}
          onChange={(v) => onChange([band[0], v])}
          format={formatMin}
          changed={changed}
          width={58}
          className="[&_button]:w-6"
        />
      </div>
    </div>
  );
}

/** Draggable bars, Monday first. Drag vertically or use arrow keys (15 min steps). */
function WeekBars({ weekly, baseWeekly, onChange }: { weekly: WeeklyMinutes; baseWeekly: WeeklyMinutes; onChange: (idx: number, min: number) => void }) {
  const H = 64;
  return (
    <div className="mt-4 grid grid-cols-7 gap-1.5">
      {ORDER.map((idx) => (
        <DayBar key={idx} idx={idx} value={weekly[idx]} base={baseWeekly[idx]} height={H} onChange={(v) => onChange(idx, v)} />
      ))}
    </div>
  );
}

function DayBar({ idx, value, base, height, onChange }: { idx: number; value: number; base: number; height: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fromY = (y: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (r.bottom - y) / r.height));
    const v = Math.round((f * MAX_DAY) / 15) * 15;
    if (v !== value) onChange(v);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    fromY(e.clientY);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let v = value;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v += 15;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v -= 15;
    else if (e.key === 'PageUp') v += 60;
    else if (e.key === 'PageDown') v -= 60;
    else if (e.key === 'Home') v = 0;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onChange(Math.min(MAX_DAY, Math.max(0, v)));
  };
  const changed = value !== base;
  const f = Math.min(1, value / MAX_DAY);
  const fb = Math.min(1, base / MAX_DAY);
  return (
    <div className="flex flex-col items-center gap-1">
      <span className={`num text-2xs ${changed ? 'text-ink' : 'text-ink-3'}`}>{value === 0 ? 'off' : fmtShortH(value)}</span>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={`${DAY_NAME[idx]} minutes`}
        aria-valuemin={0}
        aria-valuemax={MAX_DAY}
        aria-valuenow={value}
        aria-valuetext={value === 0 ? 'Day off' : formatMin(value)}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) fromY(e.clientY);
        }}
        onKeyDown={onKeyDown}
        className="group relative w-full cursor-ns-resize touch-none select-none overflow-hidden rounded-sm bg-raised outline-none ring-accent focus-visible:ring-2"
        style={{ height }}
      >
        <div
          className={`absolute inset-x-0 bottom-0 transition-[height] duration-150 ease-snappy ${changed ? 'bg-accent/70' : 'bg-ink-4'} group-hover:brightness-125`}
          style={{ height: `${f * 100}%` }}
        />
        {changed && <div aria-hidden className="absolute inset-x-0 h-px bg-ink-2" style={{ bottom: `${fb * 100}%` }} />}
      </div>
      <span className="text-2xs text-ink-3">{DAY_LABEL[idx]}</span>
    </div>
  );
}

const fmtShortH = (min: number) => {
  const h = min / 60;
  return Number.isInteger(h) ? `${h}h` : `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
};

/* ------------------------------------------------------------------ */

function DiffSummary({ current, sim, dirty }: { current: Plan; sim: Plan; dirty: boolean }) {
  if (!dirty) {
    return (
      <div className="border-b border-line px-4 py-4 text-sm text-ink-3">
        Change anything below to preview a new plan on the board. Nothing is saved until you apply.
      </div>
    );
  }
  const a = current.finishDate;
  const b = sim.finishDate;
  const delta = a && b ? diffDays(a, b) : 0;
  const deltaTone = delta < 0 ? 'text-good' : delta > 0 ? 'text-bad' : 'text-ink-3';
  const deltaText = delta === 0 ? 'no change' : `${delta < 0 ? '−' : '+'}${plural(Math.abs(delta), 'day')}`;
  const loadA = Math.round(current.loadFactor * 100);
  const loadB = Math.round(sim.loadFactor * 100);
  const targetMoved = current.targetDate !== sim.targetDate;
  const simSlack = b ? diffDays(b, sim.targetDate) : null;

  return (
    <div className="border-b border-line bg-raised/40 px-4 py-4" aria-live="polite">
      <div className="label">Preview</div>
      {a && b ? (
        <div className="mt-2 text-sm text-ink-2">
          Finish moves from <span className="num text-ink">{formatDate(a, 'short')}</span> to{' '}
          <span className="num text-ink">{formatDate(b, 'short')}</span> <span className={`num ${deltaTone}`}>({deltaText})</span>
        </div>
      ) : (
        <div className="mt-2 text-sm text-ink-2">{finishText(sim)}</div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Delta label="Workload" from={loadText(current)} to={loadText(sim)} better={loadB < loadA} worse={loadB > loadA} />
        <Delta
          label="Target"
          from={formatDate(current.targetDate, 'short')}
          to={formatDate(sim.targetDate, 'short')}
          better={false}
          worse={false}
          same={!targetMoved}
        />
      </div>
      {simSlack !== null && (
        <div className={`mt-3 text-xs ${simSlack >= 0 ? 'text-good' : 'text-bad'}`}>
          {simSlack > 0
            ? `Fits, with ${plural(simSlack, 'day')} spare.`
            : simSlack === 0
              ? 'Fits, finishing on the target day.'
              : `Still ${plural(-simSlack, 'day')} past the target${extraADay(sim) > 0 ? `; needs ${formatMin(extraADay(sim))} more a day.` : '.'}`}
        </div>
      )}
    </div>
  );
}

function Delta({ label, from, to, better, worse, same }: { label: string; from: string; to: string; better: boolean; worse: boolean; same?: boolean }) {
  const tone = better ? 'text-good' : worse ? 'text-bad' : 'text-ink';
  return (
    <div className="min-w-0">
      <div className="text-2xs text-ink-3">{label}</div>
      <div className="num mt-0.5 flex items-center gap-1.5 truncate text-sm">
        {same ? (
          <span className="text-ink-2">{to}</span>
        ) : (
          <>
            <span className="text-ink-3">{from}</span>
            <ArrowRight size={12} strokeWidth={1.75} className="shrink-0 text-ink-4" />
            <span className={tone}>{to}</span>
          </>
        )}
      </div>
    </div>
  );
}
