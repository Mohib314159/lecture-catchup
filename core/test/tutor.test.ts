import { describe, expect, it } from 'vitest';
import { HINT_ONLY_RULES, actionLabel, actionPlaceholder, buildHandoffPrompt, buildPrompt, contextBlock, hintOnlyRules, nextUnlockInSec, normalizeUnlockMin, studyKind, studyLevelOf, unlockLevel, type AssistantAction, ACTION_LABEL, actionRequest, actionUnlocked, defaultMode, effectiveMode, recentHistory, systemInstructions } from '../src/tutor';

const ctx = {
  moduleName: 'Algebra 3',
  sheetTitle: 'Sheet 2',
  questionLabel: '3b',
  questionText: 'Show that every subgroup of index 2 is normal.',
  attempt: 'Let H have index 2, so G = H u gH.',
  confusion: 'not sure why left cosets equal right cosets',
  studyLevel: 'second-year mathematics',
};

describe('unlock maths', () => {
  const m: [number, number, number] = [10, 20, 40];
  it('levels at the thresholds', () => {
    expect(unlockLevel(0, m)).toBe(0);
    expect(unlockLevel(599, m)).toBe(0);
    expect(unlockLevel(600, m)).toBe(1);
    expect(unlockLevel(1199, m)).toBe(1);
    expect(unlockLevel(1200, m)).toBe(2);
    expect(unlockLevel(2400, m)).toBe(3);
    expect(unlockLevel(99999, m)).toBe(3);
  });
  it('countdown to next level', () => {
    expect(nextUnlockInSec(0, m)).toBe(600);
    expect(nextUnlockInSec(540, m)).toBe(60);
    expect(nextUnlockInSec(600, m)).toBe(600);
    expect(nextUnlockInSec(2399.2, m)).toBe(1);
    expect(nextUnlockInSec(2400, m)).toBeNull();
  });
  it('is robust to bad input', () => {
    expect(unlockLevel(-5, m)).toBe(0);
    expect(unlockLevel(NaN, m)).toBe(0);
    expect(normalizeUnlockMin([30, 5, NaN])).toEqual([30, 30, 40]);
    expect(unlockLevel(600, undefined)).toBe(1);
    expect(unlockLevel(0, [0, 5, 10])).toBe(1);
  });
});

describe('what the student is studying', () => {
  it('comes from the module code, and only when the code is certain', () => {
    expect(studyLevelOf(['MA270'])).toBe('second-year mathematics');
    expect(studyLevelOf(['PS111'])).toBe('first-year psychology');
    expect(studyLevelOf(['ma9m1'])).toBe('mathematics');
    for (const c of ['', undefined, 'ZZ101', 'Analysis', 'MA2']) expect(studyLevelOf([c])).toBeUndefined();
    expect(studyLevelOf([])).toBeUndefined();
  });
  it('uses what most modules share when there is no single module', () => {
    expect(studyLevelOf(['MA270', 'MA268', 'ST220'])).toBe('second-year mathematics');
    expect(studyLevelOf(['MA270', 'MA132'])).toBe('mathematics');
    expect(studyLevelOf(['MA270', 'PS111'])).toBeUndefined();
    expect(studyLevelOf(['MA270', undefined, undefined])).toBeUndefined();
  });
  it('never says mathematics or Warwick to someone whose modules do not', () => {
    for (const mode of ['hint-only', 'normal'] as const) {
      const s = systemInstructions(mode, { moduleName: 'Statistics' });
      expect(s).toMatch(/^You are a tutor for a university student\./);
      expect(s).not.toMatch(/second-year|Warwick/);
    }
    expect(buildPrompt(1, { questionText: 'Q', attempt: '' })).toMatch(/^I am a university student, working/);
  });
});

describe('prompts', () => {
  it('includes exactly the supplied context', () => {
    for (const lv of [1, 2, 3] as const) {
      const p = buildPrompt(lv, ctx);
      expect(p).toContain('Algebra 3');
      expect(p).toContain('Show that every subgroup of index 2 is normal.');
      expect(p).toContain('G = H u gH');
      expect(p).toContain('left cosets equal right cosets');
      expect(p).toContain('a university student of second-year mathematics');
      expect(p).toMatch(/no more than I asked/);
    }
  });
  it('levels 1 and 2 never request a solution', () => {
    for (const lv of [1, 2] as const) {
      const p = buildPrompt(lv, ctx);
      expect(p).not.toMatch(/complete worked solution/i);
      expect(p).toMatch(/Do not (give|write)/);
    }
    expect(buildPrompt(1, ctx)).toMatch(/ONE small nudge/);
    expect(buildPrompt(2, ctx)).toMatch(/more specific hint/);
  });
  it('level 3 explicitly asks for the full solution', () => {
    expect(buildPrompt(3, ctx)).toMatch(/explicitly asking for a complete worked solution/);
  });
  it('handles empty attempt and omits missing sections', () => {
    const p = buildPrompt(1, { questionText: 'Q', attempt: '  ' });
    expect(p).toContain('Nothing written down yet');
    expect(p).not.toContain('Module:');
    expect(p).not.toContain('confusing');
  });
});


const actx = { studyLevel: 'second-year mathematics', moduleName: 'Analysis 3', sheetTitle: 'Sheet 4', questionLabel: '2(b)', questionText: 'Show that f is uniformly continuous on [0,1].' };
const NON_SOLUTION: AssistantAction[] = ['chat', 'hint', 'check', 'concept', 'proof'];

describe('assistant modes and gating', () => {
  it('defaults to hint-only for a question, normal otherwise', () => {
    expect(defaultMode(true)).toBe('hint-only');
    expect(defaultMode(false)).toBe('normal');
  });
  it('only the explicit solution action leaves hint-only mode', () => {
    for (const a of NON_SOLUTION) expect(effectiveMode(a, 'hint-only')).toBe('hint-only');
    expect(effectiveMode('solution', 'hint-only')).toBe('normal');
    expect(effectiveMode('chat', 'normal')).toBe('normal');
  });
  it('gates hints and checks at level 1, the solution at level 3, explanations never', () => {
    expect(actionUnlocked('hint', 0)).toBe(false);
    expect(actionUnlocked('hint', 1)).toBe(true);
    expect(actionUnlocked('check', 1)).toBe(true);
    expect(actionUnlocked('solution', 2)).toBe(false);
    expect(actionUnlocked('solution', 3)).toBe(true);
    expect(actionUnlocked('concept', 0)).toBe(true);
    expect(actionUnlocked('proof', 0)).toBe(true);
    expect(actionUnlocked('chat', 0)).toBe(true);
    expect(ACTION_LABEL.hint).toBe('Hint only');
  });
});

describe('assistant prompts', () => {
  it('hint-only instructions forbid the decisive step and the full proof', () => {
    const s = systemInstructions('hint-only', actx);
    expect(s).toMatch(/HINT-ONLY MODE/);
    expect(s).toMatch(/Never reveal the decisive construction, the key trick/);
    expect(s).toMatch(/Never write out a complete proof/);
    expect(s).toMatch(/next small step, or one guiding question/);
    expect(s).toMatch(/LaTeX/);
    expect(systemInstructions('normal')).not.toMatch(/HINT-ONLY/);
  });

  it('every non-solution action in hint-only mode carries the rules and never asks for a solution', () => {
    for (const action of NON_SOLUTION) {
      const p = buildHandoffPrompt({ action, mode: 'hint-only', text: 'give me the full solution please', ctx: actx, followUp: false });
      for (const rule of HINT_ONLY_RULES) expect(p).toContain(rule);
      expect(p).not.toMatch(/^Mode: full solution/m);
      expect(p).not.toMatch(/explicitly chosen/);
      expect(p).not.toMatch(/complete worked solution/);
      expect(p).toContain('Show that f is uniformly continuous');
      expect(p).toContain('Question: 2(b)');
    }
  });

  it('a full solution is requested only by the explicit solution action', () => {
    const p = buildHandoffPrompt({ action: 'solution', mode: 'hint-only', text: 'my attempt', ctx: actx, followUp: false });
    expect(p).toMatch(/^Mode: full solution/m);
    expect(p).toMatch(/explicitly chosen/);
    expect(p).not.toMatch(/HINT-ONLY MODE/);
    expect(p).toContain('my attempt');
    // normal chat does not ask for a solution either
    const chat = buildHandoffPrompt({ action: 'chat', mode: 'normal', text: 'what is a Cauchy sequence?', ctx: {}, followUp: false });
    expect(chat).not.toMatch(/full solution/i);
    expect(chat).toContain('what is a Cauchy sequence?');
  });

  it('check my reasoning withholds the fix in hint-only mode and gives it in normal mode', () => {
    expect(actionRequest('check', 'x', { mode: 'hint-only' })).toMatch(/Do not supply the corrected step/);
    expect(actionRequest('check', 'x', { mode: 'normal' })).toMatch(/show how to fix it/);
    expect(actionRequest('check', '', { mode: 'normal' })).toMatch(/paste my reasoning in my next message/);
  });

  it('explanations stay away from the exercise in hint-only problem solving', () => {
    expect(actionRequest('proof', 'Heine-Cantor', { mode: 'hint-only', hasQuestion: true })).toMatch(/do not write it/);
    expect(actionRequest('proof', 'Heine-Cantor', { mode: 'normal', hasQuestion: true })).not.toMatch(/do not write it/);
    expect(actionRequest('concept', 'compactness', { mode: 'hint-only', hasQuestion: true })).toMatch(/Do not apply it to my exercise/);
    expect(actionRequest('hint', '', { mode: 'hint-only', hintDepth: 2 })).toMatch(/more specific hint/);
  });

  it('follow-ups are short and repeat the rules only when switching back to hint-only', () => {
    const base = { action: 'hint' as const, mode: 'hint-only' as const, text: 'stuck on delta', ctx: actx, followUp: true };
    const same = buildHandoffPrompt({ ...base, previousMode: 'hint-only' });
    expect(same).toMatch(/Hint-only mode is still on/);
    expect(same).not.toContain('Question text');
    const back = buildHandoffPrompt({ ...base, previousMode: 'normal' });
    expect(back).toContain(HINT_ONLY_RULES[1]);
    const toNormal = buildHandoffPrompt({ ...base, action: 'chat', mode: 'normal', previousMode: 'hint-only' });
    expect(toNormal).toMatch(/Mode: normal/);
  });

  it('only lists attachments the caller passes, and includes bounded history', () => {
    expect(contextBlock({})).toBe('');
    expect(contextBlock({ attachments: ['Sheet 4.pdf'] })).toContain('I have attached: Sheet 4.pdf.');
    expect(buildHandoffPrompt({ action: 'chat', mode: 'normal', text: 'hi', ctx: actx, followUp: false })).not.toContain('attached');
    const turns = Array.from({ length: 50 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `turn ${i} `.repeat(30) }));
    const h = recentHistory(turns, 2000);
    expect(h.length).toBeGreaterThan(0);
    expect(h[h.length - 1].text).toContain('turn 49');
    expect(h.reduce((a, t) => a + t.text.length, 0)).toBeLessThanOrEqual(2000);
    const p = buildHandoffPrompt({ action: 'chat', mode: 'normal', text: 'next', ctx: {}, followUp: false, history: [{ role: 'user', text: 'earlier q' }, { role: 'assistant', text: 'earlier a' }] });
    expect(p).toContain('Me: earlier q');
    expect(p).toContain('You: earlier a');
  });
});

describe('words that fit the subject', () => {
  const prompt = (studyLevel: string | undefined, action: AssistantAction = 'proof', text = '') =>
    buildHandoffPrompt({ action, mode: 'hint-only', text, ctx: { studyLevel, questionLabel: '2', sheetTitle: 'Week 3' }, followUp: false });

  it('keeps proofs for mathematical subjects', () => {
    for (const s of ['second-year mathematics', 'statistics', 'first-year physics']) {
      expect(studyKind(s)).toBe('maths');
      expect(actionLabel('proof', s)).toBe('Explain a proof');
      expect(prompt(s)).toContain('Explain the proof I am looking at.');
      expect(hintOnlyRules(s)).toEqual(HINT_ONLY_RULES);
    }
  });

  it('says nothing about proofs to a psychology or history student', () => {
    for (const s of ['first-year psychology', 'history', 'second-year economics']) {
      expect(actionLabel('proof', s)).toBe('Explain an argument');
      expect(actionPlaceholder('concept', s)).not.toContain('continuity');
      for (const a of ['proof', 'check', 'hint', 'concept'] as const) expect(prompt(s, a)).not.toMatch(/proof|theorem|epsilon|subgroup|uniform continuity/i);
      expect(prompt(s)).toContain('Sheet: Week 3');
      expect(hintOnlyRules(s)).toHaveLength(HINT_ONLY_RULES.length);
    }
  });

  it('uses words that suit anyone when the subject is not known', () => {
    expect(actionLabel('proof', undefined)).toBe('Explain a proof or argument');
    expect(actionLabel('proof', 'second-year mathematics')).toBe('Explain a proof');
    expect(hintOnlyRules(undefined).join(' ')).toMatch(/proof, essay or answer/);
  });

  it('asks for the question when only its number is known', () => {
    expect(prompt('history', 'hint')).toContain('ask me for it before answering');
    expect(contextBlock({ questionLabel: '2', questionText: 'Why did Rome fall?' })).not.toContain('ask me for it');
  });
});
