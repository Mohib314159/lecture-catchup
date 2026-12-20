import { prefsOf } from '@core';
import { DEFAULT_UNLOCK_MIN, normalizeUnlockMin } from '@core/tutor';
import { mutate, useAppState } from '../../../state/store';
import { Row, Section } from '../parts';

function setTutor(patch: Partial<{ enabled: boolean; unlockMin: [number, number, number] }>) {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, tutor: { ...p.tutor, ...patch } } };
  });
}

const NAMES = ['Small nudge', 'Specific hint', 'Full solution'];

export default function TutorSection() {
  const prefs = useAppState((s) => s.prefs);
  const tutor = prefsOf({ prefs }).tutor;
  const mins = normalizeUnlockMin(tutor.unlockMin);

  return (
    <Section title="ChatGPT help" hint="Help only after real effort, through your own ChatGPT account.">
      <Row
        label="Offer ChatGPT help on questions"
        help="Copies a prompt for you to paste into chatgpt.com. Nothing is sent for you and no API is used."
      >
        <input
          type="checkbox"
          role="switch"
          aria-label="Offer ChatGPT help"
          checked={tutor.enabled}
          onChange={(e) => setTutor({ enabled: e.target.checked })}
          className="h-5 w-5 accent-[#8B7CF6]"
        />
      </Row>
      {NAMES.map((name, i) => (
        <Row key={name} label={`${name} unlocks after`} help={i === 0 ? 'Active minutes on the question. Pauses and idle time do not count.' : undefined}>
          <input
            type="number"
            min={0}
            max={600}
            inputMode="numeric"
            aria-label={`${name} unlock minutes`}
            disabled={!tutor.enabled}
            value={mins[i]}
            onChange={(e) => {
              const v = Math.max(0, Math.min(600, Math.round(Number(e.target.value) || 0)));
              const next = [...mins] as [number, number, number];
              next[i] = v;
              setTutor({ unlockMin: normalizeUnlockMin(next) });
            }}
            className="input num w-20 text-right disabled:opacity-45"
          />
          <span className="text-sm text-ink-3">min</span>
        </Row>
      ))}
      <div>
        <button type="button" className="btn-ghost -ml-2 text-xs" disabled={!tutor.enabled} onClick={() => setTutor({ unlockMin: [...DEFAULT_UNLOCK_MIN] as [number, number, number] })}>
          Reset to {DEFAULT_UNLOCK_MIN.join(' / ')}
        </button>
      </div>
    </Section>
  );
}
