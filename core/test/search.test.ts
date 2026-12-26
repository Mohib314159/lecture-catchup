import { describe, expect, it } from 'vitest';
import { SearchIndex, buildDocs, buildPageDocs, editDistance, fold, stem, terms, type SearchDoc } from '../src/search';
import { sampleState } from '../src/sample';
import type { AppState, LibraryResource } from '../src/types';

const doc = (id: string, over: Partial<SearchDoc> = {}): SearchDoc => ({
  id,
  type: 'note',
  title: '',
  source: 's',
  target: { kind: 'notes' },
  ...over,
});

describe('tokenizer', () => {
  it('folds case and diacritics', () => {
    expect(fold('Hölder Cauchy')).toBe('holder cauchy');
    expect(terms('Poincaré INEQUALITY')).toEqual([stem('poincare'), 'inequality']);
  });
  it('keeps maths tokens readable', () => {
    expect(terms('the L^2 norm, L² and C_0, C₀, L^{p}')).toEqual(['the', 'l^2', 'norm', 'l^2', 'and', 'c_0', 'c_0', 'l^p']);
  });
  it('stems lightly', () => {
    expect(stem('subgroups')).toBe(stem('subgroup'));
    expect(stem('defining')).toBe(stem('define'));
    expect(stem('defined')).toBe(stem('defines'));
    expect(stem('running')).toBe(stem('run'));
    expect(stem('categories')).toBe(stem('category'));
    expect(stem('analysis')).toBe('analysis');
    expect(stem('ring')).toBe('ring');
    expect(stem('proof')).not.toBe(stem('prove'));
    expect(stem('l^2')).toBe('l^2');
  });
});

describe('search', () => {
  const build = () => {
    const ix = new SearchIndex();
    ix.add(doc('a', { type: 'lecture', title: 'Normal subgroups and quotients', body: 'Algebra 3' }));
    ix.add(doc('b', { body: 'The quotient of a group by a normal subgroup is again a group.' }));
    ix.add(doc('c', { type: 'page', text: 'Let N be a subgroup. N is normal if gNg^-1 = N for all g. Subgroups of index 2 are normal.' }));
    ix.add(doc('d', { body: 'Normal distribution has a bell curve; subgroup analysis in medicine' }));
    ix.add(doc('e', { title: 'Convergence in L^2', body: 'Hilbert space notes' }));
    return ix;
  };

  it('requires all terms and never invents matches', () => {
    const ix = build();
    expect(ix.search('normal subgroup').map((h) => h.doc.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(ix.search('normal quotient').map((h) => h.doc.id).sort()).toEqual(['a', 'b']);
    expect(ix.search('eigenvalue')).toEqual([]);
    expect(ix.search('')).toEqual([]);
    expect(ix.search('   ')).toEqual([]);
    expect(ix.search('normal zzzz')).toEqual([]);
  });

  it('falls back to close spellings only for a word found nowhere, and says so', () => {
    const ix = new SearchIndex();
    ix.add(doc('a', { title: 'Sequential continuity' }));
    ix.add(doc('b', { title: 'Uniform continuity' }));
    ix.add(doc('c', { title: 'Metric spaces' }));
    ix.add(doc('d', { title: 'Matrices' }));
    const found = (q: string) => ix.search(q).map((h) => [h.doc.id, h.close ?? false]);
    expect(found('sequential contunuity')).toEqual([['a', true]]);
    expect(found('sequential continuity')).toEqual([['a', false]]);
    expect(found('contun').map((x) => x[0]).sort()).toEqual(['a', 'b']); // still typing
    expect(found('metirc ')).toEqual([['c', true]]); // two letters swapped
    expect(ix.search('contunuity')[0].titleRanges).toHaveLength(1);
    expect(found('"contunuity"')).toEqual([]); // quotes mean exactly this
    expect(found('zontinuity')).toEqual([]); // the first letter has to be right
    expect(found('mitrc')).toEqual([]);
    expect(found('contunuity zzzz')).toEqual([]);
    expect(editDistance('contunuity', 'continuity', 2)).toBe(1);
    expect(editDistance('abc', 'abcdef', 2)).toBe(3);
  });

  it('answers a whole question with the closest pages, after any that have every word', () => {
    const ix = build();
    expect(ix.search('why is every normal subgroup useful for making a quotient?')).toEqual([]);
    const hits = ix.find('why is every normal subgroup useful for making a quotient?');
    expect(hits.slice(0, 2).map((h) => h.doc.id).sort()).toEqual(['a', 'b']); // the ones about quotients
    expect(hits.every((h) => h.partial)).toBe(true);
    const some = ix.find('normal quotient');
    expect(some.slice(0, 2).map((h) => [h.doc.id, !!h.partial]).sort()).toEqual([['a', false], ['b', false]]);
    expect(some.slice(2).every((h) => h.partial)).toBe(true);
    expect(new Set(some.map((h) => h.doc.id)).size).toBe(some.length);
    expect(ix.find('eigenvalue')).toEqual([]);
    expect(ix.find('"subgroup normal"')).toEqual([]); // quotes still mean exactly this
    expect(ix.find('what is it about')).toEqual([]);
  });

  it('stops adding close matches once there are plenty with every word', () => {
    const ix = new SearchIndex();
    for (let i = 0; i < 12; i++) ix.add(doc(`full${i}`, { body: 'open cover' }));
    for (let i = 0; i < 12; i++) ix.add(doc(`half${i}`, { body: 'open' }));
    expect(ix.find('open cover').map((h) => !!h.partial)).toEqual(Array(12).fill(false));
    expect(ix.find('open cover', { limit: 3 })).toHaveLength(3);
  });

  it('supports exact phrases', () => {
    const ix = build();
    const ids = ix.search('"normal subgroup"').map((h) => h.doc.id).sort();
    expect(ids).toEqual(['a', 'b']); // 'd' has both words but not adjacent; 'c' has 'subgroup. N is normal'
    expect(ix.search('"subgroup normal"')).toEqual([]);
    expect(ix.search('"normal subgroup" medicine')).toEqual([]);
  });

  it('matches the prefix of the last term only', () => {
    const ix = build();
    expect(ix.search('normal subgr').map((h) => h.doc.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(ix.search('subgr normal ').map((h) => h.doc.id)).toEqual([]); // trailing space: 'normal' is complete, 'subgr' is not a prefix any more
    expect(ix.search('norm subgroup ')).toEqual([]);
  });

  it('finds maths tokens', () => {
    const ix = build();
    expect(ix.search('L^2').map((h) => h.doc.id)).toEqual(['e']);
    expect(ix.search('L²').map((h) => h.doc.id)).toEqual(['e']);
    expect(ix.search('l').map((h) => h.doc.id)).toEqual([]);
  });

  it('ranks title above body above pdf text', () => {
    const ix = new SearchIndex();
    ix.add(doc('text', { type: 'page', text: 'compact operators appear here' }));
    ix.add(doc('body', { body: 'compact operators appear here' }));
    ix.add(doc('title', { type: 'lecture', title: 'compact operators appear here' }));
    expect(ix.search('compact operators').map((h) => h.doc.id)).toEqual(['title', 'body', 'text']);
  });

  it('ranks rarer terms higher and respects term frequency', () => {
    const ix = new SearchIndex();
    for (let i = 0; i < 6; i++) ix.add(doc(`f${i}`, { body: `filler group text ${i}` }));
    ix.add(doc('once', { body: 'a group and some words about fields' }));
    ix.add(doc('thrice', { body: 'a group and some words about fields fields fields' }));
    const r = ix.search('fields').map((h) => h.doc.id);
    expect(r).toEqual(['thrice', 'once']);
  });

  it('gives snippets with highlight ranges into the snippet text', () => {
    const ix = new SearchIndex();
    const long = 'Intro. '.repeat(60) + 'A normal subgroup is the kernel of a homomorphism. ' + 'Outro. '.repeat(60);
    ix.add(doc('x', { type: 'page', text: long, title: '' }));
    const [h] = ix.search('normal subgroup');
    expect(h.snippet).toBeTruthy();
    expect(h.snippet!.text.length).toBeLessThan(260);
    const marked = h.snippet!.ranges.map(([s, e]) => h.snippet!.text.slice(s, e).toLowerCase());
    expect(marked).toEqual(['normal', 'subgroup']);
  });

  it('highlights title matches', () => {
    const ix = new SearchIndex();
    ix.add(doc('t', { type: 'lecture', title: 'Normal subgroups' }));
    const [h] = ix.search('"normal subgroup"');
    expect(h.titleRanges.map(([s, e]) => 'Normal subgroups'.slice(s, e))).toEqual(['Normal', 'subgroups']);
  });

  it('updates incrementally', () => {
    const ix = build();
    expect(ix.search('hilbert').length).toBe(1);
    ix.add(doc('e', { title: 'Convergence in L^2', body: 'Banach space notes' }));
    expect(ix.search('hilbert')).toEqual([]);
    expect(ix.search('banach').length).toBe(1);
    expect(ix.remove('e')).toBe(true);
    expect(ix.search('banach')).toEqual([]);
    expect(ix.search('convergence')).toEqual([]);
    expect(ix.remove('e')).toBe(false);
    ix.add(doc('p:1', { type: 'page', text: 'zeta function' }));
    ix.add(doc('p:2', { type: 'page', text: 'zeta values' }));
    expect(ix.removePrefix('p:')).toBe(2);
    expect(ix.search('zeta')).toEqual([]);
    expect(ix.size).toBe(4);
  });

  it('filters by module and type', () => {
    const ix = new SearchIndex();
    ix.add(doc('1', { moduleId: 'm1', type: 'note', body: 'group theory' }));
    ix.add(doc('2', { moduleId: 'm2', type: 'lecture', title: 'group theory' }));
    ix.add(doc('3', { type: 'note', body: 'group theory' }));
    expect(ix.search('group', { moduleId: 'm1' }).map((h) => h.doc.id)).toEqual(['1']);
    expect(ix.search('group', { types: ['lecture'] }).map((h) => h.doc.id)).toEqual(['2']);
    expect(ix.search('group', { types: ['note', 'lecture'] }).length).toBe(3);
  });
});

describe('buildDocs', () => {
  const s: AppState = JSON.parse(JSON.stringify(sampleState()));
  const m = s.modules[0];
  const lec = s.lectures.find((l) => l.moduleId === m.id)!;
  const sheet = s.sheets.find((x) => x.moduleId === m.id)!;
  sheet.questions = [{ id: 'q1', label: '2b', status: 'stuck', activeSec: 0, note: 'use the orbit-stabiliser theorem', savedHint: 'consider the centre' }];
  sheet.resourceId = 'moodle:1:2';
  s.notes = [{ id: 'n1', target: { kind: 'lecture', id: lec.id }, body: 'Remember Lagrange', createdAt: '', updatedAt: '' }];
  s.bookmarks = [{ id: 'b1', lectureId: lec.id, sec: 754, label: 'Key definition', createdAt: '' }];
  s.confusions = [{ id: 'c1', target: { kind: 'sheet', id: sheet.id, questionId: 'q1' }, text: 'why is the stabiliser a subgroup', resolved: false, createdAt: '' }];
  const res: LibraryResource = { id: 'moodle:1:2', courseId: 1, moduleId: m.id, title: 'Sheet one pdf', kind: 'sheet', modType: 'resource', url: 'u', firstSeenAt: '', lastSeenAt: '' };

  it('covers every type with correct targets', () => {
    const docs = buildDocs(s, [res]);
    const by = (t: string) => docs.filter((d) => d.type === t);
    expect(by('lecture').length).toBe(s.lectures.length);
    expect(by('question')[0].target).toEqual({ kind: 'sheet', sheetId: sheet.id, questionId: 'q1' });
    expect(by('bookmark')[0].target).toEqual({ kind: 'lecture', lectureId: lec.id, sec: 754 });
    expect(by('bookmark')[0].source).toContain('12:34');
    expect(by('note')[0].target).toEqual({ kind: 'notes' });
    expect(by('confusion').length).toBe(1);
    expect(by('resource').length).toBe(1);
    const ix = new SearchIndex();
    docs.forEach((d) => ix.add(d));
    expect(ix.search('stabiliser').map((h) => h.doc.type).sort()).toEqual(['confusion', 'question']);
    expect(ix.search('centre').length).toBe(1);
    expect(ix.search('lagrange')[0].doc.source).toContain('Lecture');
  });

  it('page docs link to the sheet when one uses the PDF, else to the resource, and skip empty pages', () => {
    const docs = buildPageDocs(s, res, [{ page: 1, text: 'hello' }, { page: 2, text: '  ' }]);
    expect(docs.length).toBe(1);
    expect(docs[0].target).toEqual({ kind: 'sheet', sheetId: sheet.id, page: 1 });
    const other = buildPageDocs(s, { ...res, id: 'moodle:9:9' }, [{ page: 5, text: 'x y' }]);
    expect(other[0].target).toEqual({ kind: 'resource', resourceId: 'moodle:9:9', page: 5 });
  });

  it('skips removed and hidden resources', () => {
    expect(buildDocs(s, [{ ...res, removed: true }]).filter((d) => d.type === 'resource')).toEqual([]);
  });
});

describe('searching as a student types', () => {
  const lecture = (id: string, title: string, body: string): SearchDoc => ({ id, type: 'lecture', title, body, source: '', target: { kind: 'notes' } });
  const ix = new SearchIndex();
  ix.add(lecture('sleep', 'Sleep', 'Lecture 4 L4 Week 2'));
  ix.add(lecture('memory4', 'Memory 4', 'Lecture 18 L18 Week 9'));
  ix.add(lecture('ten', 'Stress', 'Lecture 40 L40 Week 20'));
  ix.add({ id: 'note', type: 'note', title: '', body: 'Why we forget: we do not forget things at random.', source: '', target: { kind: 'notes' } });
  const ids = (q: string) => ix.find(q).map((h) => h.doc.id);

  it('does not empty the list while the next word is being typed', () => {
    for (const q of ['why do w', 'why do we f', 'why do we forget t']) expect(ids(q)[0]).toBe('note');
  });
  it('knows a lecture by its number', () => {
    for (const q of ['l4', 'L4', 'lec 4', 'lecture 4']) expect(ids(q)[0]).toBe('sleep');
    expect(ids('l4')).toEqual(['sleep']);
    expect(ids('l18')[0]).toBe('memory4');
    expect(ids('week 2')[0]).toBe('sleep');
  });
  it('forgives a slip in a four letter word', () => {
    expect(ids('slep')[0]).toBe('sleep');
  });
});
