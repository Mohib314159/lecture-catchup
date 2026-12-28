/**
 * Today typeset like a LaTeX paper: an abstract with the finish date, the task you are on as section 1, the rest
 * of the day as numbered sections with dotted leaders, footnotes, and Done as the box that closes a proof.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import type { Lecture } from '@core';
import { useOverallProgress } from '../../../lib/progress';
import { formatDate, formatMin } from '../../../lib/format';
import { ui } from '../../../lib/ui';
import { agoLabel, dismissResume } from '../../../state/resume';
import { openResumeTarget, useResumeOffer } from '../ResumeCard';
import { RowActions } from '../TaskList';
import type { HeroAction } from './hero';
import { Rest, Urgent, useClassCount, useRevisitDue } from './parts';
import { sections, statementOf, type Numbered } from './proofModel';
import type { TodayLookProps } from './types';
import { finishWords, lastWeekWords, lastDone, overWords, rowNote, totalsWords, yesterdayWords } from './words';
import './proofNav';
import './proof.css';

/** Goes up each time a task is finished, so the box can be seen filling even as the next task arrives. */
function useInk(done: number) {
  const [ink, setInk] = useState(0);
  const prev = useRef(done);
  useLayoutEffect(() => {
    if (done > prev.current) setInk((n) => n + 1);
    prev.current = done;
  }, [done]);
  useEffect(() => {
    if (!ink) return;
    const t = setTimeout(() => setInk(0), 450);
    return () => clearTimeout(t);
  }, [ink]);
  return ink;
}

function Link({ a }: { a: HeroAction }) {
  return (
    <button type="button" className="pf-ref" onClick={a.run} title={a.title} disabled={!a.run}>
      {a.label}
    </button>
  );
}

/** Section 1: the one thing to do now, stated like a theorem and followed by its "proof". */
function Current({ p }: { p: TodayLookProps }) {
  const { hero, state, model } = p;
  const ref = p.heroRef;
  const item = ref && (ref.kind === 'lecture' ? state.lectures.find((l) => l.id === ref.refId) : state.sheets.find((s) => s.id === ref.refId));
  const task = item && (hero.state === 'next' || hero.state === 'timing' || hero.state === 'session');
  const module = item ? p.modules.get(item.moduleId) : undefined;
  const st = task && module ? statementOf({ kind: ref.kind, title: hero.title, moduleName: module.name, lecture: ref.kind === 'lecture' ? (item as Lecture) : undefined }) : { head: hero.title };

  const all = [...(hero.primary ? [hero.primary] : []), ...hero.links];
  const done = all.find((a) => a.label === 'Mark done');
  const primary = hero.primary === done ? undefined : hero.primary;
  const links = hero.links.filter((a) => a !== done);
  const finished = p.rows.filter((r) => r.done).length;
  const ink = useInk(finished);
  const undo = lastDone(p.rows);
  const qed = hero.state === 'day-done' || hero.state === 'caught-up';

  const resume = primary?.label.startsWith('Resume at');
  const heading =
    hero.state === 'next'
      ? resume || hero.progress
        ? 'Carry on'
        : 'Next'
      : hero.state === 'timing'
        ? 'In progress'
        : hero.state === 'session'
          ? hero.place.split('.')[0]
          : hero.state === 'day-done'
            ? model.rows.length > 0
              ? 'Done for today'
              : 'No work today'
            : 'Conclusion';
  const time = hero.number?.map((x) => `${x.n} ${x.unit}`).join(' ');
  const about = [
    // A lecture's heading already says its module.
    task && module && ref.kind === 'sheet' ? `${module.name}${hero.place.match(/, part .*/)?.[0] ?? ''}.` : '',
    time ? `${time}.` : '',
    hero.detail,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section aria-label="Next up" className="pf-now">
      <h2 className="pf-h">
        <span>1</span>
        {heading}
      </h2>
      <p className="pf-statement">
        <strong>{st.head}</strong>
        {st.name && <> ({st.name})</>}
        {hero.state === 'day-done' && model.rows.length > 0 && ` (${finished} of ${model.rows.length})`}
        <strong>.</strong> <em>{about}</em>
        {hero.late && <em className="pf-late"> Late.</em>}
      </p>
      <div className="pf-proof">
        <em className="pf-word">Proof.</em>
        {hero.clock && (
          <p className="pf-clock">
            <strong data-over={hero.clock.over || undefined}>{hero.clock.text}</strong> {hero.clock.note}
          </p>
        )}
        {primary && (
          <button type="button" className="pf-go" onClick={primary.run} title={primary.title}>
            {primary.icon === 'play' && <Play size={15} className="fill-current" aria-hidden />}
            {primary.label.replace('Resume at', 'Carry on from')}
          </button>
        )}
        {links.map((a) => (
          <Link key={a.label} a={a} />
        ))}
        {p.flash && (
          <span className="pf-flash" role="status">
            {p.flash}
          </span>
        )}
        <span className="pf-end">
          {undo && (
            <button type="button" className="pf-ref" title={`Put ${undo.title} back`} onClick={() => p.onToggle(undo)}>
              Undo
            </button>
          )}
          {done ? (
            <button type="button" className="pf-qed" aria-label="Mark done" title={done.title} onClick={done.run}>
              Done
              <span className="pf-box">{ink > 0 && <i key={ink} className="pf-ink" />}</span>
            </button>
          ) : qed ? (
            <span className="pf-qed" role="img" aria-label="QED">
              <span className="pf-box" data-full />
            </span>
          ) : null}
        </span>
      </div>
    </section>
  );
}

function Line({ p, x }: { p: TodayLookProps; x: Numbered }) {
  const { row, index, number } = x;
  const on = p.selected === index;
  const t = p.timer;
  const running = t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;
  const note = rowNote({ ...row, late: false });
  return (
    <li role="option" aria-selected={on} data-row-selected={on || undefined} data-done={row.done || undefined} data-live={running || undefined} className="pf-line" onClick={() => p.onSelect(index)}>
      <span className="pf-n">{number}</span>
      <span className="pf-entry">
        <span className="pf-what">{row.title}</span>
        <em>
          {note}
          {row.late && !row.done && <span className="pf-late">, Late</span>}
        </em>
        <i className="pf-dots" aria-hidden />
      </span>
      <span className="pf-min">{formatMin(row.minutes)}</span>
      <button
        type="button"
        role="checkbox"
        aria-checked={row.done}
        aria-label={row.done ? `Mark ${row.title} not done` : `Mark ${row.title} done`}
        title={row.done ? 'Mark not done' : 'Mark done'}
        className="pf-tick"
        onClick={(e) => {
          e.stopPropagation();
          p.onToggle(row);
        }}
      >
        <span>
          <i />
        </span>
      </button>
      <span className="pf-tools">
        <RowActions row={row} running={running} elapsedSec={t.elapsedSec} onStop={p.onStop} />
      </span>
    </li>
  );
}

function List({ p }: { p: TodayLookProps }) {
  const t = p.model.totals;
  if (p.rows.length === 0) return null;
  return (
    <section aria-label="Today's list">
      <div role="listbox" aria-label="Today's tasks">
        {sections(p.rows).map((s) => (
          <div key={s.kind} role="group" aria-label={s.title}>
            <h2 className="pf-h">
              <span>{s.number}</span>
              {s.title}
              <small>{formatMin(s.kind === 'lecture' ? t.lectureMin : t.sheetMin)}</small>
            </h2>
            <ul role="presentation">
              {s.rows.map((x) => (
                <Line key={x.row.key} p={p} x={x} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The small things, as footnotes. */
function useNotes(p: TodayLookProps) {
  const { state, model } = p;
  const yesterday = useMemo(() => yesterdayWords(state, model.today, p.plan, p.watch), [state, model.today, p.plan, p.watch]);
  const lastWeek = useMemo(() => lastWeekWords(state, model.today), [state, model.today]);
  const revisit = useRevisitDue(state, model.today);
  const classes = useClassCount(state, model.today);
  const card = useResumeOffer(p.heroRef);
  const below = () => document.getElementById('pf-below')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const open = model.rows.some((r) => !r.done);
  const notes: { key: string; body: ReactNode }[] = [];
  if (card)
    notes.push({
      key: 'resume',
      body: (
        <span role="region" aria-label="Pick up where you left off">
          {agoLabel(card.at, Date.now()).replace(/^./, (c) => c.toUpperCase())} you were on {card.title}.{' '}
          <button type="button" className="pf-ref" onClick={() => openResumeTarget(card.target)}>
            Resume
          </button>{' '}
          <button type="button" className="pf-ref" onClick={() => dismissResume(card.key)}>
            Not now
          </button>
        </span>
      ),
    });
  if (yesterday) notes.push({ key: 'yesterday', body: `${yesterday}.` });
  if (lastWeek)
    notes.push({
      key: 'week',
      body: (
        <a href="#/recap" className="pf-ref">
          {lastWeek}
        </a>
      ),
    });
  if (p.shortDayMin != null)
    notes.push({
      key: 'short',
      body: (
        <>
          Short day, {formatMin(p.shortDayMin)}.{' '}
          <button type="button" className="pf-ref" onClick={p.onShortDay}>
            Change
          </button>{' '}
          <button type="button" className="pf-ref" onClick={p.onUndoShortDay}>
            Undo short day
          </button>
        </>
      ),
    });
  else if (open)
    notes.push({
      key: 'short',
      body: (
        <button type="button" className="pf-ref" onClick={p.onShortDay}>
          Short on time?
        </button>
      ),
    });
  if (model.status !== 'caught-up')
    notes.push({
      key: 'cooked',
      body: (
        <button type="button" className="pf-ref" onClick={p.onCooked}>
          I'm cooked
        </button>
      ),
    });
  if (p.risks.length > 0)
    notes.push({
      key: 'risk',
      body: (
        <button type="button" className="pf-ref pf-late" onClick={below}>
          {p.risks.length === 1 ? '1 deadline at risk' : `${p.risks.length} deadlines at risk`}
        </button>
      ),
    });
  if (classes > 0)
    notes.push({
      key: 'classes',
      body: (
        <button type="button" className="pf-ref" onClick={below}>
          {classes === 1 ? '1 class today' : `${classes} classes today`}
        </button>
      ),
    });
  if (revisit > 0)
    notes.push({
      key: 'revisit',
      body: (
        <>
          <a className="pf-ref" href="#/revisit">
            Revisit
          </a>
          , {revisit} due.
        </>
      ),
    });
  return notes;
}

export default function ProofToday(p: TodayLookProps) {
  const { model } = p;
  const { progress } = useOverallProgress();
  const f = finishWords(p.plan, progress);
  const notes = useNotes(p);
  const done = model.rows.filter((r) => r.done).length;
  const over = overWords(model);
  const open = model.status !== 'caught-up';
  const marks = notes.length > 0 && <sup>{notes.map((_, i) => i + 1).join(',')}</sup>;
  const listed = model.rows.length > 0;
  return (
    <div className="pf">
      <div className="pf-page">
        <header className="pf-head">
          <p className="pf-title">Today</p>
          <p className="pf-date">{formatDate(model.today, 'long')}</p>
        </header>
        {open && (
          <section className="pf-abstract" aria-label="Finish date">
            <h2>Abstract</h2>
            <p>
              You are {f.done} with {f.left},{' '}
              {f.date ? (
                <>
                  {f.tone === 'good' ? 'and on track to finish on ' : 'and will finish on '}
                  <button type="button" onClick={ui.openProgress} title="Show progress by module">
                    <strong>{f.date}</strong>
                  </button>
                </>
              ) : (
                <button type="button" onClick={ui.openProgress} title="Show progress by module">
                  <strong>with no finish date yet</strong>
                </button>
              )}
              <span className={f.tone === 'good' ? undefined : 'pf-late'}> ({f.spare.replace(/^[A-Z]/, (c) => c.toLowerCase())})</span>.
              {!listed && !over && marks}
            </p>
            {(listed || over) && (
              <p>
                {listed && `${done} of ${model.rows.length} done today, ${totalsWords(model)}.`}
                {marks}
                {over && <span className="pf-late"> {over}.</span>}
              </p>
            )}
          </section>
        )}
        <Current p={p} />
        {open && <List p={p} />}
        {notes.length > 0 && open && (
          <ol className="pf-notes" aria-label="Footnotes">
            {notes.map((n, i) => (
              <li key={n.key}>
                <sup>{i + 1}</sup> {n.body}
              </li>
            ))}
          </ol>
        )}
        {open && progress.modules.length > 0 && (
          <aside className="pf-margin">
            <h2>Lectures left</h2>
            <ul aria-label="Lectures left by module">
              {progress.modules.map((m) => (
                <li key={m.id}>
                  <a href="#/backlog">
                    <span>{m.name}</span>
                    <span>{m.lecturesLeft}</span>
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
      <div className="pf-below" id="pf-below">
        <Urgent p={p} />
        <Rest p={p} />
      </div>
    </div>
  );
}
