/** Simple synced entity writes (deck/settings/note type/status) for J 5절. */
import {
  toStoredNoteTypeDefinition,
  validateNoteTypeDefinition
} from '../../../core/notetype/index.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { defaultSettingsRow } from '../../db/mappers.js';
import type { DeckRow, NoteTypeRow, NoteTypeVersionRow, SettingsRow } from '../../db/tables.js';
import type { ClientStore } from '../context.js';

/**
 * Settings wire payload. The server zod (`settingsPayloadSchema`) expects
 * booleans, while the IndexedDB row stores 0/1, so the flag columns are
 * converted here.
 */
function settingsWirePayload(row: SettingsRow): Record<string, unknown> {
  return {
    ...row,
    mcp_notes_as_draft: row.mcp_notes_as_draft === 1,
    enable_fuzz: row.enable_fuzz === 1,
    bury_siblings: row.bury_siblings === 1
  };
}

export async function upsertSettingsLocally(
  store: ClientStore,
  patch: Partial<SettingsRow>,
  now = store.now()
): Promise<SettingsRow> {
  const existing = (await store.db.settings.get('singleton')) ?? defaultSettingsRow(now);
  const row: SettingsRow = {
    ...existing,
    ...patch,
    id: 'singleton',
    created_at: existing.created_at,
    updated_at: now
  };

  await store.write(['settings'], async (write) => {
    await write.put('settings', row);
    await write.outbox('upsert', 'settings', 'singleton', settingsWirePayload(row));
  });

  return row;
}

export async function upsertDeckLocally(
  store: ClientStore,
  input: {
    id: string;
    groupName: string | null;
    name: string;
    description?: string;
    now?: number;
  }
): Promise<DeckRow> {
  const now = input.now ?? store.now();
  const groupName = normalizeGroupName(input.groupName);
  const name = input.name.trim();
  if (!name) throw new Error('deck name is required');

  const sameGroup = (await store.db.deck.toArray()).filter(
    (row) =>
      row.deleted_at === null &&
      row.id !== input.id &&
      normalizeGroupName(row.group_name) === groupName &&
      row.name.toLowerCase() === name.toLowerCase()
  );
  if (sameGroup.length > 0) throw new Error('deck name already exists in this group');

  const existing = await store.db.deck.get(input.id);
  const row: DeckRow = {
    id: input.id,
    group_name: groupName,
    name,
    description: input.description ?? existing?.description ?? '',
    created_at: existing?.created_at ?? now,
    updated_at: now,
    deleted_at: null,
    device_id: existing?.device_id ?? null,
    server_seq: existing?.server_seq ?? 0
  };

  await store.write(['deck'], async (write) => {
    await write.put('deck', row);
    await write.outbox('upsert', 'deck', row.id, { ...row });
  });

  return row;
}

export function normalizeGroupName(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length === 0 ? null : trimmed;
}

export async function setNoteStatusLocally(
  store: ClientStore,
  input: { noteId: string; status: string; now?: number }
): Promise<void> {
  const now = input.now ?? store.now();
  const row = await store.db.note.get(input.noteId);
  if (!row) throw new Error(`note not found: ${input.noteId}`);

  const updated = { ...row, status: input.status, updated_at: now };
  await store.write(['note'], async (write) => {
    await write.put('note', updated);
    await write.outbox('upsert', 'note', row.id, { ...updated });
  });
}

export async function saveNoteTypeLocally(
  store: ClientStore,
  input: {
    typeId: string;
    name: string;
    definition: NoteTypeDefinition;
    versionId: string;
    parentId?: string | null;
    now?: number;
  }
): Promise<{ type: NoteTypeRow; version: NoteTypeVersionRow }> {
  const now = input.now ?? store.now();
  const validation = validateNoteTypeDefinition(input.definition);
  if (validation.errors.length > 0) {
    throw new Error(
      `invalid note type: ${validation.errors.map((issue) => issue.code).join(', ')}`
    );
  }

  const existing = await store.db.note_type.get(input.typeId);
  const type: NoteTypeRow = {
    id: input.typeId,
    name: input.name,
    current_version_id: input.versionId,
    archived_at: existing?.archived_at ?? null,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    deleted_at: null,
    device_id: existing?.device_id ?? null,
    server_seq: existing?.server_seq ?? 0
  };
  const version: NoteTypeVersionRow = {
    id: input.versionId,
    type_id: input.typeId,
    parent_id: input.parentId ?? null,
    definition: toStoredNoteTypeDefinition(input.definition),
    created_at: now,
    device_id: null,
    server_seq: 0
  };

  await store.write(['note_type', 'note_type_version'], async (write) => {
    await write.put('note_type_version', version);
    await write.put('note_type', type);
    await write.outbox('upsert', 'note_type', input.typeId, {
      ...type,
      version
    });
  });

  return { type, version };
}
