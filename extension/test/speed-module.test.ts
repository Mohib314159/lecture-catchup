import { describe, expect, it } from 'vitest';
import { parseSavedSpeed, startSpeed } from '../src/speed/module-speed';
import { sampleState } from '../../core/src/sample';
import { migrateState } from '../../core/src/migrate';
import type { AppState } from '../../core/src/types';

function state(): AppState {
  const s = migrateState(sampleState('2026-12-18'));
  s.modules[0].playbackSpeed = 3;
  s.lectures.find((l) => l.moduleId === s.modules[0].id)!.echoLessonId = 'L1';
  return s;
}

describe('speed applied on load', () => {
  it("uses the module's speed for a linked lecture, over the last saved speed", () => {
    expect(startSpeed(state(), 'L1', 1.5)).toEqual({ speed: 3, source: 'module' });
  });

  it('falls back to the global default when the module has no speed', () => {
    const s = state();
    s.modules[0].playbackSpeed = 0;
    s.prefs!.playback.defaultSpeed = 2.25;
    expect(startSpeed(s, 'L1', 1.5)).toEqual({ speed: 2.25, source: 'module' });
  });

  it('keeps the existing behaviour (last speed) for unlinked lectures and when the option is off', () => {
    expect(startSpeed(state(), 'UNLINKED', 1.75)).toEqual({ speed: 1.75, source: 'saved' });
    const off = state();
    off.prefs!.playback.applyModuleSpeed = false;
    expect(startSpeed(off, 'L1', 1.75)).toEqual({ speed: 1.75, source: 'saved' });
    expect(startSpeed(off, 'L1', undefined)).toBeUndefined();
    expect(startSpeed(undefined, 'L1', 2)).toEqual({ speed: 2, source: 'saved' });
    expect(startSpeed(undefined, undefined, undefined)).toBeUndefined();
  });

  it('uses the default speed when nothing was saved and the option is on', () => {
    expect(startSpeed(state(), 'UNLINKED', undefined)).toEqual({ speed: 2, source: 'default' });
  });

  it('parses saved speeds defensively', () => {
    expect(parseSavedSpeed('2.5')).toBe(2.5);
    expect(parseSavedSpeed(3)).toBe(3);
    expect(parseSavedSpeed('fast')).toBeUndefined();
    expect(parseSavedSpeed(9)).toBeUndefined();
    expect(parseSavedSpeed(undefined)).toBeUndefined();
  });
});
