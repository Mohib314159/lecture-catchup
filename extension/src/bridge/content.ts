// Content script for the hosted website (Render / localhost). Does nothing unless the page has
// <meta name="catch-up-app">. See handler.ts.
import { installBridge } from './handler';

installBridge({
  win: window,
  doc: document,
  storage: chrome.storage.local,
  onChanged: chrome.storage.onChanged,
  open: (url) => {
    window.open(url);
  },
});
