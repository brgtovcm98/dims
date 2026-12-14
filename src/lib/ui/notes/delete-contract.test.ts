import { afterEach, describe, expect, it } from 'vitest';
import {
  clearNoteDeleteContract,
  deleteNoteThroughContract,
  noteDeleteAvailable,
  registerNoteDeleteContract
} from './delete-contract.js';

afterEach(() => {
  clearNoteDeleteContract();
});

describe('note delete contract', () => {
  it('reports unavailable until t3d registers the action', async () => {
    expect(noteDeleteAvailable()).toBe(false);
    await expect(deleteNoteThroughContract({} as never, 'note-1')).rejects.toThrow(
      '노트 삭제 연결이 아직 준비되지 않았습니다'
    );
  });

  it('forwards to the registered deleteNoteLocally implementation', async () => {
    const calls: string[] = [];
    registerNoteDeleteContract({
      async deleteNoteLocally(_store, noteId) {
        calls.push(noteId);
      }
    });

    expect(noteDeleteAvailable()).toBe(true);
    await deleteNoteThroughContract({} as never, 'note-1');
    expect(calls).toEqual(['note-1']);
  });
});
