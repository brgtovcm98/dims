/**
 * Delete integration point for P04/P05.
 *
 * t3d owns `deleteNoteLocally` (note cascade + outbox). The screens call this
 * registry so they compile and behave predictably before that action lands;
 * the integration step registers the real implementation once.
 */
import type { ClientStore } from '../../client/write/context.js';

export interface NoteDeleteContract {
  deleteNoteLocally(store: ClientStore, noteId: string): Promise<void>;
}

let contract: NoteDeleteContract | null = null;

export function registerNoteDeleteContract(implementation: NoteDeleteContract): void {
  contract = implementation;
}

/** Test-only reset to isolate the module registry between delete-contract.test.ts cases. */
export function clearNoteDeleteContract(): void {
  contract = null;
}

export function noteDeleteAvailable(): boolean {
  return contract !== null;
}

export async function deleteNoteThroughContract(store: ClientStore, noteId: string): Promise<void> {
  if (!contract) {
    throw new Error('노트 삭제 연결이 아직 준비되지 않았습니다');
  }
  await contract.deleteNoteLocally(store, noteId);
}
