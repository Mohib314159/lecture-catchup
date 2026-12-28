import { useState } from 'react';
import { STORE_EDITION, prefsOf } from '@core';
import { DEFAULT_UNLOCK_MIN, normalizeUnlockMin } from '@core/tutor';
import { mutate, useAppState } from '../../../state/store';
import { setAssistantSettings, useAssistantSettings } from '../../../state/assistant/settings';
import { clearHistory } from '../../../state/assistant/history';
import { Segmented } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import { Row, Section } from '../parts';

function setTutor(patch: Partial<{ enabled: boolean; unlockMin: [number, number, number] }>) {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, tutor: { ...p.tutor, ...patch } } };
  });
}

const STEPS = ['Hints and checks', 'More specific hints', 'Full solution'];

export default function TutorSection() {
  const prefs = useAppState((s) => s.prefs);
  const tutor = prefsOf({ prefs }).tutor;
  const mins = normalizeUnlockMin(tutor.unlockMin);
  const a = useAssistantSettings();
  const [confirmClear, setConfirmClear] = useState(false);
  const off = !tutor.enabled;

  return (
    <Section title="ChatGPT" hint="Your own ChatGPT account. Catch-up copies the prompt, and you paste and send it. Files are offered only when you tick them.">
      <Row label="ChatGPT panel" help="The ChatGPT button in the header, or Ctrl+. from anywhere.">
        <input
          type="checkbox"
          role="switch"
          aria-label="ChatGPT panel"
          checked={tutor.enabled}
          onChange={(e) => setTutor({ enabled: e.target.checked })}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      <Row label="Send prompts to" help={a.target === 'desktop' ? 'Copies the prompt. Press Alt+Space for the ChatGPT app, then Ctrl+V.' : 'One ChatGPT window beside Catch-up, reused every time.'}>
        <Segmented
          size="sm"
          options={[
            { value: 'window', label: 'ChatGPT window' },
            { value: 'desktop', label: 'Desktop app' },
          ]}
          value={a.target}
          onChange={(v) => setAssistantSettings({ target: v as 'window' | 'desktop' })}
        />
      </Row>
      {a.target === 'window' && (
        <Row label="Window placement" help={a.dock === 'side' ? 'Catch-up makes room for ChatGPT and fills the screen again when you close it.' : 'ChatGPT opens on top, at the right.'}>
          <Segmented
            size="sm"
            options={[
              { value: 'side', label: 'Side by side' },
              { value: 'float', label: 'On top' },
            ]}
            value={a.dock}
            onChange={(v) => setAssistantSettings({ dock: v as 'side' | 'float' })}
          />
        </Row>
      )}
      <Row label="Start question chats in hint-only mode" help="Next step or a guiding question only. A full solution needs its own button and a confirmation.">
        <input
          type="checkbox"
          role="switch"
          aria-label="Start in hint-only mode"
          checked={a.hintOnlyDefault}
          onChange={(e) => setAssistantSettings({ hintOnlyDefault: e.target.checked })}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      <Row label="Always include the question's page" help="Start every question message with its page from the sheet PDF ticked, as an image copied for you to paste. Off: only the Hint button does.">
        <input
          type="checkbox"
          role="switch"
          aria-label="Always include the question's page"
          checked={a.alwaysIncludePage}
          onChange={(e) => setAssistantSettings({ alwaysIncludePage: e.target.checked })}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      <Row label="Suggest a wait before help" help="Shows a quiet suggested wait in the panel. It never blocks: Hint and the rest are always available.">
        <input
          type="checkbox"
          role="switch"
          aria-label="Suggest a wait before help"
          checked={a.suggestWait}
          onChange={(e) => setAssistantSettings({ suggestWait: e.target.checked })}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      {a.suggestWait &&
        STEPS.map((name, i) => (
          <Row key={name} label={`${name} after`}>
            <input
              type="number"
              min={0}
              max={600}
              inputMode="numeric"
              aria-label={`${name} unlock minutes`}
              disabled={off}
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
      <div className="flex flex-wrap items-center gap-2">
        {a.suggestWait && (
          <button type="button" className="btn-ghost -ml-2 text-xs" disabled={off} onClick={() => setTutor({ unlockMin: [...DEFAULT_UNLOCK_MIN] as [number, number, number] })}>
            Reset to {DEFAULT_UNLOCK_MIN.join(' / ')}
          </button>
        )}
        {confirmClear ? (
          <span className="flex items-center gap-2 text-xs text-ink-2">
            Delete every saved conversation on this device?
            <button
              type="button"
              className="btn h-8 text-xs"
              onClick={() => {
                void clearHistory();
                setConfirmClear(false);
                toast('Conversations deleted');
              }}
            >
              Delete
            </button>
            <button type="button" className="btn-ghost h-8 text-xs" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="btn-ghost text-xs" onClick={() => setConfirmClear(true)}>
            Clear conversation history
          </button>
        )}
      </div>
      <p className="text-2xs leading-5 text-ink-3">
        Replies show up in ChatGPT itself. Paste one back to keep it with the question.{STORE_EDITION ? '' : " Getting replies directly inside Catch-up through Sign in with ChatGPT needs a small helper app, which isn't installed."}
      </p>
    </Section>
  );
}
