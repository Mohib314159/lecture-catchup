/**
 * The ChatGPT panel: a collapsible right-hand column available from every screen (header button or
 * Ctrl+.), closed by default. It never reads, sends or spends anything until the user presses Send.
 * Conversations are kept per question (and one general thread) in local history.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'katex/dist/katex.min.css';
import '../notes/markdown.css';
import './assistant.css';
import { MoreHorizontal, X } from 'lucide-react';
import { prefsOf } from '@core';
import { ACTION_LABEL, defaultMode, type AssistantAction, type AssistantMode } from '@core/tutor';
import { useAppState } from '../../state/store';
import { navigate } from '../../router';
import { isTypingTarget } from '../../lib/keys';
import { Menu, Segmented } from '../ui';
import { useAssistantScope } from '../../state/assistant/context';
import { closeAssistant, takeRequestedAction, toggleAssistant, useAssistantPanel } from '../../state/assistant/panel';
import { useAssistantSettings, getAssistantSettings } from '../../state/assistant/settings';
import { deleteThread, loadHistory, useThread } from '../../state/assistant/history';
import { addPastedReply, captureConversation, sendMessage, type SendInput, type SendScope } from '../../state/assistant/controller';
import { createHandoffProvider } from '../../state/assistant/handoff';
import type { AssistantProvider } from '../../state/assistant/provider';
import { GENERAL_THREAD } from '../../state/assistant/types';
import { MessageList } from './MessageList';
import { Composer } from './Composer';
import { toast } from '../../lib/toast';

/** The provider in use. Only the ChatGPT handoff ships; a HelperProvider (Sign in with ChatGPT) can replace it here. */
let provider: AssistantProvider | null = null;
function getProvider(): AssistantProvider {
  provider ??= createHandoffProvider(() => getAssistantSettings());
  return provider;
}

/** Chosen mode per thread for this app session. */
const modes = new Map<string, AssistantMode>();

const EMPTY_ACTIONS: { action: AssistantAction; blurb: string }[] = [
  { action: 'hint', blurb: 'The next small step, nothing more' },
  { action: 'check', blurb: 'Find the first gap in your argument' },
  { action: 'concept', blurb: 'Definition, intuition, an example' },
  { action: 'proof', blurb: 'Why each step of a proof is there' },
];

function Panel() {
  const scope = useAssistantScope();
  const settings = useAssistantSettings();
  const prefs = useAppState((s) => s.prefs);
  const unlockMin = prefsOf({ prefs }).tutor.unlockMin;
  const panel = useAssistantPanel();
  const [view, setView] = useState<'context' | 'general'>('context');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ action: AssistantAction; seq: number; includePage?: boolean } | undefined>();
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    void loadHistory();
  }, []);

  // New context: follow it.
  useEffect(() => setView('context'), [scope.threadKey]);

  // An action requested by another screen (openAssistant({ action })).
  useEffect(() => {
    const r = takeRequestedAction();
    if (r) setPick({ action: r.action, seq: panel.seq, includePage: r.includePage });
  }, [panel.seq]);

  const general = view === 'general' || scope.threadKey === GENERAL_THREAD;
  const sendScope: SendScope & { activeSec: number; sheetPdf?: typeof scope.sheetPdf; notes: typeof scope.notes } = general
    ? { threadKey: GENERAL_THREAD, title: 'General', activeSec: 0, notes: [] }
    : scope;
  const key = sendScope.threadKey;
  const thread = useThread(key);
  const mode: AssistantMode = modes.get(key) ?? (settings.hintOnlyDefault ? defaultMode(!!sendScope.question) : 'normal');
  const [, rerender] = useState(0);
  const setMode = (m: AssistantMode) => {
    modes.set(key, m);
    rerender((n) => n + 1);
  };

  // Back from the ChatGPT window: remember which ChatGPT conversation this question became.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void captureConversation(key);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [key]);

  const onSend = useCallback(async (input: SendInput) => {
    const p = getProvider();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    try {
      const out = await sendMessage(input, p, { signal: ctrl.signal });
      if (out.handoff && !out.handoff.copied) toast('Copying was blocked. Use "Copy prompt" under your message.');
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }, []);

  const subtitle = general ? 'Not tied to a question' : [scope.moduleName, scope.question ? scope.sheet?.title : undefined].filter(Boolean).join(' · ') || 'This sheet';
  const title = general ? 'General' : scope.question ? `Question ${scope.question.label}` : scope.title;
  const target = settings.target === 'desktop' ? 'ChatGPT desktop app' : 'ChatGPT window';

  const menuItems = useMemo(
    () => [
      ...(thread?.messages.length
        ? [
            {
              label: 'Clear this conversation',
              onSelect: () => {
                void deleteThread(key);
                toast('Conversation cleared');
              },
            },
          ]
        : []),
      { label: 'ChatGPT settings', onSelect: () => navigate('settings') },
    ],
    [thread?.messages.length, key],
  );

  return (
    <aside
      aria-label="ChatGPT"
      className="lc-pane fixed inset-y-0 right-0 z-40 flex w-full max-w-[460px] flex-col border-l border-line shadow-pop lg:sticky lg:top-0 lg:z-20 lg:h-screen lg:w-[440px] lg:shrink-0 lg:self-start lg:shadow-none"
    >
      <header className="flex items-start gap-2 px-5 pb-3 pt-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-lg font-semibold text-ink">{title}</h2>
          <p className="truncate text-sm text-ink-3">{subtitle}</p>
        </div>
        <Menu label="Conversation options" trigger={<MoreHorizontal size={18} />} items={menuItems} triggerClassName="btn-ghost h-9 w-9 justify-center px-0" />
        <button type="button" className="btn-ghost h-9 w-9 justify-center px-0" aria-label="Close" onClick={closeAssistant}>
          <X size={18} />
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        {scope.threadKey !== GENERAL_THREAD && (
          <Segmented
            size="sm"
            options={[
              { value: 'context', label: scope.question ? 'This question' : 'This sheet' },
              { value: 'general', label: 'General' },
            ]}
            value={general ? 'general' : 'context'}
            onChange={(v) => setView(v as 'context' | 'general')}
          />
        )}
        <Segmented
          size="sm"
          options={[
            { value: 'hint-only', label: 'Hints only' },
            { value: 'normal', label: 'Normal' },
          ]}
          value={mode}
          onChange={(v) => setMode(v as AssistantMode)}
          className="ml-auto"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {thread?.messages.length ? (
          <MessageList thread={thread} onPaste={(t) => addPastedReply(sendScope, t)} />
        ) : (
          <div className="space-y-5 pt-2">
            <p className="text-[15px] leading-6 text-ink-2">
              {sendScope.question
                ? `Ask about Q${sendScope.question.label}. Hints stay small unless you switch to Normal or ask for a full solution.`
                : 'Ask anything. Nothing is sent until you press Send.'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {EMPTY_ACTIONS.map(({ action, blurb }) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => setPick({ action, seq: Date.now() })}
                  className="rounded-lg border border-line bg-surface/60 p-3.5 text-left transition-colors hover:border-line-strong hover:bg-raised/60"
                >
                  <div className="text-sm font-semibold text-ink">{ACTION_LABEL[action]}</div>
                  <div className="mt-0.5 text-xs text-ink-3">{blurb}</div>
                </button>
              ))}
            </div>
            <p className="text-2xs leading-5 text-ink-4">
              Goes to your own ChatGPT ({target}). The prompt is copied for you to paste; files are offered only when you tick them.
            </p>
          </div>
        )}
      </div>

      <Composer
        scope={sendScope}
        thread={thread}
        mode={mode}
        settings={settings}
        unlockMin={unlockMin}
        busy={busy}
        streaming={getProvider().streaming}
        pick={pick}
        onSend={onSend}
        onStop={() => abort.current?.abort()}
      />
    </aside>
  );
}

/** Always mounted: the keyboard shortcut, and the panel while open. */
export function AssistantHost() {
  const { open } = useAssistantPanel();
  const prefs = useAppState((s) => s.prefs);
  const enabled = prefsOf({ prefs }).tutor.enabled;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === '.') {
        e.preventDefault();
        toggleAssistant();
        return;
      }
      if (e.key === 'Escape' && open && !isTypingTarget(e.target) && !document.querySelector('[aria-modal="true"]')) closeAssistant();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, open]);

  if (!enabled || !open) return null;
  return <Panel />;
}
