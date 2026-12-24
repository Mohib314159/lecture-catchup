/**
 * The tear-off pad: the task you are on is one big sheet, the rest of today is the paper underneath with each
 * strip as thick as its minutes, and finishing a task tears the top sheet off.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Check, ExternalLink, Pause, Play } from 'lucide-react';
import { useOverallProgress } from '../../../lib/progress';
import { formatDate, formatMin } from '../../../lib/format';
import { ui } from '../../../lib/ui';
import { agoLabel, dismissResume } from '../../../state/resume';
import { progressWords, type Row } from '../model';
import { openResumeTarget, useResumeOffer } from '../ResumeCard';
import { RowActions } from '../TaskList';
import type { Hero, HeroAction } from './hero';
import { paperOf, stripStack } from './pad';
import { Rest, Urgent, useClassCount, useRevisitDue } from './parts';
import type { TodayLookProps } from './types';
import { finishWords, overWords, totalsWords, yesterdayWords } from './words';
import '@fontsource/besley/latin-900.css';
import '@fontsource/albert-sans/latin-400.css';
import '@fontsource/albert-sans/latin-500.css';
import '@fontsource/albert-sans/latin-600.css';
import '@fontsource/albert-sans/latin-700.css';
import './pad.css';

const ICONS = { play: Play, check: Check, open: ExternalLink } as const;

function usePaper(p: TodayLookProps) {
  const order = p.state.modules.filter((m) => !m.archived);
  return (moduleId?: string, color?: string) => paperOf(color, order.findIndex((m) => m.id === moduleId));
}

function Go({ a }: { a: HeroAction }) {
  const Icon = a.label === 'Pause' ? Pause : a.icon ? ICONS[a.icon] : null;
  return (
    <button type="button" className="pd-go" onClick={a.run} title={a.title}>
      {Icon && <Icon size={20} strokeWidth={a.icon === 'check' ? 3 : 2} className={a.icon === 'play' ? 'fill-current' : ''} aria-hidden />}
      {a.label}
    </button>
  );
}

/** The folded corner: the Done button. Under the fold you can see the next sheet. */
function Corner({ a, under }: { a: HeroAction; under: string }) {
  return (
    <button type="button" className="pd-corner" aria-label="Mark done" title={a.title} onClick={a.run}>
      <svg aria-hidden viewBox="0 0 176 176">
        <path d="M176 0V176H0z" fill={under} />
        <path className="pd-fold" d="M176 0L0 176C16 120 26 70 22 22C70 26 120 16 176 0z" />
      </svg>
      <span>Done</span>
    </button>
  );
}

function Sheet({ hero, date, color, under, flash }: { hero: Hero; date: string; color: string; under: string; flash: string | null }) {
  // Long titles take two lines; the size follows the longer line so the title fits its space.
  const n = hero.title.length;
  const two = n > 26;
  const longest = Math.max(two ? Math.ceil(n / 2) + 3 : n, ...hero.title.split(/\s+/).map((w) => w.length));
  const done = hero.links.find((l) => l.label === 'Mark done');
  const links = hero.links.filter((l) => l !== done);
  const time = hero.number?.map((x) => `${x.n} ${x.unit}`).join(' ');
  return (
    <section
      className="pd-sheet"
      aria-label="Next up"
      data-two={two || undefined}
      data-long={n > 40 || undefined}
      data-corner={done ? true : undefined}
      style={{ background: color, '--pd-n': Math.max(9, longest) } as CSSProperties}
    >
      <p className="pd-place">
        <span>
          {hero.place}
          {hero.late && <strong>, late</strong>}
        </span>
        <span>{date}</span>
      </p>
      <div className="pd-main">
        <div className="min-w-0">
          <h2 className="pd-title">{hero.title}</h2>
          {(time || hero.detail) && (
            <p className="pd-detail">
              {time && <strong>{time}. </strong>}
              {hero.detail}
            </p>
          )}
        </div>
        {hero.clock && (
          <p className="pd-clock" data-over={hero.clock.over || undefined}>
            <span>{hero.clock.text}</span>
            {hero.clock.note}
          </p>
        )}
      </div>
      <div className="pd-acts">
        {hero.primary && <Go a={hero.primary} />}
        {links.map((l) => (
          <button key={l.label} type="button" className="pd-link" onClick={l.run} title={l.title} disabled={!l.run}>
            {l.label}
          </button>
        ))}
        {flash && (
          <span className="pd-flash" role="status">
            {flash}
          </span>
        )}
      </div>
      {done && <Corner a={done} under={under} />}
      {hero.progress && (
        <div className="pd-bar" role="progressbar" aria-label={hero.progress.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hero.progress.value * 100)}>
          <i style={{ width: `${hero.progress.value * 100}%` }} />
        </div>
      )}
    </section>
  );
}

interface Torn {
  key: number;
  title: string;
  color: string;
}

/** The sheet that was just finished, falling off. Decoration only: it takes no clicks. */
function useTear(p: TodayLookProps, color: string) {
  const [torn, setTorn] = useState<Torn | null>(null);
  const doneOf = (ref: TodayLookProps['heroRef']) => (ref ? p.rows.filter((r) => r.done && r.kind === ref.kind && r.refId === ref.refId).length : 0);
  const prev = useRef({ ref: p.heroRef, title: p.hero.title, color, done: doneOf(p.heroRef) });
  useLayoutEffect(() => {
    const was = prev.current;
    if (doneOf(was.ref) > was.done) setTorn((t) => ({ key: (t?.key ?? 0) + 1, title: was.title, color: was.color }));
    prev.current = { ref: p.heroRef, title: p.hero.title, color, done: doneOf(p.heroRef) };
  });
  useEffect(() => {
    if (!torn) return;
    const t = setTimeout(() => setTorn(null), 450);
    return () => clearTimeout(t);
  }, [torn]);
  return torn;
}

function useWindowHeight() {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return h;
}

function noteOf(row: Row): string {
  const out = [row.moduleName];
  if (row.late) out.push('late');
  if (row.kind === 'sheet') {
    if (row.part && row.part.n > 1) out.push(`part ${row.part.k} of ${row.part.n}`);
  } else if (row.coverageNote) out.push(row.coverageNote);
  else if (row.watchedFraction > 0.01 && row.watchedFraction < 0.99) out.push(progressWords(row));
  else if (row.lecture && row.module) out.push(`${formatMin(row.lecture.durationMin)} at ${Number(row.module.playbackSpeed.toFixed(2))}×`);
  return out.join(', ');
}

function Tick({ row, onToggle }: { row: Row; onToggle: (r: Row) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={row.done}
      aria-label={row.done ? `Mark ${row.title} not done` : `Mark ${row.title} done`}
      title={row.done ? 'Put this sheet back' : 'Mark done'}
      className="pd-tick"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(row);
      }}
    >
      <span>
        <Check size={11} strokeWidth={4} aria-hidden />
      </span>
    </button>
  );
}

/** The latest finished task, for the Undo button. */
function lastDone(rows: Row[]): Row | undefined {
  const at = (r: Row) => Number(r.entry?.at) || Date.parse(r.lecture?.doneAt ?? r.sheet?.doneAt ?? '') || 0;
  return rows.filter((r) => r.done).sort((a, b) => at(a) - at(b)).pop();
}

/** The rest of today: a strip for each task still to do, then the ones already torn off. */
function Stack({ p }: { p: TodayLookProps }) {
  const paper = usePaper(p);
  const height = useWindowHeight();
  const [all, setAll] = useState(false);
  const open = p.rows.filter((r) => !r.done);
  const { heights, folded } = stripStack(
    open.map((r) => r.minutes),
    height / 3,
  );
  const show = all || p.selected >= heights.length ? open.length : heights.length;
  const undo = lastDone(p.rows);
  const t = p.timer;
  return (
    <section aria-label="Today's list">
      <ul role="listbox" aria-label="Today's tasks" className="pd-stack">
        {p.rows.map((row, i) => {
          const on = p.selected === i;
          const running = t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;
          const base = { role: 'option', 'aria-selected': on, 'data-row-selected': on || undefined, onClick: () => p.onSelect(i) } as const;
          if (row.done)
            return (
              <li key={row.key} {...base} className="pd-stub">
                <Tick row={row} onToggle={p.onToggle} />
                <span>{row.title}</span>
              </li>
            );
          if (i >= show) return null;
          return (
            <li
              key={row.key}
              {...base}
              className="pd-strip"
              data-live={running || undefined}
              style={{ background: paper(row.moduleId, row.module?.color), '--pd-h': `${heights[i] ?? 26}px`, '--pd-i': Math.min(i + 1, 8) } as CSSProperties}
            >
              <span className="pd-name">
                <span className="pd-what">{row.title}</span>
                <span className="pd-mod">{noteOf(row)}</span>
              </span>
              <span className="pd-tools">
                <RowActions row={row} running={running} elapsedSec={t.elapsedSec} onStop={p.onStop} />
              </span>
              <span className="pd-min">{formatMin(row.minutes)}</span>
              <Tick row={row} onToggle={p.onToggle} />
            </li>
          );
        }).flatMap((el, i) => (i === open.length && i < p.rows.length ? [<More key="more" />, <li key="torn" role="presentation" className="pd-torn">Torn off</li>, el] : [el]))}
        {open.length === p.rows.length && <More />}
        {undo && (
          <li role="presentation">
            <button type="button" className="pd-undo" title={`Put ${undo.title} back`} onClick={() => p.onToggle(undo)}>
              Undo
            </button>
          </li>
        )}
      </ul>
    </section>
  );

  function More() {
    if (folded === 0) return null;
    const rest = open.slice(heights.length).reduce((a, r) => a + r.minutes, 0);
    return (
      <li role="presentation" className="pd-more">
        <button type="button" onClick={() => setAll(show < open.length)} aria-expanded={show === open.length}>
          {show < open.length ? `and ${folded} more, ${formatMin(rest)}` : 'Fold these away'}
        </button>
      </li>
    );
  }
}

function Foot({ p }: { p: TodayLookProps }) {
  const { progress } = useOverallProgress();
  const f = finishWords(p.plan, progress);
  const { state, model } = p;
  const paper = usePaper(p);
  const yesterday = useMemo(() => yesterdayWords(state, model.today, p.plan, p.watch), [state, model.today, p.plan, p.watch]);
  const revisit = useRevisitDue(state, model.today);
  const classes = useClassCount(state, model.today);
  const card = useResumeOffer(p.heroRef);
  const over = overWords(model);
  const done = model.rows.filter((r) => r.done).length;
  const open = model.rows.length > done;
  const below = () => document.getElementById('pd-below')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  return (
    <div className="pd-foot">
      <aside aria-label="Finish date">
        <p>
          <button type="button" className="pd-finish" onClick={ui.openProgress} title="Show progress by module">
            {f.date ? `Finish ${f.date}` : 'No finish date yet'}
          </button>
          <span data-tone={f.tone}>, {f.spare.replace(/^[A-Z]/, (c) => c.toLowerCase())}.</span> {f.done}, {f.left}
        </p>
        <p>
          {model.rows.length > 0 && <span>{`${done} of ${model.rows.length} done. ${totalsWords(model)}. `}</span>}
          {p.shortDayMin != null ? (
            <>
              Short day, {formatMin(p.shortDayMin)}.{' '}
              <button type="button" className="pd-u" onClick={p.onShortDay}>
                Change
              </button>{' '}
              <button type="button" className="pd-u" onClick={p.onUndoShortDay}>
                Undo short day
              </button>
            </>
          ) : open ? (
            <button type="button" className="pd-u" onClick={p.onShortDay}>
              Short on time?
            </button>
          ) : null}
        </p>
        {over && <p data-tone="warn">{over}</p>}
      </aside>
      <div>
        {card && (
          <p className="pd-offer" role="region" aria-label="Pick up where you left off">
            <span className="pd-clip">
              {agoLabel(card.at, Date.now()).replace(/^./, (c) => c.toUpperCase())} you were on {card.title}
            </span>
            <button type="button" className="pd-u" onClick={() => openResumeTarget(card.target)}>
              Resume
            </button>
            <button type="button" onClick={() => dismissResume(card.key)}>
              Not now
            </button>
          </p>
        )}
        {yesterday && <p>{yesterday}</p>}
        <p className="pd-links">
          {revisit > 0 && <a href="#/revisit">Revisit, {revisit} due</a>}
          {classes > 0 && (
            <button type="button" className="pd-u" onClick={below}>
              {classes === 1 ? '1 class today' : `${classes} classes today`}
            </button>
          )}
          {p.risks.length > 0 && (
            <button type="button" className="pd-u" data-tone="warn" onClick={below}>
              {p.risks.length === 1 ? '1 deadline at risk' : `${p.risks.length} deadlines at risk`}
            </button>
          )}
        </p>
      </div>
      <ul className="pd-mods" aria-label="Lectures left by module">
        {progress.modules.map((m) => (
          <li key={m.id}>
            <a href="#/backlog">
              <i style={{ background: paper(m.id, m.color) }} aria-hidden />
              {m.name} {m.lecturesLeft}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function PadToday(p: TodayLookProps) {
  const { model, hero } = p;
  const paper = usePaper(p);
  const row = p.heroRef && (p.state.lectures.find((l) => l.id === p.heroRef!.refId) ?? p.state.sheets.find((s) => s.id === p.heroRef!.refId));
  const module = row ? p.modules.get(row.moduleId) : undefined;
  // A finished or empty day is a plain white sheet.
  const color = module && (hero.state === 'next' || hero.state === 'timing' || (hero.state === 'session' && hero.color)) ? paper(module.id, module.color) : '#ffffff';
  const next = p.rows.find((r) => !r.done);
  const torn = useTear(p, color);
  return (
    <div className="pd">
      <div className="pd-page">
        <div className="pd-binding" aria-hidden>
          <i />
          <i />
        </div>
        <div className="pd-top">
          <Sheet hero={hero} date={formatDate(model.today, 'short')} color={color} under={next ? paper(next.moduleId, next.module?.color) : 'rgb(var(--c-canvas))'} flash={p.flash} />
          {torn && (
            <div key={torn.key} className="pd-tear" style={{ background: torn.color }} aria-hidden>
              <span>{torn.title}</span>
            </div>
          )}
        </div>
        {model.status !== 'caught-up' && <Stack p={p} />}
        {model.status !== 'caught-up' && <Foot p={p} />}
      </div>
      <div className="pd-below" id="pd-below">
        <Urgent p={p} />
        <Rest p={p} />
      </div>
    </div>
  );
}
