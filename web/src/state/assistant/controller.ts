/**
 * Sending a message: build the exact prompt (pure, also used for the composer's preview), record it
 * in the thread, then hand it to the provider. Replies from streaming providers are written into the
 * thread as they arrive; handoffs record what was copied so the conversation can continue later.
 */
import {
  actionLabel,
  actionRequest,
  buildHandoffPrompt,
  contextBlock,
  effectiveMode,
  passageBlock,
  recentHistory,
  systemInstructions,
  type AssistantAction,
  type AssistantContext,
  type AssistantMode,
  type ChatTurn,
} from '@core/tutor';
import type { ProblemSheet, SheetQuestion } from '@core';
import { mutate } from '../store';
import { getThread, listThreads, patchMessage, updateThread } from './history';
import { chatWindowConversation } from './handoff';
import { ProviderError, toProviderError, type AssistantProvider, type ProviderRequest } from './provider';
import type { AttachmentRef, ChatMessage, Thread, ThreadKey } from './types';

export interface SendScope {
  threadKey: ThreadKey;
  title: string;
  sheet?: ProblemSheet;
  question?: SheetQuestion;
  moduleName?: string;
  studyLevel?: string;
  questionText?: string;
  /** Set when the conversation is about one lecture's transcript. */
  lectureTitle?: string;
}

export interface SendInput {
  scope: SendScope;
  /** The question context chip is on (label + text go into the prompt). */
  includeQuestion: boolean;
  action: AssistantAction;
  /** Mode chosen in the panel. */
  mode: AssistantMode;
  text: string;
  /** Files ticked for THIS message only. */
  attachments: AttachmentRef[];
  /** Start a new ChatGPT chat (full instructions and context again). */
  fresh: boolean;
  target: 'window' | 'desktop';
  hintDepth?: 1 | 2;
  /** The student chose to include the question's page (already checked: it has a page and a cached PDF). */
  pageImage?: { resourceId: string; page: number };
  /** Transcript the student chose to share with this message. */
  passage?: string;
}

export interface PreparedPrompt {
  ctx: AssistantContext;
  mode: AssistantMode;
  followUp: boolean;
  handoffText: string;
  instructions: string;
  messages: ChatTurn[];
}

/** Thread keys already handed to the desktop app in this app session (follow-ups can be short). */
const desktopSeen = new Set<ThreadKey>();

/** Earlier turns of a thread as plain chat turns (handoffs without a pasted reply still show what was asked). */
export function threadTurns(t: Thread | undefined, studyLevel?: string): ChatTurn[] {
  if (!t) return [];
  return t.messages
    .filter((m) => m.status !== 'error' && m.status !== 'cancelled' && m.status !== 'streaming')
    .map((m) => ({ role: m.role, text: m.text.trim() || (m.action ? actionLabel(m.action, studyLevel) : '') }))
    .filter((m) => m.text);
}

/** Pure: everything that will be sent, from the input and the thread so far. */
export function preparePrompt(input: SendInput, thread: Thread | undefined, seenOnDesktop = desktopSeen.has(input.scope.threadKey)): PreparedPrompt {
  const { scope } = input;
  const ctx: AssistantContext = {
    moduleName: scope.sheet || scope.lectureTitle ? scope.moduleName : undefined,
    lectureTitle: scope.lectureTitle,
    passage: input.passage,
    studyLevel: scope.studyLevel,
    sheetTitle: scope.sheet?.title,
    questionLabel: input.includeQuestion ? scope.question?.label : undefined,
    questionText: input.includeQuestion ? scope.questionText : undefined,
    attachments: input.attachments.map((a) => a.name),
  };
  const mode = effectiveMode(input.action, input.mode);
  const followUp = !input.fresh && (input.target === 'window' ? !!thread?.chatUrl : seenOnDesktop);
  const history = threadTurns(thread, scope.studyLevel);
  const handoffText = buildHandoffPrompt({
    action: input.action,
    mode: input.mode,
    text: input.text,
    ctx,
    followUp,
    previousMode: thread?.lastMode,
    history: followUp ? undefined : history,
    hintDepth: input.hintDepth,
  });
  const hasQuestion = !!(ctx.questionLabel || ctx.questionText);
  const request = actionRequest(input.action, input.text, { mode, hasQuestion, hintDepth: input.hintDepth, studyLevel: scope.studyLevel, hasPassage: !!input.passage });
  const block = contextBlock(ctx);
  return {
    ctx,
    mode,
    followUp,
    handoffText,
    instructions: [systemInstructions(mode, ctx), block].filter(Boolean).join('\n\n'),
    messages: [...recentHistory(history), { role: 'user', text: [passageBlock(ctx), request].filter(Boolean).join('\n\n') }],
  };
}

const newId = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function initThread(scope: SendScope): Omit<Thread, 'messages' | 'updatedAt'> {
  return { key: scope.threadKey, title: scope.title, sheetId: scope.sheet?.id, questionId: scope.question?.id };
}

/** Keep the existing help log on the question (when a hint, check or solution was asked). */
function recordHelp(input: SendInput): void {
  const { sheet, question } = input.scope;
  if (!sheet || !question || !input.includeQuestion) return;
  const level = input.action === 'solution' ? 3 : input.action === 'hint' ? (input.hintDepth ?? 1) : input.action === 'check' ? 1 : 0;
  if (!level) return;
  const at = new Date().toISOString();
  mutate((s) => ({
    ...s,
    sheets: s.sheets.map((sh) =>
      sh.id === sheet.id && sh.questions
        ? { ...sh, questions: sh.questions.map((q) => (q.id === question.id ? { ...q, hints: [...(q.hints ?? []), { level: level as 1 | 2 | 3, at }], updatedAt: at } : q)) }
        : sh,
    ),
  }));
}

export interface SendOutcome {
  ok: boolean;
  error?: ProviderError;
  /** Handoff details for the cue under the message. */
  handoff?: { target: 'window' | 'desktop'; copied: boolean; opened: boolean };
}

/** Record the user's message, then send or hand it off. Never throws. */
export async function sendMessage(input: SendInput, provider: AssistantProvider, opts: { signal?: AbortSignal } = {}): Promise<SendOutcome> {
  const key = input.scope.threadKey;
  const prepared = preparePrompt(input, getThread(key));
  const user: ChatMessage = {
    id: newId(),
    role: 'user',
    text: input.text.trim(),
    at: new Date().toISOString(),
    action: input.action,
    mode: prepared.mode,
    attachments: input.attachments.length ? input.attachments : undefined,
    prompt: provider.streaming ? prepared.messages[prepared.messages.length - 1].text : prepared.handoffText,
    via: provider.streaming ? 'direct' : input.target,
    status: 'done',
  };
  updateThread(key, () => initThread(input.scope), (t) => ({
    ...t,
    title: input.scope.title,
    messages: [...t.messages, user],
    // A new ChatGPT chat gets a new conversation URL; forget the old one.
    chatUrl: input.fresh ? undefined : t.chatUrl,
    chatResetAt: input.fresh ? user.at : t.chatResetAt,
  }));
  recordHelp(input);

  const req: ProviderRequest = {
    instructions: prepared.instructions,
    messages: prepared.messages,
    handoffText: prepared.handoffText,
    attachments: input.attachments,
    resumeUrl: input.fresh ? undefined : getThread(key)?.chatUrl,
    fresh: input.fresh,
    threadKey: key,
    pageImage: input.pageImage,
  };

  if (provider.streaming) {
    const reply: ChatMessage = { id: newId(), role: 'assistant', text: '', at: new Date().toISOString(), via: 'direct', status: 'streaming' };
    updateThread(key, () => initThread(input.scope), (t) => ({ ...t, messages: [...t.messages, reply] }));
    let acc = '';
    try {
      const res = await provider.send(req, {
        signal: opts.signal,
        onDelta: (chunk) => {
          acc += chunk;
          patchMessage(key, reply.id, { text: acc }, { save: false });
        },
      });
      const text = res.kind === 'reply' ? res.text || acc : acc;
      patchMessage(key, reply.id, { text, status: 'done' });
      return { ok: true };
    } catch (e) {
      const err = toProviderError(e);
      patchMessage(key, reply.id, { text: acc, status: err.code === 'cancelled' ? 'cancelled' : 'error', error: err.code });
      return { ok: false, error: err };
    }
  }

  try {
    const res = await provider.send(req, { signal: opts.signal });
    if (res.kind !== 'handoff') return { ok: true };
    if (res.target === 'desktop') desktopSeen.add(key);
    const opened = res.target === 'desktop' || res.opened;
    patchMessage(key, user.id, { copied: res.copied, withImage: res.withImage, imageFallback: !!input.pageImage && !res.withImage, status: opened ? 'done' : 'error', error: opened ? undefined : 'window-failed' });
    updateThread(key, () => initThread(input.scope), (t) => ({ ...t, lastMode: prepared.mode }));
    return { ok: opened, handoff: { target: res.target, copied: res.copied, opened: res.opened }, error: opened ? undefined : new ProviderError('window-failed') };
  } catch (e) {
    const err = toProviderError(e);
    patchMessage(key, user.id, { status: 'error', error: err.code });
    return { ok: false, error: err };
  }
}

/** Keep ChatGPT's reply (pasted by the user) in the thread. */
export function addPastedReply(scope: SendScope, text: string): void {
  const t = text.trim();
  if (!t) return;
  updateThread(scope.threadKey, () => initThread(scope), (th) => ({
    ...th,
    messages: [...th.messages, { id: newId(), role: 'assistant', text: t, at: new Date().toISOString(), via: 'pasted', status: 'done' }],
  }));
}

const CAPTURE_WINDOW_MS = 3 * 60 * 60_000;

/**
 * After a handoff to the managed window, remember which ChatGPT conversation it became, so this
 * question reopens it next time. Only when this thread has none yet, its last handoff is recent, and
 * no other thread already owns that conversation. Reads only the URL of our own window.
 */
export async function captureConversation(key: ThreadKey, read: () => Promise<string | undefined> = () => chatWindowConversation()): Promise<string | undefined> {
  const t = getThread(key);
  if (!t || t.chatUrl) return undefined;
  const last = [...t.messages].reverse().find((m) => m.role === 'user');
  if (!last || last.via !== 'window' || Date.now() - Date.parse(last.at) > CAPTURE_WINDOW_MS) return undefined;
  const url = await read().catch(() => undefined);
  if (!url || listThreads().some((x) => x.key !== key && x.chatUrl === url)) return undefined;
  updateThread(key, () => ({ key, title: t.title }), (th) => (th.chatUrl ? th : { ...th, chatUrl: url }));
  return url;
}

/** Tests only. */
export function _resetDesktopSeen(): void {
  desktopSeen.clear();
}
