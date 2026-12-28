/**
 * Settings for lecture tracking on Echo360 (prefs.tracking) and playback speed (prefs.playback).
 * The extension reads these from lc:state on every lesson page load.
 */
import { edgeMinutes, introModeOf, prefsOf, type IntroMode, type Module, type Preferences } from '@core';
import { ChevronRight } from 'lucide-react';
import { actions, mutate, useAppState } from '../../../state/store';
import { Segmented, ModuleDot } from '../../../components/ui';
import { Row, Section } from '../parts';

type Tracking = Preferences['tracking'];
type Playback = Preferences['playback'];

function setTracking(patch: Partial<Tracking>) {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, tracking: { ...p.tracking, ...patch } } };
  });
}

function setPlayback(patch: Partial<Playback>) {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, playback: { ...p.playback, ...patch } } };
  });
}

const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

/** Options for a Segmented control, always including the current value so it stays selectable. */
function withCurrent(values: number[], current: number, label: (v: number) => string) {
  const all = values.includes(current) ? values : [...values, current].sort((a, b) => a - b);
  return all.map((v) => ({ value: String(v), label: label(v) }));
}

const INTRO_MODES: { value: IntroMode; label: string }[] = [
  { value: 'auto', label: 'Skip it' },
  { value: 'button', label: 'Show a button' },
  { value: 'off', label: 'Off' },
];
const EDGE_MIN = [2, 3, 5, 8, 10];

/** Set or clear one module's intro / outro minutes (undefined = use the default again). */
function setModuleEdge(moduleId: string, key: 'introMin' | 'outroMin', value: number | undefined) {
  mutate((s) => {
    const p = prefsOf(s);
    const all = { ...p.tracking.moduleOverrides };
    const own = { ...all[moduleId], [key]: value };
    if (own.introMin === undefined) delete own.introMin;
    if (own.outroMin === undefined) delete own.outroMin;
    if (Object.keys(own).length) all[moduleId] = own;
    else delete all[moduleId];
    return { ...s, prefs: { ...p, tracking: { ...p.tracking, moduleOverrides: all } } };
  });
}

/** Minutes for one end of one module's recordings; the first choice follows the default. */
function EdgeSelect({ module: m, edge, tracking }: { module: Module; edge: 'introMin' | 'outroMin'; tracking: Tracking }) {
  const own = tracking.moduleOverrides?.[m.id]?.[edge];
  const base = edgeMinutes(tracking)[edge];
  return (
    <select
      aria-label={`${edge === 'introMin' ? 'Intro' : 'Outro'} length for ${m.name}`}
      className="input num w-[160px]"
      value={own === undefined ? '' : String(own)}
      onChange={(e) => setModuleEdge(m.id, edge, e.target.value === '' ? undefined : Number(e.target.value))}
    >
      <option value="">Default ({base === 0 ? 'none' : `${base} min`})</option>
      {withCurrent([0, ...EDGE_MIN], own ?? base, (v) => (v === 0 ? 'None' : `${v} min`)).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4];
const fmtSpeed = (v: number) => `${v}×`;

export default function TrackingSection() {
  const prefs = useAppState((s) => s.prefs);
  const modules = useAppState((s) => s.modules);
  const { tracking: t, playback: pb } = prefsOf({ prefs });
  const active = modules.filter((m) => !m.archived);
  const introMode = introModeOf(t);
  const introMin = t.skipIntroMin || 5;
  const hasOutro = t.finalWindowMin > 0;

  return (
    <Section
      title="Lecture tracking"
      hint="How Echo360 lectures count as watched and finished. Watched coverage and your own ticks are kept separately."
    >
      <Row
        label="Auto-complete at coverage"
        help="A lecture completes by itself, when it ends or you leave it, once this share of it has actually been played. Skipping ahead never counts as watching."
      >
        <Segmented
          size="sm"
          options={withCurrent([0.8, 0.85, 0.9, 0.95, 1], t.coverageThreshold, (v) => `${Math.round(v * 100)}%`)}
          value={String(t.coverageThreshold)}
          onChange={(v) => setTracking({ coverageThreshold: Number(v) })}
        />
      </Row>
      <Row
        label="Leave intro and outro out of the watched %"
        help="100% then means you played everything in between."
      >
        <Segmented size="sm" options={ON_OFF} value={t.contentCoverage === false ? 'off' : 'on'} onChange={(v) => setTracking({ contentCoverage: v === 'on' })} />
      </Row>
      <Row
        label="Intro"
        help={
          introMode === 'button'
            ? 'A Skip intro button appears on the player while the intro plays. Nothing moves until you press it.'
            : introMode === 'auto'
              ? 'A fresh start jumps past the intro, with an undo on the player. Resuming never skips.'
              : 'Recordings start from the beginning.'
        }
      >
        <Segmented
          size="sm"
          options={INTRO_MODES}
          value={introMode}
          // Old settings used 0 minutes for "off": give the intro a length again when it is turned on.
          onChange={(v) => setTracking({ introMode: v as IntroMode, ...(v !== 'off' && !t.skipIntroMin ? { skipIntroMin: 5 } : {}) })}
        />
      </Row>
      <Row label="Intro length" help="Only for recordings longer than 15 minutes. One lecture can have its own: press Lecture starts here (or Lecture ends here, later on) under More on the player.">
        <div className={introMode === 'off' ? 'opacity-50 pointer-events-none' : ''} aria-disabled={introMode === 'off'}>
          <Segmented
            size="sm"
            options={withCurrent([2, 5, 8], introMin, (v) => `${v} min`)}
            value={String(introMin)}
            onChange={(v) => setTracking({ skipIntroMin: Number(v) })}
          />
        </div>
      </Row>
      <Row
        label="Outro length"
        help="Off: a lecture runs to its real end. Set it only if the last minutes are never teaching, and a lecture counts as finished once you reach them. Short recordings use at most their last quarter."
      >
        <Segmented
          size="sm"
          options={withCurrent([0, 2, 3, 5, 10], t.finalWindowMin, (v) => (v === 0 ? 'Off' : `${v} min`))}
          value={String(t.finalWindowMin)}
          onChange={(v) => setTracking({ finalWindowMin: Number(v) })}
        />
      </Row>
      {hasOutro && (
        <Row label="Offer Mark complete in the outro" help="It moves to the front of the buttons on the player when you reach it. Nothing opens by itself.">
          <Segmented size="sm" options={ON_OFF} value={t.finalWindowPrompt ? 'on' : 'off'} onChange={(v) => setTracking({ finalWindowPrompt: v === 'on' })} />
        </Row>
      )}
      <Row
        label="Auto-tick at the end"
        help={`Mark the lecture complete when you reach ${hasOutro ? 'the outro' : 'the end of the recording'}, with an Undo on the player. A lecture you undo is never auto-ticked again.`}
      >
        <Segmented size="sm" options={ON_OFF} value={t.autoTickFinalWindow ? 'on' : 'off'} onChange={(v) => setTracking({ autoTickFinalWindow: v === 'on' })} />
      </Row>
      <Row
        label="Auto-tick needs prior watching"
        help={
          t.autoTickFinalWindow
            ? 'How much of the recording must have been played before the auto-tick fires. "Position only" ticks on reaching the end alone.'
            : 'Applies when auto-tick is on.'
        }
      >
        <div className={t.autoTickFinalWindow ? '' : 'opacity-50 pointer-events-none'} aria-disabled={!t.autoTickFinalWindow}>
          <Segmented
            size="sm"
            options={withCurrent([0, 0.25, 0.5, 0.75], t.autoTickMinCoverage, (v) => (v === 0 ? 'Position only' : `${Math.round(v * 100)}%`))}
            value={String(t.autoTickMinCoverage)}
            onChange={(v) => setTracking({ autoTickMinCoverage: Number(v) })}
          />
        </div>
      </Row>

      {active.length > 0 && (
        <details className="group rounded border border-line">
          <summary className="flex h-11 cursor-pointer list-none items-center justify-between px-3 text-sm text-ink [&::-webkit-details-marker]:hidden">
            Intro and outro per module
            <ChevronRight size={16} strokeWidth={1.75} className="text-ink-3 transition-transform duration-150 group-open:rotate-90" />
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {active.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 text-sm">
                <span className="flex min-w-0 flex-1 basis-28 items-center gap-2">
                  <ModuleDot color={m.color} />
                  <span className="truncate text-ink">{m.code ? `${m.code} ` : ''}{m.name}</span>
                </span>
                <span className="flex items-center gap-2 text-ink-3">
                  Intro <EdgeSelect module={m} edge="introMin" tracking={t} />
                  <span className="ml-1">Outro</span> <EdgeSelect module={m} edge="outroMin" tracking={t} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Row label="Go to the next lecture automatically" help={`On: when you reach ${hasOutro ? 'the outro' : 'the end of the recording'}, count down and open the next lecture. Either way, Next lecture stands by the dot on the player for the last 5 minutes.`}>
        <Segmented size="sm" options={ON_OFF} value={(t.autoAdvance ?? false) ? 'on' : 'off'} onChange={(v) => setTracking({ autoAdvance: v === 'on' })} />
      </Row>
      <Row label="Countdown length" help="Seconds before the next lecture opens.">
        <div className={(t.autoAdvance ?? false) ? '' : 'opacity-50 pointer-events-none'} aria-disabled={!(t.autoAdvance ?? false)}>
          <Segmented
            size="sm"
            options={withCurrent([3, 8, 15], t.autoAdvanceDelaySec ?? 8, (v) => `${v} s`)}
            value={String(t.autoAdvanceDelaySec ?? 8)}
            onChange={(v) => setTracking({ autoAdvanceDelaySec: Number(v) })}
          />
        </div>
      </Row>

      <Row label="Minutes left on the lecture dot" help="Off: the dot is just a face, and the time left shows when you point at it.">
        <Segmented size="sm" options={ON_OFF} value={t.minutesOnDot ? 'on' : 'off'} onChange={(v) => setTracking({ minutesOnDot: v === 'on' })} />
      </Row>

      <div className="border-t border-line pt-5 space-y-5">
        <Row
          label="Use each module's speed"
          help="When a lecture opens, set the player to its module's speed. Off keeps the speed you used last. You can still change speed on the player."
        >
          <Segmented size="sm" options={ON_OFF} value={pb.applyModuleSpeed ? 'on' : 'off'} onChange={(v) => setPlayback({ applyModuleSpeed: v === 'on' })} />
        </Row>
        <Row label="Default speed" help="Used for lectures whose module has no speed of its own.">
          <select
            aria-label="Default playback speed"
            className="input num"
            value={String(pb.defaultSpeed)}
            onChange={(e) => setPlayback({ defaultSpeed: Number(e.target.value) })}
          >
            {withCurrent(SPEEDS, pb.defaultSpeed, fmtSpeed).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Row>
        {pb.applyModuleSpeed && active.length > 0 && (
          <div>
            <div className="text-sm text-ink mb-2">Speed per module</div>
            <ul className="divide-y divide-line border border-line rounded">
              {active.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 px-3 h-10 text-sm">
                  <span className="flex items-center gap-2 min-w-0">
                    <ModuleDot color={m.color} />
                    <span className="truncate text-ink">{m.code ? `${m.code} ` : ''}{m.name}</span>
                  </span>
                  <select
                    aria-label={`Playback speed for ${m.name}`}
                    className="input num"
                    value={String(m.playbackSpeed > 0 ? m.playbackSpeed : pb.defaultSpeed)}
                    onChange={(e) => actions.updateModule(m.id, { playbackSpeed: Number(e.target.value) })}
                  >
                    {withCurrent(SPEEDS, m.playbackSpeed > 0 ? m.playbackSpeed : pb.defaultSpeed, fmtSpeed).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
            <p className="text-xs text-ink-3 mt-2">Module speeds also drive the plan's time estimates.</p>
          </div>
        )}
      </div>
    </Section>
  );
}
