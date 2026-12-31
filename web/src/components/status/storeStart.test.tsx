// @vitest-environment jsdom
/** The first screens of the copy for the browser stores, where nothing fills itself in until a site is connected. */
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@core', async (orig) => ({ ...(await orig<object>()), STORE_EDITION: true }));

import * as store from '../../state/store';
import { actions, getState } from '../../state/store';
import { Sidebar } from '../shell/Sidebar';
import { computeProgress } from '../../lib/progress';
import { STOPS } from '../tour/steps';
import PlanView from '../../views/plan/PlanView';
import { SourcesPanel } from '../../views/inbox/SourcesPanel';
import * as siteAccess from '../../state/siteAccess';
import DiagnosticsSection from '../../views/settings/sections/DiagnosticsSection';
import InboxView from '../../views/inbox/InboxView';
import SitesSection from '../../views/settings/sections/SitesSection';
import CalendarSection from '../../views/settings/sections/CalendarSection';
import { storeLine } from '../../views/backlog/EchoHistorySummary';
import { StoreStart } from './StoreStart';
import { sitesText } from './storeSites';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function show(what: ReactElement) {
  document.body.innerHTML = '<div id="r"></div>';
  const root = createRoot(document.getElementById('r')!);
  act(() => root.render(what));
  return { text: () => document.body.textContent!, close: () => act(() => root.unmount()) };
}
const module = (name: string) => actions.addModule({ name, color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.35 });

beforeEach(() => actions.clearAll());

describe('the empty first screen', () => {
  it('offers three ways in, and says why the browser will ask', () => {
    const v = show(<StoreStart />);
    expect(v.text()).toContain('Add your modules');
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Add a module', 'Connect Echo360', 'Connect Moodle (Warwick)']);
    expect(v.text()).toContain('your browser asks');
    v.close();
  });

  it('does not ask for modules again once there are some: it asks how many lectures, for all of them at once', () => {
    const a = module('Empire');
    module('Industrial City');
    const v = show(<StoreStart />);
    expect(v.text()).not.toContain('Add your modules');
    const make = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Make my plan')!;
    expect(make().disabled).toBe(true);
    const box = document.querySelector<HTMLInputElement>('[aria-label="Lectures to watch in Empire"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '9');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => make().click());
    expect(getState().lectures.map((l) => l.moduleId)).toEqual(Array(9).fill(a));
    v.close();
  });
});

describe('words for the store copy', () => {
  it('the tour does not promise that modules turn up by themselves', () => {
    expect(STOPS[0].title + STOPS[0].body).not.toMatch(/reads Moodle|turn up/);
  });
  it('having no site connected is not shown as a fault', () => {
    expect(sitesText({ moodle: false, echo: false }, 0, 0)).toEqual({ text: 'No site connected. You can connect one in Settings', on: false });
    expect(sitesText({ moodle: false, echo: true }, 1, 0)).toEqual({ text: 'Connected: 1 Echo360 class', on: true });
    expect(sitesText({ moodle: true, echo: true }, 2, 5).text).toBe('Connected: Moodle and 2 Echo360 classes');
  });
  it('a module with nothing in it is empty, not done', () => {
    module('Reading the Past');
    const v = show(<Sidebar route="today" progress={computeProgress(getState())} />);
    expect(document.querySelector('[aria-label="Reading the Past: nothing added yet"]')).not.toBeNull();
    expect(v.text()).not.toContain('Done');
    v.close();
  });
  it('Settings has a place to connect a site later', () => {
    const v = show(<SitesSection />);
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Connect Echo360', 'Connect Moodle']);
    v.close();
  });
  it('Diagnostics does not ask for a sync of a site that is not connected', () => {
    const v = show(<DiagnosticsSection />);
    expect(v.text()).toContain('No site connected');
    expect(v.text()).not.toMatch(/Press Sync now|Not synced/);
    v.close();
  });
  it('the Inbox says it is empty because nothing is connected', () => {
    const v = show(<InboxView />);
    expect(v.text()).toContain('neither is connected');
    expect(v.text()).not.toContain('Not synced yet');
    act(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Connect a site')!.click());
    expect(location.hash).toBe('#/settings');
    v.close();
  });
  it('Plan asks for lectures when there are none, and does not say everything is done', () => {
    module('Reading the Past');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const v = show(<PlanView />);
    expect(v.text()).toContain('Now your lectures');
    expect(v.text()).not.toContain('All caught up');
    v.close();
    vi.unstubAllGlobals();
  });
  it('with only Echo360 connected the Inbox promises nothing from Moodle', () => {
    const spy = vi.spyOn(siteAccess, 'useSiteAccess').mockReturnValue({ echo: true, moodle: false });
    const ext = vi.spyOn(store, 'useExtensionData').mockReturnValue({} as never);
    const v = show(<SourcesPanel now={Date.now()} />);
    expect(v.text()).toContain('For new recordings, open the class on Echo360.');
    expect(v.text()).not.toContain('New things from Moodle');
    v.close();
    spy.mockRestore();
    ext.mockRestore();
  });
  it('a calendar can come from any university', () => {
    const v = show(<CalendarSection />);
    expect(v.text()).toContain('.ics');
    expect(v.text()).not.toMatch(/Tabula/);
    v.close();
  });
  it('says when a class was read without counting markers', () => {
    expect(storeLine({ read: 1, viewed: 0, unviewed: 0, unknown: 3 }, 'just now')).toBe('Lectures read from Echo360 just now. For new ones, open the class there. Echo360 did not say which lectures you have watched, so tick those yourself.');
    expect(storeLine({ read: 1, viewed: 2, unviewed: 1, unknown: 0 }, '2 h ago')).toBe('Lectures read from Echo360 2 h ago. For new ones, open the class there.');
  });
});
