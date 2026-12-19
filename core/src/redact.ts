/**
 * Redaction for anything exported or shared (diagnostics, logs).
 *
 *   redactForExport(value)  deep copy of JSON-like data with sensitive parts masked. Never mutates input.
 *   redactString(s)         the string rules alone.
 *   redactUrl(url)          drops credentials, hash and query (except allowlisted ids), masks ID path parts.
 *
 * Masked: sesskey params, cookies, Authorization/Bearer/token-like strings, JWTs, signed media URL params
 * (Policy, Signature, Key-Pair-Id, X-Amz-*, token, expires), Warwick u-numbers and 7-digit student IDs,
 * emails, and user-written text (note bodies, bookmark labels, confusion text, question notes, saved
 * hints), which is replaced by its length only. URL queries are removed except `id` when it is a short
 * number (Moodle course/module ids).
 */

export const REDACTED = '[redacted]';
const QUERY_ALLOWLIST = new Set(['id']);

/** Object keys whose value is user-written text: replaced by its length. */
const TEXT_KEYS = new Set(['body', 'note', 'notes_text', 'text', 'savedhint', 'label', 'comment', 'reason', 'confusion', 'question_note']);
/** Object keys whose value is a secret or an identifier: fully masked. */
const SECRET_KEY = /(sesskey|cookie|authorization|password|passwd|secret|token|api_?key|session_?(id|key)|signature|^policy$|key-pair-id|x-amz-)/i;
const ID_KEY = /^(student_?id|user_?id|uid|username|user_?name|u_?number|warwick_?id|email|userid)$/i;

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const AUTH_HEADER = /\b(Authorization|Cookie|Set-Cookie)\s*[:=]\s*[^\r\n]*/gi;
const SECRET_PARAM = /\b(sesskey|MoodleSession\w*|session_?id|session_?key|token|access_token|refresh_token|api_?key|apikey|password|Policy|Signature|Key-Pair-Id|expires|X-Amz-[A-Za-z-]+)=([^&\s"';]+)/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UNUMBER = /\bu\d{7}\b/gi;
const SEVEN = /(?<![\d.])\d{7}(?![\d])/g;
const URL_RE = /\bhttps?:\/\/[^\s"'<>)\]]+/gi;

export function redactUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw.split(/[?#]/)[0];
  }
  const path = u.pathname
    .split('/')
    .map((seg) => (/^\d{7}$/.test(seg) || /^u\d{7}$/i.test(seg) ? '[id]' : seg))
    .join('/');
  const kept: string[] = [];
  u.searchParams.forEach((v, k) => {
    if (QUERY_ALLOWLIST.has(k.toLowerCase()) && /^\d{1,6}$/.test(v)) kept.push(`${k}=${v}`);
  });
  let total = 0;
  u.searchParams.forEach(() => { total++; });
  const hadMore = total > kept.length;
  return `${u.protocol}//${u.host}${path}${kept.length ? '?' + kept.join('&') : ''}${hadMore ? (kept.length ? '&' : '?') + '[query removed]' : ''}`;
}

export function redactString(s: string): string {
  let out = s.replace(URL_RE, (m) => {
    // Trailing punctuation is not part of the URL.
    const trail = /[.,;:!?]+$/.exec(m)?.[0] ?? '';
    return redactUrl(trail ? m.slice(0, -trail.length) : m) + trail;
  });
  out = out
    .replace(JWT, REDACTED)
    .replace(AUTH_HEADER, (_m, h: string) => `${h}: ${REDACTED}`)
    .replace(BEARER, (_m, k: string) => `${k} ${REDACTED}`)
    .replace(SECRET_PARAM, (_m, k: string) => `${k}=${REDACTED}`)
    .replace(EMAIL, '[email]')
    .replace(UNUMBER, '[student-id]')
    .replace(SEVEN, '[student-id]');
  return out;
}

function walk(v: unknown, key: string | undefined, seen: WeakSet<object>): unknown {
  if (key !== undefined) {
    const k = key.toLowerCase();
    if (SECRET_KEY.test(key) && v !== null && v !== undefined && v !== '') return REDACTED;
    if (ID_KEY.test(key) && v !== null && v !== undefined && v !== '') return REDACTED;
    if (TEXT_KEYS.has(k) && typeof v === 'string') return `[text removed: ${v.length} chars]`;
  }
  if (typeof v === 'string') return redactString(v);
  if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? undefined : v;
  if (seen.has(v)) return '[circular]';
  seen.add(v);
  let out: unknown;
  if (Array.isArray(v)) out = v.map((x) => walk(x, undefined, seen));
  else if (v instanceof Error) out = { name: v.name, message: redactString(v.message), stack: v.stack ? redactString(v.stack) : undefined };
  else {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const r = walk(val, k, seen);
      if (r !== undefined) o[k] = r;
    }
    out = o;
  }
  seen.delete(v);
  return out;
}

export function redactForExport<T = unknown>(value: T): T {
  return walk(value, undefined, new WeakSet()) as T;
}
