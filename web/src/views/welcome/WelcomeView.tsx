/**
 * First-run setup at #/welcome: connect, check modules, set hours, see today's plan. Every step can be
 * skipped. It only calls existing actions and reuses the Settings sections, so nothing is duplicated.
 */
import { useState, type ReactNode } from 'react';
import { prefsOf, today, withCourseDiscovery, type Module } from '@core';
import { formatDate, formatHours, formatMin } from '../../lib/format';
import { todayStats } from '../today/stats';
import { navigate, useRouteParam } from '../../router';
import { actions, isExtension, mutate, useAppState, useExtensionData, usePlan } from '../../state/store';
import { useBridgeStatus } from '../../state/bridge';
import { markWelcomeSeen } from '../../state/onboarding';
import { retrySources } from '../../components/status/retry';
import { signIn, stateText } from '../../components/status/SyncStatusPill';
import { useSyncStatus } from '../../components/status/useSyncStatus';
import { ModuleDot } from '../../components/ui';
import { AvailabilitySection, PlanSection } from '../settings/SettingsView';
import ModulesSection from '../settings/sections/ModulesSection';

const STEPS = ['Connect', 'Modules', 'Hours and deadlines', 'Today'];

const PLAIN_BUTTON = 'shrink-0 text-ink-2 underline-offset-4 hover:text-ink hover:underline';

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="mb-8">
      <h2 className="text-xl font-semibold text-ink">{title}</h2>
      <p className="mt-2 max-w-lg text-sm text-ink-3">{children}</p>
    </header>
  );
}

function Source({ label, ok, text, action }: { label: string; ok: boolean; text: string; action?: ReactNode }) {
  return (
    <li className="flex min-h-[64px] items-center gap-3 px-5 py-3">
      <span className={`h-2 w-2 shrink-0 rounded-full ${ok ? 'bg-good' : 'bg-ink-4'}`} aria-hidden />
      <span className="w-24 shrink-0 text-sm text-ink">{label}</span>
      <span className="min-w-0 flex-1 text-sm text-ink-3">{text}</span>
      {action}
    </li>
  );
}

function ConnectStep() {
  const bridge = useBridgeStatus();
  const status = useSyncStatus();
  const ext = useExtensionData();
  const connected = isExtension || bridge === 'connected';
  const courses = ext?.moodle?.courses.filter((c) => !c.unfetched).length ?? 0;
  const sections = Object.keys(ext?.echoSections ?? {}).length;

  const row = (key: 'moodle' | 'echo', label: string, found: string) => {
    const s = status[key];
    const ok = s?.state === 'ok' || (!!found && s?.state !== 'signed-out');
    const text = !connected ? 'Needs the extension' : s && s.state !== 'ok' && s.state !== 'idle' ? stateText(s) : found || 'Not read yet';
    return (
      <Source
        label={label}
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
      <Heading title="Connect your university">
        Catch-up reads your courses and recordings from the pages you are already signed in to. It never sees or stores your password.
      </Heading>
      <ul className="card divide-y divide-line">
        <Source label="Extension" ok={connected} text={connected ? 'Connected' : 'Not found. Install the Catch-up extension, then reload this page.'} />
        {row('moodle', 'Moodle', courses ? `${courses} ${courses === 1 ? 'course' : 'courses'} found` : '')}
        {row('echo', 'Echo360', sections ? `${sections} ${sections === 1 ? 'course' : 'courses'} found` : '')}
      </ul>
      {isExtension && (
        <button type="button" className={`mt-4 text-sm ${PLAIN_BUTTON}`} onClick={() => retrySources(['moodle', 'echo'])}>
          Check again
        </button>
      )}
    </>
  );
}

function NameField({ m }: { m: Module }) {
  const [name, setName] = useState(m.name);
  const commit = () => {
    const next = name.trim();
    if (next && next !== m.name) actions.updateModule(m.id, { name: next });
    else setName(m.name);
  };
  return (
    <input
      className="input min-w-0 flex-1"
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

function ModulesStep() {
  const modules = useAppState((s) => s.modules);
  const lectures = useAppState((s) => s.lectures);
  const sample = useAppState((s) => !!s.isSample);
  const shown = modules.filter((m) => !m.archived);
  const hidden = modules.filter((m) => m.archived);
  const [more, setMore] = useState(false);

  return (
    <>
      <Heading title="Check your modules">Rename anything that came in oddly, and hide anything you are not studying. You can change this later.</Heading>
      {sample && <p className="mb-4 text-sm text-warn">These are sample modules. Yours replace them when they arrive.</p>}
      {shown.length === 0 ? (
        <div className="card px-5 py-6 text-sm text-ink-3">
          Nothing imported yet. Modules appear here on their own once Moodle and Echo360 have been read; you can carry on in the meantime.
        </div>
      ) : (
        <ul className="card divide-y divide-line">
          {shown.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
              <ModuleDot color={m.color} />
              <NameField m={m} />
              <span className="num hidden w-24 text-right text-xs text-ink-3 sm:block">
                {lectures.filter((l) => l.moduleId === m.id).length} lectures
              </span>
              <button type="button" className="btn-ghost" aria-label={`Hide ${m.name}`} onClick={() => hide(m)}>
                Hide
              </button>
            </li>
          ))}
        </ul>
      )}
      {hidden.length > 0 && (
        <ul className="mt-4 space-y-1">
          {hidden.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 text-sm text-ink-3">
              <span className="min-w-0 flex-1 truncate">{m.name} (hidden)</span>
              <button type="button" className={PLAIN_BUTTON} onClick={() => show(m)}>
                Show
              </button>
            </li>
          ))}
        </ul>
      )}
      {isExtension && (
        <div className="mt-6">
          <button type="button" className={`text-sm ${PLAIN_BUTTON}`} aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Hide Moodle courses' : 'Missing a module? Choose from your Moodle courses'}
          </button>
          {more && <ModulesSection />}
        </div>
      )}
    </>
  );
}

function HoursStep() {
  return (
    <>
      <Heading title="Set your hours and deadlines">
        When term started, how long you want to take to catch up, and how much you can study each day. Assignment due dates come from Moodle.
      </Heading>
      <PlanSection />
      <AvailabilitySection />
    </>
  );
}

/** The whole backlog in three figures from the existing plan. Nothing for sample or empty data. */
function Backlog() {
  const day = today();
  const plan = usePlan(undefined, day);
  const state = useAppState((s) => s);
  const s = todayStats(state, plan, day, null);
  if (state.isSample || s.leftMin <= 0) return null;
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
  const figures = [
    ['Left to do', [count(s.lecturesLeft, 'lecture'), count(s.sheetsLeft, 'sheet')].filter(Boolean).join(', ')],
    ['Hours left', formatHours(s.leftMin)],
    ['Expected finish', s.finishDate ? formatDate(s.finishDate, 'short') : 'Not in reach'],
  ];
  const target = formatDate(s.targetDate, 'short');
  const extra = formatMin(s.extraMinPerDay);
  return (
    <div className="mb-8">
      <dl className="card grid gap-4 px-5 py-4 sm:grid-cols-3" aria-label="Your backlog">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="label">{label}</dt>
            <dd className="num mt-1 text-lg font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {!s.feasible && (
        <p className="mt-2 text-sm text-warn">
          {s.finishDate ? `That is after your target of ${target}.` : `It does not all fit at these hours.`} About {extra} more a day would meet {target}.
        </p>
      )}
    </div>
  );
}

function TodayStep() {
  const day = today();
  const plan = usePlan(undefined, day);
  const modules = useAppState((s) => s.modules);
  const tasks = plan.days[0]?.date === day ? plan.days[0].tasks : [];
  const total = tasks.reduce((n, t) => n + t.minutes, 0);
  const moduleName = (id: string) => modules.find((m) => m.id === id)?.name ?? '';

  return (
    <>
      <Heading title="Your plan for today">
        {tasks.length
          ? `About ${formatMin(total)} of work. It re-plans itself every day, so a missed day just moves forward.`
          : 'Nothing is scheduled yet. Your plan appears on Today as soon as there are lectures or sheets to do.'}
      </Heading>
      <Backlog />
      {tasks.length > 0 && (
        <ul className="card divide-y divide-line">
          {tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-ink">{t.title}</div>
                <div className="truncate text-xs text-ink-3">{moduleName(t.moduleId)}</div>
              </div>
              <span className="num text-sm text-ink-3">{formatMin(t.minutes)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const VIEWS = [ConnectStep, ModulesStep, HoursStep, TodayStep];

export default function WelcomeView() {
  const param = Number(useRouteParam());
  const step = Number.isInteger(param) && param >= 1 && param <= STEPS.length ? param - 1 : 0;
  const go = (i: number) => navigate('welcome', String(i + 1));
  const finish = () => {
    markWelcomeSeen();
    navigate('today');
  };
  const Step = VIEWS[step];
  const last = step === STEPS.length - 1;

  return (
    <div className={`mx-auto w-full px-4 pb-24 pt-8 sm:px-8 md:pt-12 ${step === 2 ? 'max-w-4xl' : 'max-w-2xl'}`}>
      <nav aria-label="Setup steps" className="mb-10 grid grid-cols-4 gap-2">
        {STEPS.map((label, i) => (
          <button key={label} type="button" onClick={() => go(i)} aria-current={i === step ? 'step' : undefined} className="text-left">
            <span className={`block h-0.5 rounded-full ${i <= step ? 'bg-accent' : 'bg-line'}`} />
            <span className={`mt-2 block truncate text-xs ${i === step ? 'text-ink' : 'text-ink-3'}`}>{label}</span>
          </button>
        ))}
      </nav>

      <Step />

      <div className="mt-10 flex items-center gap-3">
        {!last && (
          <button type="button" className={`text-sm ${PLAIN_BUTTON}`} onClick={finish}>
            Skip setup
          </button>
        )}
        <span className="flex-1" />
        {step > 0 && (
          <button type="button" className="btn h-10 px-4" onClick={() => go(step - 1)}>
            Back
          </button>
        )}
        <button type="button" className="btn-primary h-10 px-5" onClick={last ? finish : () => go(step + 1)}>
          {last ? 'Go to Today' : 'Continue'}
        </button>
      </div>
    </div>
  );
}
