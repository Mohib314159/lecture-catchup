import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyPromptWithImage, createHandoffProvider } from './handoff';
import { DEFAULT_ASSISTANT_SETTINGS, parseSettings } from './settings';
import type { ProviderRequest } from './provider';

const page = { resourceId: 'r1', page: 3 };
const png = new Blob(['png'], { type: 'image/png' });

class FakeItem {
  constructor(public items: Record<string, unknown>) {}
}

describe('copyPromptWithImage', () => {
  let write: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('ClipboardItem', FakeItem);
    Object.assign(navigator, { clipboard: { write, writeText: vi.fn() } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('writes one item with image/png and text/plain', async () => {
    const r = await copyPromptWithImage('prompt', page, { render: () => Promise.resolve(png) });
    expect(r).toEqual({ copied: true, withImage: true });
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0][0][0] as FakeItem;
    expect(Object.keys(item.items).sort()).toEqual(['image/png', 'text/plain']);
  });

  it('falls back to text when rendering or the clipboard fails', async () => {
    const copy = vi.fn().mockResolvedValue(true);
    write.mockRejectedValue(new Error('nope'));
    const r = await copyPromptWithImage('prompt', page, { render: () => Promise.reject(new Error('x')), copy });
    expect(r).toEqual({ copied: true, withImage: false });
    expect(copy).toHaveBeenCalledWith('prompt');
  });
});

describe('handoff provider', () => {
  const base: ProviderRequest = { instructions: '', messages: [], handoffText: 'hello', attachments: [] };
  const deps = { send: vi.fn().mockResolvedValue({ ok: true, open: true }) };

  it('reports image+text when the page is available, text otherwise', async () => {
    vi.stubGlobal('ClipboardItem', FakeItem);
    Object.assign(navigator, { clipboard: { write: vi.fn().mockResolvedValue(undefined), writeText: vi.fn() } });
    const copy = vi.fn().mockResolvedValue(true);
    const p = createHandoffProvider(() => ({ target: 'window', dock: 'side' }), { ...deps, copy, render: () => Promise.resolve(png) });
    const withPage = await p.send({ ...base, pageImage: page });
    expect(withPage).toMatchObject({ kind: 'handoff', copied: true, withImage: true, opened: true });
    const without = await p.send(base);
    expect(without).toMatchObject({ copied: true, withImage: false });
    expect(copy).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('page settings', () => {
  it('device setting defaults off and waiting is optional and off', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS.alwaysIncludePage).toBe(false);
    expect(DEFAULT_ASSISTANT_SETTINGS.suggestWait).toBe(false);
    expect(parseSettings({ gate: true }).suggestWait).toBe(false);
    expect(parseSettings({ alwaysIncludePage: true }).alwaysIncludePage).toBe(true);
  });
});

describe('toggle defaults', () => {
  it('a Hint press starts the page toggle on; a plain open does not', async () => {
    const { openAssistant, takeRequestedAction } = await import('./panel');
    openAssistant({ action: 'hint', questionId: 'q1', viaHint: true });
    expect(takeRequestedAction()).toEqual({ action: 'hint', includePage: true });
    openAssistant({ action: 'hint' });
    expect(takeRequestedAction()).toEqual({ action: 'hint', includePage: false });
  });
});
