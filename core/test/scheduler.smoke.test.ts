import { describe, it, expect } from 'vitest';
import { buildPlan, sampleState } from '../src';
describe('smoke', () => {
  it('prints sample plan', () => {
    const s = sampleState('2026-12-18');
    const p = buildPlan(s, '2026-12-18');
    console.log(JSON.stringify({ target: p.targetDate, finish: p.finishDate, feasible: p.feasible, load: p.loadFactor.toFixed(2), totals: p.totals, warnings: p.warnings, extra: p.extraMinPerDayNeeded }, null, 0));
    for (const d of p.days.slice(0, 25)) console.log(d.date, 'cap', d.capacityMin, 'L', d.lectureMin, 'S', d.sheetMin, d.tasks.map(t => `${t.moduleId}:${t.title}${t.isPartial?'*':''}(${t.minutes})`).join(' '));
    console.log(p.modules.map(m => `${m.moduleId} left ${m.remainingLectures} fin ${m.finishDate}`).join(' | '));
    expect(p.days.length).toBeGreaterThan(0);
  });
});
