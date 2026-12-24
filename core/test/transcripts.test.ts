import { describe, expect, it } from 'vitest';
import {
  cueMarker,
  parseTranscript,
  parseVtt,
  searchCues,
  searchTranscripts,
  TranscriptIndex,
  transcriptKeyOf,
  type TranscriptRecord,
} from '../src/transcripts';
import { memoryTranscriptStore } from '../src/transcript-store';
import type { Lecture } from '../src/types';

const cue = (start: number, text: string) => ({ start, end: start + 4, text });

describe('transcript parsers', () => {
  it('reads Echo360-style JSON with millisecond cues nested anywhere', () => {
    const body = JSON.stringify({ status: 'ok', data: { contentJSON: { cues: [{ startMs: 61_000, endMs: 64_500, content: 'Let G be a group' }] } } });
    expect(parseTranscript(body)).toEqual([{ start: 61, end: 64.5, text: 'Let G be a group' }]);
  });

  it('accepts seconds, clock strings and bare millisecond numbers', () => {
    expect(parseTranscript('[{"start":5,"end":7,"text":"a"}]')).toEqual([{ start: 5, end: 7, text: 'a' }]);
    expect(parseTranscript('[{"startTime":"00:01:05.5","text":"b"}]')![0].start).toBe(65.5);
    expect(parseTranscript('[{"start":3600000,"end":3601000,"text":"c"}]')![0].start).toBe(3600);
  });

  it('tells "no cues" apart from an unrecognised answer', () => {
    expect(parseTranscript('{"data":{"contentJSON":{"cues":[]}}}')).toEqual([]);
    expect(parseTranscript('{"status":"ok","data":{}}')).toBeUndefined();
    expect(parseTranscript('<!doctype html><title>Sign in</title>')).toBeUndefined();
  });

  it('reads VTT and SRT, stripping tags and repeated rolling lines', () => {
    const vtt = 'WEBVTT\n\nNOTE x\n\ncue-1\n00:00:01.000 --> 00:00:03.000 align:start\n<v Dr A>Hello &amp; welcome</v>\n\n00:03.000 --> 00:05.000\nHello & welcome\n';
    expect(parseVtt(vtt)).toEqual([{ start: 1, end: 5, text: 'Hello & welcome' }]);
    expect(parseTranscript('1\n00:00:02,500 --> 00:00:04,000\nSecond\nline\n')).toEqual([{ start: 2.5, end: 4, text: 'Second line' }]);
  });
});

describe('transcript search', () => {
  const cues = [cue(10, 'Today we prove the Theorem of Lagrange'), cue(14, 'so the order of a'), cue(18, 'subgroup divides the order'), cue(90, 'unrelated chatter')];

  it('matches all words, including across a cue boundary, with highlight ranges', () => {
    const hits = searchCues(cues, 'lagrange orders');
    expect(hits).toHaveLength(1);
    expect(hits[0].sec).toBe(10);
    expect(hits[0].ranges.map(([s, e]) => hits[0].snippet.slice(s, e))).toEqual(['Lagrange', 'order']);
    expect(searchCues(cues, 'order subgroups').map((h) => h.sec)).toEqual([18]);
    expect(searchCues(cues, '"order of a subgroup"')[0].sec).toBe(14);
    expect(searchCues(cues, 'order unicorn')).toEqual([]);
    expect(searchCues(cues, '   ')).toEqual([]);
  });

  it('flags possible theorem/definition lines', () => {
    expect(searchCues(cues, 'lagrange')[0].marker).toBe('theorem');
    expect(cueMarker('the Proofs are short')).toBe('proof');
    expect(cueMarker('a theorematic aside')).toBeUndefined();
  });

  it('trims a long cue around the match', () => {
    const [hit] = searchCues([cue(0, `${'filler '.repeat(60)}compactness ${'more '.repeat(60)}`)], 'compactness');
    expect(hit.snippet.length).toBeLessThan(200);
    expect(hit.ranges.map(([s, e]) => hit.snippet.slice(s, e))).toEqual(['compactness']);
  });

  it('groups by lecture, best first, within the module', () => {
    const lec = (id: string, moduleId: string) => ({ id, moduleId, echoLessonId: `L-${id}` }) as Lecture;
    const rec = (id: string, texts: string[]): [string, TranscriptRecord] => [
      `L-${id}`,
      { lessonId: `L-${id}`, status: 'ok', cues: texts.map((t, i) => cue(i * 30, t)), fetchedAt: '' },
    ];
    const records = new Map([rec('a', ['a compact set']), rec('b', ['compact', 'compact again', 'compact still']), rec('c', ['compact'])]);
    const lectures = [lec('a', 'm1'), lec('b', 'm1'), lec('c', 'm2')];
    expect(searchTranscripts(records, lectures, 'compact').map((g) => g.lectureId)[0]).toBe('b');
    expect(searchTranscripts(records, lectures, 'compact', 'm1').map((g) => g.lectureId)).toEqual(['b', 'a']);
  });

  it('finds the minute a question is about, and skips lectures that were found word for word', () => {
    const lec = (id: string, moduleId: string) => ({ id, moduleId, echoLessonId: `L-${id}` }) as Lecture;
    const rec = (id: string, cues: [number, string][]): TranscriptRecord => ({ lessonId: `L-${id}`, status: 'ok', cues: cues.map(([s, t]) => cue(s, t)), fetchedAt: '1' });
    const ix = new TranscriptIndex();
    const a = rec('a', [[5, 'welcome back everyone'], [130, 'there are only two cosets'], [150, 'so a subgroup of index two is normal']]);
    ix.put(a);
    ix.put(rec('b', [[10, 'a normal distribution']]));
    const lectures = [lec('a', 'm1'), lec('b', 'm2')];
    const q = 'why is every subgroup of index two normal?';
    const got = ix.moments(lectures, q, undefined, new Set());
    expect(got[0].lectureId).toBe('a');
    expect(got[0].hits[0]).toMatchObject({ sec: 150, partial: true });
    expect(ix.moments(lectures, q, 'm2', new Set()).map((g) => g.lectureId)).toEqual(['b']);
    expect(ix.moments(lectures, q, undefined, new Set(['a'])).map((g) => g.lectureId)).toEqual(['b']);
    expect(ix.has({ ...a })).toBe(true);
    expect(ix.has({ ...a, fetchedAt: '2' })).toBe(false);
    ix.keepOnly(new Set(['L-b']));
    expect(ix.moments(lectures, q, undefined, new Set()).map((g) => g.lectureId)).toEqual(['b']);
  });

  it('finds the lesson id from the lecture or its URL', () => {
    expect(transcriptKeyOf({ echoLessonId: 'G_1' })).toBe('G_1');
    expect(transcriptKeyOf({ url: 'https://echo360.org.uk/lesson/G_2_2026-10-06T10%3A00/classroom' })).toBe('G_2_2026-10-06T10:00');
    expect(transcriptKeyOf({ url: 'https://example.com/x' })).toBeUndefined();
  });
});

describe('transcript store', () => {
  it('puts, lists, deletes some and clears', async () => {
    const s = memoryTranscriptStore();
    for (const id of ['a', 'b', 'c']) await s.put({ lessonId: id, status: 'ok', cues: [], fetchedAt: '' });
    await s.delete(['a', 'b']);
    expect((await s.all()).map((r) => r.lessonId)).toEqual(['c']);
    await s.clear();
    expect(await s.get('c')).toBeUndefined();
  });
});
