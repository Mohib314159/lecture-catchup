/**
 * What you finished in a week, month or term (#/recap, #/recap/month). Each lecture and sheet is a block with its name
 * on it, standing on the day it was finished. #/recap/week/picture makes a picture of it.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { weekday, type AppState, type EchoWatchRecord, type ISODate } from '@core';
import { useLook, useShade } from '../../components/shell/appearance';
import { hue } from '../../components/ui';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { navigate, useRouteParam } from '../../router';
import { PictureMaker, type Drawing } from '../../share/PictureMaker';
import { renderPicture } from '../../share/render';
import type { Look, RecapFacts } from '../../share/types';
import { useAppState, useExtensionData, useToday } from '../../state/store';
import { closeToPrevious } from '../../state/viewState';
import { openLecture, openSheet } from '../../state/workspace';
import { paperOf } from '../today/looks/padModel';
import { dayOf, periodOf, recapOf, type Block, type Recap, type Unit } from './facts';
import { altOf, amount, barName, datesOf, detail, factsOf, headline, notesOf, UNIT_NAME } from './words';
import '../today/looks/band.css';
import '../damage/damage.css';
import './recap.css';

const UNITS: Unit[] = ['week', 'month', 'term'];
const close = () => closeToPrevious(() => navigate('insights'));

/** Early in a week, or with nothing in it yet, there is little to say, so the last one opens first. The same for a month. */
export function firstBack(state: AppState, unit: Unit, today: ISODate, watch?: Record<string, EchoWatchRecord>): number {
  const early = unit === 'week' ? (weekday(today) + 6) % 7 < 2 : unit === 'month' ? Number(today.slice(8)) < 6 : false;
  const nothing = (back: number) => {
    const p = periodOf(state, unit, today, back);
    return !p || recapOf(state, p, today, watch).empty;
  };
  return (early || nothing(0)) && !nothing(1) ? 1 : 0;
}

/** Is there any point in going back as far as `day`? */
const hadSomething = (state: AppState, day: ISODate) =>
  state.sessions.some((s) => !s.sample && s.date <= day) || [...state.lectures, ...state.sheets].some((x) => x.done && !x.sample && (dayOf(x.doneAt) ?? '9') <= day);

/** Pleased with itself. */
const Face = () => (
  <svg className="rk-face" viewBox="0 0 88 88" aria-hidden>
    <circle cx="44" cy="44" r="41.5" fill="#000" stroke="#fff" strokeWidth="4" />
    <circle cx="44" cy="44" r="36.5" fill="#BB91FF" />
    <path d="M26 45q7-9 14 0M48 45q7-9 14 0" fill="none" stroke="#120C1C" strokeWidth="4" strokeLinecap="round" />
    <path d="M36 56a8 8.5 0 0 0 16 0z" fill="#120C1C" />
    <ellipse cx="25" cy="56" rx="4.4" ry="2.8" fill="#FF8FB4" />
    <ellipse cx="63" cy="56" rx="4.4" ry="2.8" fill="#FF8FB4" />
  </svg>
);

/** At least this many blocks to the full height, so one lecture in a week is not a tower. */
const FULL = { week: 6, month: 10, term: 10 };

function Stacks({ recap, colorOf }: { recap: Recap; colorOf: (b: Block) => string }) {
  const { bars, period } = recap;
  const tall = bars.map((b) => b.blocks.length);
  const top = Math.max(...tall);
  const all = tall.reduce((n, x) => n + x, 0);
  // Too thin for names: the modules lie together, so the colours can be told apart.
  const order = recap.modules.map((m) => m.id);
  const laid = bars.map((b) => (top > 14 ? [...b.blocks].sort((x, y) => order.indexOf(x.moduleId) - order.indexOf(y.moduleId)) : b.blocks));
  /** How many blocks have landed before this column's first one. */
  const before = bars.map((_, i) => tall.slice(0, i).reduce((n, x) => n + x, 0));
  return (
    <ol className="rk-stacks" data-dense={top > 14 || undefined} style={{ '--each': `${Math.min(45, 900 / Math.max(1, all))}ms`, '--all': all, '--h': 1 / Math.max(top, FULL[period.unit]), '--part': Math.max(top, 3) / Math.max(top, FULL[period.unit]) } as CSSProperties} aria-label="What you finished, by day">
      {bars.map((b, i) => (
        <li key={b.date} aria-label={`${barName(b, period.unit)}: ${b.blocks.length} finished`}>
          {tall[i] === top && tall.indexOf(top) === i && <Face />}
          {[...laid[i]].reverse().map((x) => (
            <button
              key={x.kind + x.id}
              type="button"
              className="rk-block"
              data-sheet={x.kind === 'sheet' || undefined}
              style={{ '--c': colorOf(x), '--k': before[i] + laid[i].indexOf(x) } as CSSProperties}
              title={`${x.title}\n${x.module}`}
              onClick={() => (x.kind === 'lecture' ? openLecture(x.id) : openSheet(x.id))}
            >
              <span>{x.title.replace(/^Problem Sheet\b/i, 'Sheet')}</span>
            </button>
          ))}
        </li>
      ))}
    </ol>
  );
}

function Days({ recap, today }: { recap: Recap; today: ISODate }) {
  return (
    <ol className="rk-days" aria-hidden>
      {recap.bars.map((b) => (
        <li key={b.date} data-ahead={b.date > today || undefined}>
          <b>{barName(b, recap.period.unit)}</b>
          {b.min >= 1 && <span>{amount(b.min)}</span>}
        </li>
      ))}
    </ol>
  );
}

/** What Today's own page is made of, in each look. */
function Head({ look, children }: { look: Look; children: ReactNode }) {
  if (look === 'band')
    return (
      <div className="tb">
        <section className="tb-top">
          <div className="tb-in">{children}</div>
        </section>
      </div>
    );
  return (
    <section className="dm-head">
      {look === 'pad' && (
        <div className="dm-binding" aria-hidden>
          {Array.from({ length: 2 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
      <div className="dm-sheet">{children}</div>
    </section>
  );
}

const drawingOf = (look: Look, facts: Omit<RecapFacts, 'details'>): Drawing => ({
  key: JSON.stringify([look, facts]),
  png: (size, details) => renderPicture('recap', look, size, { ...facts, details }),
});

export default function RecapView() {
  const state = useAppState((s) => s);
  const watch = useExtensionData()?.watch;
  const today = useToday();
  const look = useLook();
  const dark = useShade() === 'dark';
  const param = useRouteParam();
  const picture = param?.endsWith('/picture');
  const asked = param?.split('/')[0] as Unit | undefined;
  const unit: Unit = asked && UNITS.includes(asked) ? asked : 'week';
  const [backs, setBacks] = useState<Partial<Record<Unit, number>>>({});
  const back = backs[unit] ?? firstBack(state, unit, today, watch);
  const step = (by: number) => setBacks({ ...backs, [unit]: back + by });

  const recap = useMemo(() => {
    const p = periodOf(state, unit, today, back);
    return p && recapOf(state, p, today, watch);
  }, [state, unit, today, back, watch]);
  const facts = useMemo(() => recap && factsOf(recap, today), [recap, today]);
  const earlier = periodOf(state, unit, today, back + 1);
  const canBack = !!earlier && hadSomething(state, earlier.to) && back < 60;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTypingTarget(e.target) || dialogOpen()) return;
      e.preventDefault();
      if (picture) closeToPrevious(() => navigate('recap', unit));
      else close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picture, unit]);

  if (picture && recap && facts && !recap.empty)
    return (
      <div className="dm" data-look={look}>
        <div className="dm-in dm-make">
          <div className="dm-bar">
            <h2>Make a picture</h2>
            <button type="button" className="dm-link" onClick={() => closeToPrevious(() => navigate('recap', unit))}>
              Back
            </button>
          </div>
          <PictureMaker
            drawing={drawingOf(look, facts)}
            alt={altOf(facts)}
            fileName={`my-${unit}`}
            extras={{ modules: recap.modules.filter((m) => m.lectures > 0).map((m) => ({ name: m.name, code: m.code, left: m.lectures })) }}
          />
        </div>
      </div>
    );

  const active = state.modules.filter((m) => !m.archived);
  const colorOf = (b: Pick<Block, 'moduleId' | 'color'>) => (look === 'pad' ? paperOf(b.color, active.findIndex((m) => m.id === b.moduleId), dark) : hue(b.color));
  const something = !!recap && !recap.empty;
  const blocks = something && recap.lectures + recap.sheets > 0;
  const title = something ? headline(recap) : back > 0 ? 'Nothing finished' : 'Nothing yet';
  const notes = something ? notesOf(recap, today) : [];
  return (
    <div className="dm rk" data-look={look} data-unit={unit}>
      <Head look={look}>
        <div className="rk-bar">
          <div className="rk-when">
            <button type="button" disabled={!canBack} aria-label={`The ${unit} before`} title={`The ${unit} before`} onClick={() => step(1)}>
              {'\u2039'}
            </button>
            <button type="button" disabled={back === 0} aria-label={`The ${unit} after`} title={`The ${unit} after`} onClick={() => step(-1)}>
              {'\u203a'}
            </button>
            <span>{recap ? datesOf(recap.period, today) : 'Your term'}</span>
          </div>
          <nav aria-label="How long">
            {UNITS.map((u) => (
              <button key={u} type="button" aria-current={u === unit ? 'page' : undefined} onClick={() => navigate('recap', u)}>
                {UNIT_NAME[u][0].toUpperCase() + UNIT_NAME[u].slice(1)}
              </button>
            ))}
          </nav>
          {something && (
            <button type="button" className="rk-make" onClick={() => navigate('recap', `${unit}/picture`)}>
              Make a picture
            </button>
          )}
        </div>
        <div className="rk-say">
          <div>
            <h2 className="rk-title" style={{ '--n': Math.max(16, title.length) } as CSSProperties}>{title}</h2>
            <p className="rk-detail">
              {something ? detail(recap) : recap ? (canBack ? `${back > 0 ? '' : `Nothing is finished this ${unit} so far. `}The ${unit} before may have more.` : 'It fills in as you finish lectures and sheets.') : 'This needs lectures with the day they were recorded.'}
            </p>
          </div>
          {something && recap.savedMin && (
            <p className="rk-saved" title="By playing faster than normal speed. Skipping bits and watching them again don't count.">
              <b>{amount(recap.savedMin)}</b> saved by playing faster
            </p>
          )}
        </div>
        {blocks && <Stacks key={`${unit}${back}`} recap={recap} colorOf={colorOf} />}
      </Head>
      {something && (
        <div className="dm-in">
          <Days recap={recap} today={today} />
          {look === 'proof' && blocks && <p className="rk-caption">Figure 1: one box for each lecture or sheet finished. Sheets are shaded.</p>}
          <div className="rk-body">
            {recap.modules.length > 0 && <table>
              <tbody>
                {recap.modules.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">
                      <i style={{ background: colorOf({ moduleId: m.id, color: state.modules.find((x) => x.id === m.id)!.color }) }} aria-hidden />
                      {m.name}
                    </th>
                    <td>{[m.lectures ? `${m.lectures} ${m.lectures === 1 ? 'lecture' : 'lectures'}` : '', m.sheets ? `${m.sheets} ${m.sheets === 1 ? 'sheet' : 'sheets'}` : ''].filter(Boolean).join(', ')}</td>
                    <td>{m.total > 0 && `${m.done} of ${m.total} done`}</td>
                  </tr>
                ))}
              </tbody>
            </table>}
              {notes.length > 0 && (
                <dl>
                  {notes.map((n) => (
                    <div key={n.id}>
                      <dt>{n.name}</dt>
                      <dd>
                        {n.what} {n.more && <span>{n.more}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
