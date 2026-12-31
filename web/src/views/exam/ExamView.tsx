/** What a module's past papers asked, lecture by lecture, and what to study first when time is short. */
import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Plus, X } from 'lucide-react';
import { TO_GAIN, bestUse, computeVelocity, lectureWorth, type ExamPaper, type Grasp, type Lecture, type MatchedQuestion, type Module } from '@core';
import { Disclosure, EmptyState, ModuleDot, Segmented, hue } from '../../components/ui';
import { formatMin } from '../../lib/format';
import { navigate, useRouteParam } from '../../router';
import { plural } from '../../share/words';
import { DEFAULT_HOURS, addPapers, chooseLecture, graspOf, matchAgain, prepOf, removePaper, setGrasp, setHours, studyMinutes } from '../../state/exam';
import { useAppState } from '../../state/store';
import { toast } from '../../lib/toast';

const pct = (x: number) => `${Math.round(100 * x)}%`;
const GRASPS: { value: Grasp; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'shaky', label: 'Shaky' },
  { value: 'solid', label: 'Solid' },
];

interface Row {
  lecture: Lecture;
  share: number;
  papers: number;
  minutes: number;
  grasp: Grasp;
  gain: number;
  /** Past questions on it, to practise. */
  asked: string[];
}

export default function ExamView() {
  const moduleId = useRouteParam() ?? '';
  const state = useAppState((s) => s);
  const module = state.modules.find((m) => m.id === moduleId);
  const prep = prepOf(moduleId, state.exams);
  const hours = prep.hours ?? DEFAULT_HOURS;
  const velocity = useMemo(() => computeVelocity(state)[moduleId]?.lecture ?? 1, [state, moduleId]);

  const rows = useMemo((): Row[] => {
    if (!module) return [];
    const worth = lectureWorth(prep.papers);
    return state.lectures
      .filter((l) => l.moduleId === module.id)
      .sort((a, b) => a.index - b.index)
      .map((lecture) => {
        const { share, papers } = worth.get(lecture.id) ?? { share: 0, papers: 0 };
        const grasp = graspOf(prep, lecture);
        const asked = prep.papers.flatMap((p) => p.questions.filter((q) => q.lectures[lecture.id]).map((q) => `${p.name} Q${q.label}`));
        return { lecture, asked, share, papers, grasp, minutes: studyMinutes(lecture, module, velocity), gain: share * TO_GAIN[grasp] };
      });
  }, [state.lectures, prep, module, velocity]);
  const pick = useMemo(() => bestUse(rows.map((r) => ({ id: r.lecture.id, gain: r.gain, minutes: r.minutes })), hours * 60), [rows, hours]);

  if (!moduleId) return <PickModule modules={state.modules.filter((m) => !m.archived)} />;
  if (!module) {
    return (
      <div className="mx-auto w-full max-w-[880px] px-4 pt-8 md:px-8">
        <EmptyState title="That module isn’t here any more" action={<button type="button" className="btn" onClick={() => navigate('backlog')}>Open Modules</button>} />
      </div>
    );
  }
  const papers = prep.papers;
  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pb-20 pt-6 md:px-8">
      <button type="button" className="btn-ghost -ml-2.5" onClick={() => (history.length > 1 ? history.back() : navigate('backlog'))}>
        <ArrowLeft strokeWidth={1.75} /> Back
      </button>
      <header className="pb-6 pt-2">
        <h1 className="lc-empty-title text-xl text-ink">Exam priorities</h1>
        <p className="mt-1 flex items-center gap-2 text-sm text-ink-2">
          <ModuleDot color={module.color} /> {module.name}
        </p>
      </header>
      {papers.length > 0 && <StudyFirst rows={rows} pick={pick} hours={hours} moduleId={module.id} color={hue(module.color)} papers={papers} />}
      <Papers moduleId={module.id} papers={papers} lectures={rows.map((r) => r.lecture)} />
    </div>
  );
}

/** #/exam with no module in it: ask which. */
function PickModule({ modules }: { modules: Module[] }) {
  if (!modules.length) {
    return (
      <div className="mx-auto w-full max-w-[880px] px-4 pt-8 md:px-8">
        <EmptyState title="No modules yet" action={<button type="button" className="btn" onClick={() => navigate('backlog')}>Open Modules</button>} />
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pb-20 pt-6 md:px-8">
      <h1 className="lc-empty-title text-xl text-ink">Exam priorities</h1>
      <p className="mt-1 text-sm text-ink-2">Which module?</p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {modules.map((m) => (
          <li key={m.id}>
            <button type="button" className="flex h-11 w-full items-center gap-2.5 px-1 text-left text-sm font-medium text-ink hover:bg-raised" onClick={() => navigate('exam', m.id)}>
              <ModuleDot color={m.color} /> <span className="min-w-0 flex-1 truncate">{m.name}</span> <ChevronRight size={15} strokeWidth={1.75} className="text-ink-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function StudyFirst({ rows, pick, hours, moduleId, color, papers }: { rows: Row[]; pick: Set<string>; hours: number; moduleId: string; color: string; papers: ExamPaper[] }) {
  const first = rows.filter((r) => pick.has(r.lecture.id));
  const rest = rows.filter((r) => !pick.has(r.lecture.id));
  const all = rows.reduce((a, r) => a + r.gain, 0);
  const gained = (xs: Row[]) => (all ? xs.reduce((a, r) => a + r.gain, 0) / all : 0);
  // The plain alternative: carry on from the first lecture that isn't done.
  const inOrder: Row[] = [];
  let left = hours * 60;
  for (const r of rows) {
    if (r.lecture.done) continue;
    if (r.minutes > left) break;
    left -= r.minutes;
    inOrder.push(r);
  }
  const most = Math.max(...rows.map((r) => r.share), 0.01);
  const marked = papers.some((p) => p.questions.some((q) => q.marks));
  const unit = marked ? 'marks' : 'questions';
  const line = (r: Row) => <LectureRow key={r.lecture.id} row={r} moduleId={moduleId} color={color} most={most} papers={papers.length} unit={unit} />;
  return (
    <section aria-label="Study first" className="pb-10">
      <div className="card px-4 py-4">
        <label className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-2">
          Time I have for this module
          <input type="range" min={1} max={60} value={hours} onChange={(e) => setHours(moduleId, Number(e.target.value))} className="h-8 min-w-[140px] flex-1" style={{ accentColor: color }} aria-valuetext={`${hours} hours`} />
          <span className="num w-10 text-right text-base font-medium text-ink">{hours}h</span>
        </label>
        <p className="num mt-3 border-t border-line/70 pt-3 text-base text-ink">
          {first.length ? `${first.length} ${first.length === 1 ? 'lecture covers' : 'lectures cover'} ${pct(gained(first))} of the past ${unit} you have left to gain` : all ? 'Not enough time for a whole lecture' : 'No question has a lecture yet, so there’s nothing to go on'}
        </p>
        <p className="num mt-1 text-xs leading-relaxed text-ink-3">
          {first.length > 0 && inOrder.length > 0 && gained(first) - gained(inOrder) > 0.02 ? `Working in order from the first lecture you haven’t done would cover ${pct(gained(inOrder))}. ` : ''}
          Based on what {papers.length === 1 ? 'your past paper' : `your ${papers.length} past papers`} asked. It doesn’t predict the next one.
          {papers.length === 1 ? ' One paper is not much to go on.' : ''}
          {marked ? '' : ' No marks are printed, so every question counts the same.'}
          {papers.some((p) => p.choice) ? ' You only have to answer some of the questions, so you may not need every lecture here.' : ''}
        </p>
      </div>
      {first.length > 0 && <ul className="card mt-3 divide-y divide-line/70 px-4">{first.map(line)}</ul>}
      {rest.length > 0 && (
        <div className="mt-3">
          <Disclosure label="Everything else" hint={`${rest.length} ${rest.length === 1 ? 'lecture' : 'lectures'}`}>
            <ul className="card mt-2 divide-y divide-line/70 px-4">{[...rest].sort((a, b) => b.share - a.share).map(line)}</ul>
          </Disclosure>
        </div>
      )}
      <p className="mt-3 text-xs leading-relaxed text-ink-3">
        This list doesn’t know which lectures build on others, so add any you’d need first. A shaky lecture counts for half its {unit} and a solid one for a tenth. Going over a watched lecture is counted as a third of its time. Time for past questions isn’t included.
      </p>
    </section>
  );
}

function LectureRow({ row: r, moduleId, color, most, papers, unit }: { row: Row; moduleId: string; color: string; most: number; papers: number; unit: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-[200px] flex-1">
        <p className="flex items-center gap-2 text-sm text-ink">
          <span className="min-w-0 truncate">{r.lecture.title}</span>
          {r.lecture.done && <Check size={14} strokeWidth={2} className="shrink-0 text-good" aria-label="Done" />}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          <span className="hidden h-1 w-24 overflow-hidden sm:block rounded-full bg-raised" aria-hidden>
            <span className="block h-full rounded-full" style={{ width: `${(100 * r.share) / most}%`, background: color }} />
          </span>
          <span className="num text-xs text-ink-3">{r.share ? `${pct(r.share)} of ${unit} · ${r.papers} of ${papers} ${papers === 1 ? 'paper' : 'papers'}` : 'Not in your past papers'}</span>
        </div>
        {r.asked.length > 0 && (
          <p className="num mt-1 truncate text-xs text-ink-3" title={r.asked.join(', ')}>
            Practise {r.asked.join(', ')}
          </p>
        )}
      </div>
      <span className="num w-14 text-right text-xs text-ink-2">{formatMin(r.minutes)}</span>
      <Segmented options={GRASPS} value={r.grasp} onChange={(v) => setGrasp(moduleId, r.lecture.id, v as Grasp)} />
    </li>
  );
}

/* ------------------------------------------------------------------ */

function Papers({ moduleId, papers, lectures }: { moduleId: string; papers: ExamPaper[]; lectures: Lecture[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState<{ name: string; scan?: boolean }[]>([]);
  const work = async (run: () => Promise<void>) => {
    setBusy(true);
    await run().finally(() => setBusy(false));
  };
  const add = (files: FileList | null) =>
    void work(async () => {
      const got = files?.length ? await addPapers(moduleId, [...files]) : [];
      setUnread(got.filter((p) => !p.questions));
    });
  const questions = papers.flatMap((p) => p.questions);
  const all = questions.length;
  // Left without one on purpose is not a problem.
  const lost = questions.filter((q) => !q.fixed && !Object.keys(q.lectures).length).length;
  const addButton = (
    <button type="button" className={papers.length ? 'btn' : 'btn-primary'} disabled={busy} onClick={() => input.current?.click()}>
      <Plus strokeWidth={1.75} /> {busy ? 'Reading…' : 'Add past papers'}
    </button>
  );
  return (
    <section aria-label="Past papers">
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        aria-label="Past paper PDFs"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
      {papers.length === 0 ? (
        <EmptyState title="Start with past papers" body="Add them as PDFs. Catch-up finds the questions and their marks, works out which lecture each is about, and shows what to study first. Two or three papers already help. Nothing leaves this device." action={addButton} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="flex-1 text-base font-medium text-ink">Past papers</h2>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => void work(() => matchAgain(moduleId))} title="Uses new transcripts, notes and titles. Lectures you chose stay.">
              Match again
            </button>
            {addButton}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-ink-3">Check the lecture beside each question. In our test on real maths exams, 2 in 3 landed on the right topic from titles alone, and 3 in 4 with transcripts. If a topic isn’t taught any more, choose “Not in my lectures” and its marks stop counting.</p>
          {lost > 0 && (
            <p className="num mt-2 text-xs leading-relaxed text-warn">
              {lost} of {all === 1 ? '1 question has' : `${all} questions have`} no lecture yet, so {lost === 1 ? 'its' : 'their'} marks aren’t counted. Choose one beside each, or give Catch-up more to go on (lecture titles, notes, or saved transcripts, which you can turn on in Settings) and press Match again.
            </p>
          )}
          <ul className="card mt-3 divide-y divide-line/70">
            {papers.map((p) => (
              <PaperRow key={p.id} moduleId={moduleId} paper={p} lectures={lectures} />
            ))}
          </ul>
        </>
      )}
      {unread.length > 0 && (
        <p role="status" className="mt-3 text-sm text-warn">
          {unread.map((p) => (p.scan ? `${p.name} is a scan, so there is no text to read in it.` : `No numbered questions found in ${p.name}.`)).join(' ')}
        </p>
      )}
    </section>
  );
}

function PaperRow({ moduleId, paper, lectures }: { moduleId: string; paper: ExamPaper; lectures: Lecture[] }) {
  const [open, setOpen] = useState(false);
  const marks = paper.questions.reduce((a, q) => a + (q.marks ?? 0), 0);
  const lost = paper.questions.filter((q) => !Object.keys(q.lectures).length).length;
  return (
    <li>
      <div className="flex items-center gap-2 px-4 py-2.5">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronRight size={14} strokeWidth={1.75} className={`shrink-0 text-ink-3 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
          <span className="truncate text-sm text-ink">{paper.name}</span>
          <span className="num shrink-0 text-xs text-ink-3">
            {plural(paper.questions.length, 'question')}{marks ? ` · ${plural(marks, 'mark')}` : ''}
            {lost ? ` · ${lost} without a lecture` : ''}
          </span>
        </button>
        <button type="button" className="btn-ghost !px-2" aria-label={`Remove ${paper.name}`} onClick={() => toast(`${paper.name} removed`, { label: 'Undo', run: removePaper(moduleId, paper.id) }, 8000)}>
          <X strokeWidth={1.75} />
        </button>
      </div>
      {open && (
        <ul className="border-t border-line/70 px-4 pb-2">
          {paper.questions.map((q) => (
            <Question key={q.label} q={q} lectures={lectures} onChoose={(id) => chooseLecture(moduleId, paper.id, q.label, id)} />
          ))}
        </ul>
      )}
    </li>
  );
}

const SEVERAL = 'several';

function Question({ q, lectures, onChoose }: { q: MatchedQuestion; lectures: Lecture[]; onChoose: (id: string | undefined) => void }) {
  const ids = Object.keys(q.lectures);
  const several = ids.length > 1 ? lectures.filter((l) => ids.includes(l.id)) : [];
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5">
      <span className="num w-7 shrink-0 text-sm text-ink-2">Q{q.label}</span>
      <p className="min-w-[180px] flex-1 truncate text-xs text-ink-3" title={q.text.slice(0, 300)}>
        {q.text || 'No text'}
      </p>
      <span className="num w-16 shrink-0 text-right text-xs text-ink-3">{q.marks ? `${q.marks} marks` : ''}</span>
      <select
        className="input w-56 max-w-full !text-xs"
        aria-label={`Lecture for question ${q.label}`}
        value={several.length ? SEVERAL : (ids[0] ?? '')}
        onChange={(e) => e.target.value !== SEVERAL && onChoose(e.target.value || undefined)}
      >
        {several.length > 0 && <option value={SEVERAL}>{`${several.length} lectures: ${several.map((l) => l.title).join(', ')}`}</option>}
        <option value="">Not in my lectures</option>
        {lectures.map((l) => (
          <option key={l.id} value={l.id}>
            {l.title}
          </option>
        ))}
      </select>
    </li>
  );
}
