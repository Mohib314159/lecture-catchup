/**
 * The damage report (#/damage): how far behind, what it really takes, when it is over and whether that is in time.
 * A page like any other, so it is closed like any other. #/damage/picture makes a picture of it.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { today as todayFn } from '@core';
import { useLook } from '../../components/shell/appearance';
import { formatDate } from '../../lib/format';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { navigate, useRouteParam } from '../../router';
import { loadFonts } from '../../share/fonts';
import { PictureMaker, usePicture, type Drawing } from '../../share/PictureMaker';
import { renderPicture } from '../../share/render';
import type { ComebackFacts, DamageFacts, Look } from '../../share/types';
import { dayMonth, hours, plural } from '../../share/words';
import { useAppState, usePlan } from '../../state/store';
import { closeToPrevious } from '../../state/viewState';
import { Top } from '../today/looks/Band';
import type { Hero } from '../today/looks/hero';
import { finishWords } from '../today/looks/words';
import { comebackFacts, comebackOf } from './comeback';
import { damageOf, extrasOf, factsOf, type Damage } from './damage';
import { damageSeen } from './seen';
import './damage.css';

const close = () => closeToPrevious(() => navigate('today'));

interface Line {
  label: string;
  value: string;
  note: ReactNode;
}

/** The report itself, one line for each thing worth knowing. */
export function linesOf(d: Damage, spare: string): Line[] {
  const lines: Line[] = [];
  if (d.lectures > 0) lines.push({ label: 'Recordings left', value: hours(d.recordingMin), note: 'At normal speed, straight through, no pausing.' });
  const extra = d.lectures > 0 ? `At your speeds, with pausing and notes${d.sheets ? `, and ${hours(d.sheetStudyMin)} of it on problem sheets` : ''}. An estimate.` : 'What the problem sheets usually take. An estimate.';
  lines.push({ label: 'What it really takes', value: hours(d.studyMin), note: extra });
  lines.push({
    label: 'Caught up',
    value: d.finishDate ? formatDate(d.finishDate, 'short') : 'No date yet',
    note: d.finishDate ? 'The earliest realistic day, at the hours you have set.' : 'At these hours it runs past six months. More hours or less work would give it a date.',
  });
  lines.push({
    label: `In time for ${formatDate(d.targetDate, 'short')}`,
    value: d.feasible ? 'Yes' : 'Not yet',
    note: d.feasible ? `${spare}.` : (
      <>
        {d.finishDate ? spare : 'Not at these hours'}. <a href="#/plan">Ways to fix it</a>
      </>
    ),
  });
  return lines;
}

function Head({ look, hero, date }: { look: string; hero: Hero; date: string }) {
  if (look === 'band')
    return (
      <div className="tb">
        <Top hero={hero} label="Damage report" />
      </div>
    );
  return (
    <header className="dm-head">
      {look === 'pad' && (
        <div className="dm-binding" aria-hidden>
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
      <div className="dm-sheet">
        <p className="dm-place">
          <span>{hero.place}</span>
          <span>{date}</span>
        </p>
        <h2 className="dm-title">{hero.title}</h2>
        {hero.detail && <p className="dm-detail">{hero.detail}</p>}
        <div className="dm-acts">
          {hero.primary && (
            <button type="button" className="dm-go" onClick={hero.primary.run}>
              {hero.primary.label}
            </button>
          )}
          {hero.links.map((l) => (
            <button key={l.label} type="button" className="dm-link" onClick={l.run}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}

const altOf = (f: Omit<DamageFacts, 'details'>) => `${plural(f.lectures, 'lecture')} behind. About ${hours(f.studyMin)} of work.${f.caughtUp ? ` Caught up ${f.caughtUp}, in theory.` : ''}`;

const drawingOf = (look: Look, facts: Omit<DamageFacts, 'details'>): Drawing => ({
  key: JSON.stringify([look, facts]),
  png: (size, details) => renderPicture('damage', look, size, { ...facts, details }),
});

const comebackDrawing = (look: Look, facts: Omit<ComebackFacts, 'details'>): Drawing => ({
  key: JSON.stringify([look, facts]),
  png: (size, details) => renderPicture('comeback', look, size, { ...facts, details }),
});

/** A page of its own for making one picture, with the way back to the report. */
function Maker({ look, title, children }: { look: Look; title: string; children: ReactNode }) {
  return (
    <div className="dm" data-look={look}>
      <div className="dm-in dm-make">
        <div className="dm-bar">
          <h2>{title}</h2>
          <button type="button" className="dm-link" onClick={() => closeToPrevious(() => navigate('damage'))}>
            Back
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The picture as it would come out now, small. It is the way in to making one. */
function Thumb({ facts }: { facts: Omit<DamageFacts, 'details'> }) {
  const look = useLook();
  const { picture } = usePicture(drawingOf(look, facts), 'chat', {});
  return (
    <button type="button" className="dm-thumb" onClick={() => navigate('damage', 'picture')}>
      <span className="dm-paper">{picture && <img src={picture.url} alt="" />}</span>
      Make a picture
    </button>
  );
}

export default function DamageView() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const look = useLook();
  const today = todayFn();
  const param = useRouteParam();
  const d = useMemo(() => damageOf(state, plan), [state, plan]);
  const facts = useMemo(() => factsOf(d), [d]);
  const back = useMemo(() => comebackOf(state, today), [state, today]);
  const extras = useMemo(() => extrasOf(state, d, today), [state, d, today]);
  const spare = finishWords(plan, d.progress).spare;

  useEffect(() => {
    damageSeen();
    void loadFonts(look);
  }, [look]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTypingTarget(e.target) || dialogOpen()) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (param === 'picture' && d.lectures > 0) {
    return (
      <Maker look={look} title="Make a picture">
        <PictureMaker drawing={drawingOf(look, facts)} extras={extras} alt={altOf(facts)} fileName="lectures-behind" />
      </Maker>
    );
  }
  if (param === 'comeback' && back) {
    const f = comebackFacts(back);
    return (
      <Maker look={look} title="Then and now">
        <PictureMaker drawing={comebackDrawing(look, f)} alt={`${f.then.left} lectures behind on ${f.then.day}, ${f.now} today.`} fileName="then-and-now" />
      </Maker>
    );
  }
  const then = back && (
    <p className="dm-small">
      You were {back.from.left} behind on {dayMonth(back.from.date)}. <a href="#/damage/comeback">Make a picture of then and now</a>
    </p>
  );

  const nothing = d.progress.empty || d.progress.allDone || (d.lectures === 0 && d.sheets === 0);
  const links = [{ label: 'Close', run: close }];
  const hero: Hero = nothing
    ? {
        state: 'caught-up',
        place: 'Damage report',
        title: 'No damage',
        detail: d.progress.empty ? 'Nothing has been read or added yet, so there is nothing to count.' : 'Every lecture and problem sheet is done.',
        links,
      }
    : {
        state: 'next',
        place: 'Damage report',
        title: d.lectures ? `${plural(d.lectures, 'lecture')} behind` : `${plural(d.sheets, 'problem sheet')} left`,
        detail: d.lectures ? (d.sheets ? `And ${plural(d.sheets, 'problem sheet')}.` : 'And no problem sheets.') : 'No lectures behind.',
        primary: { label: 'See the plan', run: () => navigate('plan') },
        links,
      };

  return (
    <div className="dm" data-look={look}>
      <Head look={look} hero={hero} date={formatDate(today, 'long')} />
      {!nothing && (
        <div className="dm-in dm-body">
          <div className="min-w-0">
            <dl className="dm-lines">
              {linesOf(d, spare).map((l) => (
                <div key={l.label}>
                  <dt>{l.label}</dt>
                  <dd className="dm-value">{l.value}</dd>
                  <dd className="dm-note">{l.note}</dd>
                </div>
              ))}
            </dl>
            {(d.viewed > 0 || d.unsized > 0) && (
              <p className="dm-small">
                {d.viewed > 0 && (
                  <>
                    Echo360 shows {d.viewed} of these as viewed already. <a href="#/backlog">Check them in Backlog</a> and the count drops.{' '}
                  </>
                )}
                {d.unsized > 0 && `${plural(d.unsized, 'item')} ${d.unsized === 1 ? 'has' : 'have'} no length yet, so ${d.unsized === 1 ? 'it is' : 'they are'} not in the hours.`}
              </p>
            )}
            {then}
          </div>
          {d.lectures > 0 && <Thumb facts={facts} />}
        </div>
      )}
      {nothing && then && <div className="dm-in">{then}</div>}
    </div>
  );
}
