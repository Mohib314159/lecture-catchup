import { describe, expect, it, vi } from 'vitest';
import { aheadBehindText, completionLabel, etaMainPart, fmtClock, fmtMin, remainingWallSec, studyEtaText, videoLeft } from '../src/echo/overlay/format';
import { MAX_CAPTURES, amendCapture, appendCapture, makeCapture } from '../src/echo/overlay/captures';
import { eyeDigits } from '../src/echo/overlay/face';
import { pictureIn } from '../src/echo/overlay/picture';
import { commandForKey, isTypingTarget } from '../src/echo/overlay/keys';
import { isEchoUrl, navFailureMessage, navigate } from '../src/echo/overlay/nav';
import { NEUTRAL_COLOR, buildContext, darkLook, readState, shownColor } from '../src/echo/overlay/context';
import { OVERLAY_CSS } from '../src/echo/overlay/styles';
import { DARK_PAPERS } from '../../core/src/looks';
import { resumeTarget } from '../src/echo/overlay/controller';
import { sampleState } from '../../core/src/sample';
import { migrateState } from '../../core/src/migrate';
import type { AppState, CaptureEvent } from '../../core/src/types';

const NOW = new Date(2026, 11, 18, 23, 10, 0).getTime();

describe('format', () => {
  it('clock, minutes and the injector-style ETA wording', () => {
    expect(fmtClock(1390)).toBe('23:10');
    expect(fmtClock(3723)).toBe('1:02:03');
    expect(fmtClock(-5)).toBe('0:00');
    expect(fmtMin(41)).toBe('41 min');
    expect(fmtMin(65)).toBe('1h 05m');
    expect(etaMainPart(30)).toBe('<1 min left');
    expect(etaMainPart(29 * 60 + 59)).toBe('29 min left');
    expect(etaMainPart(3900)).toBe('1h 5m left');
  });

  it('video ETA divides by speed and updates with position and rate', () => {
    const v = { durationSec: 3600, positionSec: 0, speed: 2, paused: false };
    expect(remainingWallSec(v)).toBe(1800);
    const t = videoLeft(v, NOW)!;
    expect([t.num, t.unit]).toEqual(['30', 'min left']);
    expect([t.sec, t.short]).toEqual([1800, expect.stringMatching(/^ends \d/)]);
    expect(videoLeft({ ...v, positionSec: 1860, speed: 3 }, NOW)).toMatchObject({ num: '9', sec: 580 });
    expect(videoLeft({ ...v, speed: 0.75 }, NOW)).toMatchObject({ num: '1h 20m', unit: 'left' });
    expect(videoLeft({ ...v, positionSec: 3580 }, NOW)).toMatchObject({ num: '<1', unit: 'min left' });
    expect(videoLeft({ ...v, paused: true }, NOW)).toMatchObject({ short: 'paused' });
    expect(videoLeft({ ...v, positionSec: 3600 }, NOW)).toBeNull();
    expect(videoLeft({ ...v, durationSec: undefined }, NOW)).toBeNull();
    expect(videoLeft({ ...v, durationSec: Number.POSITIVE_INFINITY }, NOW)).toBeNull();
  });

  it('study ETA multiplies by the study factor and is labelled as such', () => {
    const v = { durationSec: 3600, positionSec: 0, speed: 2, paused: false };
    const t = studyEtaText(v, 1.35, NOW)!;
    expect(t.startsWith('About 41 min with notes, done by ')).toBe(true); // 30 min × 1.35 = 40.5
    expect(studyEtaText({ ...v, positionSec: 3600 }, 1.35, NOW)).toBeNull();
  });

  it('ahead/behind and completion labels', () => {
    expect(aheadBehindText(34, 41)).toBe('7 min ahead of the estimate');
    expect(aheadBehindText(46, 41)).toBe('5 min behind the estimate');
    expect(aheadBehindText(41.4, 41)).toBe('right on the estimate');
    expect(aheadBehindText(10, undefined)).toBeNull();
    expect(completionLabel(false)).toBe('Not complete');
    expect(completionLabel(true, 'final-window')).toBe('Auto-completed · reached the end');
    expect(completionLabel(true, 'coverage', 0.92)).toBe('Auto-completed · watched 92%');
  });
});

describe('captures', () => {
  it('builds capture events with rounded seconds, trimmed text and known tags only', () => {
    const c = makeCapture('c1', 'bookmark', 'L1', 1390.456, NOW, '  Key lemma ', 'theorem');
    expect(c).toEqual({ id: 'c1', kind: 'bookmark', lessonId: 'L1', sec: 1390.5, text: 'Key lemma', tag: 'theorem', at: new Date(NOW).toISOString() });
    const bare = makeCapture('c2', 'confusion', 'L1', Number.NaN, NOW, '   ', 'bogus' as never);
    expect(bare).toEqual({ id: 'c2', kind: 'confusion', lessonId: 'L1', at: new Date(NOW).toISOString() });
  });

  it('appends deduped by id, drops malformed entries and keeps the newest 500', () => {
    const a = makeCapture('a', 'note', 'L1', 1, NOW, 'x');
    const list = appendCapture([a, null, { id: 'bad' }, a], makeCapture('b', 'bookmark', 'L1', 2, NOW));
    expect(list.map((c) => c.id)).toEqual(['a', 'b']);
    expect(appendCapture(list, a)).toHaveLength(2);
    expect(appendCapture('garbage', a)).toEqual([a]);
    const many: CaptureEvent[] = Array.from({ length: MAX_CAPTURES }, (_, i) => makeCapture(`m${i}`, 'note', 'L', i, NOW, 't'));
    const out = appendCapture(many, makeCapture('new', 'note', 'L', 1, NOW, 't'));
    expect(out).toHaveLength(MAX_CAPTURES);
    expect(out[0].id).toBe('m1');
    expect(out[out.length - 1].id).toBe('new');
  });
});

describe('a tag, a reason or an undo after the save', () => {
  it('gives the capture a new id that names every id it had, wherever the app picked it up', () => {
    const first = [makeCapture('a', 'bookmark', 'L1', 60, NOW), makeCapture('b', 'note', 'L1', 70, NOW, 'n')];
    const tagged = amendCapture(first, 'a', 'a2', { tag: 'proof' });
    expect(tagged[0]).toMatchObject({ id: 'a2', kind: 'bookmark', sec: 60, tag: 'proof', replaces: ['a'] });
    expect(tagged[1]).toBe(first[1]);
    const labelled = amendCapture(tagged, 'a', 'a3', { text: '  Cauchy ' });
    expect(labelled[0]).toMatchObject({ id: 'a3', tag: 'proof', text: 'Cauchy', replaces: ['a', 'a2'] });
    expect(amendCapture(labelled, 'a', 'a4', { removed: true })[0]).toMatchObject({ id: 'a4', removed: true, replaces: ['a', 'a2', 'a3'] });
  });
});

describe('the dot', () => {
  it('reads the minutes left as two eyes', () => {
    expect(eyeDigits(12 * 60 + 59)).toEqual(['1', '2']);
    expect(eyeDigits(7 * 60)).toEqual(['0', '7']);
    expect(eyeDigits(99 * 60)).toEqual(['9', '9']);
    expect(eyeDigits(100 * 60)).toEqual(['2', 'h']);
    expect(eyeDigits(59)).toBeNull();
    expect(eyeDigits(undefined)).toBeNull();
  });
  it('knows the picture from the black bars around it', () => {
    expect(pictureIn({ left: 0, right: 1533, top: 0, bottom: 784 }, 1920, 1080)).toEqual({ left: expect.closeTo(69.6, 0), right: expect.closeTo(1463.4, 0), top: 0, bottom: 784 });
    expect(pictureIn({ left: 0, right: 100, top: 10, bottom: 110 }, 0, 0)).toEqual({ left: 0, right: 100, top: 10, bottom: 110 });
  });
});

describe('keyboard', () => {
  const k = (code: string, over: Partial<{ altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat: boolean }> = {}) => ({
    code,
    altKey: true,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    ...over,
  });
  it('uses Alt+Shift+letter only; never space, arrows or plain letters', () => {
    expect(commandForKey(k('KeyK'))).toBe('bookmark');
    expect(commandForKey(k('KeyN'))).toBe('note');
    expect(commandForKey(k('KeyQ'))).toBe('confusion');
    expect(commandForKey(k('KeyD'))).toBe('toggle-complete');
    expect(commandForKey(k('KeyG'))).toBe('label');
    expect(commandForKey(k('KeyH'))).toBe('buttons');
    expect(commandForKey(k('Space'))).toBeNull();
    expect(commandForKey(k('ArrowLeft'))).toBeNull();
    expect(commandForKey(k('KeyK', { altKey: false }))).toBeNull();
    expect(commandForKey(k('KeyK', { shiftKey: false }))).toBeNull();
    expect(commandForKey(k('KeyK', { ctrlKey: true }))).toBeNull();
    expect(commandForKey(k('KeyK', { repeat: true }))).toBeNull();
    // Edge's own Alt+Shift shortcuts stay free.
    for (const c of ['KeyB', 'KeyI', 'KeyT', 'KeyA']) expect(commandForKey(k(c))).toBeNull();
  });
  it('detects typing targets through composedPath', () => {
    const ev = (el: unknown) => ({ composedPath: () => [el], target: el }) as unknown as Event;
    expect(isTypingTarget(ev({ tagName: 'TEXTAREA' }))).toBe(true);
    expect(isTypingTarget(ev({ tagName: 'INPUT', type: 'text' }))).toBe(true);
    expect(isTypingTarget(ev({ tagName: 'INPUT', type: 'range' }))).toBe(false);
    expect(isTypingTarget(ev({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
    expect(isTypingTarget(ev({ tagName: 'VIDEO' }))).toBe(false);
  });
});

describe('navigation', () => {
  it('uses the service worker when it answers', async () => {
    const send = vi.fn().mockResolvedValue({ ok: true });
    const assign = vi.fn();
    expect(await navigate('next-lecture', { lessonId: 'L1', nextLectureUrl: 'https://echo360.org.uk/lesson/L2/classroom' }, { send, assign })).toBe('sw');
    expect(send).toHaveBeenCalledWith({ type: 'lc/nav', action: 'next-lecture', at: expect.any(Number), lessonId: 'L1' });
    expect(assign).not.toHaveBeenCalled();
  });

  it('falls back when there is no reply: dashboard for back, same-tab load for the next lecture', async () => {
    const send = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true });
    expect(await navigate('back', { lessonId: 'L1' }, { send, assign: vi.fn() })).toBe('fallback');
    expect(send).toHaveBeenLastCalledWith({ type: 'lc/open-dashboard' });

    const assign = vi.fn();
    const url = 'https://echo360.org.uk/lesson/L2/classroom';
    expect(await navigate('next-lecture', { nextLectureUrl: url }, { send: vi.fn().mockResolvedValue(undefined), assign })).toBe('fallback');
    expect(assign).toHaveBeenCalledWith(url);
  });

  it('never opens a non-Echo360 URL and reports failure', async () => {
    const assign = vi.fn();
    const none = vi.fn().mockResolvedValue({ ok: false });
    expect(await navigate('next-lecture', { nextLectureUrl: 'https://evil.example/x' }, { send: none, assign })).toBe('failed');
    expect(await navigate('next-task', { nextTask: { kind: 'lecture', url: 'javascript:alert(1)' } }, { send: none, assign })).toBe('failed');
    expect(assign).not.toHaveBeenCalled();
    expect(isEchoUrl('https://echo360.org.uk/lesson/x/classroom')).toBe(true);
    expect(isEchoUrl('https://www.echo360.com/x')).toBe(true);
    expect(isEchoUrl('http://echo360.org.uk/x')).toBe(false);
    expect(isEchoUrl('https://echo360.org.uk.evil.com/x')).toBe(false);
  });

  it('times out a worker that never answers', async () => {
    const send = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(undefined);
    expect(await navigate('back', {}, { send, assign: vi.fn(), timeoutMs: 20 })).toBe('failed');
  });
});

describe('what is said when a button gets no answer', () => {
  it('only asks for a reload when the page runs an old copy', () => {
    expect(navFailureMessage('back', { noReply: true }, true)).toMatch(/reload this page/);
    expect(navFailureMessage('back', { noReply: true }, false)).toMatch(/did not answer\. Press it again/);
    expect(navFailureMessage('next-lecture', { noReply: false, reason: 'no-url' })).toMatch(/next lecture/);
  });
});

describe('lesson context from lc:state', () => {
  const linked = (): AppState => {
    const s = migrateState(sampleState('2026-12-18'));
    const m = s.modules[0];
    m.code = 'MA270';
    m.playbackSpeed = 2.5;
    const ls = s.lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index);
    for (const l of ls) Object.assign(l, { done: false });
    ls[0].echoLessonId = 'LESSON-1';
    ls[1].url = 'https://echo360.org.uk/lesson/LESSON-2/classroom';
    return s;
  };

  it('links module colour, title, speed, estimate and next lecture', () => {
    const s = linked();
    const c = buildContext(s, 'LESSON-1', '2026-12-18');
    const lec = s.lectures.find((l) => l.echoLessonId === 'LESSON-1')!;
    expect(c.linked).toBe(true);
    expect(c.title).toBe(`MA270 · ${lec.title}`);
    expect(c.color).toBe(s.modules[0].color);
    expect(c.speed).toBe(2.5);
    expect(c.estimateMin).toBeGreaterThan(0);
    expect(c.studyFactor).toBeGreaterThanOrEqual(1);
    expect(c.next.lecture?.url).toBe('https://echo360.org.uk/lesson/LESSON-2/classroom');
    expect(c.next.task).toBeDefined();
  });

  it('no speed when applyModuleSpeed is off; neutral fallback when unlinked or unreadable', () => {
    const s = linked();
    s.prefs!.playback.applyModuleSpeed = false;
    expect(buildContext(s, 'LESSON-1', '2026-12-18').speed).toBeUndefined();
    const u = buildContext(s, 'OTHER', '2026-12-18', 'Echo title');
    expect(u).toMatchObject({ linked: false, title: 'Echo title', color: NEUTRAL_COLOR, studyFactor: 1 });
    expect(readState({ nope: 1 })).toBeUndefined();
    expect(readState(undefined)).toBeUndefined();
    expect(buildContext(undefined, 'X', '2026-12-18').linked).toBe(false);
    // The app draws the second module coral; only the original look keeps its stored teal.
    expect([shownColor('#5FC4B4', 'band'), shownColor('#5FC4B4', undefined), shownColor('#5FC4B4', 'classic'), shownColor('#8B9CF7', 'band'), shownColor('teal', 'band')]).toEqual(['#FF754A', '#FF754A', '#5FC4B4', '#8B9CF7', NEUTRAL_COLOR]);
  });
});

describe('the dot in the dark looks', () => {
  const paper = (appearance: NonNullable<AppState['prefs']>['appearance'], lesson = 'LESSON-1') => {
    const s = migrateState(sampleState('2026-12-18'));
    s.lectures.find((l) => l.moduleId === s.modules[1].id)!.echoLessonId = 'LESSON-1';
    s.prefs!.appearance = appearance;
    return buildContext(s, lesson, '2026-12-18').color;
  };

  it('the dark pad rests on the paper Today gives that module; everything else keeps the colour it had', () => {
    expect(paper({ look: 'pad', palette: 'night', shade: 'dark' })).toBe(DARK_PAPERS[1]);
    expect(paper({ look: 'pad', palette: 'night', shade: 'light' })).toBe('#FF754A');
    expect(paper({ look: 'pad', palette: 'night' })).toBe('#FF754A');
    expect(paper({ look: 'band', palette: 'night', shade: 'dark' })).toBe('#FF754A');
    expect(paper({ look: 'pad', palette: 'night' }, 'OTHER')).toBe(NEUTRAL_COLOR);
    expect(paper({ look: 'pad', palette: 'night', shade: 'dark' }, 'OTHER')).not.toBe(NEUTRAL_COLOR);
  });

  it('is dark only for the pad and LaTeX', () => {
    expect((['band', 'pad', 'proof', 'classic'] as const).filter((look) => darkLook({ look, palette: 'night', shade: 'dark' }))).toEqual(['pad', 'proof']);
    expect(darkLook({ look: 'pad', palette: 'night' })).toBe(false);
    expect(darkLook(undefined)).toBe(false);
  });

  it('its text reads at 4.5 to 1 or better, light and dark', () => {
    const lum = (h: string) => {
      const [r, g, b] = (h.length === 4 ? [...h.slice(1)].map((c) => c + c) : [h.slice(1, 3), h.slice(3, 5), h.slice(5)]).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const look of ['pad', 'proof'])
      for (const dark of ['', '[data-dark]']) {
        const at = OVERLAY_CSS.indexOf(`[data-look="${look}"]${dark} { --bg`);
        expect(at).toBeGreaterThan(-1);
        const c = Object.fromEntries([...OVERLAY_CSS.slice(at, OVERLAY_CSS.indexOf('}', at)).matchAll(/--(\w+): (#\w+)/g)].map((m) => [m[1], m[2]]));
        const pairs = [['ink', 'bg'], ['ink2', 'bg'], ['ink', 'raise'], ['on', 'ink'], ...(look === 'pad' ? [['ink', 'field'], ['ink', 'p1'], ['ink', 'p2'], ['ink', 'p3'], ['ink', 'p4']] : [])];
        for (const [ink, ground] of pairs) expect(contrast(c[ink], c[ground]), `${look}${dark}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        if (look === 'proof') for (const line of ['box', 'box2', 'edge']) expect(contrast(c[line], c.bg), `${look}${dark}: ${line}`).toBeGreaterThanOrEqual(3);
      }
  });
});

describe('resume', () => {
  it('seeks only to a stored point that is not at the very start or end, and only once Echo has not resumed', () => {
    expect(resumeTarget(1390, 3600, 0)).toBe(1390);
    expect(resumeTarget(1390, 3600, 600)).toBeUndefined(); // Echo360 already resumed somewhere
    expect(resumeTarget(3, 3600, 0)).toBeUndefined();
    expect(resumeTarget(3571, 3600, 0)).toBeUndefined(); // within the last 30 s
    expect(resumeTarget(3569, 3600, 0)).toBe(3569);
    expect(resumeTarget(undefined, 3600, 0)).toBeUndefined();
  });

  it('reports what the worker said, and treats a throw like no reply', async () => {
    const seen: unknown[] = [];
    const onDetail = (d: unknown) => seen.push(d);
    const no = vi.fn().mockResolvedValue({ ok: false, reason: 'no-next' });
    expect(await navigate('next-lecture', {}, { send: no, assign: vi.fn(), onDetail })).toBe('failed');
    const thrower = vi.fn(() => {
      throw new Error('Extension context invalidated.');
    });
    expect(await navigate('next-lecture', {}, { send: thrower, assign: vi.fn(), onDetail })).toBe('failed');
    expect(seen).toEqual([{ reason: 'no-next', noReply: false }, { noReply: true }]);
  });

  it('has calm wording for each refusal', () => {
    expect(navFailureMessage('next-lecture', { reason: 'no-next', noReply: false })).toBe('That was the last lecture in this module');
    expect(navFailureMessage('next-task', { reason: 'no-url', noReply: false })).toBe("Couldn't find a link for the next task");
    expect(navFailureMessage('next-lecture', { reason: 'no-lecture', noReply: false })).toMatch(/isn't in your dashboard yet/);
    expect(navFailureMessage('back', { noReply: true })).toBe('Catch-up was updated: reload this page');
    expect(navFailureMessage('back', { reason: 'bad-payload', noReply: false })).toBeNull();
  });
});
