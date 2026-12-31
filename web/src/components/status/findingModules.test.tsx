// @vitest-environment jsdom
/** The folder copy's first screen: modules come from Moodle, but someone without it is not stuck there. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { actions, getState } from '../../state/store';
import { FindingModules } from './FindingModules';

beforeEach(() => actions.clearAll());
afterEach(cleanup);

it('a module can be typed in while nothing has been found', async () => {
  render(<FindingModules />);
  expect(screen.getByRole('heading', { name: 'Finding your modules' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add a module' }));
  const form = within(await screen.findByRole('dialog', undefined, { timeout: 5000 }));
  fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Politics of Development' } });
  fireEvent.change(form.getByLabelText('Lectures to watch'), { target: { value: '18' } });
  fireEvent.click(form.getByRole('button', { name: 'Add module' }));
  expect(getState().modules.map((m) => m.name)).toEqual(['Politics of Development']);
  expect(getState().lectures).toHaveLength(18);
});
