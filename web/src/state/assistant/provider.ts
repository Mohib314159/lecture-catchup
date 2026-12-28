/**
 * Assistant providers behind one interface. A provider either streams a reply into the panel
 * (`kind: 'reply'`: a future HelperProvider over Native Messaging using Sign in with ChatGPT) or
 * hands the prepared prompt to the user's own ChatGPT (`kind: 'handoff'`: the managed window or the
 * desktop app). Errors are ProviderError with a stable code, mapped to plain UI text by describeError.
 *
 * Shipping now: the handoff provider only (see handoff.ts and docs/CHATGPT_INTEGRATION.md).
 */
import type { ChatTurn } from '@core/tutor';
import type { AttachmentRef } from './types';

export interface ProviderRequest {
  /** Standing instructions (mode rules) for providers with a separate instructions field. */
  instructions: string;
  /** Earlier turns plus the new request as the last user turn. */
  messages: ChatTurn[];
  /** The single text the user pastes into ChatGPT (handoff providers). */
  handoffText: string;
  /** Files the user ticked for this message (never added implicitly). */
  attachments: AttachmentRef[];
  /** ChatGPT conversation to continue, when known (handoff to the managed window). */
  resumeUrl?: string;
  /** Start a new ChatGPT chat. */
  fresh?: boolean;
  /** The question or topic this belongs to. */
  threadKey?: string;
  /** The student chose to include a question's page: it goes on the clipboard as an image with the prompt. */
  pageImage?: { resourceId: string; page: number };
}

export interface SendOptions {
  signal?: AbortSignal;
  /** Streaming providers: called with each new chunk of reply text. */
  onDelta?: (chunk: string) => void;
}

export type SendResult =
  | { kind: 'reply'; text: string }
  | { kind: 'handoff'; target: 'window' | 'desktop'; copied: boolean; opened: boolean; withImage?: boolean };

export interface AssistantProvider {
  id: 'handoff' | 'helper';
  /** Shown in the panel header. */
  label: string;
  /** True when replies stream into the panel (Stop button, usage indicator). */
  streaming: boolean;
  send(req: ProviderRequest, opts?: SendOptions): Promise<SendResult>;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type ProviderErrorCode =
  | 'usage-limit'
  | 'rate-limit'
  | 'signed-out'
  | 'not-eligible'
  | 'unavailable'
  | 'unsupported'
  | 'blocked'
  | 'network'
  | 'cancelled'
  | 'window-failed'
  | 'unknown';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  /** When the limit resets, if the service said so explicitly (never guessed). */
  readonly resetAt?: string;
  readonly detail?: string;
  constructor(code: ProviderErrorCode, opts: { resetAt?: string; detail?: string } = {}) {
    super(opts.detail ? `${code}: ${opts.detail}` : code);
    this.name = 'ProviderError';
    this.code = code;
    this.resetAt = opts.resetAt;
    this.detail = opts.detail;
  }
}

/** Exact error codes from the Sign in with ChatGPT docs (errors-and-recovery), matched literally. */
const SIWC_CODES: Record<string, ProviderErrorCode> = {
  subscription_sharing_usage_limit_exceeded: 'usage-limit',
  subscription_sharing_user_not_eligible: 'not-eligible',
  subscription_sharing_usage_unavailable: 'unavailable',
  subscription_sharing_user_unavailable: 'unavailable',
  subscription_sharing_unsupported_capability: 'unsupported',
  subscription_sharing_route_not_supported: 'unsupported',
  subscription_sharing_invalid_user: 'signed-out',
  chatpass_v2_scope_not_authorized: 'not-eligible',
  chatpass_v2_invalid_authorization_context: 'not-eligible',
  invalid_grant: 'signed-out',
  invalid_refresh_token: 'signed-out',
  token_expired: 'signed-out',
  refresh_token_expired: 'signed-out',
  refresh_token_invalidated: 'signed-out',
  refresh_token_reused: 'signed-out',
};

function resetFrom(headers?: Record<string, string | undefined>, now = Date.now()): string | undefined {
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (!raw) return undefined;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec >= 0) return new Date(now + sec * 1000).toISOString();
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/**
 * Map an HTTP failure (or a streamed `response.failed` error object) to a ProviderError.
 * `body` may be the parsed JSON ({ error: { code, message } } or { detail }) or text.
 */
export function mapHttpError(status: number, body?: unknown, headers?: Record<string, string | undefined>, now = Date.now()): ProviderError {
  const b = (typeof body === 'object' && body ? body : {}) as { error?: { code?: unknown; message?: unknown } | string; detail?: unknown; code?: unknown };
  const errObj = typeof b.error === 'object' && b.error ? b.error : undefined;
  const code = String(errObj?.code ?? (typeof b.error === 'string' ? b.error : undefined) ?? b.code ?? '');
  const detail = typeof errObj?.message === 'string' ? errObj.message : typeof b.detail === 'string' ? b.detail : typeof body === 'string' ? body.slice(0, 300) : undefined;
  const resetAt = resetFrom(headers, now);
  const known = SIWC_CODES[code];
  if (known) return new ProviderError(known, { resetAt: known === 'usage-limit' ? resetAt : undefined, detail });
  if (status === 401) return new ProviderError('signed-out', { detail });
  if (status === 429) return new ProviderError('rate-limit', { resetAt, detail });
  if (status === 403) return new ProviderError('blocked', { detail });
  if (status === 400) return new ProviderError('unsupported', { detail });
  if (status === 503 || status === 502 || status === 504) return new ProviderError('unavailable', { detail });
  if (status === 0) return new ProviderError('network', { detail });
  return new ProviderError('unknown', { detail: detail ?? `HTTP ${status}` });
}

/** Any thrown value -> ProviderError (aborts become 'cancelled', fetch failures 'network'). */
export function toProviderError(e: unknown): ProviderError {
  if (e instanceof ProviderError) return e;
  const name = (e as { name?: string } | null)?.name;
  if (name === 'AbortError') return new ProviderError('cancelled');
  if (e instanceof TypeError) return new ProviderError('network', { detail: e.message });
  return new ProviderError('unknown', { detail: e instanceof Error ? e.message : String(e) });
}

export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

export interface ErrorView {
  title: string;
  body: string;
  action?: { label: string; href: string };
  /** Worth trying the same thing again later. */
  retry: boolean;
}

function when(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return ` It resets at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
}

/** Plain-language message for the panel. */
export function describeError(e: ProviderError | ProviderErrorCode): ErrorView {
  const err = typeof e === 'string' ? new ProviderError(e) : e;
  switch (err.code) {
    case 'usage-limit':
      return {
        title: 'Usage limit reached',
        body: `Your ChatGPT plan's limit for this app is used up for now.${when(err.resetAt)} Review your plan or this app's limit in ChatGPT settings.`,
        action: { label: 'Manage usage', href: CHATGPT_USAGE_URL },
        retry: false,
      };
    case 'rate-limit':
      return { title: 'Too many requests', body: `ChatGPT asked to slow down.${when(err.resetAt) || ' Try again in a minute.'}`, retry: true };
    case 'signed-out':
      return { title: 'Signed out of ChatGPT', body: 'Sign in with ChatGPT again to continue.', retry: false };
    case 'not-eligible':
      return { title: 'Not available on this plan', body: 'Using your ChatGPT plan in other apps needs an eligible Plus or Pro plan, and your workspace must allow it.', retry: false };
    case 'unavailable':
      return { title: 'ChatGPT is busy', body: 'The service is unavailable right now. Nothing was lost; try again shortly.', retry: true };
    case 'unsupported':
      return { title: 'Request not supported', body: 'Remove the attachment or shorten the message and try again.', retry: false };
    case 'blocked':
      return { title: 'Request blocked', body: err.detail || 'ChatGPT refused this request (a policy or region restriction).', retry: false };
    case 'network':
      return { title: 'No connection', body: 'Check your internet connection and try again.', retry: true };
    case 'cancelled':
      return { title: 'Stopped', body: 'You stopped this reply.', retry: true };
    case 'window-failed':
      return { title: 'Could not open ChatGPT', body: 'The ChatGPT window did not open. Your prompt is still copied: open chatgpt.com yourself and paste it.', retry: true };
    default:
      return { title: 'Something went wrong', body: err.detail || 'Try again.', retry: true };
  }
}
