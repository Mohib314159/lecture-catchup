import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { PASTE_MAX_CHARS, pasteParts } from '@core';
import { hintOnlyRules } from '@core/tutor';
import { preparePrompt, type SendInput } from '../../state/assistant/controller';
import { Composer } from '../../components/assistant/Composer';
import { getAssistantSettings } from '../../state/assistant/settings';

const input = (passage: string, over: Partial<SendInput> = {}): SendInput => ({
  scope: { threadKey: 'lecture:l1', title: 'Limits', lectureTitle: 'Limits', moduleName: 'Analysis' },
  includeQuestion: false,
  action: 'chat',
  mode: 'normal',
  text: '',
  attachments: [],
  fresh: false,
  target: 'window',
  passage,
  ...over,
});

describe('asking ChatGPT about a transcript', () => {
  afterEach(() => cleanup());

  it('puts the lecture and the passage in the prompt, on follow-ups too', () => {
    const first = preparePrompt(input('epsilon comes first'), undefined).handoffText;
    for (const s of ['Module: Analysis', 'Lecture: Limits', 'From the transcript of Limits', 'epsilon comes first', 'Help me understand this part']) expect(first).toContain(s);
    const next = preparePrompt(input('then pick N', { text: 'why?' }), { key: 'lecture:l1', title: 'Limits', messages: [], updatedAt: '', chatUrl: 'https://chatgpt.com/c/1' }).handoffText;
    expect(next).toContain('then pick N');
    expect(next).toContain('why?');
  });

  it('keeps the hint-only rules as they are', () => {
    const text = preparePrompt(input('words', { mode: 'hint-only', action: 'hint' }), undefined).handoffText;
    for (const rule of hintOnlyRules()) expect(text).toContain(rule);
  });

  it('cuts a long transcript into parts a paste takes, losing nothing', () => {
    const lines = Array.from({ length: 180 }, (_, i) => ({ start: i * 60, text: `${i} ${'word '.repeat(200)}`.trim() }));
    const parts = pasteParts(lines, false);
    expect(parts.length).toBe(Math.ceil(parts.join('\n\n').length / PASTE_MAX_CHARS));
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(PASTE_MAX_CHARS);
    expect(parts.join('\n\n')).toBe(lines.map((l) => l.text).join('\n\n'));
    expect(pasteParts(lines.slice(0, 2), true)).toHaveLength(1);
  });

  it('shows what will be shared and sends only on a press', () => {
    const sent: SendInput[] = [];
    render(
      <Composer
        scope={{ ...input('').scope, activeSec: 0, notes: [] }}
        thread={undefined}
        mode="normal"
        settings={getAssistantSettings()}
        unlockMin={[10, 20, 40]}
        busy={false}
        streaming={false}
        passage={{ lectureId: 'l1', label: 'Whole transcript', parts: ['one two three', 'four five'], file: { name: 'a.txt', text: 'x' } }}
        onSend={(i) => sent.push(i)}
        onStop={() => {}}
      />,
    );
    expect(screen.getByText(/3 words · part 1 of 2/)).toBeTruthy();
    expect(screen.getByText('one two three')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download the file' })).toBeTruthy();
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Copy & open ChatGPT/ }));
    expect(sent[0].passage).toBe('(Part 1 of 2)\none two three');
    expect(screen.getByText(/part 2 of 2/)).toBeTruthy();
  });
});
