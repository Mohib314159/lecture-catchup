import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@core/inbox';
import { chipsFor, fromNow, matchesFilter, shortTitle, sourceText, syncedText } from './present';

const item = (o: Partial<InboxItem>): InboxItem => ({
  id: 'x', stateKey: 'x', aliases: [], kind: 'recording', source: 'echo', title: 't', detail: '', urgent: false,
  status: 'unread', inPlan: false, canAddToPlan: false, ...o,
});

describe('inbox presentation', () => {
  it('filters', () => {
    expect(matchesFilter(item({ status: 'seen' }), 'unread')).toBe(false);
    expect(matchesFilter(item({ kind: 'risk' }), 'deadlines')).toBe(true);
    expect(matchesFilter(item({ kind: 'deadline', dueStatus: 'changed' }), 'changes')).toBe(true);
  });
  it('chips never invent a date state', () => {
    expect(chipsFor(item({ kind: 'deadline', dueStatus: 'missing' })).map((c) => c.label)).toEqual(['No date yet']);
    expect(chipsFor(item({ kind: 'deadline', dueStatus: 'confirmed', status: 'new' }))).toEqual([]);
  });
  it('relative time text', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    expect(fromNow('2026-12-21T12:00:00Z', now)).toBe('in 2 days');
    expect(syncedText(undefined)).toBe('Not synced yet');
  });
  it('never calls a failed try a sync', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    const at = '2026-12-19T11:59:50Z';
    expect(sourceText({ state: 'ok', at }, undefined, now)).toBe('Synced just now');
    expect(sourceText({ state: 'offline', at, message: 'TypeError: Failed to fetch' }, undefined, now)).toBe("Can't be reached");
    expect(sourceText({ state: 'idle', at }, undefined, now)).toBe('Not synced yet');
    expect(sourceText({ state: 'idle', at }, '2026-12-17T12:00:00Z', now)).toBe('Synced 2 days ago');
  });
  it('drops "is due" from a deadline, never from anything else', () => {
    expect(shortTitle(item({ kind: 'deadline', title: 'Essay 1 is due' }))).toBe('Essay 1');
    expect(shortTitle(item({ kind: 'recording', title: 'What is due' }))).toBe('What is due');
  });
});
