/**
 * Client store for the note screens (local copy + single write path).
 *
 * J 5절: every screen write goes through the runtime store, so bus events and
 * the 1-second debounced sync are wired exactly like the study/home screens.
 */
import { getRuntime } from '../runtime.js';
import type { ClientStore } from '../../client/write/context.js';

export function getNoteScreenStore(): ClientStore {
  return getRuntime().store;
}
