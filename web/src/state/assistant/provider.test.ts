import { describe, expect, it } from 'vitest';
import { CHATGPT_USAGE_URL, ProviderError, describeError, mapHttpError, toProviderError } from './provider';

const NOW = Date.parse('2026-12-21T10:00:00Z');

describe('provider error mapping', () => {
  it('matches the Sign in with ChatGPT error codes literally', () => {
    const cases: [number, string, string][] = [
      [429, 'subscription_sharing_usage_limit_exceeded', 'usage-limit'],
      [403, 'subscription_sharing_user_not_eligible', 'not-eligible'],
      [503, 'subscription_sharing_usage_unavailable', 'unavailable'],
      [503, 'subscription_sharing_user_unavailable', 'unavailable'],
      [400, 'subscription_sharing_unsupported_capability', 'unsupported'],
      [403, 'subscription_sharing_route_not_supported', 'unsupported'],
      [401, 'subscription_sharing_invalid_user', 'signed-out'],
      [403, 'chatpass_v2_scope_not_authorized', 'not-eligible'],
      [400, 'refresh_token_expired', 'signed-out'],
    ];
    for (const [status, code, want] of cases) expect(mapHttpError(status, { error: { code, message: 'x' } }).code).toBe(want);
  });

  it('falls back on the HTTP status and keeps diagnostic text', () => {
    expect(mapHttpError(401, { detail: 'bad token' })).toMatchObject({ code: 'signed-out', detail: 'bad token' });
    expect(mapHttpError(429, {}).code).toBe('rate-limit');
    expect(mapHttpError(403, 'region').code).toBe('blocked');
    expect(mapHttpError(502).code).toBe('unavailable');
    expect(mapHttpError(0).code).toBe('network');
    expect(mapHttpError(418).code).toBe('unknown');
  });

  it('takes a reset time only from an explicit Retry-After, never from the usage-limit code itself', () => {
    expect(mapHttpError(429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }).resetAt).toBeUndefined();
    expect(mapHttpError(429, {}, { 'retry-after': '120' }, NOW).resetAt).toBe('2026-12-21T10:02:00.000Z');
    expect(mapHttpError(429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { 'retry-after': '60' }, NOW).resetAt).toBe('2026-12-21T10:01:00.000Z');
  });

  it('turns thrown values into provider errors', () => {
    expect(toProviderError(Object.assign(new Error('x'), { name: 'AbortError' })).code).toBe('cancelled');
    expect(toProviderError(new TypeError('Failed to fetch')).code).toBe('network');
    expect(toProviderError(new ProviderError('usage-limit')).code).toBe('usage-limit');
    expect(toProviderError('weird').code).toBe('unknown');
  });

  it('describes a usage limit with the Manage usage link and no retry', () => {
    const v = describeError(new ProviderError('usage-limit'));
    expect(v.title).toBe('Usage limit reached');
    expect(v.action).toEqual({ label: 'Manage usage', href: CHATGPT_USAGE_URL });
    expect(v.retry).toBe(false);
    expect(describeError('signed-out').title).toMatch(/Signed out/);
    expect(describeError('network').retry).toBe(true);
    expect(describeError('window-failed').body).toMatch(/still copied/);
  });
});
