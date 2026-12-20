// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { iconState, parseSection, sectionIdFromUrl, type ToneReader } from '../src/echo/section-parser';
import { classifyColor, parseCssColor } from '../src/echo/icon-tone';
import { inferHistory } from '../../core/src/history';

import modern from './fixtures/section-modern.html?raw';
import old from './fixtures/section-old.html?raw';
import empty from './fixtures/section-empty.html?raw';
import viewedHtml from './fixtures/section-viewed.html?raw';
import iconsHtml from './fixtures/section-icons.html?raw';

const files: Record<string, string> = { 'section-modern.html': modern, 'section-old.html': old, 'section-empty.html': empty, 'section-viewed.html': viewedHtml, 'section-icons.html': iconsHtml };
const load = (n: string) => new DOMParser().parseFromString(files[n], 'text/html');
const URL_ = 'https://echo360.org.uk/section/abc-123/home';

describe('section parser', () => {
  it('reads section id and host', () => {
    expect(sectionIdFromUrl(URL_)).toBe('abc-123');
    const s = parseSection(load('section-modern.html'), URL_)!;
    expect(s.sectionId).toBe('abc-123');
    expect(s.host).toBe('echo360.org.uk');
    expect(s.name).toBe('Analysis II (MA131)');
  });
  it('sorts, dedupes, skips rows without id', () => {
    const s = parseSection(load('section-modern.html'), URL_)!;
    expect(s.lessons.map((l) => l.startISO!.slice(0, 10))).toEqual(['2026-10-06', '2026-10-07', '2026-10-13', '2026-10-14']);
  });
  it('times, scheduledMin, url', () => {
    const [a, b] = parseSection(load('section-modern.html'), URL_)!.lessons;
    expect(a.scheduledMin).toBe(90);
    expect(b.scheduledMin).toBe(60);
    expect(a.endISO).toBe('2026-10-06T11:30:00.000');
    expect(a.url).toBe(`https://echo360.org.uk/lesson/${a.lessonId}/classroom`);
  });
  it('future and live detection', () => {
    expect(parseSection(load('section-modern.html'), URL_)!.lessons.map((l) => l.future)).toEqual([false, false, true, true]);
  });
  it('titles: from markup, else generated chronologically', () => {
    const m = parseSection(load('section-modern.html'), URL_)!.lessons;
    expect(m[0].title).toBe('Sequences');
    expect(m[3].title).toMatch(/Live now|Lecture 4/);
    const o = parseSection(load('section-old.html'), URL_)!.lessons;
    expect(o[0].title).toMatch(/^Lecture 1 — Tue 6 Oct/);
    expect(o[1].title).toMatch(/^Lecture 2 — Tue 13 Oct/);
  });
  it('old UI: falls back to span.date text', () => {
    const s = parseSection(load('section-old.html'), URL_)!;
    expect(s.name).toBe('Linear Algebra');
    expect(s.lessons[0].startISO).toBe('2026-10-06T09:00:00.000');
    expect(s.lessons[0].scheduledMin).toBe(60);
    expect(s.lessons[1].startISO).toBe('2026-10-13T14:00:00.000');
  });
  it('empty page and bad url do not throw', () => {
    const s = parseSection(load('section-empty.html'), URL_)!;
    expect(s.lessons).toEqual([]);
    expect(s.name).toBe('Empty');
    expect(parseSection(load('section-empty.html'), 'https://echo360.org.uk/foo')).toBeNull();
  });
});

describe('section parser: Viewed / Not viewed markers', () => {
  const lessons = () => parseSection(load('section-viewed.html'), URL_)!.lessons;
  it('reads the Viewed / Not viewed indicator (text and aria-label)', () => {
    const l = lessons();
    expect(l.slice(0, 4).map((x) => x.viewed)).toEqual([true, true, false, true]);
    expect(l.slice(0, 4).every((x) => x.viewedPercent === undefined)).toBe(true);
  });
  it('reads a real percentage when exposed, and drops an out-of-range one', () => {
    const l = lessons();
    expect(l[4].viewedPercent).toBe(35);
    expect(l[4].viewed).toBe(true);
    expect(l[5].viewedPercent).toBeUndefined();
    expect(l[5].viewed).toBeUndefined();
  });
  it('a page with no marker leaves both fields absent (unknown, not "not viewed")', () => {
    for (const f of ['section-modern.html', 'section-old.html']) {
      for (const x of parseSection(load(f), URL_)!.lessons) {
        expect('viewed' in x).toBe(false);
        expect('viewedPercent' in x).toBe(false);
      }
    }
  });
});

describe("section parser: Echo360's class-list media icons", () => {
  // Markup as on Warwick's Echo360 (Dec 2026): the same empty icon element, with `highlight`
  // (drawn raspberry) until the class or its media has been opened, without it (drawn black) after.
  const NOW = new Date('2026-12-20T12:00:00Z');
  const lessons = () => parseSection(load('section-icons.html'), URL_, NOW)!.lessons;

  it('reads highlight as not viewed and the plain icon as viewed', () => {
    const l = lessons();
    const byDate = Object.fromEntries(l.map((x) => [x.startISO!.slice(0, 10), x]));
    for (const d of ['2026-10-23', '2026-10-26', '2026-10-27', '2026-10-30', '2026-11-02', '2026-11-03', '2026-11-09']) expect(byDate[d].viewed, d).toBe(true);
    for (const d of ['2026-11-06', '2026-11-10', '2026-11-13']) expect(byDate[d].viewed, d).toBe(false);
  });

  it('marks a past class without an icon as having no recording, never as viewed', () => {
    const l = lessons();
    const none = l.find((x) => x.startISO!.startsWith('2026-10-28'))!;
    expect(none.noMedia).toBe(true);
    expect(none.viewed).toBeUndefined();
    const future = l.find((x) => x.future)!;
    expect(future.noMedia).toBeUndefined();
    expect(future.viewed).toBeUndefined();
  });

  it('gives the suggestion the screenshot implies: a run to Nov 3, Nov 9 uncertain, the rest not viewed', () => {
    const l = lessons();
    const r = inferHistory(l.map((x) => ({ recordedAt: x.startISO, future: x.future, noMedia: x.noMedia, viewed: x.viewed })), NOW);
    const at = (d: string) => r[l.findIndex((x) => x.startISO!.startsWith(d))].status;
    for (const d of ['2026-10-23', '2026-10-26', '2026-10-27', '2026-10-30', '2026-11-02', '2026-11-03']) expect(at(d), d).toBe('likely-done');
    expect(at('2026-10-28')).toBe('unknown'); // no recording: neither counted nor breaking the run
    expect(at('2026-11-06')).toBe('not-viewed');
    expect(at('2026-11-09')).toBe('uncertain');
    expect(at('2026-11-10')).toBe('not-viewed');
    expect(at('2026-11-13')).toBe('not-viewed');
  });

  it('uses the painted colour only as a backup', () => {
    const el = (cls: string) => new DOMParser().parseFromString(`<div class="${cls}"></div>`, 'text/html').body.firstElementChild!;
    const says = (t: ReturnType<ToneReader>): ToneReader => () => t;
    expect(iconState(el('courseMediaIndicator capture highlight raspberry-icon'), says('viewed'))).toBe('unviewed');
    expect(iconState(el('courseMediaIndicator capture raspberry-icon'))).toBe('viewed');
    expect(iconState(el('courseMediaIndicator capture raspberry-icon'), says('unviewed'))).toBe('unviewed');
    // Classes renamed some day: the colour decides, and no colour means no answer.
    expect(iconState(el('courseMediaIndicator capture'), says('unviewed'))).toBe('unviewed');
    expect(iconState(el('courseMediaIndicator capture'), says('viewed'))).toBe('viewed');
    expect(iconState(el('courseMediaIndicator capture'), says(undefined))).toBeUndefined();
    expect(iconState(el('courseMediaIndicator capture'))).toBeUndefined();
    expect(iconState(el('courseMediaIndicator capture'), () => { throw new Error('x'); })).toBeUndefined();
  });

  it('classifies painted colours: raspberry, black/dark grey, nothing else', () => {
    const c = (v: string) => classifyColor(parseCssColor(v));
    expect(c('rgb(213, 0, 107)')).toBe('unviewed');
    expect(c('rgb(230, 0, 126)')).toBe('unviewed');
    expect(c('rgb(236, 127, 171)')).toBe('unviewed');
    expect(c('rgb(0, 0, 0)')).toBe('viewed');
    expect(c('rgb(51, 51, 51)')).toBe('viewed');
    expect(c('rgba(0, 0, 0, 0)')).toBeUndefined();
    expect(c('rgb(255, 255, 255)')).toBeUndefined();
    expect(c('rgb(0, 128, 128)')).toBeUndefined();
    expect(c('rgb(30, 60, 160)')).toBeUndefined();
    expect(c('none')).toBeUndefined();
    expect(parseCssColor('rgb(1 2 3 / 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
  });
});

describe('section parser: lesson id on the header, icon in a sibling', () => {
  it('finds each row icon and counts markers', () => {
    const row = (d: string, hl: boolean) => `<div class="class-row"><header class="header" data-test-lessonid="G_h_${d}T11:00:00.000_${d}T11:59:00.000" tabindex="0" role="button"><span>MA243 - ${d}</span></header><div class="details"><div class="media-icons centered video"><div class="menu centered"><button class="menu-opener" type="button"><div class="courseMediaIndicator capture ${hl ? 'highlight ' : ''}raspberry-icon" role="img" aria-label="Video included"></div></button></div></div></div></div>`;
    const html = `<html><body><h1>MA243 (2026/27)</h1><div>${row('2026-10-23', false)}${row('2026-10-26', false)}${row('2026-11-06', true)}</div></body></html>`;
    const s = parseSection(new DOMParser().parseFromString(html, 'text/html'), URL_, new Date('2026-12-20T12:00:00Z'))!;
    expect(s.lessons.map((l) => l.viewed)).toEqual([true, true, false]);
    expect(s.markers).toMatchObject({ viewed: 2, unviewed: 1, noMedia: 0, unknown: 0, icons: 3 });
  });
});

describe('section parser: the recording icon class beats labels and percentages', () => {
  // Rows that also carry a hidden "Not viewed" label and a 0% progress bar on every row: the icon decides.
  const row = (d: string, iconCls: string | null, extra = '<span class="sr-only">Not viewed</span><div role="progressbar" aria-valuenow="0" aria-valuemax="100"></div>') =>
    `<div class="class-row"><header class="header" data-test-lessonid="G_p_${d}T11:00:00.000_${d}T11:59:00.000" role="button"><span>MA243 - ${d}</span>${extra}</header><div class="details">${iconCls ? `<div class="media-icons centered video"><div class="${iconCls}" role="img" aria-label="Video included"></div></div>` : ''}</div></div>`;
  const parse = (rows: string, tone?: ToneReader) => parseSection(new DOMParser().parseFromString(`<html><body><h1>MA243 (2026/27)</h1><div>${rows}</div></body></html>`, 'text/html'), URL_, new Date('2026-12-20T12:00:00Z'), tone)!;

  it('uses highlight on the recording icon and drops the label and the percentage', () => {
    const s = parse(row('2026-10-23', 'courseMediaIndicator capture raspberry-icon') + row('2026-11-06', 'courseMediaIndicator capture highlight raspberry-icon'));
    expect(s.lessons.map((l) => [l.viewed, l.viewedBy, l.viewedPercent])).toEqual([[true, 'icon-class', undefined], [false, 'icon-class', undefined]]);
    expect(s.markers).toMatchObject({ viewed: 1, unviewed: 1, byIconClass: 1 + 1, byLabel: 0 });
  });

  it('falls back to the colour only without the class convention, and to labels last (with evidence)', () => {
    const tone: ToneReader = (i) => (i.getAttribute('data-paint') === 'pink' ? 'unviewed' : 'viewed');
    const s = parse(
      row('2026-10-23', 'courseMediaIndicator capture" data-paint="dark') +
      row('2026-10-26', 'courseMediaIndicator capture" data-paint="pink') +
      row('2026-10-27', null),
      tone,
    );
    expect(s.lessons.map((l) => [l.viewed, l.viewedBy])).toEqual([[true, 'icon-colour'], [false, 'icon-colour'], [false, 'label']]);
    expect(s.lessons[2].viewedEvidence).toMatch(/Not viewed|progressbar/);
    expect(s.markers?.labelEvidence).toBe(s.lessons[2].viewedEvidence);
  });
});
