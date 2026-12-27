import { beforeEach, describe, expect, it } from 'vitest';
import { countRevisitInPlan, setRevisitSettings } from './revisit';
import { actions, getState } from './store';

const counted = () => getState().settings.countRevisit;

describe('making time for revisits in the plan', () => {
  beforeEach(() => {
    actions.resetToSample();
    countRevisitInPlan(false);
    setRevisitSettings({ enabled: true, afterDays: 3 });
  });

  it('is off until asked for, and changing the delay does not turn it on', () => {
    expect(counted()).toBeUndefined();
    setRevisitSettings({ afterDays: 5 });
    expect(counted()).toBeUndefined();
  });

  it('goes by the same delay as the list, and stops when Revisit is turned off', () => {
    countRevisitInPlan(true);
    expect(counted()).toBe(3);
    setRevisitSettings({ afterDays: 7 });
    expect(counted()).toBe(7);
    setRevisitSettings({ enabled: false });
    expect(counted()).toBeUndefined();
  });
});
