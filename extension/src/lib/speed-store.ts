import { STORE_EDITION } from '../../../core/src/edition';

/** Where the playback speed is kept. The store copy says nothing leaves the computer, so it does not use the browser's sync. */
export const speedStore = (): chrome.storage.StorageArea => (STORE_EDITION ? chrome.storage.local : chrome.storage.sync);
