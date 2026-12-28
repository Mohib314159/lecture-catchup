import { expect, it } from 'vitest';
import { CHATGPT_HOME, chatPageFor } from './handoff';

it('store copy: more on the same question keeps the chat that is open, anything else starts a new one', () => {
  expect(chatPageFor({ threadKey: 'q1' }, true)).toBe(CHATGPT_HOME);
  expect(chatPageFor({ threadKey: 'q1' }, true)).toBeUndefined();
  expect(chatPageFor({ threadKey: 'q1', fresh: true }, true)).toBe(CHATGPT_HOME);
  expect(chatPageFor({ threadKey: 'q2' }, true)).toBe(CHATGPT_HOME);
  expect(chatPageFor({ threadKey: 'q1' }, true)).toBe(CHATGPT_HOME);
});

it('the copy from the folder goes to the chat it remembers, or a new one', () => {
  expect(chatPageFor({ threadKey: 'q1', resumeUrl: 'https://chatgpt.com/c/a' }, false)).toBe('https://chatgpt.com/c/a');
  expect(chatPageFor({ threadKey: 'q1' }, false)).toBe(CHATGPT_HOME);
  expect(chatPageFor({ threadKey: 'q1', resumeUrl: 'https://chatgpt.com/c/a', fresh: true }, false)).toBe(CHATGPT_HOME);
});
