/** Registers all Dims MCP tools and their scope metadata (E 3절, I 6절). */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAddNotes } from './add_notes.js';
import { registerCreateDeck } from './create_deck.js';
import { registerDeleteNotes } from './delete_notes.js';
import { registerGetNote } from './get_note.js';
import { registerGetNoteType } from './get_note_type.js';
import { registerGetStats } from './get_stats.js';
import { registerListDecks } from './list_decks.js';
import { registerListNoteTypes } from './list_note_types.js';
import { registerSearchNotes } from './search_notes.js';
import { registerSuspendCards } from './suspend_cards.js';
import { registerUpdateNote } from './update_note.js';
import type { McpToolDeps } from './types.js';

export type McpToolScope = 'read' | 'write';

export const MCP_TOOL_SCOPES: Readonly<Record<string, McpToolScope>> = {
  list_note_types: 'read',
  get_note_type: 'read',
  list_decks: 'read',
  search_notes: 'read',
  get_note: 'read',
  get_stats: 'read',
  add_notes: 'write',
  update_note: 'write',
  create_deck: 'write',
  delete_notes: 'write',
  suspend_cards: 'write'
};

export function registerAllTools(server: McpServer, deps: McpToolDeps): void {
  registerListNoteTypes(server, deps);
  registerGetNoteType(server, deps);
  registerListDecks(server, deps);
  registerSearchNotes(server, deps);
  registerGetNote(server, deps);
  registerGetStats(server, deps);
  registerAddNotes(server, deps);
  registerUpdateNote(server, deps);
  registerCreateDeck(server, deps);
  registerDeleteNotes(server, deps);
  registerSuspendCards(server, deps);
}
