/**
 * Assistant panel data. Stored locally in IndexedDB ('lc-assistant'), never in lc:state, never sent anywhere.
 * Conversations are threads keyed by context, so every question keeps its own conversation.
 */
import type { AssistantAction, AssistantMode } from '@core/tutor';

/** 'general' | `sheet:<sheetId>` | `q:<sheetId>:<questionId>` */
export type ThreadKey = string;

export const GENERAL_THREAD: ThreadKey = 'general';
export const sheetThreadKey = (sheetId: string): ThreadKey => `sheet:${sheetId}`;
export const questionThreadKey = (sheetId: string, questionId: string): ThreadKey => `q:${sheetId}:${questionId}`;

/** A file the user explicitly ticked for one message. Only metadata is stored; the bytes stay in the Library cache. */
export interface AttachmentRef {
  resourceId: string;
  name: string;
  kind: 'sheet' | 'notes';
  size?: number;
}

export type MessageVia = 'window' | 'desktop' | 'direct' | 'pasted';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  /** User: what they typed. Assistant: the reply (Markdown + LaTeX). */
  text: string;
  at: string;
  action?: AssistantAction;
  /** Effective mode the message was sent in. */
  mode?: AssistantMode;
  attachments?: AttachmentRef[];
  /** User messages: the exact text that was copied/sent. */
  prompt?: string;
  via?: MessageVia;
  status?: 'done' | 'streaming' | 'error' | 'cancelled';
  /** Short machine code of a failure (see provider.ts ProviderErrorCode). */
  error?: string;
  /** Handoff: whether the prompt reached the clipboard. */
  copied?: boolean;
  /** Handoff: the question's page image was copied with the prompt. */
  withImage?: boolean;
  /** Handoff: the page was chosen but could not be copied, so only the text was. */
  imageFallback?: boolean;
}

export interface Thread {
  key: ThreadKey;
  /** 'Q2(b) · Sheet 4', 'Sheet 4', 'General' */
  title: string;
  sheetId?: string;
  questionId?: string;
  messages: ChatMessage[];
  updatedAt: string;
  /** The ChatGPT conversation (managed window) this thread continues in, once known. */
  chatUrl?: string;
  /** When the user last started a new chat (an older chatUrl from another window is then dropped). */
  chatResetAt?: string;
  /** Effective mode of the last message handed to that ChatGPT conversation. */
  lastMode?: AssistantMode;
}
