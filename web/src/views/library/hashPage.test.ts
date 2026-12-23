import { afterEach, describe, expect, it } from 'vitest';
import { updateHashPage } from './dialogs';

describe('updateHashPage', () => {
  afterEach(() => history.replaceState(null, '', '#/today'));

  it("keeps the page in the open PDF's address", () => {
    history.replaceState(null, '', '#/library/demo%3Anotes-5');
    updateHashPage('demo:notes-5', 3);
    expect(location.hash).toBe('#/library/demo%3Anotes-5?page=3');
    updateHashPage('demo:notes-5', 1);
    expect(location.hash).toBe('#/library/demo%3Anotes-5');
  });

  it('leaves the sheet alone when the viewer reports a page after it was closed', () => {
    history.replaceState(null, '', '#/sheet/s5');
    updateHashPage('demo:notes-5', 3);
    expect(location.hash).toBe('#/sheet/s5');
    history.replaceState(null, '', '#/library/other');
    updateHashPage('demo:notes-5', 3);
    expect(location.hash).toBe('#/library/other');
  });
});
