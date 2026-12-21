import { MessageSquare } from 'lucide-react';
import { prefsOf } from '@core';
import { useAppState } from '../../state/store';
import { toggleAssistant, useAssistantPanel } from '../../state/assistant/panel';
import { modKey } from '../../lib/keys';

/** Quiet header button that opens the ChatGPT panel (also Ctrl+. anywhere). */
export function AssistantButton() {
  const prefs = useAppState((s) => s.prefs);
  const { open } = useAssistantPanel();
  if (!prefsOf({ prefs }).tutor.enabled) return null;
  return (
    <button
      type="button"
      onClick={toggleAssistant}
      aria-pressed={open}
      aria-label="ChatGPT panel"
      title={`ChatGPT (${modKey === '⌘' ? '⌘' : 'Ctrl'} .)`}
      className={`btn-ghost h-10 px-2.5 ${open ? 'bg-raised text-ink' : ''}`}
    >
      <MessageSquare size={18} strokeWidth={1.75} />
      <span className="hidden whitespace-nowrap xl:inline">ChatGPT</span>
    </button>
  );
}
