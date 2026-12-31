/**
 * The first screens, at #/welcome: pick a look, connect, check your modules, set your hours, then a quick tour of
 * the real app. They are drawn with Today's own band, so the big title, the one big button and the line along the
 * bottom already work the way the app does. Every step can be skipped, and Settings opens them again.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { prefsOf, STORE_EDITION, targetDateOf, today, withCourseDiscovery, type Module, type WeeklyMinutes } from '@core';
import { LookPicker } from '../../components/shell/LookPicker';
import { retrySources } from '../../components/status/retry';
import { finishSignIn, signIn, useSigningIn } from '../../components/status/signin';
import { AddByHand, BEFORE_ASKING, ECHO_NEXT } from '../../components/status/StoreStart';
import { stateText } from '../../components/status/SyncStatusPill';
import { useSyncStatus } from '../../components/status/useSyncStatus';
import { startTour } from '../../components/tour/tourState';
import { hue } from '../../components/ui/hue';
import { formatDate, formatLeft, formatMin } from '../../lib/format';
import { useOverallProgress } from '../../lib/progress';
import { navigate, useRouteParam } from '../../router';
import { useBridgeStatus } from '../../state/bridge';
import { canConnect, markWelcomeSeen } from '../../state/onboarding';
import { useSiteAccess } from '../../state/siteAccess';
import { actions, isExtension, mutate, useAppState, useExtensionData, usePlan } from '../../state/store';
import ModulesSection from '../settings/sections/ModulesSection';
import { Top } from '../today/looks/Band';
import type { Hero, HeroAction } from '../today/looks/hero';
import './welcome.css';

type StepId = 'look' | 'connect' | 'modules' | 'hours';
/** What the band says on each step; the page under it does the work. */
type Head = Pick<Hero, 'title' | 'detail'> & Pick<Partial<Hero>, 'number'> & { next: string };

const quiet = 'wl-quiet';

/* ---------------- connect ---------------- */

function Source({ label, help, ok, text, action }: { label: string; help: string; ok: boolean; text: string; action?: ReactNode }) {
  return (
    <li>
      <span className="wl-mark" data-on={ok || undefined} aria-hidden />
      <span className="wl-name wl-source">
        {label}
        <small>{help}</small>
      </span>
      <span className="wl-text">{text}</span>
      {action}
    </li>
  );
}

function ConnectStep() {
  const bridge = useBridgeStatus();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const ext = useExtensionData();
  const connected = isExtension || bridge === 'connected';
  const courses = ext?.moodle?.courses.filter((c) => !c.unfetched).length ?? 0;
  const sections = Object.keys(ext?.echoSections ?? {}).length;

  const row = (key: 'moodle' | 'echo', label: string, help: string, found: string) => {
    const s = status[key];
    const ok = s?.state === 'ok' || (!!found && s?.state !== 'signed-out');
    const text = !connected ? 'Needs the extension' : signingIn.includes(key) ? 'Waiting for you to sign in' : s && s.state !== 'ok' && s.state !== 'idle' ? stateText(s) : found || 'Not read yet';
    return (
      <Source
        label={label}
        help={help}
        ok={connected && ok}
        text={text}
        action={
          isExtension && !ok && s?.state !== 'syncing' ? (
            <button type="button" className="btn" onClick={() => signIn(key)}>
              Sign in
            </button>
          ) : undefined
        }
      />
    );
  };

  return (
    <>
      <ul className="wl-list">
        <Source label="Extension" help="Does the reading for you" ok={connected} text={connected ? 'Connected' : 'Not found. Install the Catch-up extension, then reload this page.'} />
        {row('moodle', 'Moodle', 'Modules, worksheets, deadlines', courses ? `${courses} ${courses === 1 ? 'course' : 'courses'} found` : '')}
        {row('echo', 'Echo360', 'Lecture recordings', sections ? `${sections} ${sections === 1 ? 'course' : 'courses'} found` : '')}
      </ul>
      <p className="wl-finish" role="status">
        {signingIn.length > 0 && finishSignIn(signingIn)}
      </p>
      {isExtension && (
        <button type="button" className={quiet} onClick={() => retrySources(['moodle', 'echo'])}>
          Check again
        </button>
      )}
    </>
  );
}

/** Store copy: each site is asked for here, and leaving both out is fine. */
function StoreConnectStep() {
  const site = useSiteAccess();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const ext = useExtensionData();
  const courses = ext?.moodle?.courses.filter((c) => !c.unfetched).length ?? 0;
  const classes = Object.keys(ext?.echoSections ?? {}).length;
  const connect = (key: 'moodle' | 'echo', label: string) => (
    <button type="button" className="btn" onClick={() => signIn(key)}>
      {label}
    </button>
  );
  const moodle = !site.moodle ? 'Not connected' : courses ? count(courses, 'course') : signingIn.includes('moodle') ? 'Waiting for you to sign in' : status.moodle ? stateText(status.moodle) : 'Connected';
  const next = signingIn.includes('moodle')
    ? finishSignIn(['moodle'])
    : site.echo && !classes
      ? ECHO_NEXT
      : classes > 0
        ? 'Add the rest of your classes the same way, then press Next.'
        : site.moodle
          ? 'Press Next when you are ready. Moodle carries on by itself.'
          : 'Your uni not here? Press Next and type your modules in.';
  return (
    <>
      <ul className="wl-list">
        <Source label="Echo360" help="Recordings, at any uni that has it" ok={classes > 0} text={!site.echo ? 'Not connected' : classes ? `${classes} ${classes === 1 ? 'class' : 'classes'} added` : 'No classes added yet'} action={connect('echo', site.echo ? 'Open Echo360' : 'Connect')} />
        <Source label="Moodle" help="Sheets and deadlines, at Warwick only" ok={courses > 0} text={moodle} action={site.moodle && status.moodle?.state !== 'signed-out' ? undefined : connect('moodle', site.moodle ? 'Sign in' : 'Connect')} />
      </ul>
      <p className="wl-finish" role="status">
        {next}
      </p>
      {!(site.echo && site.moodle) && <p className="wl-ask">{BEFORE_ASKING}</p>}
    </>
  );
}

/* ---------------- modules ---------------- */

function NameField({ m }: { m: Module }) {
  const [name, setName] = useState(m.name);
  const commit = () => {
    const next = name.trim();
    if (next && next !== m.name) actions.updateModule(m.id, { name: next });
    else setName(m.name);
  };
  return (
    <input
      className="wl-field"
      aria-label={`Name of ${m.name}`}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

/** Hiding a linked module also stops discovery bringing it back; showing it undoes both. */
function hide(m: Module) {
  if (m.moodleCourseId !== undefined || m.echoSectionId) actions.removeModule(m.id);
  else actions.updateModule(m.id, { archived: true });
}

function show(m: Module) {
  mutate((s) => ({
    ...s,
    prefs: m.moodleCourseId !== undefined ? withCourseDiscovery(prefsOf(s), m.moodleCourseId, 'include') : s.prefs,
    modules: s.modules.map((x) => (x.id === m.id ? { ...x, archived: false } : x)),
  }));
}

/** You typed it, so nobody needs to ask whether it is yours. */
const typedIn = (m: Module) => m.moodleCourseId === undefined && !m.echoSectionId;

const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');

function ModulesStep() {
  const modules = useAppState((s) => s.modules);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);
  const sample = useAppState((s) => !!s.isSample);
  const shown = modules.filter((m) => !m.archived);
  const hidden = modules.filter((m) => m.archived);
  const [more, setMore] = useState(false);
  const holds = (id: string) =>
    [count(lectures.filter((l) => l.moduleId === id).length, 'lecture'), count(sheets.filter((x) => x.moduleId === id).length, 'sheet')].filter(Boolean).join(', ');

  return (
    <>
      {sample && canConnect() && <p className="wl-warn">These are sample modules. Yours replace them when they arrive.</p>}
      {shown.length === 0 ? (
        <p className="wl-text">
          {STORE_EDITION ? 'Nothing here yet. Add one now, or do it later on the Modules page.' : 'Nothing here yet. They turn up once Moodle has been read, which can take a few minutes, so you can carry on without them.'}
        </p>
      ) : (
        <ul className="wl-list">
          {shown.map((m) => (
            <li key={m.id}>
              <span className="wl-mark" data-on style={{ '--wl-mark': hue(m.color) } as CSSProperties} aria-hidden />
              <NameField m={m} />
              <span className="wl-text wl-count">{holds(m.id) || 'Empty so far'}</span>
              <button type="button" className={quiet} aria-label={`${typedIn(m) ? 'Take out' : 'Hide'} ${m.name}`} onClick={() => hide(m)}>
                {typedIn(m) ? 'Take out' : 'Not mine'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {hidden.length > 0 && (
        <ul className="wl-hidden" aria-label="Hidden modules">
          {hidden.map((m) => (
            <li key={m.id}>
              {m.name}
              <button type="button" className={quiet} onClick={() => show(m)}>
                Put back
              </button>
            </li>
          ))}
        </ul>
      )}
      {STORE_EDITION && <AddByHand className={shown.length ? 'btn' : 'btn-primary'} />}
      {isExtension && !STORE_EDITION && (
        <div>
          <button type="button" className={quiet} aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Hide Moodle courses' : 'Missing one? Choose from your Moodle courses'}
          </button>
          {more && <ModulesSection />}
        </div>
      )}
    </>
  );
}

/* ---------------- hours ---------------- */

function Dial({ label, help, text, down, up }: { label: string; help: string; text: string; down?: () => void; up?: () => void }) {
  return (
    <li role="group" aria-label={label}>
      <span className="wl-name">
        {label}
        <small>{help}</small>
      </span>
      <span className="wl-dial">
        <button type="button" aria-label={`Less: ${label}`} disabled={!down} onClick={down}>
          −
        </button>
        <output>{text}</output>
        <button type="button" aria-label={`More: ${label}`} disabled={!up} onClick={up}>
          +
        </button>
      </span>
    </li>
  );
}

const HOUR = 60;
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];

function HoursStep() {
  const s = useAppState((x) => x.settings);
  const weekly = useAppState((x) => x.availability.weekly);
  const days = (label: string, help: string, which: number[]) => {
    const min = Math.min(...which.map((d) => weekly[d]));
    const max = Math.max(...which.map((d) => weekly[d]));
    const h = Math.round(which.reduce((n, d) => n + weekly[d], 0) / which.length / HOUR);
    const set = (hours: number) => actions.setWeekly(weekly.map((v, d) => (which.includes(d) ? hours * HOUR : v)) as WeeklyMinutes);
    const text = min === max ? formatMin(min) : `${formatMin(min)} to ${formatMin(max)}`;
    return <Dial label={label} help={help} text={min === max && max === 0 ? 'Off' : text} down={h > 0 ? () => set(h - 1) : undefined} up={h < 14 ? () => set(h + 1) : undefined} />;
  };
  const weeks = (n: number) => () => actions.setSettings({ targetWeeks: n });
  return (
    <ul className="wl-list">
      <Dial
        label="Catch up in"
        help={`By ${formatDate(targetDateOf(s.startDate, s.targetWeeks), 'long')}`}
        text={`${s.targetWeeks} ${s.targetWeeks === 1 ? 'week' : 'weeks'}`}
        down={s.targetWeeks > 1 ? weeks(s.targetWeeks - 1) : undefined}
        up={s.targetWeeks < 12 ? weeks(s.targetWeeks + 1) : undefined}
      />
      {days('Weekdays', 'Hours you can study a day', WEEKDAYS)}
      {days('Weekends', 'Saturday and Sunday', WEEKEND)}
    </ul>
  );
}

/** The last step's headline is the answer itself, and it moves as the hours change. */
function useHoursHead(): Head {
  const state = useAppState((s) => s);
  const plan = usePlan(undefined, today());
  const { progress } = useOverallProgress();
  const next = 'Show me round';
  if (state.modules.every((m) => m.archived) || progress.planLeftMin <= 0) {
    return { title: 'How much can you do?', detail: 'Roughly is fine. The plan works itself out around these and changes when you do.', next };
  }
  const number = [{ n: String(Math.round(progress.planLeftMin / 60)), unit: 'h left' }];
  if (!plan.finishDate) return { title: 'It won\u2019t all fit yet', detail: 'Add some hours or give it more weeks.', number, next };
  const target = formatDate(plan.targetDate, 'short');
  const extra = Math.round(plan.extraMinPerDayNeeded);
  return {
    title: `Caught up by ${formatDate(plan.finishDate, 'short')}`,
    detail: plan.feasible
      ? `${formatLeft(progress.planLeftMin)} of work at these hours. Miss a day and it moves the rest along for you.`
      : extra > 0
        ? `That is past ${target}. About ${formatMin(extra)} more a day would make it, or give it more weeks.`
        : `That is past ${target}. Give it more weeks if that is fine.`,
    number,
    next,
  };
}

/* ---------------- the frame ---------------- */

const VIEWS: Record<StepId, () => JSX.Element> = { look: () => <LookPicker large />, connect: STORE_EDITION ? StoreConnectStep : ConnectStep, modules: ModulesStep, hours: HoursStep };

export default function WelcomeView() {
  const steps: StepId[] = canConnect() ? ['look', 'connect', 'modules', 'hours'] : ['look', 'modules', 'hours'];
  const param = Number(useRouteParam());
  const step = Number.isInteger(param) && param >= 1 && param <= steps.length ? param - 1 : 0;
  const id = steps[step];
  const last = step === steps.length - 1;
  const hours = useHoursHead();
  const mine = useAppState((s) => s.modules.filter((m) => !m.archived).length);
  const ownWords = useAppState((s) => !s.isSample && s.modules.filter((m) => !m.archived).every(typedIn));

  // Braces matter: newer browsers return a promise from scrollTo, which React would take for a clean-up function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  const go = (i: number) => navigate('welcome', String(i + 1));
  const finish = (then: () => void) => () => {
    markWelcomeSeen();
    then();
  };
  const leave = finish(() => navigate('today'));

  const heads: Record<StepId, Head> = {
    look: { title: 'Pick your look', detail: 'The same day, drawn your way. Swap whenever you like in Settings.', next: 'Looks good' },
    connect: {
      title: 'Connect your uni',
      detail: STORE_EDITION ? 'Only if you want to. It never sees your password, and what it reads stays on this computer.' : 'Catch-up reads the pages you are already signed in to. It never sees your password.',
      next: 'Next',
    },
    modules: { title: mine && !ownWords ? 'Are these yours?' : 'Your modules', detail: mine && ownWords ? 'Add the rest, or press Next. Click a name to change it.' : mine ? 'Click a name to change it, and take out anything you do not study.' : STORE_EDITION ? 'A name is enough. If you know how many lectures you have left, say so and the plan starts from there.' : 'They come from Moodle on their own. There is nothing to type in.', next: mine && !ownWords ? 'All mine' : 'Next' },
    hours,
  };
  const { next, ...head } = heads[id];
  const links: HeroAction[] = [];
  if (step > 0) links.push({ label: 'Back', run: () => go(step - 1) });
  links.push(last ? { label: 'Skip the tour', run: leave } : { label: 'Skip all this', run: leave });

  const hero: Hero = {
    state: 'next',
    place: step === 0 ? 'Welcome to Catch-up' : `Setting up, ${step + 1} of ${steps.length}`,
    number: [{ n: String(step + 1), unit: `of ${steps.length}` }],
    ...head,
    progress: { value: (step + 1) / steps.length, label: 'Setup' },
    primary: { label: next, run: last ? finish(startTour) : () => go(step + 1) },
    links,
  };
  const View = VIEWS[id];
  return (
    <main className="tb wl">
      <Top hero={hero} label="Setup" />
      <div className="tb-in wl-body" key={id}>
        <View />
      </div>
    </main>
  );
}
