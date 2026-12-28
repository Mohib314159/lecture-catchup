import { STORE_EDITION } from '@core';

/** Which browser this is, so help text names the right one and the Windows launcher starts the right one. */
export interface Browser {
  name: 'Edge' | 'Chrome';
  /** What it is called in full. */
  full: string;
  /** What Windows knows it as after `start`. */
  exe: string;
  /** Where its installer puts it by default. */
  path: string;
  /** Its settings pages: edge://extensions, chrome://extensions. */
  scheme: string;
}

const EDGE: Browser = {
  name: 'Edge',
  full: 'Microsoft Edge',
  exe: 'msedge',
  path: STORE_EDITION ? '' : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', // the store copy has no launcher
  scheme: 'edge',
};
const CHROME: Browser = {
  name: 'Chrome',
  full: 'Google Chrome',
  exe: 'chrome',
  path: STORE_EDITION ? '' : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  scheme: 'chrome',
};

export function browser(userAgent: string = navigator.userAgent): Browser {
  return /\bEdg\//.test(userAgent) ? EDGE : CHROME;
}
