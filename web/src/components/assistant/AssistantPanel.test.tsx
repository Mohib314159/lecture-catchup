import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AssistantHost } from './AssistantPanel';
import { actions, getState, mutate } from '../../state/store';
import { closeAssistant, openAssistant } from '../../state/assistant/panel';
import { _setThreadStore, getThread, memoryThreadStore } from '../../state/assistant/history';
import { setAssistantSettings } from '../../state/assistant/settings';
import { questionThreadKey } from '../../state/assistant/types';

function setup(activeSec: number) {
  actions.resetToSample();
  const sheet = getState().sheets[0];
  mutate((s) => ({
    ...s,
    sheets: s.sheets.map((x) =>
      x.id === sheet.id ? { ...x, selectedQuestionId: 'q1', questions: [{ id: 'q1', label: '1a', status: 'attempting' as const, activeSec }] } : x,
    ),
  }));
  window.location.hash = `#/sheet/${encodeURIComponent(sheet.id)}`;
  return sheet.id;
}

describe('AssistantPanel', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    _setThreadStore(memoryThreadStore());
    setAssistantSettings({ target: 'window', dock: 'side', suggestWait: false, hintOnlyDefault: true });
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    vi.spyOn(window, 'open').mockImplementation(() => null);
  });
  afterEach(() => {
    act(() => closeAssistant());
    cleanup();
    window.location.hash = '';
  });

  it('is closed by default and toggles with Ctrl+.', () => {
    setup(0);
    render(<AssistantHost />);
    expect(screen.queryByLabelText('ChatGPT')).toBeNull();
    act(() => {
      fireEvent.keyDown(window, { key: '.', ctrlKey: true });
    });
    expect(screen.getByLabelText('ChatGPT')).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: '.', ctrlKey: true });
    });
    expect(screen.queryByLabelText('ChatGPT')).toBeNull();
  });

  it('starts in hint-only mode and never blocks hints; the wait is only a suggestion when turned on', () => {
    setup(0);
    render(<AssistantHost />);
    act(() => openAssistant());
    expect(screen.getByText('Question 1a')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Hints only' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: /Hint only/ })[0]);
    expect(screen.queryByText(/Suggested wait/)).toBeNull();
    expect((screen.getByRole('button', { name: /Copy & open ChatGPT/ }) as HTMLButtonElement).disabled).toBe(false);
    act(() => setAssistantSettings({ suggestWait: true }));
    expect(screen.getByText(/Suggested wait: 10 min/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Copy & open ChatGPT/ }) as HTMLButtonElement).disabled).toBe(false);
    act(() => setAssistantSettings({ suggestWait: false }));
  });

  it('a full solution needs an explicit confirmation', () => {
    setup(3 * 3600);
    render(<AssistantHost />);
    act(() => openAssistant());
    fireEvent.click(screen.getByText('Full solution…'));
    expect((screen.getByRole('button', { name: /Copy & open ChatGPT/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Show full solution'));
    expect((screen.getByRole('button', { name: /Copy & open ChatGPT/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('copies the exact previewed prompt, opens ChatGPT and keeps the message in the question thread', async () => {
    const sheetId = setup(3 * 3600);
    render(<AssistantHost />);
    act(() => openAssistant());
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'what is uniform continuity?' } });
    fireEvent.click(screen.getByText('Preview'));
    const shown = screen.getByText(/what is uniform continuity\?/, { selector: 'pre' }).textContent!;
    expect(shown).toContain('HINT-ONLY MODE');
    expect(shown).toContain('Question: 1a');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy & open ChatGPT/ }));
    });
    expect(writeText).toHaveBeenCalledWith(shown);
    expect(window.open).toHaveBeenCalledWith('https://chatgpt.com/', 'catchup-chatgpt', expect.stringContaining('popup'));
    const t = getThread(questionThreadKey(sheetId, 'q1'))!;
    expect(t.messages[0]).toMatchObject({ text: 'what is uniform continuity?', via: 'window', copied: true });
    expect(screen.getByText(/Paste ChatGPT's reply/)).toBeTruthy();
  });

  it('pastes a reply back and renders its maths', async () => {
    setup(3 * 3600);
    render(<AssistantHost />);
    act(() => openAssistant());
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy & open ChatGPT/ }));
    });
    fireEvent.click(screen.getByText(/Paste ChatGPT's reply/));
    fireEvent.change(screen.getByPlaceholderText(/press Ctrl\+V here/), { target: { value: 'Use \\(\\delta = \\varepsilon/2\\).' } });
    fireEvent.click(screen.getByText('Keep reply'));
    expect(document.querySelector('.lc-assistant-md .katex')).toBeTruthy();
  });

  it('renders nothing when ChatGPT help is switched off', () => {
    setup(0);
    mutate((s) => ({ ...s, prefs: { ...s.prefs!, tutor: { enabled: false, unlockMin: [10, 20, 40] } } }));
    render(<AssistantHost />);
    act(() => openAssistant());
    expect(screen.queryByLabelText('ChatGPT')).toBeNull();
  });

  it('speaks a history student\'s language, also in the General conversation', () => {
    setup(0);
    mutate((s) => ({ ...s, modules: s.modules.map((m) => ({ ...m, code: 'HI153' })) }));
    render(<AssistantHost />);
    act(() => openAssistant());
    fireEvent.click(screen.getByRole('tab', { name: 'General' }));
    expect(screen.queryByText('Explain a proof')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Explain an argument' }));
    // Nothing typed and no question in context: there is nothing to ask about.
    expect((screen.getByRole('button', { name: /Copy & open ChatGPT/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Preview'));
    expect(document.querySelector('pre')!.textContent).toContain('a university student of first-year history');
  });
});
