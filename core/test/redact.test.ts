import { describe, expect, it } from 'vitest';
import { redactForExport, redactString, redactUrl } from '../src/redact';

const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';

describe('redactString', () => {
  it('masks sesskey params', () => {
    const r = redactString('GET /lib/ajax/service.php?sesskey=AbC123xyz9&info=core_course');
    expect(r).not.toContain('AbC123xyz9');
    expect(r).toContain('service.php');
  });
  it('masks cookies and auth headers', () => {
    const r = redactString('Cookie: MoodleSession=abcdef123456; other=1\nAuthorization: Bearer abcdefghijklmnop');
    expect(r).not.toContain('abcdef123456');
    expect(r).not.toContain('abcdefghijklmnop');
    expect(redactString('MoodleSessionwarwick=zz99zz99zz')).not.toContain('zz99zz99zz');
  });
  it('masks JWTs and bearer tokens', () => {
    expect(redactString(`token ${JWT} end`)).not.toContain('eyJhbGci');
    expect(redactString('Bearer abc.def-ghi_jkl123')).toBe('Bearer [redacted]');
  });
  it('strips signed media URL params', () => {
    const url = 'https://echo360.org.uk/media/1234abcd/h264.mp4?Policy=eyJTdGF0ZW1lbnQi&Signature=abc~def&Key-Pair-Id=APKAXYZ&X-Amz-Credential=AKIA123&expires=1700000000&token=tok123';
    const r = redactString(`failed to load ${url}.`);
    for (const bad of ['Policy', 'Signature', 'APKAXYZ', 'AKIA123', 'tok123', '1700000000']) expect(r).not.toContain(bad);
    expect(r).toContain('https://echo360.org.uk/media/1234abcd/h264.mp4');
    expect(r.endsWith('.')).toBe(true);
  });
  it('masks u-numbers, 7-digit ids and emails', () => {
    const r = redactString('user u2012345 / 2012345 mail: Student.Name@warwick.ac.uk');
    expect(r).not.toMatch(/2012345|Student\.Name/);
    expect(r).toContain('[email]');
    expect(redactString('timestamp 1700000000000 and 12345678')).toContain('1700000000000');
  });
  it('keeps a plain message intact', () => {
    expect(redactString('Moodle sync failed: HTTP 500')).toBe('Moodle sync failed: HTTP 500');
  });
});

describe('redactUrl', () => {
  it('keeps id for Moodle but drops other query and hash', () => {
    expect(redactUrl('https://moodle.warwick.ac.uk/course/view.php?id=12345&sesskey=abc#sec2'))
      .toBe('https://moodle.warwick.ac.uk/course/view.php?id=12345&[query removed]');
    expect(redactUrl('https://moodle.warwick.ac.uk/mod/resource/view.php?id=991')).toBe('https://moodle.warwick.ac.uk/mod/resource/view.php?id=991');
  });
  it('masks long ids in query, path ids and credentials', () => {
    const r = redactUrl('https://user:pw@example.org/users/2012345/profile?id=2012345');
    expect(r).not.toMatch(/2012345|user:|pw@/);
    expect(r).toContain('/users/[id]/profile');
  });
  it('handles invalid URLs', () => {
    expect(redactUrl('not a url?x=1')).toBe('not a url');
  });
});

describe('redactForExport', () => {
  it('replaces user text with lengths', () => {
    const out: any = redactForExport({
      notes: [{ id: 'n1', body: 'Cauchy sequences converge because...', createdAt: 'x' }],
      bookmarks: [{ id: 'b', label: 'proof of IVT' }],
      confusions: [{ id: 'c', text: 'why is it uniform', resolved: false }],
      questions: [{ label: '1a', note: 'stuck at step 3', savedHint: 'use epsilon/2' }],
    });
    const s = JSON.stringify(out);
    expect(s).not.toMatch(/Cauchy|IVT|uniform|stuck|epsilon/);
    expect(out.notes[0].body).toBe('[text removed: 36 chars]');
    expect(out.notes[0].id).toBe('n1');
    expect(out.questions[0].savedHint).toBe('[text removed: 13 chars]');
  });
  it('masks secret and id keys', () => {
    const out: any = redactForExport({ sesskey: 'abc', cookie: 'a=b', Authorization: 'Bearer x', studentId: 2012345, email: 'a@b.co', password: 'p', ok: 3, empty: '' });
    expect(out).toMatchObject({ sesskey: '[redacted]', cookie: '[redacted]', Authorization: '[redacted]', studentId: '[redacted]', email: '[redacted]', password: '[redacted]', ok: 3, empty: '' });
  });
  it('does not mask unrelated keys like sessions', () => {
    expect(redactForExport({ sessions: [{ activeSec: 5 }] })).toEqual({ sessions: [{ activeSec: 5 }] });
  });
  it('walks nested values, errors, and does not mutate', () => {
    const input = { a: { err: new Error('failed https://x.org/f?sesskey=zzz1234 for u2012345') }, list: ['https://m.org/a?token=abc&id=44'] };
    const copy = JSON.stringify(input);
    const out: any = redactForExport(input);
    expect(JSON.stringify(input)).toBe(copy);
    expect(out.a.err.message).not.toMatch(/zzz1234|2012345/);
    expect(out.list[0]).toBe('https://m.org/a?id=44&[query removed]');
  });
  it('handles circular refs and primitives', () => {
    const o: any = { n: 1 }; o.self = o;
    expect((redactForExport(o) as any).self).toBe('[circular]');
    expect(redactForExport(null)).toBeNull();
    expect(redactForExport(5)).toBe(5);
  });
  it('realistic lc:diagnostics', () => {
    const out = JSON.stringify(redactForExport({ moodle: { error: 'Could not find Moodle sesskey (are you logged in?) at https://moodle.warwick.ac.uk/my/?sesskey=Qw3rTy', at: '2026-12-01' } }));
    expect(out).not.toContain('Qw3rTy');
  });
});
