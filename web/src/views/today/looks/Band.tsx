/**
 * The band: the next task fills the top of the page in its module's colour, with the rest of today and the
 * finish date below. The default look.
 */
import { useMemo, type CSSProperties } from 'react';
import { Check, ExternalLink, Play } from 'lucide-react';
import { useOverallProgress } from '../../../lib/progress';
import { formatMin } from '../../../lib/format';
import { ui } from '../../../lib/ui';
import { agoLabel, dismissResume } from '../../../state/resume';
import { hue } from '../../../components/ui';
import { progressWords, type Row } from '../model';
import { openResumeTarget, useResumeOffer } from '../ResumeCard';
import { RowActions } from '../TaskList';
import type { Hero, HeroAction } from './hero';
import { Rest, Urgent, useClassCount, useRevisitDue } from './parts';
import type { TodayLookProps } from './types';
import { finishWords, lastWeekWords, overWords, totalsWords, yesterdayWords } from './words';
import './band.css';

const ICONS = { play: Play, check: Check, open: ExternalLink } as const;

function Go({ a }: { a: HeroAction }) {
  const Icon = a.icon ? ICONS[a.icon] : null;
  return (
    <button type="button" className="tb-go" onClick={a.run} title={a.title}>
      {Icon && <Icon size={18} strokeWidth={a.icon === 'check' ? 2.75 : 2} className={a.icon === 'play' ? 'fill-current' : ''} aria-hidden />}
      {a.label}
    </button>
  );
}

/** The band itself. The welcome steps use it too, so the first screens already work like Today. */
export function Top({ hero, flash = null, label = 'Next up' }: { hero: Hero; flash?: string | null; label?: string }) {
  // Long titles take two lines; the size follows the longer line so the title always fits its space.
  const n = hero.title.length;
  const two = n > 30;
  const longest = Math.max(two ? Math.ceil(n / 2) + 4 : n, ...hero.title.split(/\s+/).map((w) => w.length));
  const style = { '--tb-n': Math.max(10, longest) } as CSSProperties;
  return (
    <section className="tb-top" aria-label={label} data-two={two || undefined} style={style}>
      <div className="tb-in tb-grid">
        <div className="min-w-0">
          <p className="tb-place">
            {hero.place}
            {hero.late && <strong>, late</strong>}
          </p>
          <h2 className="tb-title">{hero.title}</h2>
          {hero.detail && <p className="tb-detail">{hero.detail}</p>}
        </div>
        {hero.clock ? (
          <div className="tb-num" data-over={hero.clock.over || undefined}>
            <span className="tb-clock">{hero.clock.text}</span>
            {hero.clock.note && <span className="tb-unit block">{hero.clock.note}</span>}
          </div>
        ) : hero.number ? (
          <div className="tb-num" data-long={hero.number.length > 1 || undefined}>
            {hero.number.map((p) => (
              <span key={p.unit} className="whitespace-nowrap">
                {p.n}
                <span className="tb-unit">{p.unit}</span>
              </span>
            ))}
          </div>
        ) : null}
        <div className="tb-acts">
          {hero.primary && <Go a={hero.primary} />}
          {hero.links.map((l) => (
            <button key={l.label} type="button" className="tb-link" onClick={l.run} title={l.title} disabled={!l.run} aria-disabled={!l.run}>
              {l.label}
            </button>
          ))}
          {flash && (
            <span className="tb-flash" role="status">
              {flash}
            </span>
          )}
        </div>
      </div>
      {hero.progress && (
        <div
          className="tb-bar"
          role="progressbar"
          aria-label={hero.progress.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(hero.progress.value * 100)}
        >
          <i style={{ width: `${hero.progress.value * 100}%` }} />
        </div>
      )}
    </section>
  );
}

function noteOf(row: Row): string | null {
  if (row.done) return null;
  if (row.kind === 'lecture') {
    if (row.coverageNote) return row.coverageNote;
    return row.watchedFraction > 0.01 && row.watchedFraction < 0.99 ? progressWords(row) : null;
  }
  return row.part && row.part.n > 1 ? `part ${row.part.k} of ${row.part.n}` : null;
}

function Line({ row, i, p }: { row: Row; i: number; p: TodayLookProps }) {
  const on = p.selected === i;
  const t = p.timer;
  const running = t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;
  const note = noteOf(row);
  return (
    <li role="option" aria-selected={on} data-row-selected={on || undefined} data-done={row.done || undefined} data-live={running || undefined} className="tb-row" onClick={() => p.onSelect(i)}>
      <button
        type="button"
        role="checkbox"
        aria-checked={row.done}
        aria-label={row.done ? `Mark ${row.title} not done` : `Mark ${row.title} done`}
        title={row.done ? 'Not done after all' : 'Mark done'}
        className="tb-tick"
        data-sheet={row.kind === 'sheet' || undefined}
        style={{ '--tb-dot': hue(row.color) } as CSSProperties}
        onClick={(e) => {
          e.stopPropagation();
          p.onToggle(row);
        }}
      >
        <span>
          <Check size={13} strokeWidth={3.25} aria-hidden />
        </span>
      </button>
      <span className="tb-name">
        <span className="truncate">{row.title}</span>
        {row.late && !row.done && <span className="tb-late">late</span>}
        {note && <span className="tb-note">{note}</span>}
      </span>
      <span className="tb-mod">{row.moduleName}</span>
      <span className="tb-tools">
        <RowActions row={row} running={running} elapsedSec={t.elapsedSec} onStop={p.onStop} />
      </span>
      <span className="tb-min">{formatMin(row.minutes)}</span>
    </li>
  );
}

function Aside({ p }: { p: TodayLookProps }) {
  const { progress } = useOverallProgress();
  const f = finishWords(p.plan, progress);
  const { state, model } = p;
  const yesterday = useMemo(() => yesterdayWords(state, model.today, p.plan, p.watch), [state, model.today, p.plan, p.watch]);
  const lastWeek = useMemo(() => lastWeekWords(state, model.today), [state, model.today]);
  const revisit = useRevisitDue(state, model.today);
  const classes = useClassCount(state, model.today);
  return (
    <aside className="tb-aside" aria-label="Finish date">
      <button type="button" className="tb-finish" onClick={ui.openProgress} title="Show progress by module">
        <span className="tb-quiet block">Finishing</span>
        <span className="tb-date">{f.date ?? 'No date yet'}</span>
        <span className="tb-spare" data-tone={f.tone}>
          {f.spare}
        </span>
        <span className="tb-line" aria-hidden>
          <i style={{ width: `${f.doneFraction * 100}%` }} />
        </span>
        <span className="tb-pair">
          <span>{f.done}</span>
          <span className="tb-quiet">{f.left}</span>
        </span>
      </button>
      <div className="tb-lines">
        {yesterday && <span>{yesterday}</span>}
        {lastWeek && <a href="#/recap">{lastWeek}</a>}
        {revisit > 0 && <a href="#/revisit">{revisit === 1 ? '1 thing to revisit' : `${revisit} things to revisit`}</a>}
        {classes > 0 && (
          <button type="button" onClick={() => document.getElementById('today-rest')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>
            {classes === 1 ? '1 class today' : `${classes} classes today`}
          </button>
        )}
      </div>
    </aside>
  );
}

function Offer({ skip }: { skip: TodayLookProps['heroRef'] }) {
  const card = useResumeOffer(skip);
  if (!card) return null;
  const ago = agoLabel(card.at, Date.now());
  return (
    <div className="tb-offer" role="region" aria-label="Pick up where you left off">
      <span className="min-w-0 truncate">
        <span className="tb-quiet">{ago[0].toUpperCase() + ago.slice(1)} you were on </span>
        {card.title}
      </span>
      <button type="button" onClick={() => openResumeTarget(card.target)}>
        Resume
      </button>
      <button type="button" className="tb-quiet" onClick={() => dismissResume(card.key)}>
        Not now
      </button>
    </div>
  );
}

export function BandToday(p: TodayLookProps) {
  const { model, rows } = p;
  const over = overWords(model);
  const firstSheet = rows.findIndex((r) => r.kind === 'sheet');
  const open = model.rows.some((r) => !r.done);
  return (
    <div className="tb">
      <Top hero={p.hero} flash={p.flash} />
      <div className="tb-in tb-body">
        <Offer skip={p.heroRef} />
        <Urgent p={p} className="tb-urgent" />
        {model.status !== 'caught-up' && (
          <div className="tb-cols">
            <section aria-label="Today's list" className="min-w-0">
              <div className="tb-head">
                <h2>{p.hero.state === 'day-done' ? 'Today' : 'Then today'}</h2>
                <p>
                  <span>{totalsWords(model)}</span>
                  {p.shortDayMin != null ? (
                    <>
                      <span>Short day, {formatMin(p.shortDayMin)}</span>
                      <button type="button" onClick={p.onShortDay}>
                        Change
                      </button>
                      <button type="button" onClick={p.onUndoShortDay}>
                        Undo
                      </button>
                    </>
                  ) : open ? (
                    <button type="button" onClick={p.onShortDay}>
                      Short on time?
                    </button>
                  ) : null}
                  <button type="button" onClick={p.onCooked}>
                    I'm cooked
                  </button>
                </p>
              </div>
              {over && <p className="tb-over">{over}</p>}
              {rows.length > 0 ? (
                <ul role="listbox" aria-label="Today's tasks" className="tb-list">
                  {rows.map((r, i) => (
                    <Line key={r.key} row={r} i={i} p={p} />
                  )).flatMap((el, i) => (i === firstSheet && i > 0 ? [<li key="gap" role="presentation" aria-hidden className="tb-gap" />, el] : [el]))}
                </ul>
              ) : (
                <p className="tb-quiet mt-3">{p.hero.state === 'day-done' ? 'Nothing on the list.' : 'Nothing else. This is the last one today.'}</p>
              )}
            </section>
            <Aside p={p} />
          </div>
        )}
        <Rest p={p} className="tb-rest" />
      </div>
    </div>
  );
}
