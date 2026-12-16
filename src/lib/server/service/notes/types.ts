/** Public input, result and row-shape types for the notes service. */
import type { ComputedCard } from '../../../core/cardgen/index.js';
import type { NoteSource, NoteStatus } from '../../../shared/types.js';

export type { NoteSource, NoteStatus } from '../../../shared/types.js';

export interface AddNoteInput {
  /** Omitted for server-generated ids (MCP); sync sends the device UUIDv7. */
  id?: string;
  deckId: string;
  notetype: string;
  /** Built-in types may omit this; it defaults to `<notetype>@1`. */
  versionId?: string;
  fields: Record<string, string>;
  status?: NoteStatus;
  source?: NoteSource;
  sourceRef?: string | null;
  tags?: string[];
  createdAt?: number;
  updatedAt?: number;
  deviceId?: string | null;
  /** MCP add_notes must match the server's current version (E 3절). */
  requireCurrentVersion?: boolean;
  /** MCP paths reject missing or malformed media references. */
  validateMedia?: boolean;
  /** Import runner reuses already computed core/cardgen card data (F4). */
  precomputed?: {
    cards: ComputedCard[];
    sortText: string;
    checksum: number;
  };
}

export interface NoteInputError {
  index: number;
  code: 'invalid_input' | 'conflict';
  message: string;
  details?: unknown;
}

export interface AddedNote {
  index: number;
  id: string;
  cardIds: string[];
}

export interface AddNotesResult {
  notes: AddedNote[];
  errors: NoteInputError[];
}

export interface UpdateNotePatch {
  fields?: Record<string, string>;
  deckId?: string;
  status?: NoteStatus;
  /** New version for D11 "새 버전 적용"; requires `applyVersion: true`. */
  versionId?: string;
  applyVersion?: boolean;
  tags?: string[];
  updatedAt?: number;
  deviceId?: string | null;
}

export type UpdateNoteResult =
  | { status: 'updated'; noteId: string; cardIds: string[] }
  | { status: 'schema_changed'; noteId: string; serverVersionId: string };

export type VersionInspection =
  | { status: 'ok'; versionId: string }
  | { status: 'schema_changed'; serverVersionId: string }
  | { status: 'not_found' };

export interface PreparedNote {
  index: number;
  id: string;
  deckId: string;
  notetype: string;
  versionId: string;
  fields: Record<string, string>;
  status: NoteStatus;
  source: 'ui' | 'import' | 'mcp';
  sourceRef: string | null;
  sortText: string;
  checksum: number;
  cards: ComputedCard[];
  tags: string[];
  createdAt: number;
  updatedAt: number;
  deviceId: string | null;
}

export interface McpAddedNote {
  index: number;
  note_id: string;
  card_ids: string[];
}

export interface McpAddNotesResult {
  added: McpAddedNote[];
  errors: NoteInputError[];
  status: 'draft' | 'active';
}

export interface NoteCardSummary {
  id: string;
  note_id: string;
  template_id: string | null;
  card_ord: number;
  deck_id: string;
  state: number;
  due_at: number;
  stability: number | null;
  stability_fast: number | null;
  difficulty: number | null;
  step: number;
  reps: number;
  lapses: number;
  last_review_at: number | null;
  suspended: boolean;
  buried_until: number | null;
  model_version: string;
  created_at: number;
  updated_at: number;
}

export interface NoteDetail {
  id: string;
  deck_id: string;
  group_name: string | null;
  notetype: string;
  version_id: string;
  fields: Record<string, string>;
  sort_text: string;
  status: string;
  source: string;
  source_ref: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  tags: string[];
  cards: NoteCardSummary[];
}
