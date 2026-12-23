import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ProblemSheet } from '@core';
import { Composer, type ComposerProps } from './Composer';
import { getAssistantSettings, setAssistantSettings } from '../../state/assistant/settings';

const renderPagePng = vi.hoisted(() => vi.fn().mockResolvedValue(new Blob(['png'])));
vi.mock('../../state/assistant/page-image', () => ({ renderPagePng }));

afterEach(() => {
  cleanup();
  setAssistantSettings({ alwaysIncludePage: false });
});

const props = (alwaysIncludePage: boolean): ComposerProps => {
  setAssistantSettings({ alwaysIncludePage });
  return {
    scope: {
      threadKey: `t-${alwaysIncludePage}`,
      sheet: { id: 's1', title: 'Sheet 1' } as ProblemSheet,
      question: { id: 'q1', label: '1', status: 'attempting', page: 2 },
      sheetPdf: { id: 'pdf1', title: 'Sheet 1', cached: { hash: 'h', size: 1 } },
      notes: [],
      activeSec: 0,
    },
    mode: 'hint',
    settings: getAssistantSettings(),
    unlockMin: [10, 20, 40],
    busy: false,
    streaming: false,
    onSend: vi.fn(),
    onStop: vi.fn(),
  } as unknown as ComposerProps;
};

it("draws the question's page before the button is pressed, and only when it is ticked", async () => {
  render(<Composer {...props(false)} />);
  await new Promise((r) => setTimeout(r, 400));
  expect(renderPagePng).not.toHaveBeenCalled();
  cleanup();
  const p = props(true);
  render(<Composer {...p} />);
  await waitFor(() => expect(renderPagePng).toHaveBeenCalledWith('pdf1', 2));
  expect(p.onSend).not.toHaveBeenCalled();
});
