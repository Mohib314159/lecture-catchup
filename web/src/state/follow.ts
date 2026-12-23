/** The player went on to another lecture or sheet (Next lecture, Next task, the countdown): the study session follows it. */
import { MSG_APP_FOLLOW, type AppFollowMsg } from '@core/messages';
import { session } from './session';
import { isExtension } from './store';

export function listenForFollow(): () => void {
  if (!isExtension || !chrome.runtime?.onMessage) return () => undefined;
  const onMessage = (msg: unknown, sender: chrome.runtime.MessageSender) => {
    const m = msg as Partial<AppFollowMsg> | undefined;
    if (!m || m.type !== MSG_APP_FOLLOW) return undefined;
    if (sender.id !== undefined && sender.id !== chrome.runtime.id) return undefined; // our own worker only
    if ((m.kind !== 'lecture' && m.kind !== 'sheet') || typeof m.refId !== 'string' || !m.refId) return undefined;
    session.follow(`${m.kind}:${m.refId}`);
    return undefined;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  return () => chrome.runtime.onMessage.removeListener(onMessage);
}
