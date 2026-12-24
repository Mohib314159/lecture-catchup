/**
 * "Answer from your material": a short answer written on this device by the browser's own language model (the
 * Prompt API in Chrome and Edge), from pages and lecture moments that Search found. Only runs when asked, sends
 * nothing anywhere, needs no account or key, and is simply absent where the browser has no model.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ANSWER_RULES, CHECK_RULES, answerPrompt, checkPrompt, readAnswer, saysYes, transcriptKeyOf, type Answer, type AnswerSource, type SearchFilters } from '@core';
import { formatSec } from '@core/search';
import { getState } from './store';
import { getLibrary } from './library';
import { hiddenSolutionIds, searchIndexer, withoutHiddenPages } from './search';
import { transcriptMinutes } from './transcripts';

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface Session {
  prompt(text: string, opts?: { signal?: AbortSignal }): Promise<string>;
  /** Same instructions, empty conversation. */
  clone(opts?: { signal?: AbortSignal }): Promise<Session>;
  destroy(): void;
}

interface LanguageModelApi {
  availability(opts?: object): Promise<Availability>;
  create(opts?: object): Promise<Session>;
}

const api = (): LanguageModelApi | undefined => (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;

/** The browser asks for the same options when checking and when creating. */
const LANGUAGES = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

/** undefined while checking. */
export function useAnswerModel(): Availability | undefined {
  const [state, setState] = useState<Availability>();
  useEffect(() => {
    let on = true;
    const check = async () => {
      const a = await api()?.availability(LANGUAGES).catch(() => undefined);
      if (on) setState(a ?? 'unavailable');
    };
    void check();
    window.addEventListener('focus', check);
    return () => {
      on = false;
      window.removeEventListener('focus', check);
    };
  }, []);
  return state;
}

const PAGES = 5;
const MOMENTS = 3;
/** Two sources saying it is enough; the rest would only take longer to read. */
const ENOUGH = 2;

/** What the answer may come from: the best pages and notes, and the best minutes of saved transcripts, by turns. */
export async function answerSources(question: string, moduleId?: string): Promise<AnswerSource[]> {
  const state = getState();
  const resources = getLibrary();
  const filters: SearchFilters = { moduleId, types: ['page', 'note'], limit: PAGES * 4 };
  const pages = withoutHiddenPages(await searchIndexer().query(question, filters), hiddenSolutionIds(state, resources))
    .slice(0, PAGES)
    .map((h) => ({ label: h.doc.source, text: h.doc.text || [h.doc.title, h.doc.body].filter(Boolean).join('. '), target: h.doc.target }));
  const byLesson = new Map(state.lectures.filter((l) => !moduleId || l.moduleId === moduleId).map((l) => [transcriptKeyOf(l) ?? '', l]));
  const minutes = (await transcriptMinutes(question, (id) => byLesson.has(id), MOMENTS)).map((m) => {
    const l = byLesson.get(m.lessonId)!;
    const mod = state.modules.find((x) => x.id === l.moduleId);
    return { label: `${mod?.name ?? 'Lecture'} · ${l.title} · ${formatSec(m.minute * 60)}`, text: m.text, target: { kind: 'lecture' as const, lectureId: l.id, sec: m.minute * 60 } };
  });
  return Array.from({ length: PAGES }, (_, i) => [pages[i], minutes[i]]).flat().filter((s) => !!s);
}

export type AnswerState =
  | { step: 'idle' }
  /** `part` 0 to 1 while the browser fetches its model for the first time. */
  | { step: 'model'; part: number }
  /** Reading source `at` of `of`; `answers` so far. */
  | { step: 'reading'; at: number; of: number; answers: Answer[] }
  | { step: 'done'; answers: Answer[] }
  | { step: 'failed'; message: string };

export function useAnswer(question: string, moduleId?: string) {
  const [state, setState] = useState<AnswerState>({ step: 'idle' });
  const run = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    run.current?.abort();
    run.current = null;
    setState({ step: 'idle' });
  }, []);
  // An answer belongs to the question it was written for.
  useEffect(() => stop, [question, moduleId, stop]);

  const ask = useCallback(async () => {
    const model = api();
    if (!model) return;
    run.current?.abort();
    const my = new AbortController();
    run.current = my;
    const { signal } = my;
    const set = (s: AnswerState) => run.current === my && setState(s);
    set({ step: 'reading', at: 1, of: 1, answers: [] });
    let base: Session | undefined;
    let checker: Session | undefined;
    try {
      const opts = {
        ...LANGUAGES,
        signal,
        monitor: (m: EventTarget) =>
          m.addEventListener('downloadprogress', (e) => {
            const part = (e as Event & { loaded?: number }).loaded ?? 0;
            if (part < 1) set({ step: 'model', part });
          }),
      };
      // The likeliest wording rather than a varied one, where the browser lets us choose.
      const start = (rules: string) => {
        const o = { ...opts, initialPrompts: [{ role: 'system', content: rules }] };
        return model.create({ ...o, temperature: 0, topK: 1 }).catch((e: unknown) => {
          if (signal.aborted) throw e;
          return model.create(o);
        });
      };
      // A fresh copy each time, so one extract never leaks into the answer from another.
      const reply = async (session: Session, text: string) => {
        const copy = await session.clone({ signal });
        try {
          return await copy.prompt(text, { signal });
        } finally {
          copy.destroy();
        }
      };
      // Straight after the press: the browser only starts a download then.
      base = await start(ANSWER_RULES);
      const sources = await answerSources(question, moduleId);
      const answers: Answer[] = [];
      for (const [i, source] of sources.entries()) {
        set({ step: 'reading', at: i + 1, of: sources.length, answers: [...answers] });
        const found = readAnswer(await reply(base, answerPrompt(question, source)), question, source);
        if (!found) continue;
        checker ??= await start(CHECK_RULES);
        if (saysYes(await reply(checker, checkPrompt(question, source)))) answers.push(found);
        if (answers.length >= ENOUGH) break;
      }
      set({ step: 'done', answers });
    } catch {
      if (!signal.aborted) set({ step: 'failed', message: 'Your browser could not write an answer this time.' });
    } finally {
      base?.destroy();
      checker?.destroy();
    }
  }, [question, moduleId]);

  return { state, ask, stop };
}
