/**
 * How cooked are you? One sentence with a few numbers in it, and the answer beside it as they change.
 * Everything happens in the page: nothing is sent, saved or loaded. A copied link carries the numbers after its #.
 */
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { addDays, diffDays, type ISODate } from '@core';
import { formatDate, formatMin } from '../src/lib/format';
import { PictureMaker, type Drawing } from '../src/share/PictureMaker';
import { toPng } from '../src/share/png';
import { ADDRESS } from '../src/share/types';
import { dayMonth, hours, plural } from '../src/share/words';
import { behind, cooked, type CookedFacts } from './card';
import { answer, clamp, fromHash, FURTHEST, LIMITS, RATINGS, SHEET_MIN, SPEEDS, toHash, type Answer, type Inputs, type Level, type Way } from './model';
import { CRUST_WIDTH, SHADES, SLICE } from './toast';

const x = (speed: number) => `${speed}\u00d7`;
const day = (d: ISODate) => formatDate(d, 'long').replace(' ', '\u00a0').replace(/ (?=\D+$)/, '\u00a0');
const perDay = (h: number) => (h % 1 ? formatMin(Math.round(h * 60)) : plural(h, 'hour'));

/** A number inside the sentence. What is typed stays as typed; the sum uses it once it makes sense. */
function Num({ k, label, value, set, step = 1 }: { k: keyof typeof LIMITS; label: string; value: number; set: (n: number) => void; step?: number }) {
  const [text, setText] = useState(String(value));
  const [min, max] = LIMITS[k];
  useEffect(() => setText((t) => (clamp(k, Number(t)) === value && t.trim() !== '' ? t : String(value))), [k, value]);
  return (
    <input
      type="number"
      inputMode={step < 1 ? 'decimal' : 'numeric'}
      aria-label={label}
      {...{ min, max, step }}
      style={{ '--ch': Math.max(1, text.length) } as CSSProperties}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n)) set(clamp(k, n));
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function wayWords(w: Way, v: Inputs, by: ISODate): { what: string; then: string } {
  const over = w.finish ? diffDays(by, w.finish) : 0;
  const then = w.fits ? `Caught up ${day(w.finish!)}.` : w.finish ? `Caught up ${day(w.finish)}. Better, but still ${plural(over, 'day')} over.` : 'Better, but not enough by itself.';
  switch (w.id) {
    case 'faster':
      return { what: `Watch at ${x(w.speed!)}`, then: `${then} Only if you can still follow it.` };
    case 'longer':
      return { what: 'Half an hour more a day', then };
    case 'both':
      return { what: `Watch at ${x(w.speed!)}, and half an hour more a day`, then };
    case 'leave':
      return w.leave === v.lectures
        ? { what: 'Leave the lectures out', then: 'There is time for the sheets and nothing else. The lectures stay unwatched.' }
        : { what: `Leave out ${plural(w.leave!, 'lecture')}`, then: `The other ${v.lectures - w.leave!} fit. The ones you leave stay unwatched, so choose them on purpose.` };
    case 'later':
      return { what: `Move the date to ${day(w.date!)}`, then: 'If it can move. Everything fits, at the hours you have.' };
    case 'least':
      return { what: `Do ${formatMin(Math.round(w.hours! * 60))} a day instead`, then: `Caught up ${day(w.finish!)}. The least that still works.` };
    case 'start':
      return { what: `Start as late as ${day(w.date!)}`, then: 'It would still fit. This is not a recommendation.' };
    case 'slower':
      return { what: 'Watch at normal speed', then: `Caught up ${day(w.finish!)}. It still fits.` };
  }
}

function Toast({ level, text }: { level: Level; text: string }) {
  const s = SHADES[level];
  return (
    <svg className="ck-toast" key={level} viewBox="-8 2 216 176" aria-hidden>
      <path d={SLICE} fill={s.crumb} stroke={s.crust} strokeWidth={CRUST_WIDTH} strokeLinejoin="round" />
      <text x="99" y={104 + (text.length > 2 ? 26 : 34)} textAnchor="middle" fill={s.mark} fontSize={text.length > 2 ? 76 : 98}>
        {text}
      </text>
    </svg>
  );
}

function Dial({ level }: { level: Level }) {
  const turn = (i: number) => -135 + i * 45;
  return (
    <svg className="ck-dial" viewBox="-60 -60 120 120" aria-hidden>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <circle key={i} cx="0" cy="-51" r="4.4" transform={`rotate(${turn(i)})`} className={i <= level ? 'on' : undefined} />
      ))}
      <circle r="34" className="knob" />
      <g style={{ transform: `rotate(${turn(level)}deg)` }} className="hand">
        <line y1="-14" y2="-27" />
      </g>
    </svg>
  );
}

const factsOf = (v: Inputs, a: Answer): CookedFacts => ({
  level: a.level,
  lectures: v.lectures,
  sheets: v.sheets,
  studyMin: a.plan.totals.remainingMin,
  caughtUp: a.end ? dayMonth(a.end) : null,
});

const drawingOf = (facts: CookedFacts): Drawing => ({
  key: JSON.stringify(facts),
  png: async (size, details) => {
    await Promise.all(['500', '700', '800'].map((w) => document.fonts.load(`${w} 40px "Plus Jakarta Sans Variable"`)));
    return toPng(size, (c, s) => cooked(c, s, facts, details));
  },
});

/** The day, and how it sits against the date it has to be done by. */
function verdict(v: Inputs, a: Answer): ReactNode {
  if (!v.lectures && !v.sheets) return null;
  const f = a.end;
  if (!f) return 'At these hours it runs past a year.';
  const gap = diffDays(f, v.by);
  return (
    <>
      Caught up <strong>{day(f)}</strong>, {gap > 0 ? `${plural(gap, 'day')} to spare` : gap === 0 ? 'on the day itself' : `${plural(-gap, 'day')} too late`}.
    </>
  );
}

export function Page({ today }: { today: ISODate }) {
  const [v, setV] = useState(() => fromHash(location.hash, today));
  const [making, setMaking] = useState(false);
  const [copied, setCopied] = useState('');
  const maker = useRef<HTMLElement>(null);
  const later = useDeferredValue(v);
  const a = useMemo(() => answer(later, today), [later, today]);
  const set = <K extends keyof Inputs>(k: K) => (n: Inputs[K]) => setV((o) => ({ ...o, [k]: n }));

  // A second link opened in the same tab only changes the part after the #.
  useEffect(() => {
    const onHash = () => location.hash && setV(fromHash(location.hash, today));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [today]);
  useLayoutEffect(() => {
    if (making) maker.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [making]);

  const copy = async () => {
    const link = location.href.split('#')[0] + toHash(v);
    try {
      await navigator.clipboard.writeText(link);
      setCopied('Link copied. It carries these numbers and nothing else.');
    } catch {
      setCopied(link);
    }
  };

  const none = later.lectures + later.sheets === 0;
  const facts = a && factsOf(later, a);
  const rating = a && RATINGS[a.level];

  return (
    <main>
      <div className="ck-top">
        <section className="ck-ask">
          <h1>How cooked are you?</h1>
          <p className="ck-say">
            I&rsquo;m <Num k="lectures" label="Lectures behind" value={v.lectures} set={set('lectures')} /> {v.lectures === 1 ? 'lecture' : 'lectures'} behind. They run about{' '}
            <Num k="length" label="Usual length in minutes" value={v.length} set={set('length')} /> minutes, and I watch at{' '}
            <select aria-label="Speed" value={v.speed} onChange={(e) => set('speed')(Number(e.target.value))}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {x(s)}
                </option>
              ))}
            </select>
            . There {v.sheets === 1 ? 'is' : 'are'} <Num k="sheets" label="Problem sheets left" value={v.sheets} set={set('sheets')} /> problem {v.sheets === 1 ? 'sheet' : 'sheets'} too. I can do{' '}
            <Num k="hours" label="Hours a day" value={v.hours} set={set('hours')} step={0.5} /> {v.hours === 1 ? 'hour' : 'hours'} a day,{' '}
            <Num k="days" label="Days a week" value={v.days} set={set('days')} /> {v.days === 1 ? 'day' : 'days'} a week. It has to be done by{' '}
            <input type="date" aria-label="The date it has to be done by" value={v.by} min={today} max={addDays(today, FURTHEST)} onChange={(e) => e.target.value && set('by')(e.target.value)} />.
          </p>
        </section>

        <section className="ck-answer" aria-live="polite">
          {a && rating && facts ? (
            <>
              <div className="ck-word">
                <h2>{rating.name}.</h2>
                <p>{none ? 'There is nothing to catch up on. You may have come for the toast.' : rating.line}</p>
              </div>
              <Toast level={a.level} text={none ? '' : String(later.lectures || later.sheets)} />
              <div className="ck-toaster">
                <div>
                  <p className="ck-day">{none ? 'Nothing left to do.' : verdict(later, a)}</p>
                  {!none && <p className="ck-hours">About {hours(a.plan.totals.remainingMin)} of work.</p>}
                </div>
                <Dial level={a.level} />
              </div>
            </>
          ) : (
            <div className="ck-word">
              <h2>That day has gone.</h2>
              <p>Pick one that is still to come.</p>
            </div>
          )}
        </section>
      </div>

      {a && facts && !none && (
        <section className="ck-rest">
          {a.ways.length > 0 && (
            <div>
              <h2>{a.plan.feasible ? 'How much slack that is' : 'Ways out'}</h2>
              <ul className="ck-ways">
                {a.ways.map((w) => {
                  const t = wayWords(w, later, later.by);
                  return (
                    <li key={w.id}>
                      <h3>{t.what}</h3>
                      <p>{t.then}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="ck-sum">
            <h2>Where the hours go</h2>
            <p>
              {later.lectures > 0 && (
                <>
                  {hours(a.recordingMin)} of recordings at normal speed. At {x(later.speed)}, with about a third more for pausing and notes, that is {hours(a.plan.totals.remainingLectureMin)}.{' '}
                </>
              )}
              {later.sheets > 0 && (
                <>
                  {plural(later.sheets, 'sheet')} at {formatMin(SHEET_MIN).replace(' ', '\u00a0')} each: {hours(a.plan.totals.remainingSheetMin)}.{' '}
                </>
              )}
              All of it is an estimate, starting today, at {perDay(later.hours)} on each study day.
            </p>
          </div>
        </section>
      )}

      {facts && (
        <div className="ck-acts">
          <button type="button" className="pm-go" onClick={() => setMaking(true)} aria-expanded={making}>
            Make a picture
          </button>
          <button type="button" className="pm-link" onClick={() => void copy()}>
            Copy a link with these numbers
          </button>
          <p role="status">{copied}</p>
        </div>
      )}

      {making && facts && (
        <section className="ck-maker" ref={maker} aria-label="Make a picture">
          <PictureMaker
            drawing={drawingOf(facts)}
            alt={`How cooked am I? ${RATINGS[facts.level].name}. ${behind(facts)}. About ${hours(facts.studyMin)} of work.`}
            fileName="how-cooked"
            extras={{ deadlines: [dayMonth(later.by)], deadlinesLabel: 'The date it has to be done by' }}
          />
        </section>
      )}

      <footer>
        <p>
          This is one sum out of <a href={`https://${ADDRESS}`}>Catch-up</a>, which does it with your real recordings and sheets and keeps it right as you go.
        </p>
        <p>Nothing you type leaves this page.</p>
      </footer>
    </main>
  );
}
