// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { captureError, clearErrors, collectDiagnostics, getRecentErrors, installErrorCapture } from './diagnostics';

beforeEach(() => clearErrors());

describe('diagnostics', () => {
  it('captures redacted errors in a 50-entry ring', () => {
    captureError(new Error('boom at https://m.org/x?sesskey=SECRET99 for u2012345'), 'sync');
    const [e] = getRecentErrors();
    expect(e.message).not.toMatch(/SECRET99|2012345/);
    expect(e.context).toBe('sync');
    for (let i = 0; i < 70; i++) captureError(`e${i}`);
    const all = getRecentErrors();
    expect(all).toHaveLength(50);
    expect(all[49].message).toBe('e69');
    expect(JSON.parse(localStorage.getItem('lc:recentErrors')!)).toHaveLength(50);
  });
  it('listens to window errors and rejections', () => {
    const off = installErrorCapture();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('oops'), message: 'oops' }));
    const ev = new Event('unhandledrejection') as any;
    ev.reason = new Error('rejected');
    window.dispatchEvent(ev);
    off();
    expect(getRecentErrors().map((e) => e.message)).toEqual(['oops', 'rejected']);
  });
  it('collects a redacted snapshot', async () => {
    captureError('token=abc123456 leaked');
    const d: any = await collectDiagnostics();
    expect(d.schemaVersion).toBeTypeOf('number');
    expect(JSON.stringify(d)).not.toContain('abc123456');
    expect(d.counts).toBeTypeOf('object');
  });
});
