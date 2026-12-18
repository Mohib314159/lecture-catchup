import type { AppState, ExtensionData } from './types';
// Implemented by the sync agent. Signature is final.
export function mergeExtensionData(state: AppState, _ext: ExtensionData): AppState {
  return state;
}
