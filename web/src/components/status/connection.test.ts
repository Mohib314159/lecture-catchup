import { describe, expect, it } from 'vitest';
import { connectionProblem } from './connection';

describe('connectionProblem', () => {
  it('is silent when fine, syncing or never synced', () => {
    expect(connectionProblem(true, {})).toBeNull();
    expect(connectionProblem(true, { moodle: { state: 'ok' }, echo: { state: 'syncing' } })).toBeNull();
  });
  it('shows one problem, worst first, without raw error text', () => {
    const status = { moodle: { state: 'error', message: 'core_x: Moodle answered 503.' }, echo: { state: 'signed-out' } } as const;
    expect(connectionProblem(true, status)).toMatchObject({ kind: 'signed-out', sources: ['echo'] });
    const err = connectionProblem(true, { moodle: status.moodle })!;
    expect(err.kind).toBe('error');
    expect(err.text).not.toContain('503');
    expect(connectionProblem(true, { moodle: { state: 'offline' }, library: { state: 'offline' } })!.text).toMatch(/^Moodle can't be reached/);
    expect(connectionProblem(false, status)!.kind).toBe('offline');
  });
});
